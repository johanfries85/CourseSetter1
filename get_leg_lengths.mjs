export const legLengthParameters = Object.freeze({
  minCourseLength: 5000,
  maxCourseLength: 9000,
  minNbControls: 6,
  maxNbControls: 8,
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
    minCourseLength: minCourseLength, maxCourseLength: maxCourseLength, minNbControls: minNbControls, maxNbControls: maxNbControls,
    minLegLength: minLegLength,
  } = legLengthParameters;
  const random = randomStream(seed);
  const courseLength = minCourseLength + (maxCourseLength - minCourseLength) * random();
  const nbControls = minNbControls + Math.floor(random() * (maxNbControls - minNbControls + 1));
  const nbLegs = nbControls - 1;
  const extraLength = courseLength - nbLegs * minLegLength;
  if (extraLength < 0) {
    throw new RangeError('The drawn total cannot fit the minimum length of every leg.');
  }

  const cuts = Array.from({ length: nbLegs - 1 }, () => extraLength * random());
  cuts.sort((a, b) => a - b);
  cuts.push(extraLength);
  return cuts.map((cut, index) => minLegLength + (cut - (cuts[index - 1] ?? 0)));
}
