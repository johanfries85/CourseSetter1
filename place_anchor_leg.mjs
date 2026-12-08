import { courseParameters } from './course_parameters.mjs';

function nearestBoulder(position, boulders, qualifies = () => true) {
  let nearest = null;
  let nearestDistance = Infinity;
  for (const boulder of boulders) {
    if (!qualifies(boulder)) continue;
    const distance = Math.hypot(boulder.x - position.x, boulder.y - position.y);
    if (distance < nearestDistance) {
      nearest = boulder;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export function placeAnchorLeg([a, b], boulders) {
  const first = nearestBoulder(a, boulders);
  if (!first) return { first, second: null };

  const { minLengthMetres, maxLengthMetres } = courseParameters.anchorLeg;
  const second = nearestBoulder(b, boulders, candidate => {
    const length = Math.hypot(candidate.x - first.x, candidate.y - first.y);
    return length >= minLengthMetres && length <= maxLengthMetres;
  });
  return { first, second };
}
