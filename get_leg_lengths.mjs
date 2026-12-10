export const legLengthParameters = Object.freeze({
  minCourseLengthMeters: 5000,
  maxCourseLengthMeters: 9000,
  minNbControls: 6,
  maxNbControls: 8,
  minLegLength: 200,
  minLengthOfLongestLegMeters: 1300,
  maxLengthOfLongestLegMeters: 2400,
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
    minCourseLengthMeters, maxCourseLengthMeters, minNbControls, maxNbControls,
    minLegLength, minLengthOfLongestLegMeters, maxLengthOfLongestLegMeters,
  } = legLengthParameters;
  const random = randomStream(seed);
  const courseLengthMeters = minCourseLengthMeters + (maxCourseLengthMeters - minCourseLengthMeters) * random();
  const nbControls = minNbControls + Math.floor(random() * (maxNbControls - minNbControls + 1));
  const nbLegs = nbControls - 1;
  const extraLength = courseLengthMeters - nbLegs * minLegLength;
  if (extraLength < 0 || courseLengthMeters > nbLegs * maxLengthOfLongestLegMeters ||
      minLegLength + extraLength < minLengthOfLongestLegMeters ||
      minLengthOfLongestLegMeters > maxLengthOfLongestLegMeters) {
    throw new RangeError('The drawn total and control count cannot meet the leg-length limits.');
  }

  // Redraw the cuts while holding the total and the number of legs fixed.
  for (let attempt = 0; attempt < 10000; attempt++) {
    const cuts = Array.from({ length: nbLegs - 1 }, () => extraLength * random());
    cuts.sort((a, b) => a - b);
    cuts.push(extraLength);
    const legLengths = cuts.map((cut, index) => minLegLength + (cut - (cuts[index - 1] ?? 0)));
    const longest = Math.max(...legLengths);
    if (longest >= minLengthOfLongestLegMeters && longest <= maxLengthOfLongestLegMeters) return legLengths;
  }
  throw new RangeError('No valid set of leg lengths was found within 10,000 attempts.');
}
