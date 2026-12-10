import { get_leg_lengths } from './get_leg_lengths.mjs';
import { randomStream } from './random_stream.mjs';

// Bending magnitudes in radians.
const minAbsBendingAng = 15*Math.PI/180;
const maxAbsBendingAng = 85*Math.PI/180;

// Each rule has a name, an enabled flag, and a rejects(sketch) predicate.
const rejectionCriteria = [
  {
    name: 'Every three-leg sequence has two bends over 30° or a net bend over 60°',
    enabled: true,
    rejects: ({ bendingAngles }) => {
      const individualMinimum = 30 * Math.PI / 180;
      const netMinimum = 60 * Math.PI / 180;
      for (let i = 1; i < bendingAngles.length; i++) {
        const first = bendingAngles[i - 1];
        const second = bendingAngles[i];
        const bothLarge = Math.abs(first) > individualMinimum && Math.abs(second) > individualMinimum;
        if (!bothLarge && Math.abs(first + second) <= netMinimum) return true;
      }
      return false;
    },
  },
  {
    name: 'Every four-leg sequence has a bend over 60°',
    enabled: true,
    rejects: ({ bendingAngles }) => {
      const minimum = 60 * Math.PI / 180;
      for (let i = 2; i < bendingAngles.length; i++) {
        if (Math.max(Math.abs(bendingAngles[i - 2]), Math.abs(bendingAngles[i - 1]),
          Math.abs(bendingAngles[i])) <= minimum) return true;
      }
      return false;
    },
  },
  {
    name: 'Course points clear non-neighbouring points and segments by more than 300 m',
    enabled: true,
    rejects: ({ points }) => violatesClearance(points, 300),
  },
];
const maxSketchAttempts = 10000;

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
  const legLengths = get_leg_lengths(seed);
  if (!(0 <= minAbsBendingAng && minAbsBendingAng <= maxAbsBendingAng && maxAbsBendingAng <= Math.PI)) {
    throw new RangeError('Bending magnitude bounds must be ordered and lie between 0 and π.');
  }
  // Use a separate seeded stream for bends so the cut draws do not share their random values.
  const random = randomStream(BigInt(seed) ^ 0xd1b54a32d192ed03n);
  const activeCriteria = rejectionCriteria.filter(criterion => criterion.enabled);
  for (let attempt = 0; attempt < maxSketchAttempts; attempt++) {
    const sketch = drawSketch(legLengths, random);
    if (!activeCriteria.some(criterion => criterion.rejects(sketch))) return sketch;
  }
  const ruleNames = activeCriteria.map(criterion => criterion.name).join(', ');
  throw new RangeError(`No valid course sketch after ${maxSketchAttempts} attempts. Active criteria: ${ruleNames}.`);
}

function drawSketch(legLengths, random) {
  const bendingAngles = [];
  const legDirections = [0];
  for (let i = 1; i < legLengths.length; i++) {
    const magnitude = minAbsBendingAng + (maxAbsBendingAng - minAbsBendingAng) * random();
    const bend = random() < 0.5 ? magnitude : -magnitude;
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
