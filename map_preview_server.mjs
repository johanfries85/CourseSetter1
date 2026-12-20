import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateCourse } from './generate_course.mjs';
import { get_course } from './get_course.mjs';
import { exportCourse } from './exportCourse.mjs';

const generator = process.argv[2]
  ? pathToFileURL(join(resolve(process.argv[2]), 'map_generation', 'exportMap.js'))
  : new URL('../../map_generators/BoulderForestGenerator1/map_generation/exportMap.js', import.meta.url);
const { exportMap } = await import(generator.href).catch(error => {
  throw new Error('Could not load BoulderForestGenerator1. Pass its checkout path as the first argument.', { cause: error });
});
const csvPath = fileURLToPath(new URL('./tmp_files/boulders.csv', import.meta.url));
const metadataPath = fileURLToPath(new URL('./tmp_files/boulders_metadata.json', import.meta.url));
const coursePointsCsvPath = join(dirname(csvPath), 'course_points.csv');
const courseMetaDataPath = join(dirname(csvPath), 'course_metadata.json');
const courseLayoutMargin = 420;
const frameMargin = 42;
const previewPages = new Set([
  '/map_preview.html', '/test_get_leg_lengths.html', '/test_get_course_sketch.html', '/test_get_course.html',
  '/test_exportCourse.html',
]);
const previewModules = new Set([
  '/place_anchor_leg.mjs', '/course_parameters.mjs', '/get_leg_lengths.mjs',
  '/get_course_sketch.mjs', '/random_stream.mjs', '/course_testing_engine.mjs',
]);

function send(response, status, type, body) {
  response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(body);
}

function sendSavedMap(response) {
  const csv = readFileSync(csvPath, 'utf8');
  const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
  send(response, 200, 'application/json', JSON.stringify({ csv, metadata }));
}

createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  const asset = url.pathname === '/' ? '/map_preview.html' : url.pathname;
  const isHtml = previewPages.has(asset);
  if (request.method === 'GET' && url.pathname === '/saved-map') {
    try {
      sendSavedMap(response);
    } catch (error) {
      if (error.code === 'ENOENT') {
        send(response, 404, 'text/plain', 'No saved map. Generate one in the map preview first.');
      } else {
        send(response, 500, 'text/plain', error.message);
      }
    }
    return;
  }
  if (request.method === 'GET' && (isHtml || previewModules.has(url.pathname))) {
    try {
      const path = new URL('.' + asset, import.meta.url);
      send(response, 200, isHtml ? 'text/html' : 'text/javascript', readFileSync(path));
    } catch (error) {
      send(response, 500, 'text/plain', error.message);
    }
    return;
  }
  if (request.method !== 'POST' || !['/generate', '/generate-course', '/get-course', '/export-course'].includes(url.pathname)) {
    send(response, 404, 'text/plain', 'Not found');
    return;
  }

  const seed = Number(url.searchParams.get('seed'));
  if (!Number.isInteger(seed) || seed < 1 || seed > 4294967295) {
    send(response, 400, 'text/plain', 'Seed must be an integer from 1 to 4294967295.');
    return;
  }

  try {
    if (url.pathname === '/export-course') {
      exportCourse(seed, csvPath, metadataPath, coursePointsCsvPath, courseMetaDataPath, courseLayoutMargin, frameMargin);
      const csv = readFileSync(coursePointsCsvPath, 'utf8');
      const metaData = JSON.parse(readFileSync(courseMetaDataPath, 'utf8'));
      send(response, 200, 'application/json', JSON.stringify({ csv, metaData }));
      return;
    }
    if (url.pathname === '/get-course') {
      const { generation } = JSON.parse(readFileSync(metadataPath, 'utf8'));
      send(response, 200, 'application/json', JSON.stringify(get_course(seed, csvPath, generation?.seed ?? 1,
        courseLayoutMargin, frameMargin)));
      return;
    }
    if (url.pathname === '/generate-course') {
      send(response, 200, 'application/json', JSON.stringify(generateCourse(seed)));
      return;
    }
    exportMap(seed, csvPath, metadataPath);
    sendSavedMap(response);
  } catch (error) {
    send(response, 500, 'text/plain', error.message);
  }
}).listen(4174, '127.0.0.1', () => {
  console.log('CourseSetter1 map preview at http://127.0.0.1:4174');
});
