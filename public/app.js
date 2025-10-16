// Mini Photo Editor - vanilla JS + Canvas2D
// Features: load image, pan/zoom, brush/eraser mask, crop, brightness/contrast/saturation, undo/redo, export PNG

const canvas = document.getElementById('view');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

// UI elements
const fileInput = document.getElementById('file-input');
const exportBtn = document.getElementById('export-btn');
const undoBtn = document.getElementById('undo-btn');
const redoBtn = document.getElementById('redo-btn');
const zoomLabel = document.getElementById('zoom-label');
const posLabel = document.getElementById('pos-label');
const toolLabel = document.getElementById('tool-label');
const hint = document.getElementById('hint');

const tools = Array.from(document.querySelectorAll('.tool'));
const brushPanel = document.getElementById('brush-panel');
const brushSize = document.getElementById('brush-size');
const brushSoft = document.getElementById('brush-soft');

const brightnessEl = document.getElementById('brightness');
const contrastEl = document.getElementById('contrast');
const saturationEl = document.getElementById('saturation');

const applyCropBtn = document.getElementById('apply-crop');
const cancelCropBtn = document.getElementById('cancel-crop');
const themeToggle = document.getElementById('theme-toggle');
const docNameEl = document.getElementById('doc-name');
const historyListEl = document.getElementById('history-list');
const selFeatherEl = document.getElementById('sel-feather');
const selToMaskBtn = document.getElementById('sel-to-mask');
const selClearBtn = document.getElementById('sel-clear');
// Webcam UI
const webcamOpenBtn = document.getElementById('webcam-open');
const webcamModal = document.getElementById('webcam-modal');
const webcamCloseBtn = document.getElementById('webcam-close');
const webcamCancelBtn = document.getElementById('webcam-cancel');
const webcamCaptureBtn = document.getElementById('webcam-capture');
const webcamVideo = document.getElementById('webcam-video');
const webcamAsLayer = document.getElementById('webcam-as-layer');

// State
const state = {
  document: null, // { width, height, layers: [ {id,name,type,visible,opacity,blend, image?:Canvas, mask?:Canvas|null, params?} ] , activeLayerId }
  view: { zoom: 1, x: 0, y: 0 },
  tool: 'hand', // 'hand' | 'brush' | 'eraser' | 'crop'
  pointer: { down: false, x: 0, y: 0 },
  adjust: { brightness: 0, contrast: 0, saturation: 0 }, // legacy (unused in render)
  cropRect: null, // {x,y,w,h} in image space
  history: [],
  future: [],
  historyLabels: [],
  selection: { mode: null, active: false, rect: null, points: [], feather: 4 },
};

let webcamStream = null;

function setTool(t) {
  state.tool = t;
  tools.forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  toolLabel.textContent = `Tool: ${t.charAt(0).toUpperCase() + t.slice(1)}`;
  brushPanel.hidden = !(t === 'brush' || t === 'eraser');
  const cropActive = t === 'crop';
  applyCropBtn.disabled = !cropActive || !state.cropRect;
  cancelCropBtn.disabled = !cropActive || !state.cropRect;
}

function resetViewToFit() {
  if (!state.document) return;
  // Use device-pixel canvas size to match render space
  const vw = canvas.width;
  const vh = canvas.height;
  const iw = state.document.width;
  const ih = state.document.height;
  const scale = Math.min(vw / iw, vh / ih) * 0.95;
  state.view.zoom = Math.max(0.05, Math.min(8, scale));
  state.view.x = (vw - iw * state.view.zoom) / 2;
  state.view.y = (vh - ih * state.view.zoom) / 2;
  updateZoomLabel();
}

function updateZoomLabel() {
  zoomLabel.textContent = `${Math.round(state.view.zoom * 100)}%`;
}

function imageToView(px, py) {
  return {
    x: state.view.x + px * state.view.zoom,
    y: state.view.y + py * state.view.zoom,
  };
}

function viewToImage(vx, vy) {
  return {
    x: (vx - state.view.x) / state.view.zoom,
    y: (vy - state.view.y) / state.view.zoom,
  };
}

function ensureLayerMask(layer) {
  if (!layer) return null;
  if (layer.mask && layer.mask.width === layer.image.width && layer.mask.height === layer.image.height) return layer.mask;
  const m = document.createElement('canvas');
  m.width = layer.image.width;
  m.height = layer.image.height;
  const mc = m.getContext('2d');
  mc.fillStyle = '#fff';
  mc.fillRect(0, 0, m.width, m.height);
  layer.mask = m;
  return m;
}

function cloneCanvasToImageData(cnv) {
  const ctx = cnv.getContext('2d');
  return ctx.getImageData(0, 0, cnv.width, cnv.height);
}

function imageDataToCanvas(imgData) {
  const c = document.createElement('canvas');
  c.width = imgData.width; c.height = imgData.height;
  c.getContext('2d').putImageData(imgData, 0, 0);
  return c;
}

function snapshotDocument() {
  if (!state.document) return null;
  return {
    width: state.document.width,
    height: state.document.height,
    activeLayerId: state.document.activeLayerId,
    layers: state.document.layers.map(l => ({
      id: l.id,
      name: l.name,
      visible: l.visible,
      opacity: l.opacity,
      blend: l.blend,
      image: cloneCanvasToImageData(l.image),
      mask: l.mask ? cloneCanvasToImageData(l.mask) : null,
    })),
  };
}

function restoreDocument(snap) {
  if (!snap) return;
  state.document = {
    width: snap.width,
    height: snap.height,
    activeLayerId: snap.activeLayerId,
    layers: snap.layers.map(ls => ({
      id: ls.id,
      name: ls.name,
      visible: ls.visible,
      opacity: ls.opacity,
      blend: ls.blend,
      image: imageDataToCanvas(ls.image),
      mask: ls.mask ? imageDataToCanvas(ls.mask) : null,
    })),
  };
}

function pushHistory(label) {
  if (!state.document) return;
  const snapshot = {
    adjust: { ...state.adjust },
    tool: state.tool,
    cropRect: state.cropRect ? { ...state.cropRect } : null,
    doc: snapshotDocument(),
  };
  state.history.push(snapshot);
  if (state.history.length > 20) state.history.shift();
  state.future = [];
  refreshUndoRedo();
  if (label) state.historyLabels.push(label); else state.historyLabels.push('Thay đổi');
  if (state.historyLabels.length > 20) state.historyLabels.shift();
  renderHistory();
}

function undo() {
  if (state.history.length === 0) return;
  const last = state.history.pop();
  const cur = {
    adjust: { ...state.adjust },
    tool: state.tool,
    cropRect: state.cropRect ? { ...state.cropRect } : null,
    doc: snapshotDocument(),
  };
  state.future.push(cur);
  state.adjust = { ...last.adjust };
  state.tool = last.tool;
  state.cropRect = last.cropRect ? { ...last.cropRect } : null;
  restoreDocument(last.doc);
  refreshUndoRedo();
  render();
}

function redo() {
  if (state.future.length === 0) return;
  const nxt = state.future.pop();
  pushHistory();
  state.adjust = { ...nxt.adjust };
  state.tool = nxt.tool;
  state.cropRect = nxt.cropRect ? { ...nxt.cropRect } : null;
  restoreDocument(nxt.doc);
  refreshUndoRedo();
  render();
}

function refreshUndoRedo() {
  undoBtn.disabled = state.history.length === 0;
  redoBtn.disabled = state.future.length === 0;
}

function renderHistory() {
  if (!historyListEl) return;
  historyListEl.innerHTML = '';
  state.historyLabels.forEach((label, i) => {
    const div = document.createElement('div');
    div.textContent = `${i + 1}. ${label}`;
    historyListEl.appendChild(div);
  });
}

function setAdjust(key, value) {
  state.adjust[key] = value;
  render();
}

function drawMaskStroke(targetMaskCanvas, imgX, imgY, prevImgX, prevImgY, erase) {
  const m = targetMaskCanvas;
  const mc = m.getContext('2d');
  const size = Number(brushSize.value);
  const soft = Number(brushSoft.value);
  mc.save();
  mc.lineCap = 'round';
  mc.lineJoin = 'round';
  const radius = size / 2;
  // Create radial gradient for soft edges
  const g = mc.createRadialGradient(0, 0, radius * soft, 0, 0, radius);
  if (erase) {
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,1)');
  } else {
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(255,255,255,1)');
  }
  // Draw along the path by stamping circles
  const dx = imgX - prevImgX;
  const dy = imgY - prevImgY;
  const dist = Math.hypot(dx, dy) || 1;
  const step = Math.max(1, radius * 0.5);
  for (let t = 0; t <= dist; t += step) {
    const x = prevImgX + (dx * t) / dist;
    const y = prevImgY + (dy * t) / dist;
    mc.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    mc.translate(x, y);
    mc.fillStyle = g;
    mc.beginPath();
    mc.arc(0, 0, radius, 0, Math.PI * 2);
    mc.fill();
    mc.setTransform(1, 0, 0, 1, 0, 0);
  }
  mc.restore();
}

function applyBcs(ctxTarget, srcCanvas, maskCanvas, params) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  if (w === 0 || h === 0) return;
  // Draw source into target first
  ctxTarget.clearRect(0, 0, w, h);
  // Apply mask by drawing image then composite with mask alpha
  // Approach: create temporary with masked alpha using destination-in
  const tmp = document.createElement('canvas');
  tmp.width = w; tmp.height = h;
  const tctx = tmp.getContext('2d');
  tctx.drawImage(srcCanvas, 0, 0);
  if (maskCanvas) {
    tctx.globalCompositeOperation = 'destination-in';
    tctx.drawImage(maskCanvas, 0, 0);
    tctx.globalCompositeOperation = 'source-over';
  }

  const imgData = tctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const br = Number(params?.brightness || 0) / 100; // -1..1
  const ct = Number(params?.contrast || 0) / 100;   // -1..1
  const st = Number(params?.saturation || 0) / 100; // -1..1

  const contrastFactor = (1 + ct);
  const sat = st; // use linear saturation amount

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];
    // brightness (additive on linear-ish scale)
    r = r + br * 255;
    g = g + br * 255;
    b = b + br * 255;
    // contrast about mid gray 128
    r = (r - 128) * contrastFactor + 128;
    g = (g - 128) * contrastFactor + 128;
    b = (b - 128) * contrastFactor + 128;
    // saturation via luma
    const gray = 0.3086 * r + 0.6094 * g + 0.0820 * b;
    r = gray + (r - gray) * (1 + sat);
    g = gray + (g - gray) * (1 + sat);
    b = gray + (b - gray) * (1 + sat);
    d[i] = Math.max(0, Math.min(255, r));
    d[i + 1] = Math.max(0, Math.min(255, g));
    d[i + 2] = Math.max(0, Math.min(255, b));
    // alpha stays
  }
  tctx.putImageData(imgData, 0, 0);
  ctxTarget.drawImage(tmp, 0, 0);
}

function applyFilter(ctxTarget, srcCanvas, maskCanvas, params) {
  const w = srcCanvas.width, h = srcCanvas.height;
  if (w === 0 || h === 0) return;
  ctxTarget.clearRect(0, 0, w, h);
  const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
  const tctx = tmp.getContext('2d');
  if (params.type === 'blur') {
    const px = Math.max(0, (params.amount || 0)) / 8;
    tctx.filter = `blur(${px.toFixed(2)}px)`;
    tctx.drawImage(srcCanvas, 0, 0);
  } else if (params.type === 'sharpen') {
    const k = Math.max(0, (params.amount || 0)) / 100;
    const base = document.createElement('canvas'); base.width = w; base.height = h;
    const bctx = base.getContext('2d'); bctx.drawImage(srcCanvas, 0, 0);
    const blur = document.createElement('canvas'); blur.width = w; blur.height = h;
    const blx = blur.getContext('2d'); blx.filter = 'blur(2px)'; blx.drawImage(srcCanvas, 0, 0);
    const A = bctx.getImageData(0, 0, w, h);
    const B = blx.getImageData(0, 0, w, h);
    const da = A.data, db = B.data;
    for (let i = 0; i < da.length; i += 4) {
      da[i] = Math.min(255, Math.max(0, da[i] + (da[i] - db[i]) * k));
      da[i+1] = Math.min(255, Math.max(0, da[i+1] + (da[i+1] - db[i+1]) * k));
      da[i+2] = Math.min(255, Math.max(0, da[i+2] + (da[i+2] - db[i+2]) * k));
    }
    bctx.putImageData(A, 0, 0);
    tctx.drawImage(base, 0, 0);
  } else {
    tctx.drawImage(srcCanvas, 0, 0);
    const img = tctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i], g = d[i+1], b = d[i+2];
      if (params.type === 'grayscale') {
        const y = 0.299*r + 0.587*g + 0.114*b; r = g = b = y;
      } else if (params.type === 'sepia') {
        const tr = 0.393*r + 0.769*g + 0.189*b;
        const tg = 0.349*r + 0.686*g + 0.168*b;
        const tb = 0.272*r + 0.534*g + 0.131*b;
        r = tr; g = tg; b = tb;
      } else if (params.type === 'invert') {
        r = 255 - r; g = 255 - g; b = 255 - b;
      }
      d[i] = Math.max(0, Math.min(255, r));
      d[i+1] = Math.max(0, Math.min(255, g));
      d[i+2] = Math.max(0, Math.min(255, b));
    }
    tctx.putImageData(img, 0, 0);
  }
  if (maskCanvas) {
    tctx.globalCompositeOperation = 'destination-in';
    tctx.drawImage(maskCanvas, 0, 0);
    tctx.globalCompositeOperation = 'source-over';
  }
  ctxTarget.drawImage(tmp, 0, 0);
}

function compositeDocumentTo(canvasOut) {
  const doc = state.document;
  if (!doc) return;
  const w = doc.width, h = doc.height;
  canvasOut.width = w; canvasOut.height = h;
  const out = canvasOut.getContext('2d');
  out.clearRect(0, 0, w, h);
  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    if (layer.type === 'pixel') {
      // Render layer to temp
      const lay = document.createElement('canvas'); lay.width = w; lay.height = h;
      const lctx = lay.getContext('2d');
      lctx.drawImage(layer.image, 0, 0);
      if (layer.mask) {
        lctx.globalCompositeOperation = 'destination-in';
        lctx.drawImage(layer.mask, 0, 0);
        lctx.globalCompositeOperation = 'source-over';
      }
      if (layer.clipped) {
        // clip to current composite alpha
        lctx.globalCompositeOperation = 'destination-in';
        lctx.drawImage(canvasOut, 0, 0);
        lctx.globalCompositeOperation = 'source-over';
      }
      out.save();
      out.globalAlpha = layer.opacity;
      out.globalCompositeOperation = layer.blend || 'source-over';
      out.drawImage(lay, 0, 0);
      out.restore();
    } else if (layer.type === 'adjustment') {
      // Snapshot current out
      const cur = document.createElement('canvas');
      cur.width = w; cur.height = h;
      cur.getContext('2d').drawImage(canvasOut, 0, 0);
      // Build adjusted image limited by layer.mask
      const adj = document.createElement('canvas');
      adj.width = w; adj.height = h;
      const adjCtx = adj.getContext('2d');
      applyBcs(adjCtx, cur, layer.mask || null, layer.params || { brightness: 0, contrast: 0, saturation: 0 });
      if (layer.clipped) {
        adjCtx.globalCompositeOperation = 'destination-in';
        adjCtx.drawImage(cur, 0, 0);
        adjCtx.globalCompositeOperation = 'source-over';
      }
      // Composite adjusted over original with blend/opacity
      out.save();
      out.globalAlpha = layer.opacity;
      out.globalCompositeOperation = layer.blend || 'source-over';
      out.drawImage(adj, 0, 0);
      out.restore();
    } else if (layer.type === 'filter') {
      const cur = document.createElement('canvas'); cur.width = w; cur.height = h;
      cur.getContext('2d').drawImage(canvasOut, 0, 0);
      const adj = document.createElement('canvas'); adj.width = w; adj.height = h;
      const adjCtx = adj.getContext('2d');
      applyFilter(adjCtx, cur, layer.mask || null, layer.params || { type: 'grayscale', amount: 40 });
      if (layer.clipped) {
        adjCtx.globalCompositeOperation = 'destination-in';
        adjCtx.drawImage(cur, 0, 0);
        adjCtx.globalCompositeOperation = 'source-over';
      }
      out.save();
      out.globalAlpha = layer.opacity;
      out.globalCompositeOperation = layer.blend || 'source-over';
      out.drawImage(adj, 0, 0);
      out.restore();
    }
  }
}

function render() {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.translate(state.view.x, state.view.y);
  ctx.scale(state.view.zoom, state.view.zoom);
  if (state.document) {
    // Composite full document (includes adjustment layers)
    const comp = document.createElement('canvas');
    compositeDocumentTo(comp);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(comp, 0, 0);

    // Draw crop rect overlay if active
    if (state.tool === 'crop' && state.cropRect) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(0, 0, state.document.width, state.document.height);
      ctx.clearRect(state.cropRect.x, state.cropRect.y, state.cropRect.w, state.cropRect.h);
      ctx.strokeStyle = '#4aa3ff';
      ctx.lineWidth = 1 / state.view.zoom;
      ctx.strokeRect(state.cropRect.x, state.cropRect.y, state.cropRect.w, state.cropRect.h);
      ctx.restore();
    }

    // Draw selection overlay
    if (state.selection && state.selection.active) {
      ctx.save();
      ctx.setLineDash([4 / state.view.zoom, 4 / state.view.zoom]);
      ctx.lineWidth = 1 / state.view.zoom;
      ctx.strokeStyle = '#60a5fa';
      if (state.selection.mode === 'rect' && state.selection.rect) {
        const r = state.selection.rect;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
      } else if (state.selection.mode === 'lasso' && state.selection.points.length) {
        const pts = state.selection.points;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

function resizeCanvasToDisplaySize() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const width = Math.max(300, Math.floor(rect.width * dpr));
  const height = Math.max(300, Math.floor(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    render();
  }
}

// Event handlers
fileInput.addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const imgURL = URL.createObjectURL(file);
  const img = new Image();
  img.src = imgURL;
  try {
    if (img.decode) {
      await img.decode();
    } else {
      await new Promise((res, rej) => { img.onload = () => res(); img.onerror = rej; });
    }
  } catch (err) {
    console.warn('Image decode warning:', err);
  }
  let bmpLike = null;
  try {
    if (typeof createImageBitmap === 'function') {
      bmpLike = await createImageBitmap(img);
    } else {
      throw new Error('createImageBitmap not available');
    }
  } catch (err) {
    console.warn('createImageBitmap failed, using canvas fallback:', err);
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width;
    c.height = img.naturalHeight || img.height;
    const cctx = c.getContext('2d');
    cctx.drawImage(img, 0, 0);
    bmpLike = c;
  }
  // Create new document with one background layer
  const w = bmpLike.width, h = bmpLike.height;
  const base = document.createElement('canvas');
  base.width = w; base.height = h;
  base.getContext('2d').drawImage(bmpLike, 0, 0);
  state.document = {
    width: w,
    height: h,
    activeLayerId: 'bg',
    layers: [{ id: 'bg', name: 'Background', type: 'pixel', visible: true, opacity: 1, blend: 'source-over', image: base, mask: null }]
  };
  docNameEl && (docNameEl.textContent = file.name || 'Tài liệu');
  hint.style.display = 'none';
  exportBtn.disabled = false;
  state.history = [];
  state.future = [];
  brightnessEl.value = '0'; contrastEl.value = '0'; saturationEl.value = '0';
  resetViewToFit();
  renderLayersList();
  render();
  renderHistory();
});

async function startWebcam() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    webcamStream = stream;
    webcamVideo.srcObject = stream;
    webcamModal.hidden = false;
  } catch (err) {
    alert('Không thể truy cập webcam: ' + err.message);
  }
}

function stopWebcam() {
  if (webcamStream) {
    for (const t of webcamStream.getTracks()) t.stop();
    webcamStream = null;
  }
  if (webcamVideo) webcamVideo.srcObject = null;
  if (webcamModal) webcamModal.hidden = true;
}

function captureWebcamFrame() {
  if (!webcamVideo || webcamVideo.readyState < 2) return null;
  const w = webcamVideo.videoWidth;
  const h = webcamVideo.videoHeight;
  if (!w || !h) return null;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(webcamVideo, 0, 0, w, h);
  return c;
}

async function addImageLayerFromCanvas(srcCanvas) {
  if (!state.document) return;
  const c = document.createElement('canvas');
  c.width = state.document.width; c.height = state.document.height;
  const cx = c.getContext('2d');
  const iw = srcCanvas.width, ih = srcCanvas.height;
  const scale = Math.min(c.width / iw, c.height / ih);
  const dw = Math.floor(iw * scale), dh = Math.floor(ih * scale);
  const dx = Math.floor((c.width - dw) / 2), dy = Math.floor((c.height - dh) / 2);
  cx.drawImage(srcCanvas, 0, 0, iw, ih, dx, dy, dw, dh);
  pushHistory('Thêm layer ảnh (webcam)');
  const id = 'L' + Math.random().toString(36).slice(2, 7);
  const layer = { id, name: 'Webcam', visible: true, opacity: 1, blend: 'source-over', image: c, mask: null };
  state.document.layers.push(layer);
  state.document.activeLayerId = id;
  renderLayersList();
  render();
}

webcamOpenBtn && webcamOpenBtn.addEventListener('click', () => {
  startWebcam();
});
webcamCloseBtn && webcamCloseBtn.addEventListener('click', stopWebcam);
webcamCancelBtn && webcamCancelBtn.addEventListener('click', stopWebcam);
webcamCaptureBtn && webcamCaptureBtn.addEventListener('click', async () => {
  const frame = captureWebcamFrame();
  if (!frame) { alert('Chưa sẵn sàng hình từ webcam'); return; }
  if (webcamAsLayer && webcamAsLayer.checked && state.document) {
    await addImageLayerFromCanvas(frame);
  } else {
    // Tạo tài liệu mới từ ảnh webcam
    const w = frame.width, h = frame.height;
    const base = document.createElement('canvas'); base.width = w; base.height = h;
    base.getContext('2d').drawImage(frame, 0, 0);
    state.document = {
      width: w,
      height: h,
      activeLayerId: 'bg',
      layers: [{ id: 'bg', name: 'Background', type: 'pixel', visible: true, opacity: 1, blend: 'source-over', image: base, mask: null }]
    };
    hint.style.display = 'none';
    exportBtn.disabled = false;
    state.history = []; state.future = []; state.historyLabels = [];
    docNameEl && (docNameEl.textContent = 'Webcam');
    resetViewToFit();
    renderLayersList(); renderHistory(); render();
  }
  stopWebcam();
});

tools.forEach(btn => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

function updateActiveAdjustment(key, value) {
  const l = getActiveLayer();
  if (!l || l.type !== 'adjustment') return;
  l.params = l.params || { brightness: 0, contrast: 0, saturation: 0 };
  l.params[key] = value;
  render();
}
brightnessEl.addEventListener('input', () => updateActiveAdjustment('brightness', Number(brightnessEl.value)));
contrastEl.addEventListener('input', () => updateActiveAdjustment('contrast', Number(contrastEl.value)));
saturationEl.addEventListener('input', () => updateActiveAdjustment('saturation', Number(saturationEl.value)));

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);

exportBtn.addEventListener('click', () => {
  if (!state.document) return;
  // Render at full image resolution to a temp canvas for export
  const w = state.document.width;
  const h = state.document.height;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const octx = out.getContext('2d');
  const comp = document.createElement('canvas');
  compositeDocumentTo(comp);
  octx.drawImage(comp, 0, 0);
  // crop if any
  let exportCanvas = out;
  if (state.cropRect) {
    const c = document.createElement('canvas');
    c.width = state.cropRect.w;
    c.height = state.cropRect.h;
    const cctx = c.getContext('2d');
    cctx.drawImage(out, state.cropRect.x, state.cropRect.y, state.cropRect.w, state.cropRect.h, 0, 0, c.width, c.height);
    exportCanvas = c;
  }
  const url = exportCanvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = 'edited.png';
  a.click();
});

// Pointer interactions
let lastImgPos = null;
canvas.addEventListener('pointerdown', (e) => {
  if (!state.document) return;
  canvas.setPointerCapture(e.pointerId);
  state.pointer.down = true;
  const rect = canvas.getBoundingClientRect();
  const vx = (e.clientX - rect.left) * (canvas.width / rect.width);
  const vy = (e.clientY - rect.top) * (canvas.height / rect.height);
  const { x, y } = viewToImage(vx, vy);
  lastImgPos = { x, y };
  posLabel.textContent = `x: ${x.toFixed(0)}, y: ${y.toFixed(0)}`;

  if (state.tool === 'crop') {
    state.cropRect = { x: Math.floor(x), y: Math.floor(y), w: 0, h: 0 };
    applyCropBtn.disabled = false;
    cancelCropBtn.disabled = false;
    pushHistory('Bắt đầu cắt');
  }
  if (state.tool === 'brush' || state.tool === 'eraser') {
    const layer = getActiveLayer();
    if (!layer) return;
    ensureLayerMask(layer);
    pushHistory(state.tool === 'brush' ? 'Vẽ mask' : 'Tẩy mask');
  }
  if (state.tool === 'select-rect') {
    state.selection.mode = 'rect';
    state.selection.active = true;
    state.selection.rect = { x, y, w: 0, h: 0 };
  }
  if (state.tool === 'lasso') {
    state.selection.mode = 'lasso';
    state.selection.active = true;
    state.selection.points = [{ x, y }];
  }
  render();
});

canvas.addEventListener('pointermove', (e) => {
  if (!state.document) return;
  const rect = canvas.getBoundingClientRect();
  const vx = (e.clientX - rect.left) * (canvas.width / rect.width);
  const vy = (e.clientY - rect.top) * (canvas.height / rect.height);
  const { x, y } = viewToImage(vx, vy);
  posLabel.textContent = `x: ${x.toFixed(0)}, y: ${y.toFixed(0)}`;
  if (!state.pointer.down) return;

  if (state.tool === 'hand') {
    // Pan
    const dx = e.movementX * (canvas.width / rect.width);
    const dy = e.movementY * (canvas.height / rect.height);
    state.view.x += dx;
    state.view.y += dy;
    render();
  } else if (state.tool === 'crop' && state.cropRect) {
    state.cropRect.w = Math.floor(x - state.cropRect.x);
    state.cropRect.h = Math.floor(y - state.cropRect.y);
    render();
  } else if (state.tool === 'brush' || state.tool === 'eraser') {
    const layer = getActiveLayer();
    if (!layer) return;
    ensureLayerMask(layer);
    drawMaskStroke(layer.mask, x, y, lastImgPos.x, lastImgPos.y, state.tool === 'eraser');
    lastImgPos = { x, y };
    render();
  } else if (state.tool === 'liquify') {
    const layer = getActiveLayer(); if (!layer || layer.type !== 'pixel') return;
    const r = Math.max(4, Number(brushSize.value) / 2);
    liquifyStroke(layer, lastImgPos.x, lastImgPos.y, x, y, r);
    lastImgPos = { x, y };
    render();
  } else if (state.tool === 'select-rect' && state.selection.active && state.selection.rect) {
    state.selection.rect.w = Math.floor(x - state.selection.rect.x);
    state.selection.rect.h = Math.floor(y - state.selection.rect.y);
    render();
  } else if (state.tool === 'lasso' && state.selection.active && state.selection.points) {
    const pts = state.selection.points;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last.x - x, last.y - y) > 2) pts.push({ x, y });
    render();
  }
});

canvas.addEventListener('pointerup', (e) => {
  state.pointer.down = false;
  if (state.tool === 'select-rect') {
    // keep selection active until applied or cleared
  }
});

canvas.addEventListener('wheel', (e) => {
  if (!state.document) return;
  e.preventDefault();
  const delta = Math.sign(e.deltaY);
  const factor = 1 - delta * 0.1; // zoom step
  const rect = canvas.getBoundingClientRect();
  const vx = (e.clientX - rect.left) * (canvas.width / rect.width);
  const vy = (e.clientY - rect.top) * (canvas.height / rect.height);
  const imgPt = viewToImage(vx, vy);
  state.view.zoom = Math.max(0.05, Math.min(8, state.view.zoom * factor));
  updateZoomLabel();
  // Keep cursor anchored: x = vx - imgX * zoom
  state.view.x = vx - imgPt.x * state.view.zoom;
  state.view.y = vy - imgPt.y * state.view.zoom;
  render();
}, { passive: false });

applyCropBtn.addEventListener('click', () => {
  if (!state.document || !state.cropRect) return;
  // Normalize rect
  let { x, y, w, h } = state.cropRect;
  if (w < 0) { x += w; w = -w; }
  if (h < 0) { y += h; h = -h; }
  x = Math.max(0, Math.min(state.document.width - 1, Math.floor(x)));
  y = Math.max(0, Math.min(state.document.height - 1, Math.floor(y)));
  w = Math.max(1, Math.min(state.document.width - x, Math.floor(w)));
  h = Math.max(1, Math.min(state.document.height - y, Math.floor(h)));

  // Crop each layer image and mask
  for (const layer of state.document.layers) {
    if (layer.type === 'pixel') {
      const src = document.createElement('canvas');
      src.width = layer.image.width; src.height = layer.image.height;
      src.getContext('2d').drawImage(layer.image, 0, 0);
      const cropped = document.createElement('canvas');
      cropped.width = w; cropped.height = h;
      cropped.getContext('2d').drawImage(src, x, y, w, h, 0, 0, w, h);
      layer.image = cropped;
    }
    if (layer.mask) {
      const msrc = document.createElement('canvas');
      msrc.width = layer.mask.width; msrc.height = layer.mask.height;
      msrc.getContext('2d').drawImage(layer.mask, 0, 0);
      const mnew = document.createElement('canvas');
      mnew.width = w; mnew.height = h;
      mnew.getContext('2d').drawImage(msrc, x, y, w, h, 0, 0, w, h);
      layer.mask = mnew;
    }
  }
  state.document.width = w;
  state.document.height = h;
  state.cropRect = null;
  applyCropBtn.disabled = true;
  cancelCropBtn.disabled = true;
  resetViewToFit();
  render();
});

cancelCropBtn.addEventListener('click', () => {
  state.cropRect = null;
  applyCropBtn.disabled = true;
  cancelCropBtn.disabled = true;
  render();
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (e.key.toLowerCase() === 'h') { setTool('hand'); }
  if (e.key.toLowerCase() === 'b') { setTool('brush'); }
  if (e.key.toLowerCase() === 'e') { setTool('eraser'); }
  if (e.key.toLowerCase() === 'c') { setTool('crop'); }
  if (e.key.toLowerCase() === 'm') { setTool('select-rect'); }
  if (e.key.toLowerCase() === 'l') { setTool('lasso'); }
  if (e.key === 'Enter' && state.selection.mode === 'lasso' && state.selection.points.length > 2) {
    // close polygon
    state.selection.active = true;
  }
  if (e.key.toLowerCase() === 'w') { setTool('liquify'); }
  if (e.key === 'Enter' && state.tool === 'crop' && state.cropRect) { applyCropBtn.click(); }
});

// Layout
function onResize() {
  resizeCanvasToDisplaySize();
  if (state.document) {
    resetViewToFit();
  }
}
window.addEventListener('resize', onResize);
onResize();

// Initial tool
setTool('hand');

// Theme toggle
themeToggle && themeToggle.addEventListener('click', () => {
  const body = document.body;
  const dark = body.getAttribute('data-theme') === 'dark';
  body.setAttribute('data-theme', dark ? '' : 'dark');
});

// Selection panel
selFeatherEl && selFeatherEl.addEventListener('input', () => {
  state.selection.feather = Number(selFeatherEl.value || 0);
});

function pathToMaskCanvas(sel, w, h) {
  const m = document.createElement('canvas');
  m.width = w; m.height = h;
  const mc = m.getContext('2d');
  mc.fillStyle = '#000';
  mc.fillRect(0, 0, w, h);
  mc.fillStyle = '#fff';
  if (sel.mode === 'rect' && sel.rect) {
    let { x, y, w: rw, h: rh } = sel.rect;
    if (rw < 0) { x += rw; rw = -rw; }
    if (rh < 0) { y += rh; rh = -rh; }
    mc.fillRect(Math.floor(x), Math.floor(y), Math.floor(rw), Math.floor(rh));
  } else if (sel.mode === 'lasso' && sel.points.length > 2) {
    mc.beginPath();
    mc.moveTo(sel.points[0].x, sel.points[0].y);
    for (let i = 1; i < sel.points.length; i++) mc.lineTo(sel.points[i].x, sel.points[i].y);
    mc.closePath();
    mc.fill();
  }
  // feather
  const f = Math.max(0, sel.feather|0);
  if (f > 0) {
    const blurred = document.createElement('canvas');
    blurred.width = w; blurred.height = h;
    const bctx = blurred.getContext('2d');
    bctx.filter = `blur(${f}px)`;
    bctx.drawImage(m, 0, 0);
    return blurred;
  }
  return m;
}

selToMaskBtn && selToMaskBtn.addEventListener('click', () => {
  const l = getActiveLayer(); if (!l || !state.selection.active) return;
  const maskFromSel = pathToMaskCanvas(state.selection, state.document.width, state.document.height);
  pushHistory('Tạo mask từ vùng chọn');
  l.mask = maskFromSel;
  state.selection = { mode: null, active: false, rect: null, points: [], feather: state.selection.feather };
  renderLayersList();
  render();
});

selClearBtn && selClearBtn.addEventListener('click', () => {
  state.selection = { mode: null, active: false, rect: null, points: [], feather: state.selection.feather };
  render();
});

// Double-click to apply crop
canvas.addEventListener('dblclick', () => {
  if (state.tool === 'crop' && state.cropRect) applyCropBtn.click();
});

// Liquify (simple local warp)
function liquifyStroke(layer, x0, y0, x1, y1, r) {
  const img = layer.image;
  const ctxl = img.getContext('2d');
  const dx = x1 - x0, dy = y1 - y0;
  const dist = Math.hypot(dx, dy) || 1;
  const steps = Math.max(1, Math.floor(dist / Math.max(1, r * 0.75)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const cx0 = x0 + dx * (t - 1/steps);
    const cy0 = y0 + dy * (t - 1/steps);
    const cx1 = x0 + dx * t;
    const cy1 = y0 + dy * t;
    const sx = Math.floor(cx0 - r), sy = Math.floor(cy0 - r);
    const size = Math.ceil(r * 2);
    const tmp = document.createElement('canvas'); tmp.width = size; tmp.height = size;
    tmp.getContext('2d').drawImage(img, sx, sy, size, size, 0, 0, size, size);
    ctxl.save();
    ctxl.beginPath(); ctxl.arc(cx1, cy1, r, 0, Math.PI * 2); ctxl.clip();
    ctxl.drawImage(tmp, 0, 0, size, size, sx + (cx1 - cx0), sy + (cy1 - cy0), size, size);
    ctxl.restore();
  }
}

// Filter panel
const filterTypeEl = document.getElementById('filter-type');
const filterAmountEl = document.getElementById('filter-amount');
const addFilterLayerBtn = document.getElementById('add-filter-layer');
const updateFilterLayerBtn = document.getElementById('update-filter-layer');
addFilterLayerBtn && addFilterLayerBtn.addEventListener('click', () => {
  if (!state.document) return;
  pushHistory('Thêm bộ lọc');
  const id = 'Flt' + Math.random().toString(36).slice(2,6);
  const layer = { id, name: 'Filter', type: 'filter', visible: true, opacity: 1, blend: 'source-over', params: { type: filterTypeEl.value, amount: Number(filterAmountEl.value) }, mask: null };
  state.document.layers.push(layer);
  state.document.activeLayerId = id;
  renderLayersList();
  render();
});
updateFilterLayerBtn && updateFilterLayerBtn.addEventListener('click', () => {
  const l = getActiveLayer(); if (!l || l.type !== 'filter') return;
  l.params = { type: filterTypeEl.value, amount: Number(filterAmountEl.value) };
  render();
});

// AI demo buttons (non-ML approximations)
const aiUpscale2xBtn = document.getElementById('ai-upscale-2x');
const aiAutoBeautyBtn = document.getElementById('ai-auto-beauty');
aiUpscale2xBtn && aiUpscale2xBtn.addEventListener('click', () => {
  if (!state.document) return;
  pushHistory('Upscale 2x');
  state.document.width *= 2; state.document.height *= 2;
  for (const layer of state.document.layers) {
    if (layer.type === 'pixel') {
      const c = document.createElement('canvas'); c.width = layer.image.width * 2; c.height = layer.image.height * 2;
      const cx = c.getContext('2d'); cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
      cx.drawImage(layer.image, 0, 0, c.width, c.height);
      layer.image = c;
    }
    if (layer.mask) {
      const m = document.createElement('canvas'); m.width = layer.mask.width * 2; m.height = layer.mask.height * 2;
      const mc = m.getContext('2d'); mc.imageSmoothingEnabled = true; mc.imageSmoothingQuality = 'high';
      mc.drawImage(layer.mask, 0, 0, m.width, m.height);
      layer.mask = m;
    }
  }
  resetViewToFit(); renderLayersList(); render();
});
aiAutoBeautyBtn && aiAutoBeautyBtn.addEventListener('click', () => {
  if (!state.document) return;
  pushHistory('Làm đẹp nhanh');
  const adjId = 'Adj' + Math.random().toString(36).slice(2,5);
  const fltId = 'Flt' + Math.random().toString(36).slice(2,5);
  state.document.layers.push({ id: adjId, name: 'Auto Adjust', type: 'adjustment', visible: true, opacity: 1, blend: 'soft-light', params: { brightness: 8, contrast: 10, saturation: 8 }, mask: null });
  state.document.layers.push({ id: fltId, name: 'Sharpen', type: 'filter', visible: true, opacity: 0.6, blend: 'overlay', params: { type: 'sharpen', amount: 40 }, mask: null });
  state.document.activeLayerId = fltId;
  renderLayersList(); render();
});

// ---------- Layers UI ----------
const layersListEl = document.getElementById('layers-list');
const addLayerBtn = document.getElementById('add-layer-btn');
const fileLayerInput = document.getElementById('file-layer-input');
const addAdjBtn = document.getElementById('add-adj-btn');
const layerControls = document.getElementById('layer-controls');
const layerOpacityEl = document.getElementById('layer-opacity');
const layerBlendEl = document.getElementById('layer-blend');
const layerClippedEl = document.getElementById('layer-clipped');
const layerUpBtn = document.getElementById('layer-up');
const layerDownBtn = document.getElementById('layer-down');
const layerDelBtn = document.getElementById('layer-del');
const layerRenameBtn = document.getElementById('layer-rename');
const layerDupBtn = document.getElementById('layer-dup');
const layerAddMaskBtn = document.getElementById('layer-add-mask');
const layerInvertMaskBtn = document.getElementById('layer-invert-mask');

function getActiveLayer() {
  if (!state.document) return null;
  return state.document.layers.find(l => l.id === state.document.activeLayerId) || null;
}

function renderLayersList() {
  layersListEl.innerHTML = '';
  if (!state.document) return;
  // Show topmost first (last in array renders on top)
  const layers = [...state.document.layers].map((l, idx) => ({ l, idx }));
  layers.reverse();
  layers.forEach(({ l }) => {
    const item = document.createElement('div');
    item.className = 'layer-item' + (l.id === state.document.activeLayerId ? ' active' : '');
    const eye = document.createElement('button');
    eye.className = 'eye' + (l.visible ? '' : ' hidden');
    eye.textContent = l.visible ? '👁' : '🚫';
    eye.title = 'Ẩn/Hiện';
    eye.onclick = () => { l.visible = !l.visible; renderLayersList(); render(); };
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = l.name + (l.type === 'adjustment' ? ' (Adj)' : '');
    const up = document.createElement('button');
    up.className = 'btn-mini'; up.textContent = '⬆'; up.title = 'Đưa lên';
    up.onclick = () => moveLayer(l.id, 1);
    const down = document.createElement('button');
    down.className = 'btn-mini'; down.textContent = '⬇'; down.title = 'Đưa xuống';
    down.onclick = () => moveLayer(l.id, -1);
    item.appendChild(eye);
    item.appendChild(name);
    item.appendChild(up);
    item.appendChild(down);
    item.onclick = () => {
      state.document.activeLayerId = l.id;
      layerControls.hidden = false;
      layerOpacityEl.value = String(Math.round((l.opacity ?? 1) * 100));
      layerBlendEl.value = l.blend || 'source-over';
      renderLayersList();
      syncAdjustmentPanel();
    };
    layersListEl.appendChild(item);
  });
  const active = getActiveLayer();
  if (active) {
    layerControls.hidden = false;
    layerOpacityEl.value = String(Math.round((active.opacity ?? 1) * 100));
    layerBlendEl.value = active.blend || 'source-over';
    layerClippedEl.checked = !!active.clipped;
  } else {
    layerControls.hidden = true;
  }
}

function moveLayer(id, dir) {
  // dir=1 move up (towards top), dir=-1 down
  const arr = state.document.layers;
  const idx = arr.findIndex(l => l.id === id);
  if (idx < 0) return;
  const newIdx = Math.max(0, Math.min(arr.length - 1, idx + dir));
  if (newIdx === idx) return;
  pushHistory();
  const [l] = arr.splice(idx, 1);
  arr.splice(newIdx, 0, l);
  renderLayersList();
  render();
}

function addEmptyLayer() {
  if (!state.document) return;
  pushHistory();
  const id = 'L' + Math.random().toString(36).slice(2, 7);
  const c = document.createElement('canvas');
  c.width = state.document.width; c.height = state.document.height;
  const layer = { id, name: 'Layer ' + id, visible: true, opacity: 1, blend: 'source-over', image: c, mask: null };
  state.document.layers.push(layer);
  state.document.activeLayerId = id;
  renderLayersList();
  render();
}

async function addImageLayerFromFile(file) {
  if (!state.document || !file) return;
  const url = URL.createObjectURL(file);
  const img = new Image(); img.src = url;
  await (img.decode ? img.decode() : new Promise((res, rej) => { img.onload = res; img.onerror = rej; }));
  const c = document.createElement('canvas');
  c.width = state.document.width; c.height = state.document.height;
  const cx = c.getContext('2d');
  // Center-fit image into document
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const scale = Math.min(c.width / iw, c.height / ih);
  const dw = Math.floor(iw * scale), dh = Math.floor(ih * scale);
  const dx = Math.floor((c.width - dw) / 2), dy = Math.floor((c.height - dh) / 2);
  cx.drawImage(img, 0, 0, iw, ih, dx, dy, dw, dh);
  pushHistory();
  const id = 'L' + Math.random().toString(36).slice(2, 7);
  const layer = { id, name: file.name || 'Image Layer', visible: true, opacity: 1, blend: 'source-over', image: c, mask: null };
  state.document.layers.push(layer);
  state.document.activeLayerId = id;
  renderLayersList();
  render();
}

function addAdjustmentLayer() {
  if (!state.document) return;
  pushHistory();
  const id = 'Adj' + Math.random().toString(36).slice(2, 6);
  const layer = { id, name: 'Adjustment', type: 'adjustment', visible: true, opacity: 1, blend: 'source-over', params: { brightness: 0, contrast: 0, saturation: 0 }, mask: null };
  state.document.layers.push(layer);
  state.document.activeLayerId = id;
  renderLayersList();
  syncAdjustmentPanel();
  render();
}

function deleteActiveLayer() {
  if (!state.document) return;
  const idx = state.document.layers.findIndex(l => l.id === state.document.activeLayerId);
  if (idx <= 0) { alert('Không thể xoá Background'); return; }
  pushHistory();
  state.document.layers.splice(idx, 1);
  state.document.activeLayerId = state.document.layers[Math.min(idx, state.document.layers.length - 1)].id;
  renderLayersList();
  render();
}

addLayerBtn.addEventListener('click', addEmptyLayer);
fileLayerInput.addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  await addImageLayerFromFile(f);
  fileLayerInput.value = '';
});
addAdjBtn.addEventListener('click', addAdjustmentLayer);
layerOpacityEl.addEventListener('input', () => {
  const l = getActiveLayer();
  if (!l) return;
  l.opacity = Number(layerOpacityEl.value) / 100;
  render();
});
layerBlendEl.addEventListener('change', () => {
  const l = getActiveLayer();
  if (!l) return;
  l.blend = layerBlendEl.value;
  render();
});
layerClippedEl.addEventListener('change', () => {
  const l = getActiveLayer();
  if (!l) return;
  l.clipped = layerClippedEl.checked;
  render();
});
layerUpBtn.addEventListener('click', () => { const l = getActiveLayer(); if (l) moveLayer(l.id, 1); });
layerDownBtn.addEventListener('click', () => { const l = getActiveLayer(); if (l) moveLayer(l.id, -1); });
layerDelBtn.addEventListener('click', deleteActiveLayer);

function syncAdjustmentPanel() {
  const l = getActiveLayer();
  const isAdj = !!(l && l.type === 'adjustment');
  brightnessEl.disabled = !isAdj;
  contrastEl.disabled = !isAdj;
  saturationEl.disabled = !isAdj;
  if (isAdj) {
    const p = l.params || { brightness: 0, contrast: 0, saturation: 0 };
    brightnessEl.value = String(p.brightness || 0);
    contrastEl.value = String(p.contrast || 0);
    saturationEl.value = String(p.saturation || 0);
  }
}

// Rename / Duplicate / Mask helpers
layerRenameBtn.addEventListener('click', () => {
  const l = getActiveLayer(); if (!l) return;
  const name = prompt('Tên layer:', l.name || 'Layer');
  if (name && name.trim()) { l.name = name.trim(); renderLayersList(); }
});

function cloneCanvas(c) {
  const nc = document.createElement('canvas');
  nc.width = c.width; nc.height = c.height;
  nc.getContext('2d').drawImage(c, 0, 0);
  return nc;
}

layerDupBtn.addEventListener('click', () => {
  const l = getActiveLayer(); if (!l) return;
  pushHistory();
  const id = (l.type === 'adjustment' ? 'Adj' : 'L') + Math.random().toString(36).slice(2, 7);
  const copy = {
    id,
    name: (l.name || 'Layer') + ' copy',
    type: l.type,
    visible: l.visible,
    opacity: l.opacity,
    blend: l.blend,
    clipped: l.clipped,
    params: l.type === 'adjustment' ? { ...(l.params || {}) } : undefined,
    image: l.type === 'pixel' ? cloneCanvas(l.image) : undefined,
    mask: l.mask ? cloneCanvas(l.mask) : null,
  };
  const arr = state.document.layers;
  const idx = arr.findIndex(x => x.id === l.id);
  arr.splice(idx + 1, 0, copy);
  state.document.activeLayerId = id;
  renderLayersList();
  render();
});

layerAddMaskBtn.addEventListener('click', () => {
  const l = getActiveLayer(); if (!l) return;
  ensureLayerMask(l);
  render();
});

layerInvertMaskBtn.addEventListener('click', () => {
  const l = getActiveLayer(); if (!l || !l.mask) return;
  const ctxm = l.mask.getContext('2d');
  const img = ctxm.getImageData(0, 0, l.mask.width, l.mask.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    // invert alpha by inverting grayscale mask. If mask was white/black, we invert RGB and alpha together.
    // Here we invert alpha based on red channel assuming mask is grayscale.
    const a = d[i + 3];
    d[i] = 255 - d[i];
    d[i + 1] = 255 - d[i + 1];
    d[i + 2] = 255 - d[i + 2];
    d[i + 3] = 255 - a;
  }
  ctxm.putImageData(img, 0, 0);
  render();
});
