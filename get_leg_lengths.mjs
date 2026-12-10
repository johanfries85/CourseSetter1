import { randomStream } from './random_stream.mjs';

export const legLengthParameters = Object.freeze({
  minCourseLength: 5000,
  maxCourseLength: 9000,
  typicalLegLength: 800,
  pertNbLegsFactor: 0.2,
  minLegLength: 200,
});

const rejectionCriteria = [
  {
    name: 'First leg is at least 500 m',
    enabled: true,
    rejects: ({ legLengths: [first] }) => first < 500,
  },
  {
    name: 'First two legs total 1000–1500 m',
    enabled: true,
    rejects: ({ legLengths: [first, second] }) => {
      if (second === undefined) return true;
      const total = first + second;
      return total < 1000 || total > 1500;
    },
  },
  {
    name: 'Each of the first four legs is at most 1300 m',
    enabled: true,
    rejects: ({ legLengths }) => legLengths.slice(0, 4).some(length => length > 1300),
  },
  {
    name: 'Last leg is at most 400 m',
    enabled: true,
    rejects: ({ legLengths }) => legLengths.at(-1) > 400,
  },
  {
    name: 'No leg exceeds one-third of the course length',
    enabled: true,
    rejects: ({ legLengths, courseLength }) => legLengths.some(length => length > courseLength / 3),
  },
  {
    name: 'Longest leg is at most 2400 m',
    enabled: true,
    rejects: ({ legLengths }) => Math.max(...legLengths) > 2400,
  },
  {
    name: 'Every four consecutive legs have a longest leg at least twice as long as the shortest',
    enabled: false,
    rejects: ({ legLengths }) => {
      for (let start = 0; start + 4 <= legLengths.length; start++) {
        const window = legLengths.slice(start, start + 4);
        if (Math.max(...window) < 2 * Math.min(...window)) return true;
      }
      return false;
    },
  },
  {
    name: 'Longest leg is at least 1300 m',
    enabled: false,
    rejects: ({ legLengths }) => Math.max(...legLengths) < 1300,
  },
];

const maxCutAttempts = 10000;

export class LegLengthAttemptsExhaustedError extends RangeError {}

/** Return the seeded control-to-control leg lengths in running order, in metres. */
export function get_leg_lengths(seed) {
  if (!Number.isSafeInteger(seed)) throw new TypeError('The seed must be a safe integer.');
  const {
    minCourseLength, maxCourseLength, typicalLegLength, pertNbLegsFactor, minLegLength,
  } = legLengthParameters;
  const random = randomStream(seed);
  const courseLength = minCourseLength + (maxCourseLength - minCourseLength) * random();
  const approxNbLegs = courseLength / typicalLegLength;
  const pertNbLegs = pertNbLegsFactor * (2 * random() - 1);
  const unconstrNbLegs = Math.round(approxNbLegs + pertNbLegs);
  const nbLegs = Math.max(1, unconstrNbLegs);
  const extraLength = courseLength - nbLegs * minLegLength;
  if (extraLength < 0) {
    throw new RangeError('The drawn total cannot fit the minimum length of every leg.');
  }

  const activeCriteria = rejectionCriteria.filter(criterion => criterion.enabled);
  for (let attempt = 0; attempt < maxCutAttempts; attempt++) {
    const cuts = Array.from({ length: nbLegs - 1 }, () => extraLength * random());
    cuts.sort((a, b) => a - b);
    cuts.push(extraLength);
    const legLengths = cuts.map((cut, index) => minLegLength + (cut - (cuts[index - 1] ?? 0)));
    const candidate = { legLengths, courseLength, nbLegs };
    if (!activeCriteria.some(criterion => criterion.rejects(candidate))) return legLengths;
  }
  const ruleNames = activeCriteria.map(criterion => criterion.name).join(', ');
  throw new LegLengthAttemptsExhaustedError(
    `No valid leg lengths after ${maxCutAttempts} attempts. Active criteria: ${ruleNames}.`);
}
