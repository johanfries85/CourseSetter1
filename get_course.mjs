import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get_course_sketch } from './get_course_sketch.mjs';
import { randomStream } from './random_stream.mjs';
import { evaluate_layout_configurations } from './evaluate_layout_configurations.mjs';

const a3ShortSideMetres = 2970;
const a3LongSideMetres = 4200;
const paperMarginMetres = 400;
const courseClearanceMetres = 400;
const prohibitedAreaMarginsMetres = Object.freeze({ outer: 400, inner: 350 });
const cornerRectangleSearchStepMetres = 25;
const minimumRectangleWidthMetres = 1200;
const minimumRectangleHeightMetres = 740;
const informationCornerRadiusMetres = 200;
const minimumSnappedAngleDegrees = 75;
const minimumSnappedLegLengthMetres = 150;
const dispositionPriority = ['I', 'V', 'H'];
const cornerPriority = ['TL', 'TR', 'BL', 'BR'];
const gitHash = readGitHash();

function preferredLayoutConfiguration(points, title, isLandscape, courseLayoutMargin, frameMargin) {
  const results = evaluate_layout_configurations(points.map(({ x, y }) => [x, y]),
    courseLayoutMargin, title, isLandscape, frameMargin);
  return results.filter(result => result.feasible).sort((a, b) => {
    const [cornerA, dispositionA] = a.configuration.split('-');
    const [cornerB, dispositionB] = b.configuration.split('-');
    return b.goodnessNumber - a.goodnessNumber ||
      dispositionPriority.indexOf(dispositionA) - dispositionPriority.indexOf(dispositionB) ||
      cornerPriority.indexOf(cornerA) - cornerPriority.indexOf(cornerB);
  })[0] ?? null;
}

function readGitHash() {
  // A checkout or submodule has its own .git entry. A source-only copy may not.
  if (!existsSync(new URL('./.git', import.meta.url))) return null;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

const boulderRejectionCriteria = [
  { name: 'Boulder location is already used',
    enabled: true, rejects: ({ boulder, snappedPoints }) =>
      snappedPoints.some(point => point.x === boulder.x && point.y === boulder.y) },
  { name: `Snapping creates a course angle narrower than ${minimumSnappedAngleDegrees}°`,
    enabled: true, rejects: ({ boulder, pointIndex, points, snappedPoints }) =>
      createsNarrowAngle(boulder, pointIndex, points, snappedPoints) },
  { name: `Snapping creates a leg shorter than ${minimumSnappedLegLengthMetres} m`,
    enabled: true, rejects: ({ boulder, pointIndex, points, snappedPoints }) =>
      [pointIndex - 1, pointIndex + 1].some(index => {
        const neighbour = snappedPoints[index] ?? points[index];
        return neighbour && Math.hypot(neighbour.x - boulder.x, neighbour.y - boulder.y) < minimumSnappedLegLengthMetres;
      }) },
  { name: 'Snapping puts the point or an adjoining leg in the 350 m prohibited area',
    enabled: true, rejects: ({ boulderClearance350, boulder, pointIndex, points, snappedPoints, rectangle }) =>
      boulderClearance350 <= 0 ||
      [pointIndex - 1, pointIndex + 1].some(index => {
        const neighbour = snappedPoints[index] ?? points[index];
        return neighbour && legTouchesInformationBuffer(neighbour, boulder, rectangle);
      }) },
];

function createsNarrowAngle(boulder, pointIndex, points, snappedPoints) {
  const position = index => index === pointIndex ? boulder : (snappedPoints[index] ?? points[index]);
  const minimumAngle = minimumSnappedAngleDegrees * Math.PI / 180;
  // Only the angle at the moved point and those at its neighbours can change.
  const first = Math.max(1, pointIndex - 1);
  const last = Math.min(points.length - 2, pointIndex + 1);
  for (let i = first; i <= last; i++) {
    const before = position(i - 1), vertex = position(i), after = position(i + 1);
    const ax = before.x - vertex.x, ay = before.y - vertex.y;
    const bx = after.x - vertex.x, by = after.y - vertex.y;
    if ((!ax && !ay) || (!bx && !by)) continue;
    const angle = Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by);
    if (angle < minimumAngle - 8 * Number.EPSILON) return true;
  }
  return false;
}

function readBoulders(path) {
  const [header, ...rows] = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  if (header !== 'x,y') throw new TypeError('Expected an x,y header in the boulder CSV.');
  return rows.map((row, index) => {
    const fields = row.split(',');
    const [x, y] = fields.map(Number);
    if (fields.length !== 2 || fields.some(field => !field.trim()) || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new TypeError(`Invalid boulder coordinates on CSV line ${index + 2}.`);
    }
    return { x, y };
  });
}

function distanceToLayoutBoundary({ x, y }, width, height, rectangle) {
  const paperClearance = Math.min(width / 2 - Math.abs(x), height / 2 - Math.abs(y));
  const { left, right, bottom, top, roundedCorner } = rectangle;
  const boxDistance = (l, r, b, t) => Math.hypot(Math.max(l - x, 0, x - r), Math.max(b - y, 0, y - t));
  let rectangleClearance;
  if (roundedCorner) {
    const { radius } = roundedCorner;
    const onRight = roundedCorner.x === right;
    const onTop = roundedCorner.y === top;
    const cx = roundedCorner.x + (onRight ? -radius : radius);
    const cy = roundedCorner.y + (onTop ? -radius : radius);
    rectangleClearance = Math.min(
      boxDistance(onRight ? left : cx, onRight ? cx : right, bottom, top),
      boxDistance(left, right, onTop ? bottom : cy, onTop ? cy : top),
      Math.max(0, Math.hypot(x - cx, y - cy) - radius),
    );
  } else {
    rectangleClearance = boxDistance(left, right, bottom, top);
  }
  return Math.min(paperClearance, rectangleClearance);
}

function nextPointToSnap(points, snappedPoints) {
  if (points.length === 1) return 0;
  const legLengths = [];
  let shortestLeg = -1;
  for (let i = 0; i + 1 < points.length; i++) {
    const start = snappedPoints[i] ?? points[i];
    const end = snappedPoints[i + 1] ?? points[i + 1];
    legLengths.push(Math.hypot(end.x - start.x, end.y - start.y));
    if (snappedPoints[i] && snappedPoints[i + 1]) continue;
    if (shortestLeg === -1 || legLengths[i] < legLengths[shortestLeg]) shortestLeg = i;
  }
  if (snappedPoints[shortestLeg]) return shortestLeg + 1;
  if (snappedPoints[shortestLeg + 1]) return shortestLeg;
  const previousLength = legLengths[shortestLeg - 1] ?? Infinity;
  const nextLength = legLengths[shortestLeg + 1] ?? Infinity;
  return previousLength <= nextLength ? shortestLeg : shortestLeg + 1;
}

function snapCoursePoints(points, boulders, width, height, rectangle) {
  const activeCriteria = boulderRejectionCriteria.filter(rule => rule.enabled);
  const candidates = boulders.map(boulder => {
    const distance = distanceToLayoutBoundary(boulder, width, height, rectangle);
    return {
      boulder,
      boulderClearance400: distance - prohibitedAreaMarginsMetres.outer,
      boulderClearance350: distance - prohibitedAreaMarginsMetres.inner,
    };
  });
  const snappedPoints = new Array(points.length);
  for (let step = 0; step < points.length; step++) {
    const pointIndex = nextPointToSnap(points, snappedPoints);
    const sketchPoint = points[pointIndex];
    let nearest = null, nearestDistanceSquared = Infinity;
    for (const candidateBoulder of candidates) {
      const { boulder } = candidateBoulder;
      const distanceSquared = (boulder.x - sketchPoint.x) ** 2 + (boulder.y - sketchPoint.y) ** 2;
      if (distanceSquared >= nearestDistanceSquared) continue;
      const candidate = {
        ...candidateBoulder, distanceSquared, sketchPoint, pointIndex, points, snappedPoints, rectangle,
      };
      if (activeCriteria.some(rule => rule.rejects(candidate))) continue;
      nearest = boulder;
      nearestDistanceSquared = distanceSquared;
    }
    if (!nearest) {
      const label = pointIndex === 0 ? 'start' : pointIndex === points.length - 1 ? 'finish' : `control ${pointIndex}`;
      throw new RangeError(`No eligible boulder for the ${label}.`);
    }
    snappedPoints[pointIndex] = nearest;
  }
  return snappedPoints;
}

function turn(a, b, p) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

function distanceToSegmentSquared(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const x = p.x - a.x, y = p.y - a.y;
  const lengthSquared = dx ** 2 + dy ** 2;
  const t = lengthSquared ? Math.max(0, Math.min(1, (x * dx + y * dy) / lengthSquared)) : 0;
  return (x - t * dx) ** 2 + (y - t * dy) ** 2;
}

function segmentsTooClose(a, b, c, d, clearanceSquared) {
  if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) return true;
  return distanceToSegmentSquared(a, c, d) <= clearanceSquared ||
    distanceToSegmentSquared(b, c, d) <= clearanceSquared ||
    distanceToSegmentSquared(c, a, b) <= clearanceSquared ||
    distanceToSegmentSquared(d, a, b) <= clearanceSquared;
}

function boxIsTooClose(start, end, width, height, clearance) {
  if (Math.max(start.x, end.x) < -clearance ||
      Math.min(start.x, end.x) > width + clearance ||
      Math.max(start.y, end.y) < -clearance ||
      Math.min(start.y, end.y) > height + clearance) return false;
  if ([start, end].some(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height)) return true;
  const corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  return corners.some((point, index) =>
    segmentsTooClose(start, end, point, corners[(index + 1) % 4], clearance ** 2));
}

function roundedBoxIsTooClose(start, end, width, height, radius, clearance) {
  const center = { x: width - radius, y: height - radius };
  return boxIsTooClose(start, end, center.x, height, clearance) ||
    boxIsTooClose(start, end, width, center.y, clearance) ||
    distanceToSegmentSquared(center, start, end) <= (radius + clearance) ** 2;
}

function legTouchesInformationBuffer(start, end, rectangle) {
  const clearance = prohibitedAreaMarginsMetres.inner;
  // The initial sketch and every accepted boulder are inside the convex paper inset.
  const { left, right, bottom, top, roundedCorner } = rectangle;
  const width = right - left, height = top - bottom;
  const flipX = roundedCorner?.x === left, flipY = roundedCorner?.y === bottom;
  const local = ({ x, y }) => ({ x: flipX ? right - x : x - left, y: flipY ? top - y : y - bottom });
  const a = local(start), b = local(end);
  return roundedCorner
    ? roundedBoxIsTooClose(a, b, width, height, roundedCorner.radius, clearance)
    : boxIsTooClose(a, b, width, height, clearance);
}

function roundedRectangleIsClear(width, height, course) {
  // Two rectangular slabs and a disk form the rectangle with its far corner rounded.
  const radius = informationCornerRadiusMetres;
  for (let i = 1; i < course.length; i++) {
    if (roundedBoxIsTooClose(course[i - 1], course[i], width, height, radius, courseClearanceMetres - 1e-6)) return false;
  }
  return true;
}

function findPotentialCornerRectangles(points, width, height, shifts) {
  const corners = [
    { x: -width / 2, y: height / 2, sx: 1, sy: -1 },
    { x: width / 2, y: height / 2, sx: -1, sy: -1 },
    { x: width / 2, y: -height / 2, sx: -1, sy: 1 },
    { x: -width / 2, y: -height / 2, sx: 1, sy: 1 },
  ];
  // Keep proper rectangles distinct from full-width and full-height strips.
  const maxWidth = width - 0.1;
  const maxHeight = height - 0.1;
  return corners.map(corner => {
    const shiftX = corner.sx > 0 ? shifts.right : shifts.left;
    const shiftY = corner.sy > 0 ? shifts.up : shifts.down;
    const course = points.map(({ x, y }) => ({
      x: (x + shiftX - corner.x) * corner.sx, y: (y + shiftY - corner.y) * corner.sy,
    }));
    let bestWidth = 0, bestHeight = 0;

    function tryWidth(rectangleWidth) {
      const isClear = rectangleHeight => roundedRectangleIsClear(rectangleWidth, rectangleHeight, course);

      if (!isClear(minimumRectangleHeightMetres)) return;
      let low = minimumRectangleHeightMetres, high = maxHeight;
      if (isClear(maxHeight)) {
        low = maxHeight;
      } else {
        for (let i = 0; i < 16; i++) {
          const middle = (low + high) / 2;
          if (isClear(middle)) low = middle;
          else high = middle;
        }
      }
      if (rectangleWidth * low > bestWidth * bestHeight) {
        bestWidth = rectangleWidth;
        bestHeight = low;
      }
    }

    const widthRange = maxWidth - minimumRectangleWidthMetres;
    const steps = Math.ceil(widthRange / cornerRectangleSearchStepMetres);
    for (let i = 0; i <= steps; i++) {
      tryWidth(minimumRectangleWidthMetres + widthRange * i / steps);
    }
    if (bestWidth === 0) return null;
    for (let step = widthRange / steps / 2; step >= 0.5; step /= 2) {
      const current = bestWidth;
      if (current - step >= minimumRectangleWidthMetres) tryWidth(current - step);
      if (current + step <= maxWidth) tryWidth(current + step);
    }
    const endX = corner.x + corner.sx * bestWidth;
    const endY = corner.y + corner.sy * bestHeight;
    return {
      left: Math.min(corner.x, endX), right: Math.max(corner.x, endX),
      bottom: Math.min(corner.y, endY), top: Math.max(corner.y, endY),
      roundedCorner: { x: endX, y: endY, radius: informationCornerRadiusMetres },
    };
  });
}

function findPotentialMapInformationAreas(points, width, height) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const left = -width / 2, right = width / 2;
  const bottom = -height / 2, top = height / 2;
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const shifts = {
    right: right - paperMarginMetres - maxX,
    left: left + paperMarginMetres - minX,
    up: top - paperMarginMetres - maxY,
    down: bottom + paperMarginMetres - minY,
  };
  const mapInformationSideStrips = [
    { left, right, bottom: Math.max(bottom, maxY + shifts.down + courseClearanceMetres), top },
    { left: Math.max(left, maxX + shifts.left + courseClearanceMetres), right, bottom, top },
    { left, right, bottom, top: Math.min(top, minY + shifts.up - courseClearanceMetres) },
    { left, right: Math.min(right, minX + shifts.right - courseClearanceMetres), bottom, top },
  ].map(strip =>
    strip.right - strip.left >= minimumRectangleWidthMetres &&
    strip.top - strip.bottom >= minimumRectangleHeightMetres ? strip : null);
  const mapInformationCornerRectangles = findPotentialCornerRectangles(points, width, height, shifts);
  const candidates = [...mapInformationSideStrips, ...mapInformationCornerRectangles];
  // Match the side order (top, right, bottom, left) and corner order clockwise from top left.
  const translations = [
    [0, shifts.down], [shifts.left, 0], [0, shifts.up], [shifts.right, 0],
    [shifts.right, shifts.down], [shifts.left, shifts.down],
    [shifts.left, shifts.up], [shifts.right, shifts.up],
  ];
  const placements = [];
  for (const [index, rectangle] of candidates.entries()) {
    if (!rectangle) continue;
    const radius = rectangle.roundedCorner?.radius ?? 0;
    const area = (rectangle.right - rectangle.left) * (rectangle.top - rectangle.bottom) -
      radius ** 2 * (1 - Math.PI / 4);
    const distanceSquared = ((rectangle.left + rectangle.right) / 2 - left) ** 2 +
      ((rectangle.bottom + rectangle.top) / 2 - top) ** 2;
    placements.push({ rectangle, translation: translations[index], area, distanceSquared });
  }
  placements.sort((a, b) => Math.abs(a.area - b.area) <= 1e-6
    ? a.distanceSquared - b.distanceSquared : b.area - a.area);
  return { mapInformationSideStrips, mapInformationCornerRectangles, placements };
}

function rotateToFit(points, width, height, random) {
  const tolerance = 1e-8;
  const diagonal = Math.hypot(width, height);
  const boundaries = [0, Math.PI];
  const normalize = angle => ((angle % Math.PI) + Math.PI) % Math.PI;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[j].x - points[i].x;
      const dy = points[j].y - points[i].y;
      const distance = Math.hypot(dx, dy);
      if (distance > diagonal + tolerance) return null;
      const direction = Math.atan2(dy, dx);
      // The fit can change only where a pair's projection reaches a side length.
      if (distance > width) {
        const offset = Math.acos(width / distance);
        boundaries.push(normalize(-direction - offset), normalize(-direction + offset));
      }
      if (distance > height) {
        const offset = Math.acos(height / distance);
        const vertical = Math.PI / 2 - direction;
        boundaries.push(normalize(vertical - offset), normalize(vertical + offset));
      }
    }
  }
  boundaries.sort((a, b) => a - b);

  function rotate(angle) {
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    return points.map(({ x, y }) => ({ x: x * cosine - y * sine, y: x * sine + y * cosine }));
  }
  const intervals = [];
  let totalAngle = 0;
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1], end = boundaries[i];
    if (end === start) continue;
    const rotated = rotate((start + end) / 2);
    const xs = rotated.map(point => point.x), ys = rotated.map(point => point.y);
    if (Math.max(...xs) - Math.min(...xs) <= width + tolerance &&
        Math.max(...ys) - Math.min(...ys) <= height + tolerance) {
      intervals.push({ start, span: end - start });
      totalAngle += end - start;
    }
  }
  if (!intervals.length) return null;

  // Sample by interval length. Fit repeats after a half turn, so choose either half uniformly.
  let offset = random() * totalAngle;
  const halfTurn = random() < 0.5 ? 0 : Math.PI;
  for (const { start, span } of intervals) {
    if (offset < span) return rotate(start + offset + halfTurn);
    offset -= span;
  }
  const last = intervals.at(-1);
  return rotate(last.start + last.span + halfTurn);
}

// For callers without map seed provenance, use the title Boulder Forest 1.
export function get_course(seed, csvBoulderPositions, mapSeed = 1, courseLayoutMargin = 420, frameMargin = 42) {
  if (!Number.isSafeInteger(seed)) throw new TypeError('The course seed must be a safe integer.');
  if (!Number.isInteger(mapSeed) || mapSeed < 1 || mapSeed > 9999) {
    throw new RangeError('The map seed must be an integer from 1 to 9999.');
  }
  if (!Number.isFinite(courseLayoutMargin) || courseLayoutMargin < 0) {
    throw new RangeError('Invalid courseLayoutMargin');
  }
  if (!Number.isFinite(frameMargin) || frameMargin < 25 || frameMargin >= 1485) {
    throw new RangeError('frameMargin must fit the 25 m frame and leave space inside G3');
  }
  const title = 'Boulder Forest ' + mapSeed;
  if (typeof csvBoulderPositions !== 'string' || !isAbsolute(csvBoulderPositions) ||
      (process.platform === 'win32' && parse(csvBoulderPositions).root.length === 1)) {
    throw new TypeError('Provide the full path to the boulder CSV.');
  }
  const random = randomStream(seed);
  const isPortraitOrientation = random() < 0.5;
  if (!statSync(csvBoulderPositions).isFile()) throw new TypeError('The boulder CSV path must point to a file.');
  const boulders = readBoulders(csvBoulderPositions);
  const paperWidth = isPortraitOrientation ? a3ShortSideMetres : a3LongSideMetres;
  const paperHeight = isPortraitOrientation ? a3LongSideMetres : a3ShortSideMetres;
  const retryRandom = randomStream(BigInt(seed) ^ 0xe7037ed1a0b428dbn);
  let sketchSeed = seed;
  while (true) {
    const metaData = tryCoursePlacement(sketchSeed, isPortraitOrientation, random, title, courseLayoutMargin, frameMargin);
    if (metaData) {
      const coursePoints = snapCoursePoints(metaData.translatedCourseSketchPointsFinal, boulders,
        paperWidth, paperHeight, metaData.selectedMapInformationRectangle);
      return { coursePoints, metaData: { ...metaData, courseLayoutMargin, frameMargin, prohibitedAreaMarginsMetres, git_hash: gitHash } };
    }
    sketchSeed = retryRandom() * 2 ** 53;
  }
}

function tryCoursePlacement(seed, isPortraitOrientation, random, title, courseLayoutMargin, frameMargin) {
  const originalCourseSketch = get_course_sketch(seed);
  const { points } = originalCourseSketch;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const originalCourseSketchPoints = points.map(({ x, y }) => ({ x: x - meanX, y: y - meanY }));
  const paperWidth = isPortraitOrientation ? a3ShortSideMetres : a3LongSideMetres;
  const paperHeight = isPortraitOrientation ? a3LongSideMetres : a3ShortSideMetres;
  const width = paperWidth - 2 * paperMarginMetres;
  const height = paperHeight - 2 * paperMarginMetres;
  const rotatedCourseSketchPoints = rotateToFit(originalCourseSketchPoints, width, height, random);
  if (!rotatedCourseSketchPoints) return null;
  const xs = rotatedCourseSketchPoints.map(point => point.x);
  const ys = rotatedCourseSketchPoints.map(point => point.y);
  // Centring the bounding box divides the spare space equally on each axis.
  const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
  const translatedCourseSketchPointsTmp = rotatedCourseSketchPoints.map(({ x, y }) => ({
    x: x - centerX, y: y - centerY,
  }));
  const { placements, ...mapInformationAreas } =
    findPotentialMapInformationAreas(translatedCourseSketchPointsTmp, paperWidth, paperHeight);
  // Prefer the existing largest information rectangle, then try the other valid placements.
  for (const { translation: [dx, dy], rectangle } of placements) {
    const translatedCourseSketchPointsFinal = translatedCourseSketchPointsTmp.map(({ x, y }) => ({
      x: x + dx, y: y + dy,
    }));
    const preferred = preferredLayoutConfiguration(translatedCourseSketchPointsFinal, title, !isPortraitOrientation,
      courseLayoutMargin, frameMargin);
    if (!preferred) continue;
    return {
      courseSketch: originalCourseSketch,
      isPortraitOrientation, originalCourseSketchPoints, rotatedCourseSketchPoints, translatedCourseSketchPointsTmp,
      translatedCourseSketchPointsFinal,
      ...mapInformationAreas,
      selectedMapInformationRectangle: rectangle,
      preferredLayoutConfiguration: preferred,
    };
  }
  return null;
}
