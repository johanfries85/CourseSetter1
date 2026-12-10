export const legLengthParameters = Object.freeze({
  minCourseLength: 5000,
  maxCourseLength: 9000,
  typicalLegLength: 800,
  pertNbLegsFactor: 0.2,
  minLegLength: 200,
});

function randomStream(seed) {
  // SplitMix64
  let state = BigInt(seed);
  return () => {
    state = BigInt.asUintN(64, state + 0x9e3779b97f4a7c15n);
    let value = BigInt.asUintN(64, (state ^ (state >> 30n)) * 0xbf58476d1ce4e5b9n);
    value = BigInt.asUintN(64, (value ^ (value >> 27n)) * 0x94d049bb133111ebn);
    return Number((value ^ (value >> 31n)) >> 11n) / 2 ** 53;
  };
}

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

  const cuts = Array.from({ length: nbLegs - 1 }, () => extraLength * random());
  cuts.sort((a, b) => a - b);
  cuts.push(extraLength);
  return cuts.map((cut, index) => minLegLength + (cut - (cuts[index - 1] ?? 0)));
}
