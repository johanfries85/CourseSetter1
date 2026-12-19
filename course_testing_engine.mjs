export function startCourseTesting({ useCourseExport = false } = {}) {
  const form = document.querySelector('#map-controls');
  const seed = document.querySelector('#seed');
  const generate = form.querySelector('[type=submit]');
  const next = document.querySelector('#next');
  const status = document.querySelector('#status');
  const canvas = document.querySelector('canvas');
  const regenerateMap = true;
  document.querySelector('#map-regeneration-reminder').hidden = regenerateMap;
  const courseForm = document.querySelector('#course-controls');
  const courseFields = courseForm.querySelector('fieldset');
  const courseSeed = document.querySelector('#course-seed');
  const nextCourse = document.querySelector('#next-course');
  const courseStatus = document.querySelector('#course-status');
  const showBoulders = document.querySelector('#show-boulders');
  const showInset = document.querySelector('#show-inset');
  const showProhibited = document.querySelector('#show-prohibited');
  const showRectangle = document.querySelector('#show-rectangle');
  const showSketch = document.querySelector('#show-sketch');
  const courseOutlineDistanceMetres = 400;
  const paperInsetMetres = 400;
  let displayedMap;
  let courseMetaData;
  let coursePoints = [];

  function updateNext() {
    next.disabled = !regenerateMap || generate.disabled || !seed.validity.valid || seed.valueAsNumber >= Number(seed.max);
  }

  function traceCourse(context, pixels) {
    context.beginPath();
    context.moveTo(pixels[0].x, pixels[0].y);
    for (const { x, y } of pixels.slice(1)) context.lineTo(x, y);
  }

  function drawCourseOutline(context, pixels, distance) {
    const layer = document.createElement('canvas');
    layer.width = canvas.width;
    layer.height = canvas.height;
    const outline = layer.getContext('2d');
    outline.strokeStyle = '#ad591b';
    outline.lineCap = 'round';
    outline.lineJoin = 'round';
    traceCourse(outline, pixels);
    // Subtract the inner buffer from the outer one so overlapping legs share a boundary.
    outline.lineWidth = 2 * distance + 2;
    outline.stroke();
    outline.globalCompositeOperation = 'destination-out';
    outline.lineWidth = Math.max(0.01, 2 * distance - 2);
    outline.stroke();
    context.drawImage(layer, 0, 0);
  }

  function drawProhibitedArea(context, paper, rectangle, clearance, color) {
    const layer = document.createElement('canvas');
    layer.width = canvas.width;
    layer.height = canvas.height;
    const shade = layer.getContext('2d');
    const { x, y, width, height } = paper;
    shade.beginPath();
    shade.rect(x, y, width, height);
    shade.clip();
    shade.fillStyle = color;
    shade.fillRect(x, y, width, height);
    shade.clearRect(x + clearance, y + clearance, width - 2 * clearance, height - 2 * clearance);
    if (rectangle) {
      shade.beginPath();
      shade.roundRect(rectangle.x - clearance, rectangle.y - clearance,
        rectangle.width + 2 * clearance, rectangle.height + 2 * clearance,
        rectangle.radii.map(radius => radius + clearance));
      shade.fill();
      shade.globalCompositeOperation = 'destination-out';
      shade.beginPath();
      shade.roundRect(rectangle.x, rectangle.y, rectangle.width, rectangle.height, rectangle.radii);
      shade.fill();
    }
    context.save();
    context.globalAlpha = 0.22;
    context.drawImage(layer, 0, 0);
    context.restore();
  }

  function drawCourseSymbols(context, pixels, scale) {
    const color = '#9b246d';
    const controlRadius = 30 * scale;
    const startRadius = 36 * scale;
    const finishRadius = 36 * scale;
    const gap = (10 + 3.5) * scale;
    context.save();
    context.strokeStyle = context.fillStyle = color;
    context.lineWidth = 3.5 * scale;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    for (let i = 1; i < pixels.length; i++) {
      const from = pixels[i - 1], to = pixels[i];
      const dx = to.x - from.x, dy = to.y - from.y;
      const length = Math.hypot(dx, dy);
      const fromInset = (i === 1 ? startRadius : controlRadius) + gap;
      const toInset = (i === pixels.length - 1 ? finishRadius : controlRadius) + gap;
      if (length <= fromInset + toInset) continue;
      context.moveTo(from.x + dx * fromInset / length, from.y + dy * fromInset / length);
      context.lineTo(to.x - dx * toInset / length, to.y - dy * toInset / length);
    }
    context.stroke();

    const start = pixels[0], next = pixels[1];
    const heading = Math.atan2(next.y - start.y, next.x - start.x);
    context.beginPath();
    context.moveTo(start.x + startRadius * Math.cos(heading), start.y + startRadius * Math.sin(heading));
    for (const turn of [2 * Math.PI / 3, -2 * Math.PI / 3]) {
      context.lineTo(start.x + startRadius * Math.cos(heading + turn),
        start.y + startRadius * Math.sin(heading + turn));
    }
    context.closePath();
    context.stroke();

    context.font = 'bold 24px system-ui, sans-serif';
    for (let i = 1; i + 1 < pixels.length; i++) {
      const { x, y } = pixels[i];
      context.beginPath();
      context.arc(x, y, controlRadius, 0, 2 * Math.PI);
      context.stroke();
      context.fillText(String(i), x + controlRadius + 6, y - controlRadius - 4);
    }
    const finish = pixels.at(-1);
    for (const radius of [finishRadius, 24 * scale]) {
      context.beginPath();
      context.arc(finish.x, finish.y, radius, 0, 2 * Math.PI);
      context.stroke();
    }
    context.restore();
  }

  function drawMap({ boulders, bounds }) {
    const context = canvas.getContext('2d');
    const center = canvas.width / 2;
    const a3ShortSideMetres = 2970;
    const a3LongSideMetres = 4200;
    const points = courseMetaData?.translatedCourseSketchPointsFinal ?? [];
    const snappedPoints = coursePoints;
    const sketchExtent = Math.max(0, ...[...points, ...snappedPoints].map(({ x, y }) =>
      Math.max(Math.abs(x - bounds.center_x), Math.abs(y - bounds.center_y)))) +
      (points.length ? courseOutlineDistanceMetres : 0);
    const paperWidth = courseMetaData?.isPortraitOrientation ? a3ShortSideMetres : a3LongSideMetres;
    const paperHeight = courseMetaData?.isPortraitOrientation ? a3LongSideMetres : a3ShortSideMetres;
    const extent = courseMetaData ? Math.max(bounds.radius, sketchExtent,
      Math.abs(bounds.center_x) + paperWidth / 2, Math.abs(bounds.center_y) + paperHeight / 2) : bounds.radius;
    const scale = (center - 24) / extent;
    const rectangle = courseMetaData?.selectedMapInformationRectangle;
    const rectanglePixels = rectangle ? {
      x: center + (rectangle.left - bounds.center_x) * scale,
      y: center - (rectangle.top - bounds.center_y) * scale,
      width: (rectangle.right - rectangle.left) * scale,
      height: (rectangle.top - rectangle.bottom) * scale,
      radii: [0, 0, 0, 0],
    } : null;
    if (rectangle?.roundedCorner) {
      const { x, y, radius } = rectangle.roundedCorner;
      const onRight = x === rectangle.right;
      const onTop = y === rectangle.top;
      const cornerIndex = onTop ? (onRight ? 1 : 0) : (onRight ? 2 : 3);
      rectanglePixels.radii[cornerIndex] = radius * scale;
    }
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.beginPath();
    context.arc(center, center, bounds.radius * scale, 0, 2 * Math.PI);
    context.fillStyle = '#fff';
    context.fill();
    context.strokeStyle = '#647d6c';
    context.stroke();
    context.fillStyle = '#23332a';
    const diameter = Math.max(2, 6 * scale);
    if (showBoulders.checked) {
      for (const { x, y } of boulders) {
        const pixelX = center + (x - bounds.center_x) * scale;
        const pixelY = center - (y - bounds.center_y) * scale;
        context.fillRect(pixelX - diameter / 2, pixelY - diameter / 2, diameter, diameter);
      }
    }

    if (courseMetaData) {
      const width = paperWidth * scale;
      const height = paperHeight * scale;
      const left = center - bounds.center_x * scale - width / 2;
      const top = center + bounds.center_y * scale - height / 2;
      const margin = paperInsetMetres * scale;
      if (showProhibited.checked) {
        const paper = { x: left, y: top, width, height };
        const { outer, inner } = courseMetaData.prohibitedAreaMarginsMetres;
        drawProhibitedArea(context, paper, rectanglePixels, outer * scale, '#c88a18');
        drawProhibitedArea(context, paper, rectanglePixels, inner * scale, '#b53030');
      }
      context.save();
      context.strokeStyle = '#9b246d';
      context.lineWidth = 3;
      context.strokeRect(left, top, width, height);
      if (showInset.checked) {
        context.lineWidth = 1.5;
        context.setLineDash([8, 6]);
        context.strokeRect(left + margin, top + margin,
          width - 2 * margin, height - 2 * margin);
      }
      context.restore();
    }

    if (showSketch.checked && points.length) {
      const pixels = points.map(({ x, y }) => ({
        x: center + (x - bounds.center_x) * scale,
        y: center - (y - bounds.center_y) * scale,
      }));
      drawCourseOutline(context, pixels, courseOutlineDistanceMetres * scale);
      context.save();
      context.strokeStyle = '#59646e';
      context.lineWidth = 1.5;
      traceCourse(context, pixels);
      context.stroke();
      context.lineWidth = 3;
      context.beginPath();
      for (const { x, y } of pixels) {
        context.moveTo(x - 7, y - 7);
        context.lineTo(x + 7, y + 7);
        context.moveTo(x - 7, y + 7);
        context.lineTo(x + 7, y - 7);
      }
      context.stroke();
      context.fillStyle = '#59646e';
      context.font = 'bold 24px system-ui, sans-serif';
      const start = pixels[0];
      const finish = pixels.at(-1);
      if (!snappedPoints.length) {
        context.fillText('S', start.x + 10, start.y - 10);
        context.fillText('F', finish.x + 10, finish.y - 10);
      }
      context.restore();
    }

    if (snappedPoints.length) {
      const pixels = snappedPoints.map(({ x, y }) => ({
        x: center + (x - bounds.center_x) * scale,
        y: center - (y - bounds.center_y) * scale,
      }));
      drawCourseSymbols(context, pixels, scale);
    }

    if (showRectangle.checked && rectangle) {
      const width = rectangle.right - rectangle.left;
      const height = rectangle.top - rectangle.bottom;
      const isSideStrip = Math.abs(width - paperWidth) < 1e-8 || Math.abs(height - paperHeight) < 1e-8;
      const color = isSideStrip ? '#315e9d' : '#b53030';
      context.save();
      context.strokeStyle = color;
      context.lineWidth = 2;
      context.beginPath();
      context.roundRect(rectanglePixels.x, rectanglePixels.y, rectanglePixels.width, rectanglePixels.height,
        rectanglePixels.radii);
      context.stroke();
      context.restore();
    }

    context.save();
    context.translate(42, canvas.height - 42);
    context.strokeStyle = '#23332a';
    context.lineWidth = 3;
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(0, -56);
    context.lineTo(0, 0);
    context.lineTo(56, 0);
    context.moveTo(-7, -47);
    context.lineTo(0, -56);
    context.lineTo(7, -47);
    context.moveTo(47, -7);
    context.lineTo(56, 0);
    context.lineTo(47, 7);
    context.stroke();
    context.font = 'bold 24px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText('x', 71, 0);
    context.fillText('y', 0, -73);
    context.restore();

  }

  function readCoordinates(csv) {
    const [header, ...rows] = csv.trimEnd().split(/\r?\n/);
    if (header !== 'x,y') throw new Error('Expected an x,y CSV header.');
    return rows.map(row => {
      const [x, y] = row.split(',').map(Number);
      return { x, y };
    });
  }

  async function generateMap() {
    if (generate.disabled) return;
    seed.disabled = generate.disabled = true;
    courseFields.disabled = true;
    updateNext();
    const requestedSeed = seed.valueAsNumber;
    status.textContent = regenerateMap ? 'Generating map…' : 'Loading saved map…';
    try {
      if (location.protocol === 'file:') {
        const page = useCourseExport ? 'test_exportCourse.html' : 'test_get_course.html';
      throw new Error('Run node map_preview_server.mjs and open http://127.0.0.1:4174/' + page + '.');
      }
      const response = regenerateMap
        ? await fetch('/generate?seed=' + requestedSeed, { method: 'POST' })
        : await fetch('/saved-map');
      if (!response.ok) throw new Error(await response.text());
      const { csv, metadata } = await response.json();
      const boulders = readCoordinates(csv);
      courseMetaData = null;
      coursePoints = [];
      courseStatus.hidden = true;
      displayedMap = { boulders, bounds: metadata.bounds };
      drawMap(displayedMap);
      const count = boulders.length;
      const mapLabel = regenerateMap ? 'Seed ' + requestedSeed : 'Saved map';
      status.textContent = mapLabel + ' · ' + count.toLocaleString() + ' boulders';
      return true;
    } catch (error) {
      const mapLabel = regenerateMap ? 'Seed ' + requestedSeed : 'Saved map';
      status.textContent = mapLabel + ' failed. ' + error.message;
    } finally {
      seed.disabled = generate.disabled = !regenerateMap;
      courseFields.disabled = !displayedMap;
      updateNext();
    }
  }

  async function refreshMapAndCourse() {
    if (await generateMap()) courseForm.requestSubmit();
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    refreshMapAndCourse();
  });

  seed.addEventListener('input', updateNext);
  next.addEventListener('click', () => {
    seed.stepUp();
    form.requestSubmit();
  });

  function updateNextCourse() {
    nextCourse.disabled = !courseSeed.validity.valid || courseSeed.valueAsNumber >= Number(courseSeed.max);
  }

  courseForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (courseFields.disabled) return;
    const requestedSeed = courseSeed.valueAsNumber;
    courseFields.disabled = true;
    seed.disabled = generate.disabled = true;
    updateNext();
    courseStatus.hidden = false;
    courseStatus.textContent = 'Generating course…';
    try {
      const endpoint = useCourseExport ? '/export-course' : '/get-course';
      const response = await fetch(endpoint + '?seed=' + requestedSeed, { method: 'POST' });
      if (!response.ok) throw new Error(await response.text());
      const result = await response.json();
      const { metaData } = result;
      coursePoints = useCourseExport ? readCoordinates(result.csv) : result.coursePoints;
      courseMetaData = metaData;
      drawMap(displayedMap);
      const orientation = metaData.isPortraitOrientation ? 'portrait' : 'landscape';
      courseStatus.textContent = 'Course seed ' + requestedSeed + ' · A3 ' + orientation + ' at 1:10,000';
      const preferred = metaData.preferredLayoutConfiguration;
      if (preferred) courseStatus.textContent += ` · Sketch layout ${preferred.configuration}, title height ${preferred.goodnessNumber.toFixed(2)} m`;
      if (useCourseExport) courseStatus.textContent += ' · Exported course_points.csv and course_metadata.json.';
      courseStatus.textContent += ' · Red marks the 350 m prohibited area. Amber extends it to 400 m.';
    } catch (error) {
      courseMetaData = null;
      coursePoints = [];
      drawMap(displayedMap);
      courseStatus.textContent = 'Course seed ' + requestedSeed + ' failed. ' + error.message;
    } finally {
      courseFields.disabled = false;
      seed.disabled = generate.disabled = !regenerateMap;
      updateNext();
      updateNextCourse();
    }
  });

  courseSeed.addEventListener('input', updateNextCourse);
  document.querySelector('#map-display-options').addEventListener('change', () => {
    if (displayedMap) drawMap(displayedMap);
  });
  nextCourse.addEventListener('click', () => {
    courseSeed.stepUp();
    courseForm.requestSubmit();
  });

  updateNextCourse();
  updateNext();
  refreshMapAndCourse();
}
