import { evaluate_layout_configurations, fittedRemovalArea, parametersForTitle, polygonClearance } from './evaluate_layout_configurations.mjs';

const corners = [
  { name: 'TL', sx: 1, sy: -1 },
  { name: 'TR', sx: -1, sy: -1 },
  { name: 'BL', sx: 1, sy: 1 },
  { name: 'BR', sx: -1, sy: 1 },
];
const dispositions = ['I', 'V', 'H'];
const clearanceTolerance = 1e-6;

// Feasibility increases with either coordinate measured away from the layout
// corner. Moving toward the centre can therefore be restricted to the first
// quadrant of translations in these local coordinates.
function closestTranslation(maxX, maxY, isFeasible) {
  if (isFeasible(0, 0)) return { x: 0, y: 0 };

  function firstFeasible(maximum, test) {
    if (test(0)) return 0;
    let low = 0, high = maximum;
    while (high - low > clearanceTolerance) {
      const middle = (low + high) / 2;
      if (test(middle)) high = middle;
      else low = middle;
    }
    return high;
  }

  const firstX = firstFeasible(maxX, x => isFeasible(x, maxY));
  const pointAt = x => ({ x, y: firstFeasible(maxY, y => isFeasible(x, y)) });
  const left = pointAt(firstX), right = pointAt(maxX);
  let best = left;
  let bestDistance = Math.hypot(left.x, left.y);

  function consider(point) {
    const distance = Math.hypot(point.x, point.y);
    if (distance < bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }

  consider(right);
  // The smallest feasible y is nonincreasing with x. The lower-left corner
  // of each interval's bounding rectangle bounds its distance to the centre.
  function search(a, b) {
    const lowerY = Math.max(0, b.y - clearanceTolerance);
    if (b.x - a.x <= clearanceTolerance ||
        Math.hypot(a.x, lowerY) >= bestDistance - clearanceTolerance) return;
    const middle = pointAt((a.x + b.x) / 2);
    consider(middle);
    search(a, middle);
    search(middle, b);
  }
  search(left, right);
  return best;
}

/** Optimize a sketch whose bounding box is centred on the A3 paper. */
export function optimize_course_placement(points, title, isLandscape, courseLayoutMargin, frameMargin) {
  const halfWidth = (isLandscape ? 4200 : 2970) / 2 - frameMargin;
  const halfHeight = (isLandscape ? 2970 : 4200) / 2 - frameMargin;
  const freeX = halfWidth - Math.max(...points.map(p => Math.abs(p.x)));
  const freeY = halfHeight - Math.max(...points.map(p => Math.abs(p.y)));
  const maximumFrameClearance = Math.min(freeX, freeY);
  if (maximumFrameClearance < courseLayoutMargin - clearanceTolerance) return null;

  const { configurations } = parametersForTitle(title);
  const candidates = [];
  for (const { name, sx, sy } of corners) {
    // At any prescribed frame clearance, the translation farthest from this
    // corner maximizes the distance to its coordinatewise downward-closed
    // polygon. Every point of every translated leg stays inside the frame.
    const translationAt = clearance => ({
      x: sx * Math.max(0, freeX - clearance),
      y: sy * Math.max(0, freeY - clearance),
    });
    const furthest = translationAt(courseLayoutMargin);
    const results = evaluate_layout_configurations(points.map(p => [p.x + furthest.x, p.y + furthest.y]),
      courseLayoutMargin, title, isLandscape, frameMargin);

    for (const disposition of dispositions) {
      const configuration = `${name}-${disposition}`;
      const result = results.find(r => r.configuration === configuration);
      if (!result.feasible) continue;

      // Fix the best title height. Increasing the required frame clearance
      // shrinks the translation domain, so its best layout clearance decreases.
      const { polygon, radius } = fittedRemovalArea(configurations[configuration], result.goodnessNumber);
      const localPoints = points.map(p => [halfWidth + sx * p.x, halfHeight + sy * p.y]);
      const layoutClearance = (x, y) =>
        polygonClearance(localPoints.map(([px, py]) => [px + x, py + y]), polygon) - radius;
      const layoutClearanceAt = clearance => {
        const shift = translationAt(clearance);
        return layoutClearance(sx * shift.x, sy * shift.y);
      };
      let low = Math.min(courseLayoutMargin, maximumFrameClearance);
      let high = maximumFrameClearance;
      if (layoutClearanceAt(high) >= high) {
        low = high;
      } else {
        while (high - low > clearanceTolerance) {
          const middle = (low + high) / 2;
          if (layoutClearanceAt(middle) >= middle) low = middle;
          else high = middle;
        }
      }
      // Among translations attaining the optimized clearance, keep the sketch
      // as close to the map centre as possible.
      const furthestAtOptimum = translationAt(low);
      const targetClearance = Math.min(low, layoutClearanceAt(low));
      const centred = closestTranslation(Math.abs(furthestAtOptimum.x), Math.abs(furthestAtOptimum.y),
        (x, y) => layoutClearance(x, y) >= targetClearance);
      const translation = { x: sx * centred.x, y: sy * centred.y };
      const minimumDistance = layoutClearance(centred.x, centred.y);
      const frameClearance = Math.min(freeX - Math.abs(translation.x), freeY - Math.abs(translation.y));
      candidates.push({ ...result, minimumDistance, frameClearance,
        clearance: Math.min(minimumDistance, frameClearance), translation });
    }
  }
  // Clearance decides between configurations. Use goodness and the established
  // disposition and corner priorities to break numerical ties.
  candidates.sort((a, b) => {
    if (Math.abs(b.clearance - a.clearance) > clearanceTolerance) return b.clearance - a.clearance;
    return b.goodnessNumber - a.goodnessNumber ||
      dispositions.indexOf(a.configuration[3]) - dispositions.indexOf(b.configuration[3]) ||
      corners.findIndex(c => c.name === a.configuration.slice(0, 2)) -
      corners.findIndex(c => c.name === b.configuration.slice(0, 2));
  });
  const preferred = candidates[0];
  if (!preferred) return null;

  const { sx, sy } = corners.find(c => preferred.configuration.startsWith(c.name));
  const { polygon, radius } = fittedRemovalArea(configurations[preferred.configuration], preferred.goodnessNumber);
  const mapPolygon = polygon.map(([x, y]) => [sx * (x - halfWidth), sy * (y - halfHeight)]);
  if (sx * sy < 0) mapPolygon.reverse(); // polygonClearance expects counterclockwise vertices.
  return { preferred, candidates, layoutRemovalArea: { polygon: mapPolygon, radius } };
}
