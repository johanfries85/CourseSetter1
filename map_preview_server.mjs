import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateCourse } from './generate_course.mjs';

const generator = process.argv[2]
  ? pathToFileURL(join(resolve(process.argv[2]), 'map_generation', 'exportMap.js'))
  : new URL('../../map_generators/BoulderForestGenerator1/map_generation/exportMap.js', import.meta.url);
const { exportMap } = await import(generator.href).catch(error => {
  throw new Error('Could not load BoulderForestGenerator1. Pass its checkout path as the first argument.', { cause: error });
});
const csvPath = fileURLToPath(new URL('./tmp_files/boulders.csv', import.meta.url));
const metadataPath = fileURLToPath(new URL('./tmp_files/boulders_metadata.json', import.meta.url));
const htmlPath = new URL('./map_preview.html', import.meta.url);
const previewModules = new Set(['/place_anchor_leg.mjs', '/course_parameters.mjs']);

function send(response, status, type, body) {
  response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(body);
}

createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  const isHtml = ['/', '/map_preview.html'].includes(url.pathname);
  if (request.method === 'GET' && (isHtml || previewModules.has(url.pathname))) {
    try {
      const path = isHtml ? htmlPath : new URL('.' + url.pathname, import.meta.url);
      send(response, 200, isHtml ? 'text/html' : 'text/javascript', readFileSync(path));
    } catch (error) {
      send(response, 500, 'text/plain', error.message);
    }
    return;
  }
  if (request.method !== 'POST' || !['/generate', '/generate-course'].includes(url.pathname)) {
    send(response, 404, 'text/plain', 'Not found');
    return;
  }

  const seed = Number(url.searchParams.get('seed'));
  if (!Number.isInteger(seed) || seed < 1 || seed > 4294967295) {
    send(response, 400, 'text/plain', 'Seed must be an integer from 1 to 4294967295.');
    return;
  }

  try {
    if (url.pathname === '/generate-course') {
      send(response, 200, 'application/json', JSON.stringify(generateCourse(seed)));
      return;
    }
    exportMap(seed, csvPath, metadataPath);
    const csv = readFileSync(csvPath, 'utf8');
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
    send(response, 200, 'application/json', JSON.stringify({ csv, metadata }));
  } catch (error) {
    send(response, 500, 'text/plain', error.message);
  }
}).listen(4174, '127.0.0.1', () => {
  console.log('CourseSetter1 map preview at http://127.0.0.1:4174');
});
