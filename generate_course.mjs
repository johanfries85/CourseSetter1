import { courseParameters } from './course_parameters.mjs';

export function generateCourse(seed) {
  // Mulberry32. Keep the stream local so every generation starts from the seed.
  let state = seed >>> 0;
  function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  const { minLengthMetres, maxLengthMetres } = courseParameters.anchorLeg;
  const anchorLegLength = minLengthMetres + random() * (maxLengthMetres - minLengthMetres);
  const anchorLegAngle = random() * 2 * Math.PI;
  const halfLength = anchorLegLength / 2;
  const x = halfLength * Math.cos(anchorLegAngle);
  const y = halfLength * Math.sin(anchorLegAngle);
  const anchorLegPreliminaryPositions = [
    { label: 'A', x, y },
    { label: 'B', x: -x, y: -y },
  ];
  const { minNbControls, maxNbControls, minNbControlsBefAnchor, minNbControlsAftAnchor } = courseParameters;
  const nbControls = minNbControls + Math.floor(random() * (maxNbControls - minNbControls + 1));
  const maxNbControlsBefAnchor = nbControls - 2 - minNbControlsAftAnchor;
  if (maxNbControlsBefAnchor < minNbControlsBefAnchor) {
    throw new RangeError('The drawn control count cannot fit the anchor controls and both minimums.');
  }
  const nbControlsBefAnchor = minNbControlsBefAnchor +
    Math.floor(random() * (maxNbControlsBefAnchor - minNbControlsBefAnchor + 1));
  return { anchorLegLength, anchorLegAngle, anchorLegPreliminaryPositions, nbControls, nbControlsBefAnchor };
}
