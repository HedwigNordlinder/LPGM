/*
 * Single-example adaptation of MurrellGroup/LPGMviz.
 * Source: https://github.com/MurrellGroup/LPGMviz
 * Recorded trajectories, physical time grids, bonds and latent frames are unchanged.
 * Three.js is distributed under the MIT license in vendor/THREE-LICENSE.txt.
 */
import * as THREE from './vendor/three.module.min.js';

const SAMPLE_URL = new URL('./data/sample_000003/sample.json', import.meta.url);
const PLAYBACK_SECONDS = 32;
const INITIAL_TIME = .65;
export const ATOM_VIEW_MODE = 'final';
const FRAGMENT_COLORS = ['#ff8478', '#708c98', '#bd589d', '#850453', '#b45d9d', '#596e91', '#c58b65'];
const AXIS_COLORS = ['#ed7278', '#51b785', '#6092cf'];
const ATOM_SCALES = [.72, 1.05, 1, .96, .92, .86, 1.12, 1.08, 1.08, 1.04, 1.14, 1.2, 1.22, .68];
const INITIAL_ORIENTATION = new THREE.Quaternion().setFromEuler(new THREE.Euler(.38, -.55, 0, 'YXZ'));
const PLAYER_CONFIG = {
  conditional: {
    label: 'conditional paths', source: 'conditional',
    tracks: [
      {id: 'conditional-atoms', kind: 'atoms', showAtoms: true, showFrames: false},
      {id: 'conditional-frames', kind: 'frames', showAtoms: false, showFrames: true},
      {id: 'conditional-combined', kind: 'combined', showAtoms: true, showFrames: true},
    ],
  },
  inference: {
    label: 'inference trajectory', source: 'generated',
    tracks: [{id: 'inference', kind: 'inference', showAtoms: true, showFrames: false}],
  },
};
const players = new Map();
const initializations = new Map();
const dataPromises = new Map();
let recordPromise;

export function initConditionalDemo() { return initPlayer('conditional'); }
export function initInferenceDemo() { return initPlayer('inference'); }
export async function initDemo() {
  const results = await Promise.all([initConditionalDemo(), initInferenceDemo()]);
  return {ready: results.every(result => result.ready), results};
}
function initPlayer(kind) {
  if (!initializations.has(kind)) initializations.set(kind, initialize(kind));
  return initializations.get(kind);
}

async function loadRecord() {
  if (!recordPromise) recordPromise = (async () => {
    const response = await fetch(SAMPLE_URL);
    if (!response.ok) throw new Error('The molecular example could not be loaded.');
    const record = await response.json();
    if (record.id !== 'sample_000003' || !Number.isInteger(record.atom_count) || record.atom_count < 1 ||
        !Number.isInteger(record.fragment_count) || record.fragment_count < 1 ||
        record.fragment_ids?.length !== record.atom_count || !record.methods?.fragment) {
      throw new Error('Unexpected molecular example metadata.');
    }
    return record;
  })();
  return recordPromise;
}
async function loadArray(path) {
  const response = await fetch(new URL(path, SAMPLE_URL));
  if (!response.ok) throw new Error('The molecular trajectory could not be loaded.');
  return new Float32Array(await response.arrayBuffer());
}
function validateData(record, data) {
  const meta = data.meta;
  if (data.positions.length !== meta.frames * record.atom_count * 3 || meta.times.length !== meta.frames ||
      meta.final_labels.length !== record.atom_count || meta.times[0] !== 0 || meta.times.at(-1) !== 1 ||
      meta.times.some((time, i, times) => !Number.isFinite(time) || (i > 0 && time <= times[i - 1]))) {
    throw new Error('The trajectory has an invalid length or time grid.');
  }
  if (data.centers && (data.centers.length !== meta.frames * record.fragment_count * 3 ||
      data.rotations.length !== meta.frames * record.fragment_count * 9)) {
    throw new Error('The latent fragment frames have an invalid length.');
  }
}
async function loadData(source) {
  if (!dataPromises.has(source)) dataPromises.set(source, (async () => {
    const record = await loadRecord();
    const meta = record.methods.fragment[source];
    let data;
    if (source === 'conditional') {
      const [positions, centers, rotations] = await Promise.all([
        loadArray(meta.positions), loadArray(meta.centers), loadArray(meta.rotations),
      ]);
      data = {meta, positions, centers, rotations};
      data.quaternions = new Float64Array(meta.frames * record.fragment_count * 4);
      const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion();
      for (let i = 0; i < meta.frames * record.fragment_count; i++) {
        const o = i * 9, r = rotations;
        // Source rows are the three world-space basis vectors (matrix columns).
        matrix.set(r[o], r[o+3], r[o+6], 0, r[o+1], r[o+4], r[o+7], 0,
          r[o+2], r[o+5], r[o+8], 0, 0, 0, 0, 1);
        quaternion.setFromRotationMatrix(matrix).normalize().toArray(data.quaternions, i * 4);
      }
    } else {
      // Inference never requests latent origins or rotations.
      data = {meta, positions: await loadArray(meta.positions)};
    }
    validateData(record, data);
    return {record, data};
  })());
  return dataPromises.get(source);
}
function frameBracket(times, t) {
  let lo = 0, hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0 || times[lo] === t) return {left: lo, right: lo, mix: 0};
  return {left: lo - 1, right: lo, mix: (t - times[lo - 1]) / (times[lo] - times[lo - 1])};
}
function interpolatePose(record, data, time, localAtoms) {
  const {left, right, mix} = frameBracket(data.meta.times, time);
  const count = record.atom_count, fragments = record.fragment_count;
  const positions = new Float64Array(count * 3);
  for (let i = 0; i < positions.length; i++) {
    const a = data.positions[left * count * 3 + i];
    positions[i] = a + (data.positions[right * count * 3 + i] - a) * mix;
  }
  const pose = {left, right, mix, positions, reconstructionError: 0};
  if (!data.centers) return pose;
  const centers = new Float64Array(fragments * 3);
  const axes = new Float64Array(fragments * 9);
  const qLeft = new THREE.Quaternion(), qRight = new THREE.Quaternion(), axis = new THREE.Vector3();
  for (let f = 0; f < fragments; f++) {
    for (let a = 0; a < 3; a++) {
      const start = data.centers[(left * fragments + f) * 3 + a];
      centers[f * 3 + a] = start + (data.centers[(right * fragments + f) * 3 + a] - start) * mix;
    }
    if (mix === 0) {
      for (let a = 0; a < 9; a++) axes[f * 9 + a] = data.rotations[(left * fragments + f) * 9 + a];
    } else {
      qLeft.fromArray(data.quaternions, (left * fragments + f) * 4);
      qRight.fromArray(data.quaternions, (right * fragments + f) * 4);
      qLeft.slerp(qRight, mix);
      for (let a = 0; a < 3; a++) {
        axis.set(a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0).applyQuaternion(qLeft);
        axis.toArray(axes, (f * 3 + a) * 3);
      }
    }
  }
  pose.centers = centers;
  pose.axes = axes;
  if (localAtoms) {
    pose.localPositions = new Float64Array(count * 3);
    const transforms = [], inverses = [];
    for (let f = 0; f < fragments; f++) {
      const o = f * 9;
      const matrix = new THREE.Matrix3().set(axes[o], axes[o+3], axes[o+6],
        axes[o+1], axes[o+4], axes[o+7], axes[o+2], axes[o+5], axes[o+8]);
      transforms.push(matrix);
      // Invert after interpolation. At saved knots this also preserves the tiny
      // finite-precision departures of the raw matrices from exact SO(3).
      inverses.push(matrix.clone().invert());
    }
    const point = new THREE.Vector3(), center = new THREE.Vector3(), reconstructed = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const f = record.fragment_ids[i];
      center.fromArray(centers, f * 3);
      point.fromArray(positions, i * 3).sub(center).applyMatrix3(inverses[f]);
      point.toArray(pose.localPositions, i * 3);
      reconstructed.copy(point).applyMatrix3(transforms[f]).add(center);
      for (let a = 0; a < 3; a++) pose.reconstructionError = Math.max(pose.reconstructionError,
        Math.abs(reconstructed.getComponent(a) - positions[i * 3 + a]));
    }
  }
  return pose;
}

function installInspection() {
  if (Object.prototype.hasOwnProperty.call(window, '__LPGMDemo')) return;
  Object.defineProperty(window, '__LPGMDemo', {configurable: true, value: Object.freeze({snapshot: () => {
    const snapshots = [...players.values()].map(state => ({
      kind: state.kind, ready: state.ready, error: state.error, sample: state.record?.id ?? null,
      method: 'fragment', t: state.t, playing: state.playing, visible: state.visible,
      atomViewMode: state.atomViewMode, orientation: state.orientation.toArray(),
      playbackSeconds: PLAYBACK_SECONDS, reconstructionError: state.pose?.reconstructionError ?? 0,
      views: state.views.map(view => ({
        kind: view.id, coordinateSystem: view.fixedFrame ? 'final-frame' : 'world',
        rendererKind: view.renderer.kind, frames: state.data.meta.frames,
        frame: state.pose?.left, frameNext: state.pose?.right, mix: state.pose?.mix,
        axisCount: view.arrows.length, atomCount: view.atoms.length, bondCount: view.bonds.length,
        recordedTime: state.pose ? state.data.meta.times[state.pose.left] : null,
        atoms: view.atoms.map((atom, i) => view.fixedFrame
          ? Array.from(state.pose.localPositions.slice(i * 3, i * 3 + 3)) : atom.position.toArray()),
        displayAtoms: view.atoms.map(atom => atom.position.toArray()),
        worldAtoms: state.pose ? Array.from({length: state.record.atom_count}, (_, i) =>
          Array.from(state.pose.positions.slice(i * 3, i * 3 + 3))) : [],
        arrows: view.arrows.map(arrow => ({fragment: arrow.fragment, axis: arrow.axis,
          origin: arrow.origin.toArray(), direction: arrow.direction.toArray()})),
        camera: [view.camera.left, view.camera.right, view.camera.top, view.camera.bottom],
        occupancy: view.occupancy,
        canvas: {width: view.canvas.clientWidth, height: view.canvas.clientHeight},
      })),
    }));
    return {sample: 'sample_000003', method: 'fragment', players: snapshots,
      views: snapshots.flatMap(state => state.views)};
  }})});
}

async function initialize(kind) {
  const config = PLAYER_CONFIG[kind], byId = id => document.getElementById(id);
  const box = byId(`${kind}-demo`);
  const controls = {play: byId(`${kind}-play`), timeline: byId(`${kind}-timeline`),
    time: byId(`${kind}-time`), restart: byId(`${kind}-restart`), status: byId(`${kind}-status`)};
  const canvases = config.tracks.map(track => ({...track,
    canvas: byId(`${track.id}-canvas`), preview: byId(`${track.id}-preview`)}));
  if (!box || canvases.some(item => !item.canvas) || !controls.play || !controls.timeline || !controls.time) {
    return {ready: false, error: 'The interactive example is missing its display or controls.'};
  }
  const state = {kind, ready: false, t: INITIAL_TIME, playing: false, visible: true, views: [],
    record: null, data: null, pose: null, error: null, orientation: INITIAL_ORIENTATION.clone(),
    atomViewMode: kind === 'conditional' ? (box.dataset.atomView === 'world' ? 'world' : ATOM_VIEW_MODE) : 'world',
    fit: null, fixedFit: null, finalFrames: null, renderTime: 0};
  players.set(kind, state);
  installInspection();
  const resources = [], materials = new Map();
  let animationFrame = 0, lastTick = 0;
  const sphere = new THREE.SphereGeometry(1, 14, 10), cylinder = new THREE.CylinderGeometry(1, 1, 1, 8),
    cone = new THREE.ConeGeometry(1, 1, 10);
  resources.push(sphere, cylinder, cone);
  const up = new THREE.Vector3(0, 1, 0), direction = new THREE.Vector3(), midpoint = new THREE.Vector3(),
    shaftEnd = new THREE.Vector3(), arrowEnd = new THREE.Vector3();

  function material(fragment, cross = false) {
    const key = `${fragment}:${cross}`;
    if (!materials.has(key)) {
      const item = new THREE.MeshBasicMaterial({color: FRAGMENT_COLORS[fragment % FRAGMENT_COLORS.length],
        transparent: cross, opacity: cross ? 0 : 1, depthWrite: !cross});
      materials.set(key, item); resources.push(item);
    }
    return materials.get(key);
  }
  const axisMaterials = AXIS_COLORS.map(color => {
    const item = new THREE.MeshBasicMaterial({color}); resources.push(item); return item;
  });
  function updateControls() {
    const label = state.playing ? 'Pause' : state.t >= 1 ? 'Replay' : 'Play';
    const labelElement = controls.play.querySelector('[data-play-label]');
    if (labelElement) labelElement.textContent = label; else controls.play.textContent = label;
    controls.play.setAttribute('aria-label', `${label} ${config.label}`);
    controls.play.setAttribute('aria-pressed', String(state.playing));
    controls.play.dataset.state = state.playing ? 'playing' : 'paused';
    controls.timeline.value = String(state.t);
    controls.timeline.setAttribute('aria-valuetext', `Time ${state.t.toFixed(3)}`);
    controls.time.textContent = `t = ${state.t.toFixed(3)}`;
  }
  function pause() {
    state.playing = false;
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0; updateControls();
  }
  function setReady(ready) {
    state.ready = ready;
    controls.play.disabled = !ready; controls.timeline.disabled = !ready;
    if (controls.restart) controls.restart.disabled = !ready;
  }
  function setPreviews(visible) {
    for (const item of canvases) {
      if (item.preview) item.preview.hidden = !visible;
      item.canvas.style.visibility = visible ? 'hidden' : 'visible';
      item.canvas.setAttribute('aria-hidden', String(visible));
    }
    for (const view of state.views) if (view.labelsLayer) view.labelsLayer.hidden = visible;
  }
  function fail(error) {
    pause(); setReady(false); setPreviews(true);
    state.error = error instanceof Error ? error.message : String(error);
    if (controls.status) {
      controls.status.hidden = false;
      controls.status.textContent = 'The interactive view is unavailable. The preview shows this example.';
    }
  }

  // Both renderers use identical source coordinates and interpolated rotations.
  function softwareRenderer(canvas) {
    const context = canvas.getContext('2d', {alpha: false});
    if (!context) throw new Error('This browser cannot create an interactive drawing surface.');
    let pixelRatio = 1, width = canvas.clientWidth || 1, height = canvas.clientHeight || 1;
    const transformed = new THREE.Vector3(), axisPoint = new THREE.Vector3();
    canvas.dataset.rendererKind = 'canvas2d';
    return {kind: 'canvas2d', setPixelRatio(value) {pixelRatio = value;}, getPixelRatio() {return pixelRatio;},
      setClearColor() {}, setSize(w, h) {width = w; height = h;
        canvas.width = Math.round(width * pixelRatio); canvas.height = Math.round(height * pixelRatio);},
      render(scene, camera) {
        const view = scene.userData.lpgmView, scale = width / (camera.right - camera.left);
        function project(point) {
          transformed.copy(point).applyQuaternion(view.root.quaternion);
          return {x: (transformed.x - camera.left) * scale, y: (camera.top - transformed.y) * scale, z: transformed.z};
        }
        const shapes = [], atoms = view.atoms.map(atom => project(atom.position));
        function line(a, b, thickness, appearance) {
          if (appearance.opacity <= 0) return;
          shapes.push({type: 'line', order: 0, z: (a.z + b.z) / 2, a, b,
            thickness: Math.max(.55, thickness * scale), color: `#${appearance.color.getHexString()}`, opacity: appearance.opacity});
        }
        for (const bond of view.bonds) {
          const a = atoms[bond.a], b = atoms[bond.b];
          const middle = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2};
          if (bond.first.visible) line(a, middle, 2 * bond.first.scale.x, bond.first.material);
          if (bond.second.visible) line(middle, b, 2 * bond.second.scale.x, bond.second.material);
        }
        for (let i = 0; i < view.atoms.length; i++) shapes.push({type: 'atom', order: 2, ...atoms[i],
          radius: view.atoms[i].scale.x * scale, color: `#${view.atoms[i].material.color.getHexString()}`, opacity: 1});
        for (const arrow of view.arrows) {
          const start = project(arrow.origin);
          const base = project(axisPoint.copy(arrow.origin).addScaledVector(arrow.direction, 1.55));
          const end = project(axisPoint.copy(arrow.origin).addScaledVector(arrow.direction, 1.82));
          line(start, base, 2 * arrow.shaft.scale.x, arrow.shaft.material);
          shapes.push({type: 'tip', order: 1, z: (base.z + end.z) / 2, base, end,
            radius: arrow.tip.scale.x * scale, color: `#${arrow.tip.material.color.getHexString()}`, opacity: 1});
        }
        shapes.sort((a, b) => a.z - b.z || a.order - b.order);
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.globalAlpha = 1; context.fillStyle = '#ffffff'; context.fillRect(0, 0, width, height);
        context.lineCap = 'round'; context.lineJoin = 'round';
        for (const shape of shapes) {
          context.globalAlpha = shape.opacity; context.fillStyle = shape.color; context.strokeStyle = shape.color;
          context.beginPath();
          if (shape.type === 'line') {
            context.lineWidth = shape.thickness; context.moveTo(shape.a.x, shape.a.y);
            context.lineTo(shape.b.x, shape.b.y); context.stroke();
          } else if (shape.type === 'atom') {
            context.arc(shape.x, shape.y, shape.radius, 0, 2 * Math.PI); context.fill();
          } else {
            const dx = shape.end.x - shape.base.x, dy = shape.end.y - shape.base.y, length = Math.hypot(dx, dy);
            if (length < .01) context.arc(shape.end.x, shape.end.y, shape.radius, 0, 2 * Math.PI);
            else {
              const x = -dy * shape.radius / length, y = dx * shape.radius / length;
              context.moveTo(shape.end.x, shape.end.y); context.lineTo(shape.base.x + x, shape.base.y + y);
              context.lineTo(shape.base.x - x, shape.base.y - y); context.closePath();
            }
            context.fill();
          }
        }
        context.globalAlpha = 1;
        // Rasterize the same numbered labels used by WebGL's DOM overlay, so
        // the software view and its static previews remain visually identical.
        context.font = '11px Helvetica, Arial, sans-serif';
        context.textBaseline = 'top';
        for (let f = 0; f < view.labels.length; f++) {
          const x = parseFloat(view.labels[f].style.left), y = parseFloat(view.labels[f].style.top);
          context.fillStyle = 'rgba(255,255,255,.74)'; context.fillRect(x, y, 15, 15);
          context.fillStyle = FRAGMENT_COLORS[f % FRAGMENT_COLORS.length];
          context.fillText(String(f + 1), x + 3, y + 1);
        }
      }, dispose() {},
    };
  }
  function makeRenderer(item) {
    let context;
    try {if (typeof WebGL2RenderingContext !== 'undefined') context = item.canvas.getContext('webgl2', {antialias: true, alpha: false});}
    catch { /* Use software rendering when graphics contexts are denied. */ }
    if (context) {
      try {
        const renderer = new THREE.WebGLRenderer({canvas: item.canvas, context, antialias: true, alpha: false});
        renderer.kind = 'webgl'; item.canvas.dataset.rendererKind = 'webgl'; return renderer;
      } catch {
        const replacement = item.canvas.cloneNode(false); item.canvas.replaceWith(replacement); item.canvas = replacement;
      }
    }
    return softwareRenderer(item.canvas);
  }
  function addLabels(view) {
    if (!view.showFrames) return;
    const layer = document.createElement('div');
    layer.className = 'fragment-labels'; layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = `position:absolute;inset:0;pointer-events:none;overflow:hidden;visibility:${view.renderer.kind === 'canvas2d' ? 'hidden' : 'visible'};`;
    view.canvas.parentElement.appendChild(layer); view.labelsLayer = layer;
    view.labels = Array.from({length: state.record.fragment_count}, (_, f) => {
      const label = document.createElement('span'); label.textContent = String(f + 1);
      label.style.cssText = `position:absolute;font:11px/1.2 Helvetica,Arial,sans-serif;color:${FRAGMENT_COLORS[f % FRAGMENT_COLORS.length]};background:#ffffffbb;border-radius:2px;padding:1px 3px;`;
      layer.appendChild(label); return label;
    });
  }
  function makeView(item) {
    const renderer = makeRenderer(item);
    renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0xffffff, 1);
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0xffffff);
    const root = new THREE.Group(); scene.add(root);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 2000);
    camera.position.set(0, 0, 1000); camera.lookAt(0, 0, 0);
    const fixedFrame = kind === 'conditional' && item.kind === 'atoms' && state.atomViewMode === 'final';
    const view = {...item, renderer, scene, root, camera, fixedFrame, atoms: [], bonds: [], arrows: [], labels: [], occupancy: null};
    scene.userData.lpgmView = view;
    if (item.showAtoms) {
      for (let i = 0; i < state.record.atom_count; i++) {
        const atom = new THREE.Mesh(sphere, material(state.record.fragment_ids[i]));
        atom.scale.setScalar(.17 * (ATOM_SCALES[state.data.meta.final_labels[i]] || 1));
        root.add(atom); view.atoms.push(atom);
      }
      for (const [a, b] of state.data.meta.bonds) {
        const cross = state.record.fragment_ids[a] !== state.record.fragment_ids[b];
        const first = new THREE.Mesh(cylinder, material(state.record.fragment_ids[a], cross));
        const second = new THREE.Mesh(cylinder, material(state.record.fragment_ids[b], cross));
        root.add(first, second); view.bonds.push({a, b, cross, first, second});
      }
    }
    // Explicit conditional guard prevents inference from ever constructing frames.
    if (kind === 'conditional' && item.showFrames) {
      for (let f = 0; f < state.record.fragment_count; f++) for (let a = 0; a < 3; a++) {
        const shaft = new THREE.Mesh(cylinder, axisMaterials[a]), tip = new THREE.Mesh(cone, axisMaterials[a]);
        root.add(shaft, tip); view.arrows.push({fragment: f, axis: a, shaft, tip,
          origin: new THREE.Vector3(), direction: new THREE.Vector3()});
      }
    }
    addLabels(view); return view;
  }
  function place(mesh, start, stop, radius) {
    direction.subVectors(stop, start); const length = direction.length(); mesh.visible = length > 1e-8;
    if (!mesh.visible) return;
    mesh.position.copy(start).add(stop).multiplyScalar(.5);
    mesh.quaternion.setFromUnitVectors(up, direction.multiplyScalar(1 / length)); mesh.scale.set(radius, length, radius);
  }
  function updateView(view) {
    for (let i = 0; i < view.atoms.length; i++) {
      if (view.fixedFrame) {
        const frame = state.finalFrames[state.record.fragment_ids[i]];
        // Keep the atom path in its fragment's local coordinates, then place it
        // using that fragment's fixed final frame: c_f(1) + R_f(1) q_i(t).
        view.atoms[i].position.fromArray(state.pose.localPositions, i * 3)
          .applyMatrix3(frame.rotation).add(frame.center);
      }
      else view.atoms[i].position.fromArray(state.pose.positions, i * 3);
    }
    const fade = Math.max(0, Math.min(1, (state.t - .95) / .05)), opacity = fade * fade * (3 - 2 * fade);
    for (const bond of view.bonds) {
      const start = view.atoms[bond.a].position, end = view.atoms[bond.b].position;
      midpoint.copy(start).add(end).multiplyScalar(.5);
      place(bond.first, start, midpoint, .027); place(bond.second, midpoint, end, .027);
      if (bond.cross) {
        bond.first.material.opacity = opacity; bond.second.material.opacity = opacity;
        bond.first.visible = bond.first.visible && opacity > 0; bond.second.visible = bond.second.visible && opacity > 0;
      }
    }
    for (const arrow of view.arrows) {
      arrow.origin.fromArray(state.pose.centers, arrow.fragment * 3);
      arrow.direction.fromArray(state.pose.axes, (arrow.fragment * 3 + arrow.axis) * 3);
      shaftEnd.copy(arrow.origin).addScaledVector(arrow.direction, 1.55);
      arrowEnd.copy(arrow.origin).addScaledVector(arrow.direction, 1.82);
      place(arrow.shaft, arrow.origin, shaftEnd, .017); place(arrow.tip, shaftEnd, arrowEnd, .067);
    }
    view.root.quaternion.copy(state.orientation);
  }
  function geometryBounds(view) {
    const bounds = {minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity};
    const point = new THREE.Vector3();
    function include(position, radius = 0) {
      point.copy(position).applyQuaternion(state.orientation);
      bounds.minX = Math.min(bounds.minX, point.x - radius); bounds.maxX = Math.max(bounds.maxX, point.x + radius);
      bounds.minY = Math.min(bounds.minY, point.y - radius); bounds.maxY = Math.max(bounds.maxY, point.y + radius);
    }
    for (const atom of view.atoms) include(atom.position, atom.scale.x);
    const endpoint = new THREE.Vector3();
    for (const arrow of view.arrows) {
      include(arrow.origin, .067); include(endpoint.copy(arrow.origin).addScaledVector(arrow.direction, 1.82), .067);
    }
    return bounds;
  }
  function fittedBounds(bounds, elapsed, key = 'fit') {
    const target = {x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2,
      hx: Math.max(.5, (bounds.maxX - bounds.minX) / 2) * 1.15,
      hy: Math.max(.5, (bounds.maxY - bounds.minY) / 2) * 1.15};
    if (!state[key] || !state.playing) state[key] = target;
    else {
      const alpha = 1 - Math.exp(-elapsed / .24);
      const fit = state[key];
      for (const component of ['x', 'y', 'hx', 'hy']) fit[component] += (target[component] - fit[component]) * alpha;
      fit.hx = Math.max(fit.hx, (bounds.maxX - fit.x) * 1.15, (fit.x - bounds.minX) * 1.15);
      fit.hy = Math.max(fit.hy, (bounds.maxY - fit.y) * 1.15, (fit.y - bounds.minY) * 1.15);
    }
    const fit = state[key];
    return {minX: fit.x - fit.hx, maxX: fit.x + fit.hx,
      minY: fit.y - fit.hy, maxY: fit.y + fit.hy};
  }
  function fitCamera(view, bounds) {
    const aspect = view.canvas.clientWidth / view.canvas.clientHeight;
    const x = (bounds.minX + bounds.maxX) / 2, y = (bounds.minY + bounds.maxY) / 2;
    const halfHeight = Math.max((bounds.maxY - bounds.minY) / 2, (bounds.maxX - bounds.minX) / 2 / aspect);
    view.camera.left = x - halfHeight * aspect; view.camera.right = x + halfHeight * aspect;
    view.camera.top = y + halfHeight; view.camera.bottom = y - halfHeight;
    view.camera.updateProjectionMatrix();
    const actual = geometryBounds(view);
    view.occupancy = {width: (actual.maxX - actual.minX) / (view.camera.right - view.camera.left),
      height: (actual.maxY - actual.minY) / (view.camera.top - view.camera.bottom)};
    view.canvas.dataset.occupancyWidth = view.occupancy.width.toFixed(4);
    view.canvas.dataset.occupancyHeight = view.occupancy.height.toFixed(4);
  }
  function positionLabels(view) {
    if (!view.labels.length) return;
    const width = view.canvas.clientWidth, height = view.canvas.clientHeight;
    const scale = width / (view.camera.right - view.camera.left), point = new THREE.Vector3();
    for (let f = 0; f < view.labels.length; f++) {
      point.fromArray(state.pose.centers, f * 3).applyQuaternion(state.orientation);
      view.labels[f].style.left = `${Math.max(2, Math.min(width - 20, (point.x - view.camera.left) * scale + 5))}px`;
      view.labels[f].style.top = `${Math.max(2, Math.min(height - 18, (view.camera.top - point.y) * scale - 11))}px`;
    }
  }
  function render() {
    if (!state.ready) return;
    const now = performance.now(), elapsed = state.renderTime ? Math.min(.1, (now - state.renderTime) / 1000) : 1 / 60;
    state.renderTime = now;
    state.pose = interpolatePose(state.record, state.data, state.t, kind === 'conditional' && state.atomViewMode === 'final');
    for (const view of state.views) updateView(view);
    const worldView = state.views.find(view => view.kind === 'combined') || state.views[0];
    const worldBounds = fittedBounds(geometryBounds(worldView), elapsed);
    for (const view of state.views) {
      const width = view.canvas.clientWidth, height = view.canvas.clientHeight;
      if (width < 1 || height < 1) continue;
      const ratio = view.renderer.getPixelRatio();
      if (view.canvas.width !== Math.round(width * ratio) || view.canvas.height !== Math.round(height * ratio)) view.renderer.setSize(width, height, false);
      fitCamera(view, view.fixedFrame ? fittedBounds(geometryBounds(view), elapsed, 'fixedFit') : worldBounds);
      view.canvas.dataset.frameAxisCount = String(view.arrows.length);
      view.canvas.dataset.atomCount = String(view.atoms.length);
      view.canvas.dataset.time = String(state.t); view.canvas.dataset.kind = view.id;
      view.canvas.dataset.coordinateSystem = view.fixedFrame ? 'final-frame' : 'world';
      positionLabels(view); view.renderer.render(view.scene, view.camera);
    }
    updateControls();
  }
  function tick(now) {
    animationFrame = 0;
    if (!state.ready || !state.playing || !state.visible || document.hidden) return;
    const elapsed = Math.min((now - lastTick) / 1000, .1); lastTick = now;
    state.t = Math.min(1, state.t + elapsed / PLAYBACK_SECONDS); render();
    if (state.t >= 1) pause(); else animationFrame = requestAnimationFrame(tick);
  }
  function play() {
    if (!state.ready || !state.visible || document.hidden) return;
    if (state.t >= 1) {state.t = 0; state.fit = null; state.fixedFit = null;}
    state.playing = true; lastTick = performance.now(); render(); animationFrame = requestAnimationFrame(tick);
  }
  function bindRotation(canvas) {
    let drag; canvas.style.touchAction = 'pan-y';
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !state.ready) return;
      drag = {id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX,
        startY: event.clientY, active: event.pointerType === 'mouse'};
      if (drag.active) canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      if (!drag.active) {
        const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
        if (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(dy)) return;
        drag.active = true; canvas.setPointerCapture(event.pointerId);
      }
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(dy * .006, dx * .007, 0, 'YXZ'));
      state.orientation.premultiply(rotation).normalize(); drag.x = event.clientX; drag.y = event.clientY; render();
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, () => {drag = null;});
  }

  setReady(false); updateControls();
  if (controls.status) {controls.status.hidden = false; controls.status.textContent = 'Loading the interactive example…';}
  try {
    const loaded = await loadData(config.source); state.record = loaded.record; state.data = loaded.data;
    if (kind === 'conditional') {
      const finalPose = interpolatePose(state.record, state.data, 1, false);
      state.finalFrames = Array.from({length: state.record.fragment_count}, (_, f) => {
        const o = f * 9, axes = finalPose.axes;
        return {center: new THREE.Vector3().fromArray(finalPose.centers, f * 3),
          rotation: new THREE.Matrix3().set(axes[o], axes[o+3], axes[o+6],
            axes[o+1], axes[o+4], axes[o+7], axes[o+2], axes[o+5], axes[o+8])};
      });
    }
    for (const item of canvases) state.views.push(makeView(item));
    setReady(true); render(); setPreviews(false);
    if (controls.status) controls.status.hidden = true;
    controls.play.addEventListener('click', () => state.playing ? pause() : play());
    controls.timeline.addEventListener('input', () => {
      const time = Number(controls.timeline.value); pause(); state.t = Math.max(0, Math.min(1, time)); render();
    });
    controls.restart?.addEventListener('click', () => {
      pause(); state.t = 0; state.orientation.copy(INITIAL_ORIENTATION); state.fit = null; state.fixedFit = null; render();
    });
    for (const item of canvases) {
      bindRotation(item.canvas);
      item.canvas.addEventListener('webglcontextlost', event => {event.preventDefault(); fail(new Error('The graphics context was lost.'));});
      item.canvas.addEventListener('webglcontextrestored', () => {
        state.error = null; setReady(true); render(); setPreviews(false); if (controls.status) controls.status.hidden = true;
      });
    }
    document.addEventListener('visibilitychange', () => {if (document.hidden) pause();});
    const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
    motionPreference.addEventListener('change', () => {if (motionPreference.matches) pause();});
    const resizeObserver = new ResizeObserver(render);
    for (const item of canvases) resizeObserver.observe(item.canvas);
    const visibilityObserver = new IntersectionObserver(entries => {
      state.visible = entries.some(entry => entry.isIntersecting); if (!state.visible) pause();
    });
    visibilityObserver.observe(box);
    return {ready: true, kind};
  } catch (error) {
    fail(error);
    for (const view of state.views) view.renderer.dispose();
    for (const resource of resources) resource.dispose();
    return {ready: false, kind, error: state.error};
  }
}
