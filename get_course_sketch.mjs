import { get_leg_lengths } from './get_leg_lengths.mjs';
import { randomStream } from './random_stream.mjs';

// Bending magnitudes in radians.
const minAbsBendingAng = 15*Math.PI/180;
const maxAbsBendingAng = 85*Math.PI/180;

/** Return a seeded sketch in metres, with headings and bends in radians. */
export function get_course_sketch(seed) {
  const legLengths = get_leg_lengths(seed);
  if (!(0 <= minAbsBendingAng && minAbsBendingAng <= maxAbsBendingAng && maxAbsBendingAng <= Math.PI)) {
    throw new RangeError('Bending magnitude bounds must be ordered and lie between 0 and π.');
  }
  // Use a separate seeded stream for bends so the cut draws do not share their random values.
  const random = randomStream(BigInt(seed) ^ 0xd1b54a32d192ed03n);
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
