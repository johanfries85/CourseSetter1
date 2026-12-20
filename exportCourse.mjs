import { copyFileSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, parse } from 'node:path';
import { get_course } from './get_course.mjs';

/** Generate a course and export its snapped points and generation metadata. */
export function exportCourse(seed, boulderPositionsCsvPath, mapMetadataPath, coursePointsCsvPath, courseMetaDataPath,
  courseLayoutMargin, frameMargin) {
  const paths = [boulderPositionsCsvPath, mapMetadataPath, coursePointsCsvPath, courseMetaDataPath];
  for (const path of paths) {
    if (typeof path !== 'string' || !isAbsolute(path) ||
        (process.platform === 'win32' && parse(path).root.length === 1)) {
      throw new TypeError('Provide full paths for both map inputs and both course outputs.');
    }
  }

  const destinations = [coursePointsCsvPath, courseMetaDataPath].map(path => {
    const destination = join(realpathSync(dirname(path)), basename(path));
    const existing = statSync(destination, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw new TypeError(`Course output must be a file: ${destination}`);
    return existing ? realpathSync(destination) : destination;
  });
  const pathKey = path => process.platform === 'win32' ? path.toLowerCase() : path;
  const inputs = paths.slice(0, 2).map(path => realpathSync(path));
  if (new Set([...inputs, ...destinations].map(pathKey)).size !== paths.length) {
    throw new TypeError('The map inputs and course outputs must use distinct paths.');
  }

  const { map_id: mapId, generation } = JSON.parse(readFileSync(mapMetadataPath, 'utf8'));
  if (typeof mapId !== 'string' || !mapId.trim()) {
    throw new TypeError('The map metadata must contain a non-empty map_id.');
  }
  const { coursePoints, metaData } = get_course(seed, boulderPositionsCsvPath, generation?.seed ?? 1,
    courseLayoutMargin, frameMargin);
  const courseMetaData = { format_version: 1, map_id: mapId, course_seed: seed, ...metaData };
  const csv = ['x,y', ...coursePoints.map(({ x, y }) => `${x},${y}`), ''].join('\n');
  writeCourseFiles(destinations, [csv, JSON.stringify(courseMetaData, null, 2) + '\n']);
  return { coursePoints, metaData: courseMetaData };
}

function writeCourseFiles(destinations, contents) {
  const staged = [];
  let keepBackup = false;
  try {
    for (const [index, destination] of destinations.entries()) {
      const directory = mkdtempSync(join(dirname(destination), '.course-export-'));
      const file = join(directory, 'output');
      staged.push({ directory, file });
      writeFileSync(file, contents[index], 'utf8');
    }

    const [csv, metadata] = staged;
    if (statSync(destinations[0], { throwIfNoEntry: false })) {
      csv.backup = join(csv.directory, 'previous');
      copyFileSync(destinations[0], csv.backup);
    }
    renameSync(csv.file, destinations[0]);
    try {
      renameSync(metadata.file, destinations[1]);
    } catch (error) {
      try {
        if (csv.backup) renameSync(csv.backup, destinations[0]);
        else rmSync(destinations[0], { force: true });
      } catch (rollbackError) {
        keepBackup = Boolean(csv.backup);
        const recovery = keepBackup ? ` Previous CSV: ${csv.backup}` : '';
        throw new AggregateError([error, rollbackError], 'Course metadata write and CSV rollback failed.' + recovery);
      }
      throw error;
    }
  } finally {
    for (const { directory, file, backup } of staged) {
      rmSync(file, { force: true });
      if (backup && keepBackup) continue;
      if (backup) rmSync(backup, { force: true });
      rmdirSync(directory);
    }
  }
}
