import { statSync } from 'node:fs';
import { isAbsolute, parse } from 'node:path';
import { get_course_sketch } from './get_course_sketch.mjs';
import { randomStream } from './random_stream.mjs';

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
  const courseSketchPoints = points.map(({ x, y }) => ({ x: x - meanX, y: y - meanY }));
  return { metaData: { isPortraitOrientation, courseSketchPoints }, courseSketch: originalCourseSketch };
}
