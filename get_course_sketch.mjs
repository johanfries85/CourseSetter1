import { get_leg_lengths, LegLengthAttemptsExhaustedError } from './get_leg_lengths.mjs';
import { randomStream } from './random_stream.mjs';

// Bending magnitudes in radians.
const minAbsBendingAng = 20*Math.PI/180;
const maxAbsBendingAng = 85*Math.PI/180;

const paperScale = 10000;
const paperMarginMetres = 400;
const a4PrintableWidth = 0.210 * paperScale - 2 * paperMarginMetres;
const a4PrintableHeight = 0.297 * paperScale - 2 * paperMarginMetres;
const a3PrintableWidth = 0.297 * paperScale - 2 * paperMarginMetres;
const a3PrintableHeight = 0.420 * paperScale - 2 * paperMarginMetres;
const courseFitRadiusMetres = 1500;

const crossingPossibleLength = 4000;
const crossingCertainLength = 12000;

const sketchRules = {
  requireCrossing: { name: 'Course crosses itself',
    rejects: ({ points }) => !containsCrossing(points) },
  crossingAngle: { name: 'Every crossing angle is at least 45°',
    rejects: ({ points }) => hasShallowCrossing(points) },
  protectFirstLeg: { name: 'No crossing across the first leg',
    rejects: ({ points }) => legHasCrossing(points, 0) },
  protectSecondLeg: { name: 'No crossing across the second leg',
    rejects: ({ points }) => legHasCrossing(points, 1) },
  protectLastLeg: { name: 'No crossing across the last leg',
    rejects: ({ points }) => legHasCrossing(points, points.length - 2) },
  threeLegBends: { name: 'Every three-leg sequence has two bends over 30° or a net bend over 60°',
    rejects: ({ bendingAngles }) => hasWeakThreeLegSequence(bendingAngles) },
  fourLegBends: { name: 'Every four-leg sequence has a bend over 60°',
    rejects: ({ bendingAngles }) => hasWeakFourLegSequence(bendingAngles) },
  turnRun: { name: 'No five consecutive bends turn in the same direction',
    rejects: ({ bendingAngles }) => hasFiveBendsInSameDirection(bendingAngles) },
  sameDirection: { name: 'Course bends do not all turn in the same direction',
    rejects: ({ bendingAngles }) => bendingAngles.length > 0 &&
      (bendingAngles.every(angle => angle > 0) || bendingAngles.every(angle => angle < 0)) },
  clearance: { name: 'Course points clear non-neighbouring points and segments by more than 400 m',
    rejects: ({ points }) => violatesClearance(points, 400) },
  circleFit: { name: `Course fits in a circle of radius ${courseFitRadiusMetres} m`,
    rejects: ({ points }) => !fitsCircle(points, courseFitRadiusMetres) },
  paperFit: { name: `Course fits on A4 at 1:${paperScale} with ${paperMarginMetres} m margins`,
    rejects: ({ points }) => !fitsRectangle(points, a4PrintableWidth, a4PrintableHeight) },
  a3PaperFit: { name: `Course fits on A3 at 1:${paperScale} with ${paperMarginMetres} m margins`,
    rejects: ({ points }) => !fitsRectangle(points, a3PrintableWidth, a3PrintableHeight) },
};

const rejectionCriteriaCrossingRequired = [
  { ...sketchRules.requireCrossing, enabled: true },
  { ...sketchRules.crossingAngle, enabled: true },
  { ...sketchRules.protectFirstLeg, enabled: true },
  { ...sketchRules.protectSecondLeg, enabled: true },
  { ...sketchRules.protectLastLeg, enabled: true },
  { ...sketchRules.threeLegBends, enabled: false },
  { ...sketchRules.fourLegBends, enabled: false },
  { ...sketchRules.turnRun, enabled: false },
  { ...sketchRules.sameDirection, enabled: true },
  { ...sketchRules.clearance, enabled: true },
  { ...sketchRules.circleFit, enabled: false },
  { ...sketchRules.paperFit, enabled: false },
  { ...sketchRules.a3PaperFit, enabled: true },
];

const rejectionCriteriaCrossingNotRequired = [
  { ...sketchRules.crossingAngle, enabled: true },
  { ...sketchRules.protectFirstLeg, enabled: true },
  { ...sketchRules.protectSecondLeg, enabled: true },
  { ...sketchRules.protectLastLeg, enabled: true },
  { ...sketchRules.threeLegBends, enabled: true },
  { ...sketchRules.fourLegBends, enabled: true },
  { ...sketchRules.turnRun, enabled: true },
  { ...sketchRules.sameDirection, enabled: true },
  { ...sketchRules.clearance, enabled: true },
  { ...sketchRules.circleFit, enabled: false },
  { ...sketchRules.paperFit, enabled: false },
  { ...sketchRules.a3PaperFit, enabled: true },
];
const maxSketchAttempts = 10000;

function containsCrossing(points) {
  for (let i = 0; i + 3 < points.length; i++) {
    if (legHasCrossing(points, i, i + 2)) return true;
  }
  return false;
}

function legHasCrossing(points, legIndex, firstOtherLeg = 0) {
  if (legIndex < 0 || legIndex + 1 >= points.length) return false;
  const a = points[legIndex], b = points[legIndex + 1];
  for (let j = firstOtherLeg; j + 1 < points.length; j++) {
    if (Math.abs(j - legIndex) < 2) continue;
    if (segmentsCross(a, b, points[j], points[j + 1])) return true;
  }
  return false;
}

function segmentsCross(a, b, c, d) {
  const side = (start, end, point) => Math.sign(
    (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

function hasShallowCrossing(points) {
  for (let i = 0; i + 3 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    for (let j = i + 2; j + 1 < points.length; j++) {
      const c = points[j], d = points[j + 1];
      const otherX = d.x - c.x, otherY = d.y - c.y;
      const dot = dx * otherX + dy * otherY;
      const cross = dx * otherY - dy * otherX;
      // The smaller angle is below 45° when its sine is smaller than its cosine.
      if (Math.abs(cross) < Math.abs(dot) && segmentsCross(a, b, c, d)) return true;
    }
  }
  return false;
}

function hasWeakThreeLegSequence(bendingAngles) {
  const individualMinimum = 30 * Math.PI / 180;
  const netMinimum = 60 * Math.PI / 180;
  for (let i = 1; i < bendingAngles.length; i++) {
    const first = bendingAngles[i - 1];
    const second = bendingAngles[i];
    const bothLarge = Math.abs(first) > individualMinimum && Math.abs(second) > individualMinimum;
    if (!bothLarge && Math.abs(first + second) <= netMinimum) return true;
  }
  return false;
}

function hasWeakFourLegSequence(bendingAngles) {
  const minimum = 60 * Math.PI / 180;
  for (let i = 2; i < bendingAngles.length; i++) {
    if (Math.max(Math.abs(bendingAngles[i - 2]), Math.abs(bendingAngles[i - 1]),
      Math.abs(bendingAngles[i])) <= minimum) return true;
  }
  return false;
}

function hasFiveBendsInSameDirection(bendingAngles) {
  let previousSign = 0;
  let consecutive = 0;
  for (const angle of bendingAngles) {
    const sign = Math.sign(angle);
    if (sign === 0) consecutive = 0;
    else if (sign === previousSign) consecutive++;
    else consecutive = 1;
    if (consecutive >= 5) return true;
    previousSign = sign;
  }
  return false;
}

function fitsCircle(points, radius) {
  const tolerance = 1e-8;
  const radiusSquared = radius ** 2;
  const limitSquared = (radius + tolerance) ** 2;
  const coversPoints = (x, y) => points.every(point =>
    (point.x - x) ** 2 + (point.y - y) ** 2 <= limitSquared);

  if (coversPoints(points[0].x, points[0].y)) return true;
  // A feasible centre must lie within radius of every point. If the first
  // point itself is infeasible, the common region has a pairwise boundary intersection.
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const { x, y } = points[i];
      const dx = points[j].x - x;
      const dy = points[j].y - y;
      const distance = Math.hypot(dx, dy);
      if (distance > 2 * (radius + tolerance)) return false;
      if (distance === 0) continue;
      const offset = Math.sqrt(Math.max(0, radiusSquared - (distance / 2) ** 2));
      const midX = x + dx / 2;
      const midY = y + dy / 2;
      const offsetX = -dy / distance * offset;
      const offsetY = dx / distance * offset;
      if (coversPoints(midX + offsetX, midY + offsetY) || coversPoints(midX - offsetX, midY - offsetY)) {
        return true;
      }
    }
  }
  return false;
}

function fitsRectangle(points, width, height) {
  const tolerance = 1e-8;
  const diagonal = Math.hypot(width, height);
  const angles = [0];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[j].x - points[i].x;
      const dy = points[j].y - points[i].y;
      const distance = Math.hypot(dx, dy);
      if (distance > diagonal + tolerance) return false;
      const direction = Math.atan2(dy, dx);
      // Feasibility can change only when a pair's projection reaches a side length.
      // Projections use absolute distances, so these angles also cover their π shifts.
      if (distance >= width) {
        const offset = Math.acos(width / distance);
        angles.push(direction - offset, direction + offset);
      }
      if (distance >= height) {
        const offset = Math.acos(height / distance);
        angles.push(direction - Math.PI / 2 - offset, direction - Math.PI / 2 + offset);
      }
    }
  }

  return angles.some(angle => {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const { x, y } of points) {
      const rotatedX = x * cosine + y * sine;
      const rotatedY = -x * sine + y * cosine;
      minX = Math.min(minX, rotatedX);
      maxX = Math.max(maxX, rotatedX);
      minY = Math.min(minY, rotatedY);
      maxY = Math.max(maxY, rotatedY);
      if (maxX - minX > width + tolerance || maxY - minY > height + tolerance) return false;
    }
    return true;
  });
}

function violatesClearance(points, clearance) {
  const limitSquared = clearance ** 2;
  for (const [i, point] of points.entries()) {
    for (let j = i + 3; j < points.length; j++) {
      const other = points[j];
      if ((point.x - other.x) ** 2 + (point.y - other.y) ** 2 <= limitSquared) return true;
    }

    for (let j = 0; j + 1 < points.length; j++) {
      // Exempt segments incident to the point or either of its two neighbours on each side.
      if (j >= i - 3 && j <= i + 2) continue;
      const start = points[j];
      const end = points[j + 1];
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const offsetX = point.x - start.x;
      const offsetY = point.y - start.y;
      const segmentLengthSquared = dx ** 2 + dy ** 2;
      const projection = segmentLengthSquared ? (offsetX * dx + offsetY * dy) / segmentLengthSquared : 0;
      const fraction = Math.max(0, Math.min(1, projection));
      if ((offsetX - fraction * dx) ** 2 + (offsetY - fraction * dy) ** 2 <= limitSquared) return true;
    }
  }
  return false;
}

/** Return a seeded sketch in metres, with headings and bends in radians. */
export function get_course_sketch(seed) {
  if (!Number.isSafeInteger(seed)) throw new TypeError('The seed must be a safe integer.');
  if (!(0 <= minAbsBendingAng && minAbsBendingAng <= maxAbsBendingAng && maxAbsBendingAng <= Math.PI)) {
    throw new RangeError('Bending magnitude bounds must be ordered and lie between 0 and π.');
  }
  const retryRandom = randomStream(BigInt(seed) ^ 0xa0761d6478bd642fn);
  let attemptSeed = seed;
  while (true) {
    try {
      const sketch = tryCourseSketch(attemptSeed);
      if (sketch) {
        const headingRandom = randomStream(BigInt(seed) ^ 0x8ebc6af09c88c6e3n);
        const heading = (1 - 2 * headingRandom()) * Math.PI;
        return rotateSketch(sketch, heading);
      }
    } catch (error) {
      if (!(error instanceof LegLengthAttemptsExhaustedError)) throw error;
    }
    attemptSeed = retryRandom() * 2 ** 53;
  }
}

function rotateSketch(sketch, heading) {
  const cosine = Math.cos(heading), sine = Math.sin(heading);
  const points = sketch.points.map(({ x, y }) => ({
    x: x * cosine - y * sine,
    y: x * sine + y * cosine,
  }));
  const legDirections = sketch.legDirections.map(direction => {
    const rotated = direction + heading;
    if (rotated > Math.PI) return rotated - 2 * Math.PI;
    if (rotated <= -Math.PI) return rotated + 2 * Math.PI;
    return rotated;
  });
  return { ...sketch, points, legDirections };
}

function tryCourseSketch(seed) {
  const legLengths = get_leg_lengths(seed);
  const courseLength = legLengths.reduce((total, length) => total + length, 0);
  const probCross = Math.max(0, Math.min(1,
    (courseLength - crossingPossibleLength) / (crossingCertainLength - crossingPossibleLength)));
  const crossingRandom = randomStream(BigInt(seed) ^ 0x94d049bb133111ebn);
  const doTryCrossing = crossingRandom() < probCross;
  // Use a separate seeded stream for bends so the cut draws do not share their random values.
  const random = randomStream(BigInt(seed) ^ 0xd1b54a32d192ed03n);
  function trySketches(criteria, crossingRequired, usedFallback) {
    const activeCriteria = criteria.filter(criterion => criterion.enabled);
    const doesTendRight = crossingRequired && crossingRandom() < 0.5;
    const probPositiveBend = crossingRequired ? (doesTendRight ? 1 / 3 : 2 / 3) : 1 / 2;
    const middleBend = crossingRequired ? findMiddleBend(legLengths, courseLength) : -1;
    for (let attempt = 0; attempt < maxSketchAttempts; attempt++) {
      const sketch = {
        ...drawSketch(legLengths, random, probPositiveBend, middleBend, doesTendRight),
        courseLength, probCross, doTryCrossing, doesTendRight, usedFallback,
      };
      if (!activeCriteria.some(criterion => criterion.rejects(sketch))) return sketch;
    }
    return null;
  }

  if (doTryCrossing) {
    const crossingSketch = trySketches(rejectionCriteriaCrossingRequired, true, false);
    if (crossingSketch) return crossingSketch;
  }
  return trySketches(rejectionCriteriaCrossingNotRequired, false, doTryCrossing);
}

function findMiddleBend(legLengths, courseLength) {
  let distance = 0;
  let closestGap = Infinity;
  let closestBend = -1;
  for (let i = 0; i + 1 < legLengths.length; i++) {
    distance += legLengths[i];
    const gap = Math.abs(distance - courseLength / 2);
    if (gap < closestGap) {
      closestGap = gap;
      closestBend = i;
    }
  }
  return closestBend;
}

function drawSketch(legLengths, random, probPositiveBend, middleBend, doesTendRight) {
  const bendingAngles = [];
  const legDirections = [0];
  for (let i = 1; i < legLengths.length; i++) {
    const magnitudeDraw = random();
    const signDraw = random();
    let bend;
    if (i - 1 === middleBend) {
      const magnitude = (80 + 10 * magnitudeDraw) * Math.PI / 180;
      bend = doesTendRight ? -magnitude : magnitude;
    } else {
      const magnitude = minAbsBendingAng + (maxAbsBendingAng - minAbsBendingAng) * magnitudeDraw;
      bend = signDraw < probPositiveBend ? magnitude : -magnitude;
    }
    const angle = bend === -Math.PI ? Math.PI : bend;
    bendingAngles.push(angle);
    const direction = legDirections[i - 1] + angle;
    if (direction > Math.PI) legDirections.push(direction - 2 * Math.PI);
    else if (direction <= -Math.PI) legDirections.push(direction + 2 * Math.PI);
    else legDirections.push(direction);
  }

  const points = [{ x: 0, y: 0 }];
  for (const [index, length] of legLengths.entries()) {
    const { x, y } = points.at(-1);
    const direction = legDirections[index];
    points.push({ x: x + length * Math.cos(direction), y: y + length * Math.sin(direction) });
  }
  return { legLengths, bendingAngles, legDirections, points };
}
