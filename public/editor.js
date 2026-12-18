/*! Chapar photo editor · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Edit a photo before sending: crop, rotate, flip, draw, write Persian or English text, undo
// and redo. Nothing is destructive: the original file is never changed, every edit is a small
// description replayed on the original, and the result is encoded once, sized for the link.
(() => {
  'use strict';
  const en = window.ChaparI18n?.language === 'en';
  const t = (fa, english) => (en ? english : fa);
  const num = (n) => Number(n).toLocaleString(en ? 'en-US' : 'fa-IR');
  const COLORS = ['#ffffff', '#111111', '#f5b324', '#ff5a5f', '#38bdf8', '#34d399', '#a78bfa', '#f472b6'];
  const RATIOS = [
    ['free', () => t('آزاد', 'Free'), 0],
    ['original', () => t('اصلی', 'Original'), -1],
    ['1:1', () => '۱:۱', 1],
    ['4:3', () => '۴:۳', 4 / 3],
    ['3:4', () => '۳:۴', 3 / 4],
    ['16:9', () => '۱۶:۹', 16 / 9],
    ['9:16', () => '۹:۱۶', 9 / 16],
  ];
  const QUALITY = {
    light: { side: 1280, quality: 0.72, label: () => t('کم‌حجم؛ اینترنت ضعیف', 'Small · slow connections') },
    balanced: { side: 1920, quality: 0.84, label: () => t('متعادل', 'Balanced') },
    high: { side: 4096, quality: 0.94, label: () => t('کیفیت بالا', 'High quality') },
  };
  const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, className, onClick, aria) => {
    const node = el('button', className, label);
    node.type = 'button';
    if (aria) {
      node.setAttribute('aria-label', aria);
      node.title = aria;
    }
    node.addEventListener('click', onClick);
    return node;
  };
  const size = (bytes) =>
    bytes < 1048576
      ? num(Math.max(1, Math.round(bytes / 1024))) + t(' کیلوبایت', ' KB')
      : (bytes / 1048576).toLocaleString(en ? 'en-US' : 'fa-IR', { maximumFractionDigits: 1 }) + t(' مگابایت', ' MB');

  // ---- The edit model: everything in the oriented image's 0…1 coordinates. ----
  const fresh = () => ({
    rotation: 0,
    flip: false,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    strokes: [],
    texts: [],
  });
  const clone = (state) => JSON.parse(JSON.stringify(state));
  // Turning the picture a quarter turn moves every point, the crop and the text with it.
  function turnPoint([x, y], clockwise) {
    return clockwise ? [1 - y, x] : [y, 1 - x];
  }
  function turnState(state, clockwise) {
    const next = clone(state);
    // The picture is drawn as flip(rotate(original)); with a flip, a clockwise turn of what the
    // person sees is an anticlockwise turn of the original.
    next.rotation = (state.rotation + (clockwise !== state.flip ? 90 : 270)) % 360;
    const { x, y, w, h } = state.crop;
    const corners = [turnPoint([x, y], clockwise), turnPoint([x + w, y + h], clockwise)];
    next.crop = {
      x: Math.min(corners[0][0], corners[1][0]),
      y: Math.min(corners[0][1], corners[1][1]),
      w: Math.abs(corners[0][0] - corners[1][0]),
      h: Math.abs(corners[0][1] - corners[1][1]),
    };
    for (const stroke of next.strokes) stroke.points = stroke.points.map((point) => turnPoint(point, clockwise));
    for (const label of next.texts) [label.x, label.y] = turnPoint([label.x, label.y], clockwise);
    return next;
  }
  function flipState(state) {
    const next = clone(state);
    next.flip = !state.flip;
    next.crop.x = 1 - state.crop.x - state.crop.w;
    for (const stroke of next.strokes) stroke.points = stroke.points.map(([x, y]) => [1 - x, y]);
    for (const label of next.texts) label.x = 1 - label.x;
    return next;
  }

  // ---- Rendering: original → orientation → drawing layer → text → crop. ----
  function oriented(bitmap, state) {
    const quarter = state.rotation % 180 !== 0;
    const width = quarter ? bitmap.height : bitmap.width;
    const height = quarter ? bitmap.width : bitmap.height;
    return { width, height, quarter };
  }
  function paintBase(paint, bitmap, state, width, height) {
    paint.save();
    paint.translate(width / 2, height / 2);
    paint.rotate((state.rotation * Math.PI) / 180);
    if (state.flip) paint.scale(state.rotation % 180 === 0 ? -1 : 1, state.rotation % 180 === 0 ? 1 : -1);
    paint.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    paint.restore();
  }
  function paintStrokes(paint, strokes, width, height) {
    if (!strokes.length) return;
    const layer = new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
    const ink = layer.getContext('2d');
    ink.lineCap = 'round';
    ink.lineJoin = 'round';
    const unit = Math.min(width, height);
    for (const stroke of strokes) {
      ink.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
      ink.strokeStyle = stroke.color;
      ink.fillStyle = stroke.color;
      ink.lineWidth = Math.max(1, stroke.size * unit);
      const points = stroke.points;
      if (points.length === 1) {
        ink.beginPath();
        ink.arc(points[0][0] * width, points[0][1] * height, ink.lineWidth / 2, 0, Math.PI * 2);
        ink.fill();
        continue;
      }
      ink.beginPath();
      ink.moveTo(points[0][0] * width, points[0][1] * height);
      for (let i = 1; i < points.length - 1; i++) {
        const midX = ((points[i][0] + points[i + 1][0]) / 2) * width;
        const midY = ((points[i][1] + points[i + 1][1]) / 2) * height;
        ink.quadraticCurveTo(points[i][0] * width, points[i][1] * height, midX, midY);
      }
      const last = points[points.length - 1];
      ink.lineTo(last[0] * width, last[1] * height);
      ink.stroke();
    }
    paint.drawImage(layer, 0, 0);
  }
  function textBox(paint, label, width, height) {
    const unit = Math.min(width, height);
    const fontSize = Math.max(8, label.size * unit);
    paint.font = `700 ${fontSize}px Vazir, Vazirmatn, Tahoma, sans-serif`;
    const lines = String(label.text || '').split('\n');
    const lineHeight = fontSize * 1.35;
    const textWidth = Math.max(...lines.map((line) => paint.measureText(line).width), fontSize);
    const pad = fontSize * 0.45;
    const boxWidth = textWidth + pad * 2;
    const boxHeight = lines.length * lineHeight + pad;
    return { fontSize, lines, lineHeight, boxWidth, boxHeight, cx: label.x * width, cy: label.y * height };
  }
  function paintTexts(paint, texts, width, height, selected) {
    for (const label of texts) {
      if (!label.text) continue;
      const box = textBox(paint, label, width, height);
      paint.save();
      paint.translate(box.cx, box.cy);
      paint.textAlign = 'center';
      paint.textBaseline = 'middle';
      paint.direction = RTL.test(label.text) ? 'rtl' : 'ltr';
      if (label.style === 'box') {
        const radius = box.fontSize * 0.35;
        paint.fillStyle = label.color;
        paint.beginPath();
        if (paint.roundRect) paint.roundRect(-box.boxWidth / 2, -box.boxHeight / 2, box.boxWidth, box.boxHeight, radius);
        else paint.rect(-box.boxWidth / 2, -box.boxHeight / 2, box.boxWidth, box.boxHeight);
        paint.fill();
      }
      box.lines.forEach((line, index) => {
        const y = (index - (box.lines.length - 1) / 2) * box.lineHeight;
        if (label.style === 'outline') {
          paint.lineWidth = Math.max(2, box.fontSize * 0.14);
          paint.strokeStyle = label.color === '#111111' ? '#ffffff' : '#111111';
          paint.lineJoin = 'round';
          paint.strokeText(line, 0, y);
        }
        if (label.style === 'plain') {
          paint.shadowColor = 'rgba(0,0,0,.45)';
          paint.shadowBlur = box.fontSize * 0.18;
        }
        paint.fillStyle = label.style === 'box' ? (label.color === '#ffffff' || label.color === '#f5b324' ? '#111111' : '#ffffff') : label.color;
        paint.fillText(line, 0, y);
        paint.shadowBlur = 0;
      });
      if (selected === label.id) {
        paint.setLineDash([box.fontSize * 0.25, box.fontSize * 0.2]);
        paint.lineWidth = Math.max(1, box.fontSize * 0.06);
        paint.strokeStyle = '#ffffff';
        paint.strokeRect(-box.boxWidth / 2 - 4, -box.boxHeight / 2 - 4, box.boxWidth + 8, box.boxHeight + 8);
      }
      paint.restore();
    }
  }
  /** The finished picture (cropped) at a chosen longest side, as a canvas. */
  function compose(bitmap, state, longest = Infinity, selected = '') {
    const { width, height } = oriented(bitmap, state);
    const full = new OffscreenCanvas(width, height);
    const paint = full.getContext('2d');
    paintBase(paint, bitmap, state, width, height);
    paintStrokes(paint, state.strokes, width, height);
    paintTexts(paint, state.texts, width, height, selected);
    const crop = {
      x: Math.round(state.crop.x * width),
      y: Math.round(state.crop.y * height),
      w: Math.max(1, Math.round(state.crop.w * width)),
      h: Math.max(1, Math.round(state.crop.h * height)),
    };
    const scale = Math.min(1, longest / Math.max(crop.w, crop.h));
    const out = new OffscreenCanvas(Math.max(1, Math.round(crop.w * scale)), Math.max(1, Math.round(crop.h * scale)));
    const result = out.getContext('2d');
    result.imageSmoothingQuality = 'high';
    result.drawImage(full, crop.x, crop.y, crop.w, crop.h, 0, 0, out.width, out.height);
    return out;
  }
  async function encode(canvas, quality, name) {
    let blob = await canvas.convertToBlob({ type: 'image/webp', quality });
    if (!blob || blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const extension = blob.type === 'image/webp' ? '.webp' : '.jpg';
    const base = (String(name || 'photo').replace(/\.[^.]*$/, '') || 'photo') + '-edited';
    return new File([blob], base + extension, { type: blob.type, lastModified: Date.now() });
  }

  // ---- The editor screen ----
  function open(file, previous) {
    return new Promise((resolve) => start(file, previous, resolve).catch(() => resolve(null)));
  }
  async function start(file, previous, resolve) {
    const bitmap = await createImageBitmap(file);
    await document.fonts?.load?.('700 32px Vazir').catch(() => {});
    let state = previous?.version === 1 && previous.state ? clone(previous.state) : fresh();
    let quality = previous?.quality && QUALITY[previous.quality] ? previous.quality : 'balanced';
    const history = [clone(state)];
    let cursor = 0;
    // A burst of typing becomes one undo step a moment later; any other edit or an undo records it first,
    // so a late timer can't add a duplicate step that makes the next undo look like it did nothing.
    let typing = null;
    let tool = 'crop';
    let ratio = 'free';
    let selected = '';
    let color = COLORS[2];
    let penSize = 0.012;
    let erasing = false;
    let comparing = false;

    const dialog = el('dialog', 'cp-editor');
    dialog.dataset.noI18n = '';
    dialog.setAttribute('aria-label', t('ویرایش عکس', 'Edit photo'));
    const top = el('div', 'cp-editor-top');
    const cancel = button(t('لغو', 'Cancel'), 'quiet-button', () => finish(null));
    cancel.id = 'cp-editor-cancel';
    const heading = el('strong', '', t('ویرایش عکس', 'Edit photo'));
    const done = button(t('تمام', 'Done'), 'btn-primary', () => complete());
    done.id = 'cp-editor-done';
    top.append(cancel, heading, done);
    const stage = el('div', 'cp-editor-stage');
    const canvas = el('canvas', 'cp-editor-canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', t('پیش‌نمایش عکس', 'Photo preview'));
    canvas.tabIndex = 0;
    stage.append(canvas);
    const tools = el('div', 'cp-editor-tools');
    tools.setAttribute('role', 'toolbar');
    const toolButtons = {};
    for (const [key, label, glyph] of [
      ['crop', t('برش', 'Crop'), '⛶'],
      ['draw', t('قلم', 'Draw'), '✎'],
      ['text', t('متن', 'Text'), 'T'],
    ]) {
      const node = button('', 'cp-editor-tool', () => choose(key), label);
      node.dataset.tool = key;
      node.append(el('span', 'cp-editor-glyph', glyph), el('span', 'cp-editor-word', label));
      toolButtons[key] = node;
      tools.append(node);
    }
    const left = button('↺', 'cp-editor-action', () => change(turnState(state, false)), t('چرخش به چپ', 'Rotate left'));
    left.id = 'cp-editor-rotate-left';
    const right = button('↻', 'cp-editor-action', () => change(turnState(state, true)), t('چرخش به راست', 'Rotate right'));
    right.id = 'cp-editor-rotate-right';
    const mirror = button('⇋', 'cp-editor-action', () => change(flipState(state)), t('قرینه', 'Flip'));
    mirror.id = 'cp-editor-flip';
    const undo = button('↶', 'cp-editor-action', () => step(-1), t('واگرد', 'Undo'));
    undo.id = 'cp-editor-undo';
    const redo = button('↷', 'cp-editor-action', () => step(1), t('ازنو', 'Redo'));
    redo.id = 'cp-editor-redo';
    const compare = button(t('اصلی', 'Original'), 'cp-editor-action cp-editor-compare', () => {}, t('برای دیدن عکس اصلی نگه دارید', 'Hold to see the original'));
    compare.id = 'cp-editor-compare';
    tools.append(el('span', 'cp-editor-gap'), left, right, mirror, undo, redo, compare);
    const options = el('div', 'cp-editor-options');
    const foot = el('div', 'cp-editor-foot');
    const qualitySelect = el('select', 'cp-editor-quality');
    qualitySelect.id = 'cp-editor-quality';
    qualitySelect.setAttribute('aria-label', t('کیفیت ارسال', 'Sending quality'));
    for (const [key, value] of Object.entries(QUALITY)) qualitySelect.add(new Option(value.label(), key));
    qualitySelect.value = quality;
    const estimate = el('span', 'cp-editor-estimate');
    estimate.id = 'cp-editor-estimate';
    estimate.setAttribute('aria-live', 'polite');
    const revert = button(t('بازگشت به عکس اصلی', 'Back to the original'), 'quiet-button cp-editor-revert', () => change(fresh()));
    revert.id = 'cp-editor-revert';
    const qualityLabel = el('label', 'cp-editor-quality-label');
    qualityLabel.append(el('span', '', t('کیفیت ارسال', 'Sending quality')), qualitySelect);
    foot.append(qualityLabel, estimate, revert);
    dialog.append(top, stage, tools, options, foot);
    document.body.append(dialog);
    dialog.showModal();

    // ---- view geometry ----
    let view = { scale: 1, offsetX: 0, offsetY: 0, width: 1, height: 1, full: false };
    const display = el('canvas');
    function layout() {
      const box = stage.getBoundingClientRect();
      // "Original" shows the untouched photo; cropping shows the whole picture with its frame.
      const { width, height } = comparing ? { width: bitmap.width, height: bitmap.height } : oriented(bitmap, state);
      const full = comparing || tool === 'crop';
      const srcW = full ? width : state.crop.w * width;
      const srcH = full ? height : state.crop.h * height;
      const ratioScale = Math.max(0.01, Math.min((box.width - 24) / srcW, (box.height - 24) / srcH, 2));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pixelW = Math.max(1, Math.round(srcW * ratioScale * dpr));
      const pixelH = Math.max(1, Math.round(srcH * ratioScale * dpr));
      if (canvas.width !== pixelW) canvas.width = pixelW;
      if (canvas.height !== pixelH) canvas.height = pixelH;
      canvas.style.width = Math.round(srcW * ratioScale) + 'px';
      canvas.style.height = Math.round(srcH * ratioScale) + 'px';
      view = { scale: ratioScale, width, height, full, dpr, srcW, srcH };
    }
    let frame = 0;
    function scheduleRender() {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        render();
      });
    }
    function render() {
      layout();
      const paint = canvas.getContext('2d');
      paint.setTransform(1, 0, 0, 1, 0, 0);
      paint.clearRect(0, 0, canvas.width, canvas.height);
      const { width, height } = view;
      const shown = comparing ? fresh() : state;
      // Screen resolution is enough for the preview (a small crop gets more pixels); the export uses the original pixels.
      const previewScale = Math.min(1, Math.max(canvas.width / view.srcW, canvas.height / view.srcH) * 1.05);
      const displayW = Math.max(1, Math.round(width * previewScale));
      const displayH = Math.max(1, Math.round(height * previewScale));
      if (display.width !== displayW) display.width = displayW;
      if (display.height !== displayH) display.height = displayH;
      const small = display.getContext('2d');
      small.setTransform(1, 0, 0, 1, 0, 0);
      small.clearRect(0, 0, display.width, display.height);
      small.setTransform(previewScale, 0, 0, previewScale, 0, 0);
      paintBase(small, bitmap, shown, width, height);
      small.setTransform(1, 0, 0, 1, 0, 0);
      if (!comparing) {
        paintStrokes(small, shown.strokes, display.width, display.height);
        paintTexts(small, shown.texts, display.width, display.height, tool === 'text' ? selected : '');
      }
      if (view.full) {
        paint.drawImage(display, 0, 0, canvas.width, canvas.height);
        if (!comparing) {
          const c = state.crop;
          const x = c.x * canvas.width, y = c.y * canvas.height, w = c.w * canvas.width, h = c.h * canvas.height;
          paint.fillStyle = 'rgba(0,0,0,.55)';
          paint.fillRect(0, 0, canvas.width, y);
          paint.fillRect(0, y + h, canvas.width, canvas.height - y - h);
          paint.fillRect(0, y, x, h);
          paint.fillRect(x + w, y, canvas.width - x - w, h);
          paint.strokeStyle = '#ffffff';
          paint.lineWidth = 2 * view.dpr;
          paint.strokeRect(x, y, w, h);
          paint.strokeStyle = 'rgba(255,255,255,.35)';
          paint.lineWidth = 1 * view.dpr;
          for (const part of [1 / 3, 2 / 3]) {
            paint.beginPath();
            paint.moveTo(x + w * part, y);
            paint.lineTo(x + w * part, y + h);
            paint.moveTo(x, y + h * part);
            paint.lineTo(x + w, y + h * part);
            paint.stroke();
          }
          const knob = 10 * view.dpr;
          paint.fillStyle = '#ffffff';
          for (const [hx, hy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) paint.fillRect(hx - knob / 2, hy - knob / 2, knob, knob);
        }
      } else {
        const c = state.crop;
        paint.drawImage(display, c.x * display.width, c.y * display.height, c.w * display.width, c.h * display.height, 0, 0, canvas.width, canvas.height);
      }
      undo.disabled = cursor === 0;
      redo.disabled = cursor === history.length - 1;
      dialog.dataset.tool = tool;
      for (const [key, node] of Object.entries(toolButtons)) node.setAttribute('aria-pressed', String(key === tool));
      scheduleEstimate();
    }
    // Canvas pixel → oriented image 0…1 coordinates.
    function toImage(event) {
      const rect = canvas.getBoundingClientRect();
      const px = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      const py = clamp((event.clientY - rect.top) / rect.height, 0, 1);
      if (view.full) return [px, py];
      return [state.crop.x + px * state.crop.w, state.crop.y + py * state.crop.h];
    }
    function record() {
      history.splice(cursor + 1);
      history.push(clone(state));
      if (history.length > 60) history.shift();
      cursor = history.length - 1;
    }
    function flushTyping() {
      if (!typing) return;
      clearTimeout(typing);
      typing = null;
      record();
    }
    function change(next, keep = true) {
      flushTyping();
      state = next;
      if (keep) record();
      if (selected && !state.texts.some((label) => label.id === selected)) selected = '';
      paintOptions();
      render();
    }
    function step(direction) {
      flushTyping();
      const next = cursor + direction;
      if (next < 0 || next >= history.length) return;
      cursor = next;
      state = clone(history[cursor]);
      if (selected && !state.texts.some((label) => label.id === selected)) selected = '';
      paintOptions();
      render();
    }
    function choose(key) {
      tool = key;
      if (key !== 'text') selected = '';
      paintOptions();
      render();
    }
    function chip(label, active, onClick, id) {
      const node = button(label, 'cp-editor-chip', onClick);
      node.setAttribute('aria-pressed', String(!!active));
      if (id) node.id = id;
      return node;
    }
    function swatches(current, pick) {
      const row = el('div', 'cp-editor-colors');
      for (const value of COLORS) {
        const swatch = button('', 'cp-editor-color', () => pick(value), value);
        swatch.style.background = value;
        swatch.setAttribute('aria-pressed', String(value === current));
        row.append(swatch);
      }
      return row;
    }
    function applyRatio(key) {
      ratio = key;
      const entry = RATIOS.find(([name]) => name === key);
      if (!entry || !entry[2]) return;
      const { width, height } = oriented(bitmap, state);
      const wanted = entry[2] === -1 ? (state.rotation % 180 ? bitmap.height / bitmap.width : bitmap.width / bitmap.height) : entry[2];
      // Largest centred frame with the wanted ratio inside the picture.
      let w = 1, h = (width / wanted) / height;
      if (h > 1) {
        h = 1;
        w = (height * wanted) / width;
      }
      change({ ...clone(state), crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h } });
    }
    function paintOptions() {
      options.replaceChildren();
      if (tool === 'crop') {
        const row = el('div', 'cp-editor-row');
        for (const [key, label] of RATIOS) row.append(chip(label(), ratio === key, () => applyRatio(key), 'cp-editor-ratio-' + key.replace(':', '-')));
        row.append(button(t('بازنشانی برش', 'Reset crop'), 'cp-editor-chip', () => {
          ratio = 'free';
          change({ ...clone(state), crop: { x: 0, y: 0, w: 1, h: 1 } });
        }));
        options.append(row);
      } else if (tool === 'draw') {
        const row = el('div', 'cp-editor-row');
        row.append(
          chip(t('قلم', 'Pen'), !erasing, () => { erasing = false; paintOptions(); }, 'cp-editor-pen'),
          chip(t('پاک‌کن', 'Eraser'), erasing, () => { erasing = true; paintOptions(); }, 'cp-editor-eraser'),
        );
        const sizeInput = el('input', 'cp-editor-size');
        sizeInput.type = 'range';
        sizeInput.min = '0.003';
        sizeInput.max = '0.05';
        sizeInput.step = '0.001';
        sizeInput.value = String(penSize);
        sizeInput.setAttribute('aria-label', t('اندازهٔ قلم', 'Brush size'));
        sizeInput.addEventListener('input', () => (penSize = Number(sizeInput.value)));
        const sizeLabel = el('label', 'cp-editor-size-label');
        sizeLabel.append(el('span', '', t('اندازه', 'Size')), sizeInput);
        options.append(row, swatches(color, (value) => { color = value; erasing = false; paintOptions(); }), sizeLabel);
      } else if (tool === 'text') {
        const label = state.texts.find((row) => row.id === selected);
        const add = button(t('افزودن متن', 'Add text'), 'cp-editor-chip', () => {
          const id = 'tx' + Date.now().toString(36);
          const fresh = { id, text: t('متن', 'Text'), x: state.crop.x + state.crop.w / 2, y: state.crop.y + state.crop.h / 2, size: 0.07, color: '#ffffff', style: 'plain' };
          selected = id;
          change({ ...clone(state), texts: [...state.texts, fresh] });
          queueMicrotask(() => options.querySelector('textarea')?.select());
        });
        add.id = 'cp-editor-add-text';
        options.append(add);
        if (label) {
          const input = el('textarea', 'cp-editor-text');
          input.id = 'cp-editor-text';
          input.dir = 'auto';
          input.rows = 2;
          input.maxLength = 300;
          input.value = label.text;
          input.setAttribute('aria-label', t('متن روی عکس', 'Text on the photo'));
          input.addEventListener('input', () => {
            // Typing updates the picture at once; one undo step covers a burst of typing.
            const next = clone(state);
            next.texts.find((row) => row.id === selected).text = input.value;
            state = next;
            render();
            clearTimeout(typing);
            // Only the history and the undo buttons change: rebuilding the panel here would take the
            // focus from this box and lose whatever is typed after a short pause.
            typing = setTimeout(() => {
              typing = null;
              record();
              render();
            }, 500);
          });
          const styles = el('div', 'cp-editor-row');
          for (const [key, word] of [['plain', t('ساده', 'Plain')], ['box', t('کادر', 'Box')], ['outline', t('دورخط', 'Outline')]])
            styles.append(chip(word, label.style === key, () => edit({ style: key }), 'cp-editor-style-' + key));
          const textSize = el('input', 'cp-editor-size');
          textSize.type = 'range';
          textSize.min = '0.03';
          textSize.max = '0.2';
          textSize.step = '0.005';
          textSize.value = String(label.size);
          textSize.setAttribute('aria-label', t('اندازهٔ متن', 'Text size'));
          textSize.addEventListener('change', () => edit({ size: Number(textSize.value) }));
          const sizeLabel = el('label', 'cp-editor-size-label');
          sizeLabel.append(el('span', '', t('اندازه', 'Size')), textSize);
          const remove = button(t('حذف متن', 'Delete text'), 'cp-editor-chip cp-editor-danger', () => {
            const next = clone(state);
            next.texts = next.texts.filter((row) => row.id !== selected);
            selected = '';
            change(next);
          });
          remove.id = 'cp-editor-remove-text';
          options.append(input, swatches(label.color, (value) => edit({ color: value })), styles, sizeLabel, remove);
        } else options.append(el('p', 'cp-editor-hint', t('متن تازه‌ای بیفزایید یا روی متنی لمس کنید تا ویرایش شود. برای جابه‌جایی، آن را بکشید.', 'Add text, or tap a text to edit it. Drag to move it.')));
      }
    }
    function edit(patch) {
      const next = clone(state);
      Object.assign(next.texts.find((row) => row.id === selected), patch);
      change(next);
    }
    function hitText(point) {
      const paint = display.getContext('2d');
      const { width, height } = view;
      for (const label of [...state.texts].reverse()) {
        const box = textBox(paint, label, width, height);
        const x = point[0] * width, y = point[1] * height;
        if (Math.abs(x - box.cx) <= box.boxWidth / 2 + 8 && Math.abs(y - box.cy) <= box.boxHeight / 2 + 8) return label;
      }
      return null;
    }

    // ---- pointer gestures ----
    let gesture = null;
    canvas.addEventListener('pointerdown', (event) => {
      if (comparing) return;
      canvas.setPointerCapture(event.pointerId);
      const point = toImage(event);
      if (tool === 'crop' && view.full) {
        const c = state.crop;
        const near = (a, b) => Math.abs(a - b) < 0.05;
        const corner = { left: near(point[0], c.x), right: near(point[0], c.x + c.w), top: near(point[1], c.y), bottom: near(point[1], c.y + c.h) };
        const inside = point[0] > c.x && point[0] < c.x + c.w && point[1] > c.y && point[1] < c.y + c.h;
        if (corner.left || corner.right || corner.top || corner.bottom || inside) gesture = { kind: 'crop', corner, inside: !Object.values(corner).some(Boolean), start: point, crop: { ...c } };
        return;
      }
      const label = hitText(point);
      if (label && (tool === 'text' || tool === 'crop')) {
        if (tool !== 'text') choose('text');
        selected = label.id;
        gesture = { kind: 'move', id: label.id, start: point, origin: [label.x, label.y], moved: false };
        paintOptions();
        render();
        return;
      }
      if (tool === 'draw') {
        const stroke = { mode: erasing ? 'erase' : 'pen', color, size: penSize, points: [point] };
        state = { ...clone(state), strokes: [...state.strokes, stroke] };
        gesture = { kind: 'draw' };
        render();
      } else if (tool === 'text' && selected) {
        selected = '';
        paintOptions();
        render();
      }
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!gesture) return;
      const point = toImage(event);
      if (gesture.kind === 'draw') {
        const stroke = state.strokes[state.strokes.length - 1];
        const last = stroke.points[stroke.points.length - 1];
        if (Math.hypot(point[0] - last[0], point[1] - last[1]) < 0.002) return;
        stroke.points.push(point);
        scheduleRender();
      } else if (gesture.kind === 'move') {
        const next = state.texts.find((row) => row.id === gesture.id);
        next.x = clamp(gesture.origin[0] + point[0] - gesture.start[0], 0, 1);
        next.y = clamp(gesture.origin[1] + point[1] - gesture.start[1], 0, 1);
        gesture.moved = true;
        scheduleRender();
      } else if (gesture.kind === 'crop') {
        const dx = point[0] - gesture.start[0], dy = point[1] - gesture.start[1];
        const before = gesture.crop;
        let { x, y, w, h } = before;
        const min = 0.06;
        if (gesture.inside) {
          x = clamp(before.x + dx, 0, 1 - w);
          y = clamp(before.y + dy, 0, 1 - h);
        } else {
          if (gesture.corner.left) { x = clamp(before.x + dx, 0, before.x + before.w - min); w = before.x + before.w - x; }
          if (gesture.corner.right) w = clamp(before.w + dx, min, 1 - before.x);
          if (gesture.corner.top) { y = clamp(before.y + dy, 0, before.y + before.h - min); h = before.y + before.h - y; }
          if (gesture.corner.bottom) h = clamp(before.h + dy, min, 1 - before.y);
          const entry = RATIOS.find(([name]) => name === ratio);
          if (entry && entry[2]) {
            const wanted = entry[2] === -1 ? bitmap.width / bitmap.height : entry[2];
            const { width, height } = oriented(bitmap, state);
            h = clamp((w * width) / wanted / height, min, 1 - y);
            w = (h * height * wanted) / width;
          }
        }
        state = { ...clone(state), crop: { x, y, w, h } };
        scheduleRender();
      }
    });
    const release = () => {
      if (!gesture) return;
      const kind = gesture.kind;
      const moved = gesture.moved;
      gesture = null;
      if (kind === 'move' && !moved) return;
      change(clone(state));
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    // Hold "Original" to compare; release to return.
    const hold = (on) => {
      comparing = on;
      compare.setAttribute('aria-pressed', String(on));
      render();
    };
    compare.addEventListener('pointerdown', () => hold(true));
    for (const name of ['pointerup', 'pointerleave', 'pointercancel']) compare.addEventListener(name, () => comparing && hold(false));
    compare.addEventListener('keydown', (event) => { if (event.key === ' ' || event.key === 'Enter') hold(true); });
    compare.addEventListener('keyup', () => comparing && hold(false));
    qualitySelect.addEventListener('change', () => {
      quality = qualitySelect.value;
      scheduleEstimate();
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.target.matches?.('textarea, input')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        step(event.shiftKey ? 1 : -1);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        step(1);
      }
    });
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(null);
    });
    const onResize = () => render();
    addEventListener('resize', onResize);

    // The size the photo will have when sent, measured on the real export.
    let estimateTimer = 0,
      estimateRun = 0;
    function scheduleEstimate() {
      clearTimeout(estimateTimer);
      // While measuring, no stale size from the previous measurement remains.
      delete estimate.dataset.bytes;
      estimate.textContent = t('در حال محاسبهٔ حجم…', 'Measuring size…');
      estimateTimer = setTimeout(async () => {
        const run = ++estimateRun;
        try {
          const setting = QUALITY[quality];
          const out = compose(bitmap, state, setting.side);
          const blob = await out.convertToBlob({ type: 'image/webp', quality: setting.quality });
          if (run !== estimateRun || !dialog.isConnected) return;
          estimate.dataset.bytes = String(blob.size);
          estimate.textContent = t('حجم ارسال: ', 'Will send: ') + size(blob.size) + ' · ' + num(out.width) + '×' + num(out.height);
        } catch {
          estimate.textContent = '';
        }
      }, 450);
    }
    let finished = false;
    function finish(result) {
      if (finished) return;
      if (!result && cursor > 0 && !confirm(t('تغییرات این عکس کنار گذاشته شود؟', 'Discard the changes to this photo?'))) return;
      finished = true;
      removeEventListener('resize', onResize);
      clearTimeout(estimateTimer);
      bitmap.close?.();
      dialog.close();
      dialog.remove();
      resolve(result);
    }
    async function complete() {
      done.disabled = true;
      try {
        const setting = QUALITY[quality];
        const untouched = JSON.stringify(state) === JSON.stringify(fresh());
        const output = untouched && quality === 'high' ? file : await encode(compose(bitmap, state, setting.side), setting.quality, file.name);
        finish({ file: output, state: { version: 1, state: clone(state), quality } });
      } catch {
        done.disabled = false;
        estimate.textContent = t('ذخیرهٔ عکس ممکن نشد؛ دوباره تلاش کنید.', 'Could not save the photo; try again.');
      }
    }
    paintOptions();
    requestAnimationFrame(render);
  }

  window.ChaparEditor = {
    open,
    // Exposed for tests: the pure model functions.
    model: { fresh, turnState, flipState, compose, QUALITY },
  };
})();
