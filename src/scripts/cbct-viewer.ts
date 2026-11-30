// 3D CBCT viewer with a napari-like look: the raw scan as a grayscale maximum-intensity
// projection on black, and the segmentation classes as coloured surfaces (napari's label
// colours) composited on top at 70% opacity. Markup comes from viewerHtml() in lib/wiki.mjs.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

type Structure = { label: number; name: string; group: string; color?: string; vertexOffset: number; vertexCount: number; indexOffset: number; indexCount: number };
type Manifest = {
  spacing: number; size: [number, number, number];
  volume: { file: string; dims: [number, number, number]; spacing: number };
  meshes: { file: string; quantum: number; vertexCount: number; indexCount: number };
  structures: Structure[];
  render?: { labelOpacity?: number };
};

async function fetchGz(url: string, onProgress?: (n: number) => void) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Could not load ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let seen = 0;
  const counted = res.body.pipeThrough(new TransformStream({ transform(chunk, ctl) { seen += chunk.length; if (total) onProgress?.(seen / total); ctl.enqueue(chunk); } }));
  return new Response(counted.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

const volumeVertex = /* glsl */ `
  out vec3 vObj;
  out vec3 vCamObj;
  void main() {
    vObj = position;
    vCamObj = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
// Maximum-intensity projection, gray colormap (as napari's default 3D image rendering).
const volumeFragment = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  in vec3 vObj;
  in vec3 vCamObj;
  out vec4 outColor;
  uniform sampler3D uVol;
  uniform float uSteps;
  uniform int uClipAxis;
  uniform float uClipPos;
  vec2 hitBox(vec3 o, vec3 d) {
    vec3 t0 = (vec3(0.0) - o) / d, t1 = (vec3(1.0) - o) / d;
    vec3 tmin = min(t0, t1), tmax = max(t0, t1);
    return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
  }
  void main() {
    vec3 dir = normalize(vObj - vCamObj);
    vec2 t = hitBox(vCamObj, dir);
    t.x = max(t.x, 0.0);
    if (t.x >= t.y) discard;
    float dt = 1.0 / uSteps;
    float m = 0.0;
    for (float s = t.x; s < t.y; s += dt) {
      vec3 p = vCamObj + dir * s;
      if (uClipAxis >= 0 && p[uClipAxis] > uClipPos) continue;
      m = max(m, texture(uVol, p).r);
    }
    outColor = vec4(vec3(m), 1.0);
  }`;

async function init(fig: HTMLElement) {
  const src = fig.dataset.src!.replace(/\/?$/, '/');
  const canvas = fig.querySelector<HTMLCanvasElement>('.cbct-canvas')!;
  const stage = fig.querySelector<HTMLElement>('.cbct-stage')!;
  const loading = fig.querySelector<HTMLElement>('.cbct-loading')!;
  const tip = fig.querySelector<HTMLElement>('.cbct-tip')!;

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch {
    loading.textContent = 'Your browser cannot show 3D graphics (WebGL is unavailable).';
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 1);
  renderer.localClippingEnabled = true;
  renderer.autoClear = false;

  const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
  const controls = new OrbitControls(camera, canvas);
  // OrbitControls sets touch-action: none inline, which on phones traps the page scroll on the
  // thumbnail. Clear it so the stylesheet decides: pan-y in the page (vertical swipes scroll,
  // horizontal drags rotate), none in full screen.
  canvas.style.touchAction = '';
  controls.enableDamping = true;
  // In the page thumbnail only rotation is active, so scrolling the page is never captured.
  const setCompact = (compact: boolean) => { controls.enableZoom = !compact; controls.enablePan = !compact; };
  setCompact(true);

  const manifest: Manifest = await (await fetch(src + 'manifest.json')).json();
  let labelOpacity = manifest.render?.labelOpacity ?? 0.7;
  const progress = { meshes: 0, volume: 0 };
  const showProgress = () => (loading.textContent = `Loading 3D model… ${Math.round(((progress.meshes + progress.volume) / 2) * 100)}%`);
  const [buf, vb] = await Promise.all([
    fetchGz(src + manifest.meshes.file, (f) => { progress.meshes = f; showProgress(); }),
    fetchGz(src + manifest.volume.file, (f) => { progress.volume = f; showProgress(); }),
  ]);

  // Patient space (x left, y posterior, z superior, mm) -> three.js (x to the viewer's right, y up, z towards the viewer).
  const [sx, sy, sz] = manifest.size.map((n) => n * manifest.spacing);
  const toWorld = new THREE.Matrix4().set(1, 0, 0, -sx / 2, 0, 0, 1, -sz / 2, 0, -1, 0, sy / 2, 0, 0, 0, 1);
  const makeGroup = () => { const g = new THREE.Group(); g.matrixAutoUpdate = false; g.matrix.copy(toWorld); return g; };

  // ---- volume scene (drawn first, straight to the screen)
  const volScene = new THREE.Scene();
  const volGroup = makeGroup();
  volScene.add(volGroup);
  const [dx, dy, dz] = manifest.volume.dims;
  const tex = new THREE.Data3DTexture(new Uint8Array(vb), dx, dy, dz);
  tex.format = THREE.RedFormat;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  const volUniforms = { uVol: { value: tex }, uSteps: { value: 320 }, uClipAxis: { value: -1 }, uClipPos: { value: 1 } };
  const volume = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5),
    new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: volUniforms, vertexShader: volumeVertex, fragmentShader: volumeFragment, side: THREE.BackSide, depthWrite: false }),
  );
  volume.scale.set(dx * manifest.volume.spacing, dy * manifest.volume.spacing, dz * manifest.volume.spacing);
  volGroup.add(volume);

  // ---- label scene (opaque surfaces rendered off-screen, then blended over the volume)
  const labelScene = new THREE.Scene();
  labelScene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const headlight = new THREE.DirectionalLight(0xffffff, 1.6);
  camera.add(headlight);
  headlight.position.set(0.3, 0.4, 1);
  labelScene.add(camera);
  const labelGroup = makeGroup();
  labelScene.add(labelGroup);

  const pos16 = new Uint16Array(buf, 0, manifest.meshes.vertexCount * 3);
  // Indices follow the uint16 positions, so they may start at an offset that is not a multiple of 4: copy them.
  const idxStart = manifest.meshes.vertexCount * 6;
  const idx32 = new Uint32Array(buf.slice(idxStart, idxStart + manifest.meshes.indexCount * 4));
  const q = manifest.meshes.quantum;
  const meshesByGroup = new Map<string, THREE.Mesh[]>();
  for (const s of manifest.structures) {
    const p = new Float32Array(s.vertexCount * 3);
    for (let i = 0; i < p.length; i++) p[i] = pos16[s.vertexOffset * 3 + i] * q;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setIndex(new THREE.BufferAttribute(idx32.subarray(s.indexOffset, s.indexOffset + s.indexCount), 1));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: s.color ?? '#cccccc', side: THREE.DoubleSide, clippingPlanes: [] }));
    mesh.userData = { name: s.name };
    labelGroup.add(mesh);
    if (!meshesByGroup.has(s.group)) meshesByGroup.set(s.group, []);
    meshesByGroup.get(s.group)!.push(mesh);
  }
  fig.querySelectorAll<HTMLElement>('[data-group-row]').forEach((row) => { if (!meshesByGroup.has(row.dataset.groupRow!)) row.hidden = true; });

  // Off-screen target for the labels, and a full-screen quad that blends it at labelOpacity.
  const rt = new THREE.WebGLRenderTarget(1, 1, { samples: 4 });
  const quadMat = new THREE.MeshBasicMaterial({ map: rt.texture, transparent: true, opacity: labelOpacity, depthTest: false, depthWrite: false });
  const quadScene = new THREE.Scene();
  quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat));
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Camera framing: from the front, slightly above.
  const radius = Math.max(sx, sy, sz) * 0.62;
  const resetView = () => {
    camera.position.set(radius * 0.35, radius * 0.28, radius * 3.6);
    controls.target.set(0, 0, 0);
    controls.update();
  };
  resetView();
  controls.minDistance = radius * 0.3;
  controls.maxDistance = radius * 5;

  // Draw only when something changed: the ray-marched volume is costly, and redrawing it every
  // frame while nobody touches it drains phone batteries and makes page scrolling stutter.
  let dirty = true;
  const invalidate = () => (dirty = true);
  controls.addEventListener('change', invalidate);
  fig.addEventListener('input', invalidate);
  fig.addEventListener('change', invalidate);

  // ---- controls (visible in full screen)
  fig.querySelectorAll<HTMLInputElement>('[data-group]').forEach((cb) => {
    const apply = () => meshesByGroup.get(cb.dataset.group!)?.forEach((m) => (m.visible = cb.checked));
    cb.addEventListener('change', apply);
    apply();
  });
  const volCb = fig.querySelector<HTMLInputElement>('[data-volume]');
  volCb?.addEventListener('change', () => (volume.visible = volCb.checked));
  fig.querySelector<HTMLInputElement>('[data-label-opacity]')?.addEventListener('input', (e) => {
    labelOpacity = Number((e.target as HTMLInputElement).value) / 100;
    quadMat.opacity = labelOpacity;
  });
  const axisSel = fig.querySelector<HTMLSelectElement>('[data-cut-axis]');
  const cutRange = fig.querySelector<HTMLInputElement>('[data-cut]');
  const clipPlane = new THREE.Plane();
  const applyCut = () => {
    if (!axisSel || !cutRange) return;
    const axis = axisSel.value;
    cutRange.disabled = axis === 'none';
    const all = [...meshesByGroup.values()].flat();
    if (axis === 'none') {
      all.forEach((m) => ((m.material as THREE.Material).clippingPlanes = []));
      volUniforms.uClipAxis.value = -1;
      return;
    }
    // Keep the part below (axial), behind (coronal) or to one side (sagittal) of the cut.
    const ai = axis === 'sagittal' ? 0 : axis === 'coronal' ? 1 : 2;
    const extent = [sx, sy, sz][ai];
    const f = Number(cutRange.value) / 1000;
    const normal = new THREE.Vector3(...([0, 1, 2].map((i) => (i === ai ? -1 : 0)) as [number, number, number]));
    clipPlane.copy(new THREE.Plane(normal, f * extent).applyMatrix4(toWorld));
    all.forEach((m) => ((m.material as THREE.Material).clippingPlanes = [clipPlane]));
    volUniforms.uClipAxis.value = ai;
    volUniforms.uClipPos.value = (f * extent) / (manifest.volume.dims[ai] * manifest.volume.spacing);
  };
  axisSel?.addEventListener('change', applyCut);
  cutRange?.addEventListener('input', applyCut);
  fig.querySelector('[data-reset]')?.addEventListener('click', resetView);

  // Full screen: native API where available, otherwise a fixed overlay (e.g. iPhone Safari).
  const setFull = (full: boolean) => { stage.classList.toggle('is-full', full); setCompact(!full); document.documentElement.style.overflow = full ? 'hidden' : ''; invalidate();
    const corner = stage.querySelector<HTMLElement>('.cbct-expand');
    corner?.setAttribute('aria-label', full ? 'Close full screen' : 'Open full screen with all controls');
    corner?.setAttribute('title', full ? 'Close full screen' : 'Full screen with all controls');
  };
  fig.querySelectorAll('[data-fullscreen]').forEach((b) => b.addEventListener('click', async () => {
    const full = stage.classList.contains('is-full');
    if (document.fullscreenElement) return document.exitFullscreen();
    if (!full && stage.requestFullscreen) {
      try { await stage.requestFullscreen(); return; } catch { /* fall back to the overlay */ }
    }
    setFull(!full);
  }));
  document.addEventListener('fullscreenchange', () => setFull(document.fullscreenElement === stage));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stage.classList.contains('is-full') && !document.fullscreenElement) setFull(false); });

  // Hover: structure names.
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hoverTimer = 0;
  canvas.addEventListener('pointermove', (e) => {
    clearTimeout(hoverTimer);
    tip.hidden = true;
    if (e.buttons) return;
    hoverTimer = window.setTimeout(() => {
      const r = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const visible = [...meshesByGroup.values()].flat().filter((m) => m.visible);
      const hit = ray.intersectObjects(visible, false).find((h) => {
        const planes = (h.object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.clippingPlanes;
        return !planes?.length || planes[0].distanceToPoint(h.point) >= 0;
      });
      if (!hit) return;
      tip.textContent = hit.object.userData.name;
      tip.style.left = `${e.clientX - r.left}px`;
      tip.style.top = `${e.clientY - r.top}px`;
      tip.hidden = false;
    }, 120);
  });
  canvas.addEventListener('pointerleave', () => { clearTimeout(hoverTimer); tip.hidden = true; });

  // Render: volume, then labels off-screen, then blend.
  const size = new THREE.Vector2();
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    renderer.getDrawingBufferSize(size);
    rt.setSize(size.x, size.y);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    invalidate();
  };
  new ResizeObserver(resize).observe(canvas);
  resize();
  let onScreen = true;
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; invalidate(); }).observe(canvas);
  renderer.setAnimationLoop(() => {
    if (!onScreen) return;
    controls.update(); // emits 'change' while damping settles
    if (!dirty) return;
    dirty = false;
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(volScene, camera);
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(labelScene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 1);
    renderer.render(quadScene, quadCam);
  });
  loading.hidden = true;
}

// three.js lives in this module, which the page only loads once a viewer is about to scroll into view.
export function start(fig: HTMLElement) {
  init(fig).catch((err) => {
    const l = fig.querySelector<HTMLElement>('.cbct-loading');
    if (l) { l.hidden = false; l.textContent = 'The 3D model could not be loaded.'; }
    console.error(err);
  });
}
