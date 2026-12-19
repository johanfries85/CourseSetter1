import { createRequire } from 'node:module'

// Lazy loading lets the analysis tools rebuild a missing parameter file.
const load = createRequire(import.meta.url)
export const defaultCourseLayoutMargin = 400 // ground metres

// Keep the digit count and final glyph of the Boulder Forest title.
export function representativeSeed(seed) {
  if (!Number.isInteger(seed) || seed<1 || seed>9999) throw RangeError('Expected a seed from 1 to 9999')
  return seed<10 ? seed : 10**(String(seed).length-1)+seed%10
}

export function parametersForTitle(title) {
  if (typeof title !== 'string' || !title.startsWith('Boulder Forest '))
    throw new TypeError('Expected a title starting with "Boulder Forest "')
  const number = title.slice('Boulder Forest '.length)
  if (!/^[1-9][0-9]{0,3}$/.test(number))
    throw new RangeError('Expected a Boulder Forest number from 1 to 9999 without leading zeros')
  const data = load('./layout_configuration_parameters.json')
  const group = data.groups[representativeSeed(Number(number))]
  return {...group,minHeight:data.minTitleWidth/group.aspect,maxHeight:data.maxTitleWidth/group.aspect}
}

export function evaluateParameter(h,{a1,b1,HLim,a2,b2}) {
  return h<HLim ? a1*h+b1 : a2*h+b2
}

export function fittedRemovalArea(fits,h) {
  const w = evaluateParameter(h,fits.W), d = evaluateParameter(h,fits.D)
  const a = evaluateParameter(h,fits.A), b = evaluateParameter(h,fits.B)
  return {polygon:[[0,0],[w,0],[w,d-b],[w-a,d],[0,d]],radius:evaluateParameter(h,fits.R)}
}

function squaredDistance(x,y,dx,dy) {
  const length2 = dx*dx+dy*dy
  const t = length2 ? Math.min(1,Math.max(0,(x*dx+y*dy)/length2)) : 0
  return (x-t*dx)**2+(y-t*dy)**2
}

// Clip each leg against the interior of a convex polygon. A negative result
// distinguishes penetration from permitted boundary contact at zero margin.
export function polygonClearance(points,polygon) {
  let best = Infinity
  for (let j=0;j<Math.max(1,points.length-1);j++) {
    const [x,y] = points[j], [u,v] = points[j+1] ?? points[j]
    let enter = 0, exit = 1
    for (let i=0;i<polygon.length;i++) {
      const [a,b] = polygon[i], [c,d] = polygon[(i+1)%polygon.length]
      const dx = c-a, dy = d-b
      if (!dx && !dy) continue
      const start = dx*(y-b)-dy*(x-a)
      const end = dx*(v-b)-dy*(u-a)
      if (start<=0 && end<=0) exit = -1
      else if (start<=0) enter = Math.max(enter,start/(start-end))
      else if (end<=0) exit = Math.min(exit,start/(start-end))
      // For disjoint segments at least one closest point is an endpoint.
      best = Math.min(best,squaredDistance(x-a,y-b,dx,dy),
        squaredDistance(u-a,v-b,dx,dy),squaredDistance(a-x,b-y,u-x,v-y))
    }
    if (enter < exit) return -1
  }
  return Math.sqrt(best)
}

function evaluateCorner(points,margin,fits,low,high,w,d) {
  // W and D are maxima of increasing affine component edges. Enforce both
  // supporting lines so rounding the fitted breakpoint cannot clip artwork.
  for (const [fit,limit] of [[fits.W,w],[fits.D,d]]) {
    high = Math.min(high,(limit-fit.b1)/fit.a1)
    if (fit.a2>0) high = Math.min(high,(limit-fit.b2)/fit.a2)
  }
  if (high<low-1e-9) return null
  high = Math.max(low,high)

  const distance = h => {
    const {polygon,radius} = fittedRemovalArea(fits,h)
    return polygonClearance(points,polygon)-radius
  }
  const maximumHeightGap = distance(high)
  if (maximumHeightGap>=margin-1e-9)
    return {goodnessNumber:high,minimumDistance:Math.max(margin,maximumHeightGap)}
  // Sample both sides of every jump so refinement stays on one branch.
  const steps = Math.max(1,Math.ceil((high-low)/0.02))
  const heights = Array.from({length:steps+1},(_,i)=>i===steps ? low : high-(high-low)*i/steps)
  for (const {HLim} of Object.values(fits)) {
    if (HLim>low && HLim<=high) heights.push(HLim,Math.max(low,HLim-1e-10))
  }
  heights.sort((a,b)=>b-a)
  let previous = high, best = 0
  for (let h of heights) {
    let gap = distance(h)
    if (gap>=margin-1e-9) {
      while (previous-h>1e-8) {
        const mid = (previous+h)/2
        const candidate = distance(mid)
        if (candidate>=margin) {
          h = mid
          gap = candidate
        } else previous = mid
      }
      return {goodnessNumber:h,minimumDistance:Math.max(margin,gap)}
    }
    best = Math.max(best,gap)
    previous = h
  }
  return {goodnessNumber:null,minimumDistance:best}
}

/**
 * Evaluate all 12 Setup 2 configurations without breaking ties.
 * Coordinates are [east,north] in metres from the A3 centre at 1:10,000.
 * goodnessNumber is the maximum feasible printed title height H in ground
 * metres (title width 1000..1250 m), directly usable by the layout designer.
 * Exact margin contact is allowed. At zero margin, interiors may not overlap.
 * minimumDistance measures clearance to the boulder removal area at H, in metres.
 * For infeasible results report the best sampled clearance instead,
 * or null when no permitted title height fits the frame.
 */
export function evaluate_layout_configurations(pointSequence,courseLayoutMargin=defaultCourseLayoutMargin,title,isLandscape,frameMargin=42) {
  if (!Array.isArray(pointSequence) || !pointSequence.length ||
      pointSequence.some(p=>!Array.isArray(p) || p.length!==2 || !p.every(Number.isFinite)))
    throw new TypeError('Expected a nonempty sequence of finite [x,y] pairs')
  if (!Number.isFinite(courseLayoutMargin) || courseLayoutMargin < 0) throw new RangeError('Invalid courseLayoutMargin')
  if (typeof isLandscape !== 'boolean') throw new TypeError('Expected boolean isLandscape')
  if (!Number.isFinite(frameMargin) || frameMargin < 25 || frameMargin >= 1485)
    throw new RangeError('frameMargin must fit the 25 m frame and leave space inside G3')
  const {configurations,minHeight,maxHeight} = parametersForTitle(title)
  const w = (isLandscape ? 4200 : 2970)-2*frameMargin
  const d = (isLandscape ? 2970 : 4200)-2*frameMargin
  return ['TL','TR','BR','BL'].flatMap(corner=>{
    const points = pointSequence.map(([x,y])=>[
      w/2+(corner[1]==='L' ? x : -x), d/2+(corner[0]==='T' ? -y : y)
    ])
    return ['H','I','V'].map(mode=>{
      const result = evaluateCorner(points,courseLayoutMargin,configurations[corner+'-'+mode],minHeight,maxHeight,w,d)
      const {goodnessNumber,minimumDistance} = result ?? {goodnessNumber:null,minimumDistance:null}
      const feasible = goodnessNumber !== null
      return {configuration:corner+'-'+mode,feasible,goodnessNumber,minimumDistance}
    })
  })
}
