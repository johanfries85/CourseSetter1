import { statSync } from 'node:fs';
import { isAbsolute, parse } from 'node:path';
import { randomStream } from './random_stream.mjs';

export function get_course(courseSeed, csvPath) {
  if (!Number.isSafeInteger(courseSeed)) throw new TypeError('The course seed must be a safe integer.');
  if (typeof csvPath !== 'string' || !isAbsolute(csvPath) ||
      (process.platform === 'win32' && parse(csvPath).root.length === 1)) {
    throw new TypeError('Provide the full path to the boulder CSV.');
  }
  const random = randomStream(courseSeed);
  const isPortraitOrientation = random() < 0.5;
  if (!statSync(csvPath).isFile()) throw new TypeError('The boulder CSV path must point to a file.');
  return { metaData: { isPortraitOrientation } };
}
