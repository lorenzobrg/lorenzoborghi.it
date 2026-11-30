  import * as THREE from 'three';
  import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

  type Structure = { label: number; name: string; group: string; vertexOffset: number; vertexCount: number; indexOffset: number; indexCount: number };
  type Manifest = {
    spacing: number; size: [number, number, number];
    volume: { file: string; dims: [number, number, number]; spacing: number };
    meshes: { file: string; quantum: number; vertexCount: number; indexCount: number };
    structures: Structure[];
  };

  const COLORS: Record<string, number> = { jaws: 0xe6d8bd, teeth: 0xf7f4ec, pulp: 0xd9534f, canals: 0xf2c94c, sinuses: 0x6fa8dc, airway: 0x76c7b7, restorations: 0xb0b7c3, other: 0xcccccc };
  const TRANSLUCENT: Record<string, number> = { sinuses: 0.35, airway: 0.3 };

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
  const volumeFragment = /* glsl */ `
    precision highp float;
    precision highp sampler3D;
    in vec3 vObj;
    in vec3 vCamObj;
    out vec4 outColor;
    uniform sampler3D uVol;
    uniform float uSteps;
    uniform float uLow;
    uniform float uHigh;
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
      vec4 acc = vec4(0.0);
      for (float s = t.x; s < t.y; s += dt) {
        vec3 p = vCamObj + dir * s;
        if (uClipAxis >= 0 && p[uClipAxis] > uClipPos) continue;
        float v = texture(uVol, p).r;
        float a = smoothstep(uLow, uHigh, v);
        if (a <= 0.0) continue;
        vec3 c = mix(vec3(0.55, 0.42, 0.33), vec3(1.0, 0.97, 0.9), a);
        a *= 0.06;
        acc.rgb += (1.0 - acc.a) * c * a;
        acc.a += (1.0 - acc.a) * a;
        if (acc.a > 0.97) break;
      }
      if (acc.a < 0.01) discard;
      outColor = acc;
    }`;

  async function init(fig: HTMLElement) {
    const src = fig.dataset.src!.replace(/\/?$/, '/');
    const canvas = fig.querySelector<HTMLCanvasElement>('.cbct-canvas')!;
    const stage = fig.querySelector<HTMLElement>('.cbct-stage')!;
    const loading = fig.querySelector<HTMLElement>('.cbct-loading')!;
    const tip = fig.querySelector<HTMLElement>('.cbct-tip')!;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      loading.textContent = 'Your browser cannot show 3D graphics (WebGL is unavailable).';
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.localClippingEnabled = true;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    // In the page thumbnail only rotation is active, so scrolling the page is never captured.
    const setCompact = (compact: boolean) => { controls.enableZoom = !compact; controls.enablePan = !compact; };
    setCompact(true);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x404850, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    camera.add(key);
    key.position.set(1, 1, 2);
    scene.add(camera);

    const manifest: Manifest = await (await fetch(src + 'manifest.json')).json();
    const buf = await fetchGz(src + manifest.meshes.file, (f) => (loading.textContent = `Loading 3D model… ${Math.round(f * 100)}%`));
    const pos16 = new Uint16Array(buf, 0, manifest.meshes.vertexCount * 3);
    // Indices follow the uint16 positions, so they may start at an offset that is not a multiple of 4: copy them.
    const idxStart = manifest.meshes.vertexCount * 6;
    const idx32 = new Uint32Array(buf.slice(idxStart, idxStart + manifest.meshes.indexCount * 4));

    // Patient space (x left, y posterior, z superior, in mm) -> three.js (x right-of-viewer, y up, z towards viewer).
    const [sx, sy, sz] = manifest.size.map((n) => n * manifest.spacing);
    const anatomy = new THREE.Group();
    anatomy.matrixAutoUpdate = false;
    anatomy.matrix.set(1, 0, 0, -sx / 2, 0, 0, 1, -sz / 2, 0, -1, 0, sy / 2, 0, 0, 0, 1);
    scene.add(anatomy);

    const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
    const meshesByGroup = new Map<string, THREE.Mesh[]>();
    const q = manifest.meshes.quantum;
    for (const s of manifest.structures) {
      const p = new Float32Array(s.vertexCount * 3);
      for (let i = 0; i < p.length; i++) p[i] = pos16[s.vertexOffset * 3 + i] * q;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.setIndex(new THREE.BufferAttribute(idx32.subarray(s.indexOffset, s.indexOffset + s.indexCount), 1));
      g.computeVertexNormals();
      const opacity = TRANSLUCENT[s.group] ?? 1;
      const mat = new THREE.MeshStandardMaterial({
        color: COLORS[s.group] ?? COLORS.other, roughness: s.group === 'teeth' ? 0.35 : 0.6, metalness: 0,
        transparent: opacity < 1, opacity, depthWrite: opacity === 1, side: THREE.DoubleSide, clippingPlanes: [],
      });
      const mesh = new THREE.Mesh(g, mat);
      mesh.userData = { name: s.name, group: s.group };
      anatomy.add(mesh);
      if (!meshesByGroup.has(s.group)) meshesByGroup.set(s.group, []);
      meshesByGroup.get(s.group)!.push(mesh);
    }
    // Hide toggles for groups this scan does not have.
    fig.querySelectorAll<HTMLElement>('[data-group-row]').forEach((row) => { if (!meshesByGroup.has(row.dataset.groupRow!)) row.hidden = true; });

    // Volume (loaded on first use).
    let volume: THREE.Mesh | null = null;
    const volUniforms = { uVol: { value: null as THREE.Data3DTexture | null }, uSteps: { value: 300 }, uLow: { value: 0.42 }, uHigh: { value: 0.75 }, uClipAxis: { value: -1 }, uClipPos: { value: 1 } };
    async function loadVolume() {
      loading.hidden = false;
      const vb = await fetchGz(src + manifest.volume.file, (f) => (loading.textContent = `Loading CBCT volume… ${Math.round(f * 100)}%`));
      const [dx, dy, dz] = manifest.volume.dims;
      const tex = new THREE.Data3DTexture(new Uint8Array(vb), dx, dy, dz);
      tex.format = THREE.RedFormat;
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.unpackAlignment = 1;
      tex.needsUpdate = true;
      volUniforms.uVol.value = tex;
      const geo = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
      const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: volUniforms, vertexShader: volumeVertex, fragmentShader: volumeFragment, side: THREE.BackSide, transparent: true, depthWrite: false });
      volume = new THREE.Mesh(geo, mat);
      volume.scale.set(dx * manifest.volume.spacing, dy * manifest.volume.spacing, dz * manifest.volume.spacing);
      volume.renderOrder = 2;
      anatomy.add(volume);
      loading.hidden = true;
    }

    // Camera framing.
    const radius = Math.max(sx, sy, sz) * 0.62;
    const resetView = () => {
      camera.position.set(radius * 0.4, radius * 0.25, radius * 2.4);
      controls.target.set(0, -sz * 0.05, 0);
      controls.update();
    };
    resetView();
    controls.minDistance = radius * 0.3;
    controls.maxDistance = radius * 5;

    // UI.
    fig.querySelectorAll<HTMLInputElement>('[data-group]').forEach((cb) => {
      const apply = () => meshesByGroup.get(cb.dataset.group!)?.forEach((m) => (m.visible = cb.checked));
      cb.addEventListener('change', apply);
      apply();
    });
    const volCb = fig.querySelector<HTMLInputElement>('[data-volume]')!;
    volCb.addEventListener('change', async () => {
      if (volCb.checked && !volume) { volCb.disabled = true; try { await loadVolume(); } finally { volCb.disabled = false; } }
      if (volume) volume.visible = volCb.checked;
    });
    fig.querySelector<HTMLInputElement>('[data-jaw-opacity]')!.addEventListener('input', (e) => {
      const o = Number((e.target as HTMLInputElement).value) / 100;
      meshesByGroup.get('jaws')?.forEach((m) => {
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.opacity = o; mat.transparent = o < 1; mat.depthWrite = o === 1; m.visible = o > 0.01 && (fig.querySelector<HTMLInputElement>('[data-group=jaws]')!.checked);
        mat.needsUpdate = true;
      });
    });
    const axisSel = fig.querySelector<HTMLSelectElement>('[data-cut-axis]')!;
    const cutRange = fig.querySelector<HTMLInputElement>('[data-cut]')!;
    // Cut planes in patient space: axial = z, coronal = y, sagittal = x. Keep the part below / behind / one side.
    const applyCut = () => {
      const axis = axisSel.value;
      cutRange.disabled = axis === 'none';
      const f = Number(cutRange.value) / 1000;
      const all = [...meshesByGroup.values()].flat();
      if (axis === 'none') {
        all.forEach((m) => ((m.material as THREE.Material).clippingPlanes = []));
        volUniforms.uClipAxis.value = -1;
        return;
      }
      const ai = axis === 'sagittal' ? 0 : axis === 'coronal' ? 1 : 2;
      const extent = [sx, sy, sz][ai];
      const normal = new THREE.Vector3(...[0, 1, 2].map((i) => (i === ai ? -1 : 0)) as [number, number, number]);
      const plane = new THREE.Plane(normal, f * extent).applyMatrix4(anatomy.matrix);
      clipPlane.copy(plane);
      all.forEach((m) => ((m.material as THREE.Material).clippingPlanes = [clipPlane]));
      const vext = manifest.volume.dims[ai] * manifest.volume.spacing;
      volUniforms.uClipAxis.value = ai;
      volUniforms.uClipPos.value = (f * extent) / vext;
    };
    axisSel.addEventListener('change', applyCut);
    cutRange.addEventListener('input', applyCut);
    fig.querySelector('[data-reset]')!.addEventListener('click', resetView);
    // Full screen: native API where available, otherwise a fixed overlay (e.g. iPhone Safari).
    const setFull = (full: boolean) => { stage.classList.toggle('is-full', full); setCompact(!full); document.documentElement.style.overflow = full ? 'hidden' : ''; };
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

    // Hover names.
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
        const candidates = [...meshesByGroup.values()].flat().filter((m) => m.visible);
        const hit = ray.intersectObjects(candidates, false).find((h) => {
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

    // Render loop (only while visible).
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = canvas;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(canvas);
    resize();
    let visible = true;
    new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(canvas);
    renderer.setAnimationLoop(() => {
      if (!visible) return;
      controls.update();
      renderer.render(scene, camera);
    });
    loading.hidden = true;
  }

  document.querySelectorAll<HTMLElement>('.cbct[data-src]').forEach((fig) => {
    init(fig).catch((err) => {
      const l = fig.querySelector<HTMLElement>('.cbct-loading');
      if (l) { l.hidden = false; l.textContent = 'The 3D model could not be loaded.'; }
      console.error(err);
    });
  });
