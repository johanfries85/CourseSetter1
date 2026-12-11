import { statSync } from 'node:fs';
import { isAbsolute, parse } from 'node:path';
import { get_course_sketch } from './get_course_sketch.mjs';
import { randomStream } from './random_stream.mjs';

const a3ShortSideMetres = 2970;
const a3LongSideMetres = 4200;
const paperMarginMetres = 400;

function rotateToFit(points, width, height, random) {
  const tolerance = 1e-8;
  const diagonal = Math.hypot(width, height);
  const boundaries = [0, Math.PI];
  const normalize = angle => ((angle % Math.PI) + Math.PI) % Math.PI;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[j].x - points[i].x;
      const dy = points[j].y - points[i].y;
      const distance = Math.hypot(dx, dy);
      if (distance > diagonal + tolerance) return null;
      const direction = Math.atan2(dy, dx);
      // The fit can change only where a pair's projection reaches a side length.
      if (distance > width) {
        const offset = Math.acos(width / distance);
        boundaries.push(normalize(-direction - offset), normalize(-direction + offset));
      }
      if (distance > height) {
        const offset = Math.acos(height / distance);
        const vertical = Math.PI / 2 - direction;
        boundaries.push(normalize(vertical - offset), normalize(vertical + offset));
      }
    }
  }
  boundaries.sort((a, b) => a - b);

  function rotate(angle) {
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    return points.map(({ x, y }) => ({ x: x * cosine - y * sine, y: x * sine + y * cosine }));
  }
  const intervals = [];
  let totalAngle = 0;
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1], end = boundaries[i];
    if (end === start) continue;
    const rotated = rotate((start + end) / 2);
    const xs = rotated.map(point => point.x), ys = rotated.map(point => point.y);
    if (Math.max(...xs) - Math.min(...xs) <= width + tolerance &&
        Math.max(...ys) - Math.min(...ys) <= height + tolerance) {
      intervals.push({ start, span: end - start });
      totalAngle += end - start;
    }
  }
  if (!intervals.length) return null;

  // Sample by interval length. Fit repeats after a half turn, so choose either half uniformly.
  let offset = random() * totalAngle;
  const halfTurn = random() < 0.5 ? 0 : Math.PI;
  for (const { start, span } of intervals) {
    if (offset < span) return rotate(start + offset + halfTurn);
    offset -= span;
  }
  const last = intervals.at(-1);
  return rotate(last.start + last.span + halfTurn);
}

export function get_course(seed, csvBoulderPositions) {
  if (!Number.isSafeInteger(seed)) throw new TypeError('The course seed must be a safe integer.');
  if (typeof csvBoulderPositions !== 'string' || !isAbsolute(csvBoulderPositions) ||
      (process.platform === 'win32' && parse(csvBoulderPositions).root.length === 1)) {
    throw new TypeError('Provide the full path to the boulder CSV.');
  }
  const random = randomStream(seed);
  const isPortraitOrientation = random() < 0.5;
  if (!statSync(csvBoulderPositions).isFile()) throw new TypeError('The boulder CSV path must point to a file.');
  const originalCourseSketch = get_course_sketch(seed);
  const { points } = originalCourseSketch;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const originalCourseSketchPoints = points.map(({ x, y }) => ({ x: x - meanX, y: y - meanY }));
  const width = (isPortraitOrientation ? a3ShortSideMetres : a3LongSideMetres) - 2 * paperMarginMetres;
  const height = (isPortraitOrientation ? a3LongSideMetres : a3ShortSideMetres) - 2 * paperMarginMetres;
  const rotatedCourseSketchPoints = rotateToFit(originalCourseSketchPoints, width, height, random);
  let translatedCourseSketchPoints = null;
  if (rotatedCourseSketchPoints) {
    const xs = rotatedCourseSketchPoints.map(point => point.x);
    const ys = rotatedCourseSketchPoints.map(point => point.y);
    // Centring the bounding box divides the spare space equally on each axis.
    const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
    const centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
    translatedCourseSketchPoints = rotatedCourseSketchPoints.map(({ x, y }) => ({
      x: x - centerX, y: y - centerY,
    }));
  }
  return {
    metaData: {
      isPortraitOrientation, originalCourseSketchPoints, rotatedCourseSketchPoints, translatedCourseSketchPoints,
    },
    courseSketch: originalCourseSketch,
  };
}
