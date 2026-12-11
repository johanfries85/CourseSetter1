import { statSync } from 'node:fs';
import { isAbsolute, parse } from 'node:path';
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
  return { metaData: { isPortraitOrientation } };
}
