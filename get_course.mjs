import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get_course_sketch } from './get_course_sketch.mjs';
import { randomStream } from './random_stream.mjs';
import { polygonClearance } from './evaluate_layout_configurations.mjs';
import { optimize_course_placement } from './optimize_course_placement.mjs';

const a3ShortSideMetres = 2970;
const a3LongSideMetres = 4200;
const sketchLayoutMarginAllowance = 50;
const minimumSnappedAngleDegrees = 75;
const minimumSnappedLegLengthMetres = 150;
const gitHash = readGitHash();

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
  { name: 'Snapping puts the point or an adjoining leg closer than courseLayoutMargin to the layout area or map frame',
    enabled: true, rejects: ({ boulderClearance, boulder, pointIndex, points, snappedPoints, layoutRemovalArea, courseLayoutMargin }) =>
      boulderClearance < courseLayoutMargin ||
      [pointIndex - 1, pointIndex + 1].some(index => {
        const neighbour = snappedPoints[index] ?? points[index];
        return neighbour && layoutClearance([neighbour, boulder], layoutRemovalArea) < courseLayoutMargin;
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

function layoutClearance(points, { polygon, radius }) {
  return polygonClearance(points.map(({ x, y }) => [x, y]), polygon) - radius;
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

function snapCoursePoints(points, boulders, frameWidth, frameHeight, layoutRemovalArea, courseLayoutMargin, mapSeed, seed) {
  const activeCriteria = boulderRejectionCriteria.filter(rule => rule.enabled);
  const candidates = boulders.map(boulder => {
    const distance = Math.min(frameWidth / 2 - Math.abs(boulder.x), frameHeight / 2 - Math.abs(boulder.y),
      layoutClearance([boulder], layoutRemovalArea));
    return {
      boulder,
      boulderClearance: distance,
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
        ...candidateBoulder, distanceSquared, sketchPoint, pointIndex, points, snappedPoints, layoutRemovalArea, courseLayoutMargin,
      };
      if (activeCriteria.some(rule => rule.rejects(candidate))) continue;
      nearest = boulder;
      nearestDistanceSquared = distanceSquared;
    }
    if (!nearest) {
      const label = pointIndex === 0 ? 'the start' : pointIndex === points.length - 1 ? 'the finish' : `control ${pointIndex}`;
      throw new RangeError(`No eligible boulder for ${label} (map seed ${mapSeed}, course seed ${seed}).`);
    }
    snappedPoints[pointIndex] = nearest;
  }
  return snappedPoints;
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
  const sketchLayoutMargin = courseLayoutMargin + sketchLayoutMarginAllowance;
  if (sketchLayoutMargin + frameMargin >= a3ShortSideMetres / 2) {
    throw new RangeError('The combined margins leave no space inside the A3 paper.');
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
    const metaData = tryCoursePlacement(sketchSeed, isPortraitOrientation, random, title, sketchLayoutMargin, frameMargin);
    if (metaData) {
      const coursePoints = snapCoursePoints(metaData.translatedCourseSketchPointsFinal, boulders,
        paperWidth - 2 * frameMargin, paperHeight - 2 * frameMargin, metaData.layoutRemovalArea, courseLayoutMargin, mapSeed, seed);
      return { coursePoints, metaData: { ...metaData, courseLayoutMargin, sketchLayoutMargin, frameMargin, git_hash: gitHash } };
    }
    sketchSeed = retryRandom() * 2 ** 53;
  }
}

function tryCoursePlacement(seed, isPortraitOrientation, random, title, sketchLayoutMargin, frameMargin) {
  const originalCourseSketch = get_course_sketch(seed);
  const { points } = originalCourseSketch;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const originalCourseSketchPoints = points.map(({ x, y }) => ({ x: x - meanX, y: y - meanY }));
  const paperWidth = isPortraitOrientation ? a3ShortSideMetres : a3LongSideMetres;
  const paperHeight = isPortraitOrientation ? a3LongSideMetres : a3ShortSideMetres;
  const width = paperWidth - 2 * (sketchLayoutMargin + frameMargin);
  const height = paperHeight - 2 * (sketchLayoutMargin + frameMargin);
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
  const placement = optimize_course_placement(translatedCourseSketchPointsTmp, title, !isPortraitOrientation,
    sketchLayoutMargin, frameMargin);
  if (!placement) return null;
  const { preferred, candidates, layoutRemovalArea } = placement;
  const translatedCourseSketchPointsFinal = translatedCourseSketchPointsTmp.map(({ x, y }) => ({
    x: x + preferred.translation.x, y: y + preferred.translation.y,
  }));
  return {
    courseSketch: originalCourseSketch,
    isPortraitOrientation, originalCourseSketchPoints, rotatedCourseSketchPoints, translatedCourseSketchPointsTmp,
    translatedCourseSketchPointsFinal, layoutRemovalArea,
    layoutPlacementCandidates: candidates,
    preferredLayoutConfiguration: preferred,
  };
}
