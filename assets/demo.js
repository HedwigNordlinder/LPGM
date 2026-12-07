/*
 * Single-example adaptation of MurrellGroup/LPGMviz.
 * Source: https://github.com/MurrellGroup/LPGMviz
 * Scientific trajectories, time grids, bonds and latent frames are unchanged.
 * Three.js is distributed under the MIT license in vendor/THREE-LICENSE.txt.
 */
import * as THREE from './vendor/three.module.min.js';

const SAMPLE_URL = new URL('./data/sample_000001/sample.json', import.meta.url);
const PLAYBACK_SECONDS = 32;
const FRAGMENT_COLORS = ['#ff8478', '#708c98', '#bd589d', '#850453', '#b45d9d'];
const AXIS_COLORS = ['#ed7278', '#51b785', '#6092cf'];
const ATOM_SCALES = [.72, 1.05, 1, .96, .92, .86, 1.12, 1.08, 1.08, 1.04, 1.14, 1.2, 1.22, .68];
const INITIAL_ORIENTATION = new THREE.Quaternion().setFromEuler(new THREE.Euler(.38, -.55, 0, 'YXZ'));
let initialization;

export function initDemo() {
  if (!initialization) initialization = initialize();
  return initialization;
}

async function initialize() {
  const byId = id => document.getElementById(id);
  const controls = {
    play: byId('play-toggle'), timeline: byId('timeline'), time: byId('time-readout'),
    restart: byId('restart'), rotate: byId('rotate-toggle'), status: byId('demo-status'),
  };
  const canvases = ['conditional', 'generated'].map(kind => ({
    kind, canvas: byId(`${kind}-canvas`), preview: byId(`${kind}-preview`),
  }));
  if (canvases.some(item => !item.canvas) || !controls.play || !controls.timeline || !controls.time) {
    throw new Error('The interactive example is missing its display or controls.');
  }
  const state = {
    ready: false, t: .65, playing: false, visible: true, views: [], record: null,
    orientation: INITIAL_ORIENTATION.clone(), rotate: true, error: null,
  };
  const resources = [];
  let animationFrame = 0;
  let lastTick = 0;
  const sphere = new THREE.SphereGeometry(1, 14, 10);
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 8);
  const cone = new THREE.ConeGeometry(1, 1, 10);
  resources.push(sphere, cylinder, cone);
  const materials = new Map();
  const up = new THREE.Vector3(0, 1, 0);
  const direction = new THREE.Vector3();
  const midpoint = new THREE.Vector3();
  const pointNext = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const axisVector = new THREE.Vector3();
  const shaftEnd = new THREE.Vector3();
  const arrowEnd = new THREE.Vector3();
  const rotationLeft = new THREE.Quaternion();
  const rotationRight = new THREE.Quaternion();

  function material(fragment, cross = false) {
    const key = `${fragment}:${cross}`;
    if (!materials.has(key)) {
      const item = new THREE.MeshBasicMaterial({
        color: FRAGMENT_COLORS[fragment % FRAGMENT_COLORS.length],
        transparent: cross, opacity: cross ? 0 : 1, depthWrite: !cross,
      });
      materials.set(key, item);
      resources.push(item);
    }
    return materials.get(key);
  }
  const axisMaterials = AXIS_COLORS.map(color => {
    const item = new THREE.MeshBasicMaterial({color});
    resources.push(item);
    return item;
  });

  function updateControls() {
    const label = state.playing ? 'Pause' : state.t >= 1 ? 'Replay' : 'Play';
    const labelElement = controls.play.querySelector('[data-play-label]');
    if (labelElement) labelElement.textContent = label;
    else controls.play.textContent = label;
    controls.play.setAttribute('aria-label', `${label} molecular paths`);
    controls.play.setAttribute('aria-pressed', String(state.playing));
    controls.play.dataset.state = state.playing ? 'playing' : 'paused';
    controls.timeline.value = String(state.t);
    controls.timeline.setAttribute('aria-valuetext', `Time ${state.t.toFixed(3)}`);
    controls.time.textContent = `t = ${state.t.toFixed(3)}`;
  }

  function pause() {
    state.playing = false;
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    updateControls();
  }

  function setReady(ready) {
    state.ready = ready;
    controls.play.disabled = !ready;
    controls.timeline.disabled = !ready;
    if (controls.restart) controls.restart.disabled = !ready;
    if (controls.rotate) controls.rotate.disabled = !ready;
  }

  function setPreviews(visible) {
    for (const item of canvases) {
      if (item.preview) item.preview.hidden = !visible;
      item.canvas.style.visibility = visible ? 'hidden' : 'visible';
      item.canvas.setAttribute('aria-hidden', String(visible));
    }
  }

  function fail(error) {
    pause();
    setReady(false);
    setPreviews(true);
    state.error = error instanceof Error ? error.message : String(error);
    if (controls.status) {
      controls.status.hidden = false;
      controls.status.textContent = 'The interactive view is unavailable. The previews show the same example.';
    }
  }

  // This read-only snapshot also makes the rendered science inspectable.
  Object.defineProperty(window, '__LPGMDemo', {
    configurable: true,
    value: Object.freeze({snapshot: () => ({
      ready: state.ready, error: state.error, sample: state.record?.id ?? null,
      method: 'fragment', t: state.t, playing: state.playing, visible: state.visible,
      playbackSeconds: PLAYBACK_SECONDS, orientation: state.orientation.toArray(),
      views: state.views.map(view => ({
        kind: view.kind, rendererKind: view.renderer.kind, frames: view.meta.frames, frame: view.left,
        frameNext: view.right, mix: view.mix, axisCount: view.arrows.length,
        recordedTime: view.meta.times[view.left],
        atomCount: view.atoms.length, bondCount: view.bonds.length,
        atoms: view.atoms.map(atom => atom.position.toArray()),
        colors: view.atoms.map(atom => atom.material.color.getHexString()),
        arrows: view.arrows.map(arrow => ({
          fragment: arrow.fragment, axis: arrow.axis,
          origin: arrow.origin.toArray(), direction: arrow.direction.toArray(),
        })),
        camera: [view.camera.left, view.camera.right, view.camera.top, view.camera.bottom],
        canvas: {width: view.canvas.clientWidth, height: view.canvas.clientHeight},
      })),
    })}),
  });

  setReady(false);
  updateControls();
  if (controls.status) {
    controls.status.hidden = false;
    controls.status.textContent = 'Loading the interactive example…';
  }

  async function loadArray(path) {
    const response = await fetch(new URL(path, SAMPLE_URL));
    if (!response.ok) throw new Error('The molecular trajectory could not be loaded.');
    return new Float32Array(await response.arrayBuffer());
  }

  // Canvas2D uses the very same updated 3D positions and SO(3) frames as WebGL.
  // Only rasterization changes: a depth-sorted orthographic projection draws
  // the poster's small dots, fine bonds and RGB axes without requiring a GPU.
  function softwareRenderer(canvas) {
    const context = canvas.getContext('2d', {alpha: false});
    if (!context) throw new Error('This browser cannot create an interactive drawing surface.');
    let pixelRatio = 1;
    let width = canvas.clientWidth || 1;
    let height = canvas.clientHeight || 1;
    const transformed = new THREE.Vector3();
    const axisPoint = new THREE.Vector3();
    canvas.dataset.rendererKind = 'canvas2d';
    return {
      kind: 'canvas2d',
      setPixelRatio(value) { pixelRatio = value; },
      getPixelRatio() { return pixelRatio; },
      setClearColor() {},
      setSize(w, h) {
        width = w;
        height = h;
        canvas.width = Math.round(width * pixelRatio);
        canvas.height = Math.round(height * pixelRatio);
      },
      render(scene, camera) {
        const view = scene.userData.lpgmView;
        const scale = width / (camera.right - camera.left);
        function project(point) {
          transformed.copy(point).applyQuaternion(view.root.quaternion);
          return {
            x: (transformed.x - camera.left) * scale,
            y: (camera.top - transformed.y) * scale,
            z: transformed.z,
          };
        }
        const shapes = [];
        function line(a, b, thickness, appearance) {
          if (appearance.opacity <= 0) return;
          shapes.push({type: 'line', order: 0, z: (a.z + b.z) / 2, a, b,
            thickness: Math.max(.55, thickness * scale),
            color: `#${appearance.color.getHexString()}`, opacity: appearance.opacity});
        }
        const atoms = view.atoms.map(atom => project(atom.position));
        for (const bond of view.bonds) {
          const a = atoms[bond.a];
          const b = atoms[bond.b];
          const middle = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2};
          if (bond.first.visible) line(a, middle, 2 * bond.first.scale.x, bond.first.material);
          if (bond.second.visible) line(middle, b, 2 * bond.second.scale.x, bond.second.material);
        }
        for (let i = 0; i < view.atoms.length; i++) {
          const atom = view.atoms[i];
          shapes.push({type: 'atom', order: 2, ...atoms[i],
            radius: atom.scale.x * scale, color: `#${atom.material.color.getHexString()}`, opacity: 1});
        }
        // The generated view has an empty arrows array by construction.
        for (const arrow of view.arrows) {
          const start = project(arrow.origin);
          const base = project(axisPoint.copy(arrow.origin).addScaledVector(arrow.direction, 1.55));
          const end = project(axisPoint.copy(arrow.origin).addScaledVector(arrow.direction, 1.82));
          line(start, base, 2 * arrow.shaft.scale.x, arrow.shaft.material);
          shapes.push({type: 'tip', order: 1, z: (base.z + end.z) / 2, base, end,
            radius: arrow.tip.scale.x * scale,
            color: `#${arrow.tip.material.color.getHexString()}`, opacity: 1});
        }
        shapes.sort((a, b) => a.z - b.z || a.order - b.order);
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.globalAlpha = 1;
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
        context.lineCap = 'round';
        context.lineJoin = 'round';
        for (const shape of shapes) {
          context.globalAlpha = shape.opacity;
          context.fillStyle = shape.color;
          context.strokeStyle = shape.color;
          context.beginPath();
          if (shape.type === 'line') {
            context.lineWidth = shape.thickness;
            context.moveTo(shape.a.x, shape.a.y);
            context.lineTo(shape.b.x, shape.b.y);
            context.stroke();
          } else if (shape.type === 'atom') {
            context.arc(shape.x, shape.y, shape.radius, 0, 2 * Math.PI);
            context.fill();
          } else {
            const dx = shape.end.x - shape.base.x;
            const dy = shape.end.y - shape.base.y;
            const length = Math.hypot(dx, dy);
            if (length < .01) {
              context.arc(shape.end.x, shape.end.y, shape.radius, 0, 2 * Math.PI);
            } else {
              const x = -dy * shape.radius / length;
              const y = dx * shape.radius / length;
              context.moveTo(shape.end.x, shape.end.y);
              context.lineTo(shape.base.x + x, shape.base.y + y);
              context.lineTo(shape.base.x - x, shape.base.y - y);
              context.closePath();
            }
            context.fill();
          }
        }
        context.globalAlpha = 1;
      },
      dispose() {},
    };
  }

  function makeRenderer(item) {
    let context;
    try {
      if (typeof WebGL2RenderingContext !== 'undefined') {
        context = item.canvas.getContext('webgl2', {antialias: true, alpha: false});
      }
    } catch { /* Canvas2D also supports browsers that deny graphics contexts. */ }
    if (context) {
      try {
        const renderer = new THREE.WebGLRenderer({canvas: item.canvas, context, antialias: true, alpha: false});
        renderer.kind = 'webgl';
        item.canvas.dataset.rendererKind = 'webgl';
        return renderer;
      } catch {
        // A canvas that acquired WebGL cannot subsequently acquire Canvas2D.
        const replacement = item.canvas.cloneNode(false);
        item.canvas.replaceWith(replacement);
        item.canvas = replacement;
      }
    }
    return softwareRenderer(item.canvas);
  }

  function makeView(item, record, data) {
    const renderer = makeRenderer(item);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0xffffff, 1);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xffffff);
    const root = new THREE.Group();
    scene.add(root);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 2000);
    camera.position.set(0, 0, 1000);
    camera.lookAt(0, 0, 0);
    const view = {
      ...item, ...data, record, renderer, scene, root, camera,
      atoms: [], bonds: [], arrows: [], left: 0, right: 0, mix: 0,
    };
    scene.userData.lpgmView = view;
    for (let atom = 0; atom < record.atom_count; atom++) {
      const mesh = new THREE.Mesh(sphere, material(record.fragment_ids[atom]));
      mesh.scale.setScalar(.17 * (ATOM_SCALES[data.meta.final_labels[atom]] || 1));
      root.add(mesh);
      view.atoms.push(mesh);
    }
    for (const [a, b] of data.meta.bonds) {
      const cross = record.fragment_ids[a] !== record.fragment_ids[b];
      const first = new THREE.Mesh(cylinder, material(record.fragment_ids[a], cross));
      const second = new THREE.Mesh(cylinder, material(record.fragment_ids[b], cross));
      root.add(first, second);
      view.bonds.push({a, b, cross, first, second});
    }

    // Latent frames belong exclusively to conditional paths. The generated
    // process never constructs frame geometry or loads centers/rotations.
    if (item.kind === 'conditional' && data.rotations && data.centers) {
      view.quaternions = new Float64Array(data.meta.frames * record.fragment_count * 4);
      const matrix = new THREE.Matrix4();
      const quaternion = new THREE.Quaternion();
      for (let i = 0; i < data.meta.frames * record.fragment_count; i++) {
        const o = i * 9;
        const r = data.rotations;
        matrix.set(r[o], r[o+3], r[o+6], 0, r[o+1], r[o+4], r[o+7], 0,
          r[o+2], r[o+5], r[o+8], 0, 0, 0, 0, 1);
        quaternion.setFromRotationMatrix(matrix).normalize().toArray(view.quaternions, i * 4);
      }
      for (let fragment = 0; fragment < record.fragment_count; fragment++) {
        for (let axis = 0; axis < 3; axis++) {
          const shaft = new THREE.Mesh(cylinder, axisMaterials[axis]);
          const tip = new THREE.Mesh(cone, axisMaterials[axis]);
          root.add(shaft, tip);
          view.arrows.push({fragment, axis, shaft, tip, origin: new THREE.Vector3(), direction: new THREE.Vector3()});
        }
      }
    }
    return view;
  }

  function frameBracket(times, t) {
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0 || times[lo] === t) return {left: lo, right: lo, mix: 0};
    return {left: lo - 1, right: lo, mix: (t - times[lo-1]) / (times[lo] - times[lo-1])};
  }

  function place(mesh, start, stop, radius) {
    direction.subVectors(stop, start);
    const length = direction.length();
    mesh.visible = length > 1e-8;
    if (!mesh.visible) return;
    mesh.position.copy(start).add(stop).multiplyScalar(.5);
    mesh.quaternion.setFromUnitVectors(up, direction.multiplyScalar(1 / length));
    mesh.scale.set(radius, length, radius);
  }

  function updateView(view) {
    const {record, meta} = view;
    const {left, right, mix} = frameBracket(meta.times, state.t);
    Object.assign(view, {left, right, mix});
    const offset = left * record.atom_count * 3;
    const nextOffset = right * record.atom_count * 3;
    for (let i = 0; i < record.atom_count; i++) {
      const position = view.atoms[i].position.fromArray(view.positions, offset + i * 3);
      if (mix > 0) position.lerp(pointNext.fromArray(view.positions, nextOffset + i * 3), mix);
    }
    const fade = Math.max(0, Math.min(1, (state.t - .95) / .05));
    const crossOpacity = fade * fade * (3 - 2 * fade);
    for (const bond of view.bonds) {
      const start = view.atoms[bond.a].position;
      const end = view.atoms[bond.b].position;
      midpoint.copy(start).add(end).multiplyScalar(.5);
      place(bond.first, start, midpoint, .027);
      place(bond.second, midpoint, end, .027);
      if (bond.cross) {
        bond.first.material.opacity = crossOpacity;
        bond.second.material.opacity = crossOpacity;
        bond.first.visible = bond.first.visible && crossOpacity > 0;
        bond.second.visible = bond.second.visible && crossOpacity > 0;
      }
    }
    for (const arrow of view.arrows) {
      const fragment = arrow.fragment;
      origin.fromArray(view.centers, (left * record.fragment_count + fragment) * 3);
      if (mix > 0) origin.lerp(pointNext.fromArray(view.centers, (right * record.fragment_count + fragment) * 3), mix);
      if (mix === 0) {
        axisVector.fromArray(view.rotations, ((left * record.fragment_count + fragment) * 3 + arrow.axis) * 3);
      } else {
        rotationLeft.fromArray(view.quaternions, (left * record.fragment_count + fragment) * 4);
        rotationRight.fromArray(view.quaternions, (right * record.fragment_count + fragment) * 4);
        rotationLeft.slerp(rotationRight, mix);
        axisVector.set(arrow.axis === 0 ? 1 : 0, arrow.axis === 1 ? 1 : 0, arrow.axis === 2 ? 1 : 0)
          .applyQuaternion(rotationLeft);
      }
      arrow.origin.copy(origin);
      arrow.direction.copy(axisVector);
      shaftEnd.copy(origin).addScaledVector(axisVector, 1.55);
      arrowEnd.copy(origin).addScaledVector(axisVector, 1.82);
      place(arrow.shaft, origin, shaftEnd, .017);
      place(arrow.tip, shaftEnd, arrowEnd, .067);
    }
    view.root.quaternion.copy(state.orientation);
  }

  function render() {
    if (!state.ready) return;
    for (const view of state.views) {
      const width = view.canvas.clientWidth;
      const height = view.canvas.clientHeight;
      if (width < 1 || height < 1) continue;
      const pixelRatio = view.renderer.getPixelRatio();
      if (view.canvas.width !== Math.round(width * pixelRatio) || view.canvas.height !== Math.round(height * pixelRatio)) {
        view.renderer.setSize(width, height, false);
      }
      const aspect = width / height;
      const [rx, ry] = view.record.display_half_extent;
      const visibleHeight = 2 * Math.max(ry, rx / aspect);
      view.camera.left = -visibleHeight * aspect / 2;
      view.camera.right = visibleHeight * aspect / 2;
      view.camera.top = visibleHeight / 2;
      view.camera.bottom = -visibleHeight / 2;
      view.camera.updateProjectionMatrix();
      updateView(view);
      view.canvas.dataset.frameAxisCount = String(view.arrows.length);
      view.canvas.dataset.time = String(state.t);
      view.renderer.render(view.scene, view.camera);
    }
    updateControls();
  }

  function tick(now) {
    animationFrame = 0;
    if (!state.ready || !state.playing || !state.visible || document.hidden) return;
    const elapsed = Math.min((now - lastTick) / 1000, .1);
    lastTick = now;
    state.t = Math.min(1, state.t + elapsed / PLAYBACK_SECONDS);
    render();
    if (state.t >= 1) pause();
    else animationFrame = requestAnimationFrame(tick);
  }

  function play() {
    if (!state.ready || !state.visible || document.hidden) return;
    if (state.t >= 1) state.t = 0;
    state.playing = true;
    lastTick = performance.now();
    render();
    animationFrame = requestAnimationFrame(tick);
  }

  function bindRotation(canvas) {
    let drag;
    canvas.style.touchAction = 'pan-y';
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !state.ready || !state.rotate) return;
      drag = {id: event.pointerId, x: event.clientX, y: event.clientY,
        startX: event.clientX, startY: event.clientY, active: event.pointerType === 'mouse'};
      if (drag.active) canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      if (!drag.active) {
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(dy)) return;
        drag.active = true;
        canvas.setPointerCapture(event.pointerId);
      }
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(dy * .006, dx * .007, 0, 'YXZ'));
      state.orientation.premultiply(rotation).normalize();
      drag.x = event.clientX;
      drag.y = event.clientY;
      render();
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(name, () => { drag = null; });
    }
  }

  try {
    const response = await fetch(SAMPLE_URL);
    if (!response.ok) throw new Error('The molecular example could not be loaded.');
    const record = await response.json();
    if (record.id !== 'sample_000001' || record.atom_count !== 52 || record.fragment_count !== 5) {
      throw new Error('Unexpected molecular example metadata.');
    }
    state.record = record;
    const conditionalMeta = record.methods.fragment.conditional;
    const generatedMeta = record.methods.fragment.generated;
    const [conditionalPositions, centers, rotations, generatedPositions] = await Promise.all([
      loadArray(conditionalMeta.positions), loadArray(conditionalMeta.centers),
      loadArray(conditionalMeta.rotations), loadArray(generatedMeta.positions),
    ]);
    const data = {
      conditional: {meta: conditionalMeta, positions: conditionalPositions, centers, rotations},
      generated: {meta: generatedMeta, positions: generatedPositions},
    };
    for (const item of canvases) {
      const entry = data[item.kind];
      if (entry.positions.length !== entry.meta.frames * record.atom_count * 3 ||
          entry.meta.times.length !== entry.meta.frames ||
          entry.meta.final_labels.length !== record.atom_count ||
          entry.meta.times[0] !== 0 || entry.meta.times.at(-1) !== 1 ||
          entry.meta.times.some((time, index, times) => !Number.isFinite(time) || (index > 0 && time <= times[index-1]))) {
        throw new Error('The molecular trajectory has an invalid length or time grid.');
      }
    }
    if (centers.length !== conditionalMeta.frames * record.fragment_count * 3 ||
        rotations.length !== conditionalMeta.frames * record.fragment_count * 9) {
      throw new Error('The latent fragment frames have an invalid length.');
    }
    for (const item of canvases) state.views.push(makeView(item, record, data[item.kind]));
    setReady(true);
    render();
    setPreviews(false);
    if (controls.status) controls.status.hidden = true;

    controls.play.addEventListener('click', () => state.playing ? pause() : play());
    controls.timeline.addEventListener('input', () => {
      const requestedTime = Number(controls.timeline.value);
      pause();
      state.t = Math.max(0, Math.min(1, requestedTime));
      render();
    });
    controls.restart?.addEventListener('click', () => {
      pause();
      state.t = 0;
      state.orientation.copy(INITIAL_ORIENTATION);
      render();
    });
    if (controls.rotate) {
      controls.rotate.setAttribute('aria-pressed', 'true');
      controls.rotate.addEventListener('click', () => {
        state.rotate = !state.rotate;
        controls.rotate.setAttribute('aria-pressed', String(state.rotate));
      });
    }
    for (const item of canvases) {
      bindRotation(item.canvas);
      item.canvas.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        fail(new Error('The graphics context was lost.'));
      });
      item.canvas.addEventListener('webglcontextrestored', () => {
        state.error = null;
        setReady(true);
        render();
        setPreviews(false);
        if (controls.status) controls.status.hidden = true;
      });
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
    motionPreference.addEventListener('change', () => { if (motionPreference.matches) pause(); });
    const resizeObserver = new ResizeObserver(render);
    for (const item of canvases) resizeObserver.observe(item.canvas);
    const section = canvases[0].canvas.closest('section') || canvases[0].canvas.parentElement;
    const visibilityObserver = new IntersectionObserver(entries => {
      state.visible = entries.some(entry => entry.isIntersecting);
      if (!state.visible) pause();
    });
    visibilityObserver.observe(section);
    // Playback always starts paused, including when reduced motion is requested.
    return {ready: true};
  } catch (error) {
    fail(error);
    for (const view of state.views) view.renderer.dispose();
    for (const resource of resources) resource.dispose();
    return {ready: false, error: state.error};
  }
}
