import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { SkeletonUtils } from 'three/addons/utils/SkeletonUtils.js';

const MODEL_DEFS = [
  { name: 'Phoenix Bird', path: './models/phoenix.glb', autoSpin: true },
  { name: 'Fantasy Butterfly', path: './models/fantasy_butterfly.glb', autoSpin: false },
  { name: 'Minecraft Bee', path: './models/minecraft_bee.glb', autoSpin: true },
  { name: 'Minecraft Tree', path: './models/minecraft_tree.glb', autoSpin: true },
  { name: 'Crystal Heart', path: './models/crystal_heart.glb', autoSpin: false },
  { name: 'Animated Butterfly', path: './models/animated_butterfly.glb', autoSpin: false },
];

const els = {
  video: document.getElementById('camera'),
  canvas: document.getElementById('threeCanvas'),
  startLayer: document.getElementById('startLayer'),
  startBtn: document.getElementById('startBtn'),
  startStatus: document.getElementById('startStatus'),
  statusText: document.getElementById('statusText'),
  handsText: document.getElementById('handsText'),
  modeText: document.getElementById('modeText'),
  modelText: document.getElementById('modelText'),
  toast: document.getElementById('toast'),
};

const state = {
  started: false,
  handsReady: false,
  handCount: 0,
  mode: 'idle',
  pinchActive: false,
  pinchWasActive: false,
  pinchStartWorld: new THREE.Vector2(),
  pinchNowWorld: new THREE.Vector2(),
  pinchStartScreen: { x: 0, y: 0 },
  currentOp: null,
  boxes: [],
  preview: null,
  modelIndex: 0,
  flipX: true,
  lastPinchPoint: null,
};

const clock = new THREE.Clock();
const renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 2000);
camera.position.set(0, 0, 1000);
camera.lookAt(0, 0, 0);

const modelRoot = new THREE.Group();
scene.add(modelRoot);

const ambient = new THREE.AmbientLight(0xffffff, 1.18);
scene.add(ambient);
const keyLight = new THREE.DirectionalLight(0xffffff, 2.25);
keyLight.position.set(280, 420, 620);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0xffffff, 0.95);
fillLight.position.set(-360, -160, 420);
scene.add(fillLight);

const gltfLoader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
gltfLoader.setDRACOLoader(draco);
const modelCache = new Map();

function setHud() {
  els.handsText.textContent = String(state.handCount);
  els.modeText.textContent = state.mode;
  const model = MODEL_DEFS[state.modelIndex % MODEL_DEFS.length];
  els.modelText.textContent = model ? model.name : '-';
}

function showToast(text, hold = 1700) {
  els.toast.textContent = text;
  els.toast.classList.remove('hide');
  clearTimeout(showToast.t);
  showToast.t = setTimeout(() => els.toast.classList.add('hide'), hold);
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.left = -w / 2;
  camera.right = w / 2;
  camera.top = h / 2;
  camera.bottom = -h / 2;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

function worldFromNormalized(lm) {
  const xNorm = state.flipX ? 1 - lm.x : lm.x;
  const x = xNorm * window.innerWidth - window.innerWidth / 2;
  const y = window.innerHeight / 2 - lm.y * window.innerHeight;
  return new THREE.Vector2(x, y);
}

function screenFromWorld(v) {
  return { x: v.x + window.innerWidth / 2, y: window.innerHeight / 2 - v.y };
}

function normalizeRect(a, b) {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    w: Math.max(8, maxX - minX),
    h: Math.max(8, maxY - minY),
  };
}

function rectContainsWorld(rect, p) {
  return Math.abs(p.x - rect.x) <= rect.w / 2 && Math.abs(p.y - rect.y) <= rect.h / 2;
}

function nearCorner(rect, p) {
  const corners = [
    { key: 'tl', x: rect.x - rect.w / 2, y: rect.y + rect.h / 2, ax: rect.x + rect.w / 2, ay: rect.y - rect.h / 2 },
    { key: 'tr', x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, ax: rect.x - rect.w / 2, ay: rect.y - rect.h / 2 },
    { key: 'bl', x: rect.x - rect.w / 2, y: rect.y - rect.h / 2, ax: rect.x + rect.w / 2, ay: rect.y + rect.h / 2 },
    { key: 'br', x: rect.x + rect.w / 2, y: rect.y - rect.h / 2, ax: rect.x - rect.w / 2, ay: rect.y + rect.h / 2 },
  ];
  let best = null;
  let dBest = Infinity;
  for (const c of corners) {
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d < dBest) { dBest = d; best = c; }
  }
  return dBest < 58 ? best : null;
}

function createFrame(rect, preview = false) {
  const group = new THREE.Group();
  group.position.set(rect.x, rect.y, 0);
  group.userData.rect = { ...rect };
  const mat = new THREE.LineBasicMaterial({
    color: preview ? 0x8fc8ff : 0xffffff,
    transparent: true,
    opacity: preview ? 0.98 : 0.86,
    linewidth: 1,
  });
  const depth = Math.max(34, Math.min(rect.w, rect.h) * 0.16);
  const pts = [
    new THREE.Vector3(-rect.w / 2, -rect.h / 2, 0), new THREE.Vector3(rect.w / 2, -rect.h / 2, 0),
    new THREE.Vector3(rect.w / 2, -rect.h / 2, 0), new THREE.Vector3(rect.w / 2, rect.h / 2, 0),
    new THREE.Vector3(rect.w / 2, rect.h / 2, 0), new THREE.Vector3(-rect.w / 2, rect.h / 2, 0),
    new THREE.Vector3(-rect.w / 2, rect.h / 2, 0), new THREE.Vector3(-rect.w / 2, -rect.h / 2, 0),

    new THREE.Vector3(-rect.w / 2, -rect.h / 2, -depth), new THREE.Vector3(rect.w / 2, -rect.h / 2, -depth),
    new THREE.Vector3(rect.w / 2, -rect.h / 2, -depth), new THREE.Vector3(rect.w / 2, rect.h / 2, -depth),
    new THREE.Vector3(rect.w / 2, rect.h / 2, -depth), new THREE.Vector3(-rect.w / 2, rect.h / 2, -depth),
    new THREE.Vector3(-rect.w / 2, rect.h / 2, -depth), new THREE.Vector3(-rect.w / 2, -rect.h / 2, -depth),

    new THREE.Vector3(-rect.w / 2, -rect.h / 2, 0), new THREE.Vector3(-rect.w / 2, -rect.h / 2, -depth),
    new THREE.Vector3(rect.w / 2, -rect.h / 2, 0), new THREE.Vector3(rect.w / 2, -rect.h / 2, -depth),
    new THREE.Vector3(rect.w / 2, rect.h / 2, 0), new THREE.Vector3(rect.w / 2, rect.h / 2, -depth),
    new THREE.Vector3(-rect.w / 2, rect.h / 2, 0), new THREE.Vector3(-rect.w / 2, rect.h / 2, -depth),
  ];
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat));

  const cornerMat = new THREE.MeshBasicMaterial({ color: preview ? 0x9ed0ff : 0xffffff, transparent: true, opacity: preview ? 1 : .92 });
  const dotGeo = new THREE.SphereGeometry(Math.max(3.2, Math.min(rect.w, rect.h) * 0.012), 12, 8);
  const cornerPositions = [
    [-rect.w / 2, -rect.h / 2, 4], [rect.w / 2, -rect.h / 2, 4], [rect.w / 2, rect.h / 2, 4], [-rect.w / 2, rect.h / 2, 4],
    [-rect.w / 2, -rect.h / 2, -depth], [rect.w / 2, -rect.h / 2, -depth], [rect.w / 2, rect.h / 2, -depth], [-rect.w / 2, rect.h / 2, -depth],
  ];
  for (const cp of cornerPositions) {
    const dot = new THREE.Mesh(dotGeo, cornerMat);
    dot.position.set(...cp);
    group.add(dot);
  }

  const panelMat = new THREE.MeshBasicMaterial({ color: 0x020816, transparent: true, opacity: preview ? 0.1 : 0.04, depthWrite: false });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(rect.w, rect.h), panelMat);
  panel.position.z = -depth - 1;
  group.add(panel);
  return group;
}

function disposeObject(object) {
  object.traverse((child) => {
    if (child.geometry) child.geometry.dispose?.();
    if (child.material) {
      if (Array.isArray(child.material)) child.material.forEach(m => m.dispose?.());
      else child.material.dispose?.();
    }
  });
}

function removePreview() {
  if (!state.preview) return;
  modelRoot.remove(state.preview);
  disposeObject(state.preview);
  state.preview = null;
}

function setPreview(rect) {
  removePreview();
  state.preview = createFrame(rect, true);
  modelRoot.add(state.preview);
}

function fitModelToRect(modelGroup, rect) {
  const box = new THREE.Box3().setFromObject(modelGroup);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z, 0.0001);
  const target = Math.max(42, Math.min(rect.w, rect.h) * 0.68);
  const scale = target / maxDim;
  modelGroup.scale.setScalar(scale);
  modelGroup.position.set(-center.x * scale, -center.y * scale, 48 - center.z * scale);
}

async function preloadModels() {
  els.statusText.textContent = 'Loading models...';
  await Promise.all(MODEL_DEFS.map(async (def) => {
    try {
      const gltf = await gltfLoader.loadAsync(def.path);
      modelCache.set(def.path, gltf);
    } catch (err) {
      console.error('Model load failed:', def.path, err);
    }
  }));
  els.statusText.textContent = 'Models ready';
}

async function createModelInstance(modelDef, rect) {
  const gltf = modelCache.get(modelDef.path) || await gltfLoader.loadAsync(modelDef.path);
  modelCache.set(modelDef.path, gltf);
  const holder = new THREE.Group();
  const clone = SkeletonUtils.clone(gltf.scene);

  clone.traverse((child) => {
    if (child.isMesh) {
      child.frustumCulled = false;
      if (child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((mat) => {
          if ('side' in mat) mat.side = THREE.DoubleSide;
          if ('transparent' in mat && mat.opacity < 1) mat.depthWrite = false;
          mat.needsUpdate = true;
        });
      }
    }
  });

  holder.add(clone);
  fitModelToRect(clone, rect);

  let mixer = null;
  if (gltf.animations?.length) {
    mixer = new THREE.AnimationMixer(clone);
    gltf.animations.forEach((clip) => {
      const action = mixer.clipAction(clip);
      action.play();
    });
  }
  return { holder, mixer, model: clone };
}

async function addBox(rect, modelIndex = state.modelIndex) {
  const def = MODEL_DEFS[modelIndex % MODEL_DEFS.length];
  const box = {
    id: crypto.randomUUID?.() || String(Date.now() + Math.random()),
    rect: { ...rect },
    modelIndex: modelIndex % MODEL_DEFS.length,
    group: new THREE.Group(),
    frame: null,
    model: null,
    mixer: null,
    spin: def.autoSpin,
  };
  box.frame = createFrame(rect, false);
  box.group.add(box.frame);
  box.group.userData.boxId = box.id;
  modelRoot.add(box.group);
  try {
    const inst = await createModelInstance(def, rect);
    box.model = inst.holder;
    box.mixer = inst.mixer;
    box.group.add(inst.holder);
  } catch (err) {
    console.error('Could not create model:', err);
    const fallback = new THREE.Mesh(
      new THREE.IcosahedronGeometry(Math.max(28, Math.min(rect.w, rect.h) * 0.24), 2),
      new THREE.MeshNormalMaterial()
    );
    fallback.position.set(rect.x, rect.y, 60);
    box.model = fallback;
    box.group.add(fallback);
  }
  state.boxes.push(box);
  state.modelIndex = (modelIndex + 1) % MODEL_DEFS.length;
  saveBoxes();
  showToast(`${def.name} terkunci`, 1200);
  setHud();
  return box;
}

function rebuildBoxVisual(box) {
  if (box.frame) {
    box.group.remove(box.frame);
    disposeObject(box.frame);
  }
  box.frame = createFrame(box.rect, false);
  box.group.add(box.frame);
  if (box.model) {
    box.model.traverse?.((child) => {
      if (child.isGroup || child.isObject3D) {}
    });
    const inner = box.model.children?.[0] || box.model;
    fitModelToRect(inner, box.rect);
  }
}

function saveBoxes() {
  const data = state.boxes.map(b => ({ rect: b.rect, modelIndex: b.modelIndex }));
  localStorage.setItem('pinch-box-studio-ultra-boxes', JSON.stringify(data));
}

async function restoreBoxes() {
  const raw = localStorage.getItem('pinch-box-studio-ultra-boxes');
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    for (const item of data) {
      await addBox(item.rect, item.modelIndex ?? state.modelIndex);
    }
    showToast(`${data.length} kotak dipulihkan`, 1400);
  } catch (err) {
    console.warn('Restore failed', err);
  }
}

function clearBoxes() {
  removePreview();
  for (const box of state.boxes) {
    modelRoot.remove(box.group);
    disposeObject(box.group);
  }
  state.boxes.length = 0;
  localStorage.removeItem('pinch-box-studio-ultra-boxes');
  state.mode = 'idle';
  showToast('Semua kotak dihapus');
  setHud();
}

function undoBox() {
  const box = state.boxes.pop();
  if (!box) return;
  modelRoot.remove(box.group);
  disposeObject(box.group);
  saveBoxes();
  showToast('Kotak terakhir dihapus');
}

function selectBoxAt(p) {
  for (let i = state.boxes.length - 1; i >= 0; i--) {
    const box = state.boxes[i];
    const corner = nearCorner(box.rect, p);
    if (corner) return { box, mode: 'resize', corner };
    if (rectContainsWorld(box.rect, p)) return { box, mode: 'move' };
  }
  return null;
}

function handlePinchStart(p) {
  state.pinchStartWorld.copy(p);
  state.pinchNowWorld.copy(p);
  state.pinchStartScreen = screenFromWorld(p);
  const hit = selectBoxAt(p);
  if (hit?.mode === 'resize') {
    state.currentOp = { type: 'resize', box: hit.box, anchor: new THREE.Vector2(hit.corner.ax, hit.corner.ay) };
    state.mode = 'resize';
    showToast('Resize kotak');
  } else if (hit?.mode === 'move') {
    state.currentOp = {
      type: 'move',
      box: hit.box,
      offset: new THREE.Vector2(hit.box.rect.x - p.x, hit.box.rect.y - p.y),
    };
    state.mode = 'move';
    showToast('Geser kotak');
  } else {
    state.currentOp = { type: 'draw' };
    state.mode = 'draw';
    setPreview({ x: p.x, y: p.y, w: 12, h: 12 });
    showToast('Tarik untuk bikin kotak');
  }
  setHud();
}

function handlePinchMove(p) {
  state.pinchNowWorld.copy(p);
  const op = state.currentOp;
  if (!op) return;
  if (op.type === 'draw') {
    const rect = normalizeRect(state.pinchStartWorld, p);
    setPreview(rect);
  } else if (op.type === 'move') {
    op.box.rect.x = p.x + op.offset.x;
    op.box.rect.y = p.y + op.offset.y;
    rebuildBoxVisual(op.box);
  } else if (op.type === 'resize') {
    const rect = normalizeRect(op.anchor, p);
    op.box.rect = rect;
    rebuildBoxVisual(op.box);
  }
}

async function handlePinchEnd() {
  const op = state.currentOp;
  state.currentOp = null;
  if (!op) return;

  if (op.type === 'draw') {
    if (!state.preview) return;
    const rect = state.preview.userData.rect;
    removePreview();
    if (rect.w > 64 && rect.h > 64) {
      state.mode = 'lock';
      setHud();
      await addBox(rect, state.modelIndex);
    } else {
      showToast('Kotak terlalu kecil, coba tarik lebih jauh');
    }
  } else if (op.type === 'move' || op.type === 'resize') {
    saveBoxes();
    showToast(op.type === 'move' ? 'Posisi dikunci' : 'Ukuran dikunci');
  }
  state.mode = 'idle';
  setHud();
}

function dist3(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z || 0) - (b.z || 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function detectPinch(lm) {
  const thumb = lm[4];
  const index = lm[8];
  const palm = Math.max(dist3(lm[0], lm[9]), 0.0001);
  const ratio = dist3(thumb, index) / palm;
  const active = state.pinchActive ? ratio < 0.62 : ratio < 0.46;
  const point = worldFromNormalized({
    x: (thumb.x + index.x) / 2,
    y: (thumb.y + index.y) / 2,
    z: (thumb.z + index.z) / 2,
  });
  return { active, ratio, point };
}

async function processHands(results) {
  const landmarks = results.multiHandLandmarks || [];
  state.handCount = landmarks.length;
  if (!landmarks.length) {
    if (state.pinchActive) {
      state.pinchActive = false;
      state.pinchWasActive = false;
      state.currentOp = null;
      removePreview();
      state.mode = 'idle';
    }
    setHud();
    return;
  }

  const lm = landmarks[0];
  const pinch = detectPinch(lm);
  state.lastPinchPoint = pinch.point;
  state.pinchActive = pinch.active;

  if (state.pinchActive && !state.pinchWasActive) {
    handlePinchStart(pinch.point);
  } else if (state.pinchActive && state.pinchWasActive) {
    handlePinchMove(pinch.point);
  } else if (!state.pinchActive && state.pinchWasActive) {
    await handlePinchEnd();
  }

  state.pinchWasActive = state.pinchActive;
  setHud();
}

let hands = null;
let stream = null;
let raf = null;
let lastSend = 0;
let busy = false;

async function startCamera() {
  if (state.started) return;
  els.startBtn.disabled = true;
  els.startBtn.textContent = 'Starting...';
  els.startStatus.textContent = 'Membuka kamera...';
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 60 },
      },
    });
    els.video.srcObject = stream;
    await els.video.play();
    els.startStatus.textContent = 'Menyiapkan hand tracking...';

    if (!window.Hands) {
      throw new Error('MediaPipe Hands CDN belum siap. Refresh halaman atau cek koneksi internet.');
    }
    hands = new window.Hands({ locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}` });
    hands.setOptions({
      maxNumHands: 1,
      modelComplexity: 1,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
      selfieMode: false,
    });
    hands.onResults(processHands);

    state.started = true;
    state.handsReady = true;
    els.statusText.textContent = 'AR running';
    els.startLayer.classList.add('hidden');
    showToast('Pinch lalu tarik untuk menggambar kotak', 2800);
    await restoreBoxes();
    detectionLoop();
  } catch (err) {
    console.error(err);
    els.startBtn.disabled = false;
    els.startBtn.textContent = 'Start AR';
    els.startStatus.textContent = err.message || 'Gagal membuka kamera.';
    els.statusText.textContent = 'Error';
  }
}

async function detectionLoop(t = 0) {
  if (!state.started || !hands) return;
  raf = requestAnimationFrame(detectionLoop);
  if (busy) return;
  if (t - lastSend < 33) return;
  if (!els.video.videoWidth || !els.video.videoHeight || els.video.readyState < 2) return;
  lastSend = t;
  busy = true;
  try {
    await hands.send({ image: els.video });
  } catch (err) {
    console.error('hands.send failed', err);
    els.statusText.textContent = 'Tracking error';
  } finally {
    busy = false;
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  for (const box of state.boxes) {
    if (box.mixer) box.mixer.update(dt);
    if (box.spin && box.model) {
      box.model.rotation.y += dt * 0.65;
      box.model.rotation.x = Math.sin(performance.now() * 0.0006 + box.id.length) * 0.06;
    }
  }
  if (state.preview) {
    state.preview.rotation.z = Math.sin(performance.now() * 0.004) * 0.004;
  }
  renderer.render(scene, camera);
}

els.startBtn.addEventListener('click', startCamera);
els.startBtn.addEventListener('touchend', (e) => { e.preventDefault(); startCamera(); }, { passive: false });

window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'c') clearBoxes();
  if (e.key.toLowerCase() === 'z') undoBox();
  if (e.key.toLowerCase() === 'm') {
    state.flipX = !state.flipX;
    showToast(state.flipX ? 'Mirror tracking ON' : 'Mirror tracking OFF');
  }
});

preloadModels().catch(console.error);
setHud();
animate();
