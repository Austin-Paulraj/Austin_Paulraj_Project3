// Tester controls for Project 3. The integrator mounts this into the page.
//
// createTesterUI builds a Project 2-style .bar and an overlay title. It writes
// state through onState and does not compile shaders or draw.
// Arrow keys, the pointer, and the camera stay with the interaction module.
// Reset view emits the current state plus uiRequest: 'reset-view' and does not
// change stamps. getState / setState on the return value refresh the widgets.
// setState does not call onState unless clamping changed the patch.

import { manifest } from './materials.js';
import { levelContract } from './level-contract.js';

const COLOR_MAPS = manifest.filter((entry) => entry.role === 'color');
const NORMAL_MAPS = manifest.filter((entry) => entry.role === 'normal');

const MODE_LINES = [
  'Level 0: Texture only',
  'Level 1: Phong lighting',
  'Level 2: Materials and lights',
  'Level 3: Normal mapping',
  '',
];

const LEVEL_NOTES = [
  'Unlit textured model. Choose Spot or the teapot.',
  'Phong demonstration. Directional and point can each be turned on or off. Choose Spot or the teapot.',
  'Color, tint, tiling, gloss, and lights. Geometric normals only.',
  'Normal maps under two white lights that spin on opposite sides.',
  '',
];

const STYLE_ID = 'p3-tester-ui-style';

const STYLE_TEXT = `
.p3-scene.scene {
  display: block;
  position: fixed;
  top: 12px;
  left: 12px;
  padding: 12px 14px;
  background: rgba(0, 0, 0, 0.8);
  border-radius: 8px;
  font-size: 14px;
  line-height: 1.4;
  z-index: 10;
  pointer-events: none;
  color: white;
  font-family: Arial, sans-serif;
  max-width: min(520px, calc(100vw - 24px));
}
.p3-scene h2 { margin: 0 0 8px; font-size: 16px; font-weight: 700; }
.p3-scene p { margin: 0; }
.p3-bar.bar {
  position: fixed;
  left: 12px;
  bottom: 12px;
  z-index: 20;
  pointer-events: auto;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  color: white;
  font: 14px Arial, sans-serif;
  max-width: calc(100vw - 24px);
}
.p3-bar button {
  min-width: 28px;
  padding: 4px 8px;
}
.p3-bar button[aria-pressed="true"] {
  background: #f2f2f2;
  color: #111;
  font-weight: 700;
}
.p3-bar label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
}
.p3-bar label[hidden] { display: none; }
.p3-bar label.is-disabled,
.p3-panel label.is-disabled,
.p3-panel .xyz.is-disabled { opacity: 0.45; }
.p3-panel {
  position: fixed;
  top: 12px;
  right: 12px;
  z-index: 20;
  width: min(340px, calc(100vw - 24px));
  max-height: calc(100vh - 72px);
  overflow: auto;
  padding: 12px 14px;
  background: rgba(0, 0, 0, 0.8);
  border-radius: 8px;
  color: white;
  font: 14px Arial, sans-serif;
  pointer-events: auto;
}
.p3-panel .level-note { margin: 0 0 10px; color: #ddd; }
.p3-panel fieldset {
  border: 0;
  margin: 0 0 12px;
  padding: 0;
  min-inline-size: 0;
}
.p3-panel legend { font-weight: 700; padding: 0; margin-bottom: 4px; }
.p3-panel fieldset:disabled { opacity: 0.55; }
.p3-panel fieldset[hidden],
.p3-panel label[hidden],
.p3-panel .xyz[hidden] { display: none !important; }
.p3-panel label {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 6px;
  flex-wrap: wrap;
}
.p3-panel input[type="range"] { width: 140px; }
.p3-panel .xyz { display: flex; gap: 8px; margin: 0 0 6px; }
.p3-panel .xyz label { margin: 0; }
.p3-panel .note { margin: 0 0 6px; font-size: 12px; color: #bbb; }
.p3-panel .status-line { margin: 6px 0 0; font-size: 12px; color: #9cf; }
.p3-panel .credits { margin: 8px 0 0; font-size: 11px; color: #999; }
.p3-panel button { margin: 0 8px 8px 0; }
.p3-panel button[aria-pressed="true"] { font-weight: 700; }
`;

/**
 * Section 3.2 defaults.
 * normalYSign is -1 for the NormalDX maps. Color and normal ids run 0–3.
 * lightsOn is the master switch: off means ambient, directional, and point
 * are all disabled. Each light's own enabled flag is kept.
 * paint.mouseLightAndPaint is the single header toggle. It takes effect at
 * level 4 only. paint.actions entries are { channel: 'color'|'normal', order }.
 * paint.status is the level 4 miss / full-history line.
 */
export function defaultState() {
  return {
    level: 1,
    modelId: 'teapot',
    light: {
      lightsOn: true,
      ambientIntensity: 0.22,
      ambientColor: [1, 1, 1],
      directional: {
        toLight: [0.5, 1, 0.3],
        color: [1, 1, 1],
        intensity: 0.55,
        enabled: true,
      },
      point: {
        position: [1.5, 1.0, 1.5],
        color: [1, 0.95, 0.85],
        intensity: 0.8,
        range: 4.0,
        enabled: true,
      },
    },
    material: {
      colorId: 1,
      tint: [1, 1, 1],
      colorTile: 1,
      shininess: 32,
      specularStrength: 0.35,
      normalEnabled: true,
      normalId: 1,
      normalTile: 1,
      normalStrength: 1,
      normalYSign: -1,
    },
    experimental: {
      mode: 'normal',
      bandCount: 5,
      bandOffset: 0,
    },
    paint: {
      mouseLightAndPaint: false,
      colorStamps: [],
      normalStamps: [],
      actions: [],
      radius: 0.75,
      intensity: 1.2,
      reveal: false,
      cursorValid: false,
      lightPosition: [0, 0, 0],
      seed: 12345,
      nextOrder: 0,
      maxPerChannel: 16,
      status: '',
    },
    diagnostics: {
      showStats: true,
      showMask: false,
      showNormals: false,
      debugMode: 0,
    },
  };
}

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return structuredClone(value);
}

function merge(base, patch) {
  if (Array.isArray(patch)) return structuredClone(patch);
  if (isPlain(patch) && isPlain(base)) {
    const out = { ...base };
    for (const key of Object.keys(patch)) {
      out[key] = merge(base[key], patch[key]);
    }
    return out;
  }
  if (isPlain(patch) || Array.isArray(patch)) return structuredClone(patch);
  return patch;
}

function ensureShape(target, fallback) {
  for (const key of Object.keys(fallback)) {
    const sample = fallback[key];
    if (Array.isArray(sample)) {
      if (!Array.isArray(target[key])) target[key] = structuredClone(sample);
    } else if (isPlain(sample)) {
      if (!isPlain(target[key])) target[key] = {};
      ensureShape(target[key], sample);
    } else if (target[key] === undefined) {
      target[key] = sample;
    }
  }
}

function clampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function clampBool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function clampColor(value, fallback) {
  if (!Array.isArray(value) || value.length < 3) return fallback.slice();
  return [0, 1, 2].map((index) => {
    const n = Number(value[index]);
    if (!Number.isFinite(n)) return fallback[index];
    return Math.min(1, Math.max(0, n));
  });
}

function clampVec(value, min, max, fallback) {
  if (!Array.isArray(value) || value.length < 3) return fallback.slice();
  const out = [];
  for (let index = 0; index < 3; index += 1) {
    const n = Number(value[index]);
    if (!Number.isFinite(n)) return fallback.slice();
    out.push(Math.min(max, Math.max(min, n)));
  }
  return out;
}

function finiteVec(value, fallback) {
  if (!Array.isArray(value) || value.length < 3) return fallback.slice();
  const out = [Number(value[0]), Number(value[1]), Number(value[2])];
  if (out.some((n) => !Number.isFinite(n))) return fallback.slice();
  return out;
}

function length3(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function rgbToHex(rgb) {
  return '#' + rgb.map((channel) => {
    const byte = Math.round(Math.min(1, Math.max(0, Number(channel) || 0)) * 255);
    return byte.toString(16).padStart(2, '0');
  }).join('');
}

function hexToRgb(hex) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(hex));
  if (!match) return [1, 1, 1];
  const value = Number.parseInt(match[1], 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function undoLast(next) {
  const actions = Array.isArray(next.paint.actions) ? next.paint.actions : [];
  const last = actions[actions.length - 1];
  const channel = last && (last.channel === 'color' || last.channel === 'normal') ? last.channel : null;
  if (!channel || typeof last.order !== 'number') {
    next.paint.actions = actions.slice(0, -1);
    next.paint.status = 'Nothing to undo';
    return;
  }
  const key = channel === 'color' ? 'colorStamps' : 'normalStamps';
  const stamps = Array.isArray(next.paint[key]) ? next.paint[key] : [];
  const kept = stamps.filter((stamp) => !stamp || stamp.order !== last.order);
  next.paint.actions = actions.slice(0, -1);
  next.paint[key] = kept;
  next.paint.status = kept.length === stamps.length
    ? 'Nothing to undo'
    : (channel === 'color' ? 'Undid color stamp' : 'Undid normal stamp');
}

function resetMaterials(next) {
  const fresh = defaultState();
  next.light = fresh.light;
  next.material = fresh.material;
  next.material.colorId = 0;
  next.material.normalEnabled = false;
  next.paint.colorStamps = [];
  next.paint.normalStamps = [];
  next.paint.actions = [];
  next.paint.seed = fresh.paint.seed;
  next.paint.nextOrder = 0;
  next.paint.reveal = false;
  next.paint.status = 'Materials reset';
}

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE_TEXT;
  document.head.append(style);
}

const GESTURES = [
  'pointerdown', 'pointerup', 'pointermove',
  'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick',
  'contextmenu', 'wheel',
];

function isolateFromCanvas(node) {
  for (const type of GESTURES) {
    node.addEventListener(type, (event) => event.stopPropagation());
  }
}

function setNote(element, text) {
  element.textContent = text;
  element.hidden = text === '';
}

/**
 * Build the header and the control panels.
 * @param {ParentNode} container
 * @param {object} initialState
 * @param {(state: object) => void} onState
 * @returns {{ getState: () => object, setState: (patch: object) => void, destroy: () => void }}
 */
export function createTesterUI(container, initialState, onState) {
  if (!container || typeof container.append !== 'function') {
    throw new Error('createTesterUI requires a DOM container.');
  }
  if (typeof onState !== 'function') {
    throw new Error('createTesterUI requires an onState function.');
  }

  ensureStyle();

  let preferredModelId = initialState && initialState.modelId === 'spot' ? 'spot' : 'teapot';
  let directionNote = '';
  let emitting = false;

  function normalize(next, prev, modelExplicit) {
    ensureShape(next, defaultState());
    delete next.uiRequest;
    const fallback = defaultState();
    next.level = clampInt(next.level, 0, 4, 1);

    const requested = next.modelId;
    if (next.level <= 1) {
      if (!modelExplicit && prev && prev.level >= 2) next.modelId = preferredModelId;
      if (next.modelId !== 'spot' && next.modelId !== 'teapot') next.modelId = 'teapot';
      preferredModelId = next.modelId;
    } else if (modelExplicit && (requested === 'spot' || requested === 'teapot')) {
      preferredModelId = requested;
      next.modelId = 'teapot';
    } else {
      if (prev && prev.level <= 1 && (prev.modelId === 'spot' || prev.modelId === 'teapot')) {
        preferredModelId = prev.modelId;
      }
      next.modelId = 'teapot';
    }

    const light = next.light;
    const prevLight = prev && prev.light ? prev.light : fallback.light;
    light.lightsOn = clampBool(light.lightsOn, true);
    light.ambientIntensity = clampNum(light.ambientIntensity, 0, 1, 0.22);
    light.ambientColor = clampColor(light.ambientColor, [1, 1, 1]);

    const dir = light.directional;
    const prevDir = prevLight.directional && Array.isArray(prevLight.directional.toLight)
      ? prevLight.directional.toLight
      : [0.5, 1, 0.3];
    dir.enabled = clampBool(dir.enabled, true);
    dir.color = clampColor(dir.color, [1, 1, 1]);
    dir.intensity = clampNum(dir.intensity, 0, 2, 0.55);
    let toLight = clampVec(dir.toLight, -8, 8, prevDir);
    if (length3(toLight) < 1e-8) {
      toLight = length3(prevDir) < 1e-8 ? [0.5, 1, 0.3] : prevDir.slice();
    }
    dir.toLight = toLight;

    const point = light.point;
    point.enabled = clampBool(point.enabled, true);
    point.color = clampColor(point.color, [1, 0.95, 0.85]);
    point.intensity = clampNum(point.intensity, 0, 3, 0.8);
    point.range = clampNum(point.range, 0.1, 8, 4);
    point.position = clampVec(point.position, -4, 4, [1.5, 1, 1.5]);

    const material = next.material;
    material.colorId = clampInt(material.colorId, 0, 3, 1);
    material.tint = clampColor(material.tint, [1, 1, 1]);
    material.colorTile = clampNum(material.colorTile, 0.5, 8, 1);
    material.shininess = clampNum(material.shininess, 1, 128, 32);
    material.specularStrength = clampNum(material.specularStrength, 0, 1, 0.35);
    material.normalEnabled = clampBool(material.normalEnabled, true);
    material.normalId = clampInt(material.normalId, 0, 3, 1);
    material.normalTile = clampNum(material.normalTile, 0.5, 8, 1);
    material.normalStrength = clampNum(material.normalStrength, 0, 2, 1);
    material.normalYSign = material.normalYSign === 1 ? 1 : -1;

    const experimental = next.experimental;
    experimental.mode = experimental.mode === 'experimental' ? 'experimental' : 'normal';
    experimental.bandCount = clampInt(experimental.bandCount, 2, 12, 5);
    experimental.bandOffset = clampNum(experimental.bandOffset, 0, 1, 0);

    const paint = next.paint;
    paint.mouseLightAndPaint = clampBool(paint.mouseLightAndPaint, false);
    paint.radius = clampNum(paint.radius, 0.25, 2, 0.75);
    paint.intensity = clampNum(paint.intensity, 0, 3, 1.2);
    paint.reveal = clampBool(paint.reveal, false);
    paint.cursorValid = clampBool(paint.cursorValid, false);
    paint.lightPosition = finiteVec(paint.lightPosition, [0, 0, 0]);
    paint.seed = Number.isFinite(Number(paint.seed)) ? Number(paint.seed) : 12345;
    paint.nextOrder = Math.max(0, clampInt(paint.nextOrder, 0, 1_000_000_000, 0));
    paint.maxPerChannel = 16;
    paint.status = typeof paint.status === 'string' ? paint.status : '';
    if (!Array.isArray(paint.colorStamps)) paint.colorStamps = [];
    if (!Array.isArray(paint.normalStamps)) paint.normalStamps = [];
    if (!Array.isArray(paint.actions)) paint.actions = [];

    const diagnostics = next.diagnostics;
    diagnostics.showStats = clampBool(diagnostics.showStats, true);
    diagnostics.showMask = clampBool(diagnostics.showMask, false);
    diagnostics.showNormals = clampBool(diagnostics.showNormals, false);
    let debugMode = clampInt(diagnostics.debugMode, 0, 3, 0);
    if (debugMode === 0) {
      if (diagnostics.showMask && diagnostics.showNormals) debugMode = 2;
      else if (diagnostics.showMask) debugMode = 1;
      else if (diagnostics.showNormals) debugMode = 3;
    }
    diagnostics.debugMode = debugMode;
    diagnostics.showMask = debugMode === 1;
    diagnostics.showNormals = debugMode === 3;
    return next;
  }

  const merged = merge(defaultState(), initialState || {});
  const before = clone(merged);
  const explicitModel = !!(initialState && Object.prototype.hasOwnProperty.call(initialState, 'modelId'));
  let state = normalize(merged, before, explicitModel);

  function emit(payload) {
    emitting = true;
    try {
      onState(payload);
    } finally {
      emitting = false;
    }
  }

  function commit(mutator, modelExplicit = false) {
    const prev = clone(state);
    const next = clone(state);
    mutator(next);
    const typed = next.light.directional.toLight.map(Number);
    state = normalize(next, prev, modelExplicit);
    directionNote = length3(typed) < 1e-8
      ? 'That direction was zero, so the previous direction was kept.'
      : '';
    syncDom();
    emit(clone(state));
  }

  const overlay = document.createElement('div');
  overlay.className = 'scene active p3-scene';
  const title = document.createElement('h2');
  title.textContent = 'Project 3: Graphics-BLINK | Austin Paulraj';
  const modeLine = document.createElement('p');
  overlay.append(title, modeLine);

  const bar = document.createElement('div');
  bar.className = 'bar p3-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Project 3 tester');

  const levelButtons = [];
  for (const level of [0, 1, 2, 3, 4]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.level = String(level);
    button.dataset.control = `level-${level}`;
    button.textContent = String(level);
    button.addEventListener('click', () => {
      commit((next) => {
        next.level = level;
      });
    });
    bar.append(button);
    levelButtons.push(button);
  }

  const panel = document.createElement('div');
  panel.className = 'p3-panel';
  panel.dataset.module = 'p3-ui';
  const levelNote = document.createElement('p');
  levelNote.className = 'level-note';
  panel.append(levelNote);

  isolateFromCanvas(bar);
  isolateFromCanvas(panel);

  const toggles = [];
  function addToggle(parent, spec) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.control = spec.name;
    const wrap = document.createElement('label');
    wrap.append(input, document.createTextNode(' ' + spec.label));
    input.addEventListener('change', () => {
      commit((next) => spec.write(next, input.checked));
    });
    parent.append(wrap);
    toggles.push({ ...spec, input, wrap });
    return input;
  }

  addToggle(bar, {
    name: 'lights',
    label: 'Lights',
    help: 'Lights on/off. Off disables ambient, directional, and point together, so the object is black.',
    read: (s) => s.light.lightsOn,
    write: (s, value) => { s.light.lightsOn = value; },
  });
  addToggle(bar, {
    name: 'normal-enabled',
    label: 'Normal',
    help: 'Normal on/off. On uses the selected normal map. Off uses the geometric normal.',
    read: (s) => s.material.normalEnabled,
    write: (s, value) => { s.material.normalEnabled = value; },
  });
  const groups = {};
  function addGroup(name, legend) {
    const fieldset = document.createElement('fieldset');
    fieldset.dataset.group = name;
    const legendEl = document.createElement('legend');
    legendEl.textContent = legend;
    const note = document.createElement('p');
    note.className = 'note';
    fieldset.append(legendEl, note);
    panel.append(fieldset);
    groups[name] = { fieldset, note };
    return fieldset;
  }

  const ranges = [];
  function addRange(parent, spec) {
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    input.dataset.control = spec.name;
    const value = document.createElement('span');
    value.className = 'val';
    const row = document.createElement('label');
    row.append(document.createTextNode(spec.label + ' '), input, value);
    input.addEventListener('input', () => {
      commit((next) => spec.write(next, Number(input.value)));
    });
    parent.append(row);
    ranges.push({ ...spec, input, value });
    return input;
  }

  function addColor(parent, spec) {
    const input = document.createElement('input');
    input.type = 'color';
    input.dataset.control = spec.name;
    const row = document.createElement('label');
    row.append(document.createTextNode(spec.label + ' '), input);
    input.addEventListener('input', () => {
      commit((next) => spec.write(next, hexToRgb(input.value)));
    });
    parent.append(row);
    return { input, read: spec.read };
  }

  function addSelect(parent, spec) {
    const select = document.createElement('select');
    select.dataset.control = spec.name;
    for (const optionSpec of spec.options) {
      const option = document.createElement('option');
      option.value = String(optionSpec.value);
      option.textContent = optionSpec.label;
      select.append(option);
    }
    const row = document.createElement('label');
    row.append(document.createTextNode(spec.label + ' '), select);
    select.addEventListener('change', () => {
      commit((next) => spec.write(next, select.value), spec.modelExplicit === true);
    });
    parent.append(row);
    return select;
  }

  function addXyz(parent, spec) {
    const inputs = [];
    const row = document.createElement('div');
    row.className = 'xyz';
    const caption = document.createElement('span');
    caption.textContent = spec.label;
    row.append(caption);
    for (const axis of ['X', 'Y', 'Z']) {
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '0.1';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.dataset.control = `${spec.name}-${axis.toLowerCase()}`;
      input.autocomplete = 'off';
      const label = document.createElement('label');
      label.append(document.createTextNode(axis + ' '), input);
      row.append(label);
      inputs.push(input);
    }
    const commitAxes = () => {
      const current = spec.read(state);
      const vec = inputs.map((input, index) => {
        if (input.value.trim() === '') return current[index];
        const n = Number(input.value);
        return Number.isFinite(n) ? n : current[index];
      });
      commit((next) => spec.write(next, vec));
    };
    for (const input of inputs) input.addEventListener('change', commitAxes);
    parent.append(row);
    return { inputs, read: spec.read };
  }

  const modelGroup = addGroup('model', 'Model');
  const modelSelect = addSelect(modelGroup, {
    name: 'model',
    label: 'Model',
    modelExplicit: true,
    options: [
      { value: 'spot', label: 'Spot' },
      { value: 'teapot', label: 'teapot' },
    ],
    write: (s, value) => { s.modelId = value; },
  });

  const colorGroup = addGroup('color', 'Color and gloss');
  const colorSelect = addSelect(colorGroup, {
    name: 'color-id',
    label: 'Color',
    options: COLOR_MAPS.map((entry) => ({ value: entry.id, label: entry.name })),
    write: (s, value) => { s.material.colorId = Number(value); },
  });
  const tintInput = addColor(colorGroup, {
    name: 'tint',
    label: 'Tint',
    read: (s) => s.material.tint,
    write: (s, value) => { s.material.tint = value; },
  });
  addRange(colorGroup, {
    name: 'color-tile',
    label: 'Color tile',
    min: 0.5,
    max: 8,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.material.colorTile,
    write: (s, value) => { s.material.colorTile = value; },
  });
  addRange(colorGroup, {
    name: 'shininess',
    label: 'Shininess',
    min: 1,
    max: 128,
    step: 1,
    format: (n) => String(Math.round(n)),
    read: (s) => s.material.shininess,
    write: (s, value) => { s.material.shininess = value; },
  });
  addRange(colorGroup, {
    name: 'specular',
    label: 'Specular strength',
    min: 0,
    max: 1,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.material.specularStrength,
    write: (s, value) => { s.material.specularStrength = value; },
  });

  const normalGroup = addGroup('normals', 'Normals');
  const normalSelect = addSelect(normalGroup, {
    name: 'normal-id',
    label: 'Normal map',
    options: NORMAL_MAPS.map((entry) => ({ value: entry.id, label: entry.name })),
    write: (s, value) => { s.material.normalId = Number(value); },
  });
  addRange(normalGroup, {
    name: 'normal-strength',
    label: 'Strength',
    min: 0,
    max: 2,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.material.normalStrength,
    write: (s, value) => { s.material.normalStrength = value; },
  });
  addRange(normalGroup, {
    name: 'normal-tile',
    label: 'Tile',
    min: 0.5,
    max: 8,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.material.normalTile,
    write: (s, value) => { s.material.normalTile = value; },
  });

  const lightGroup = addGroup('lights', 'Lights');
  addToggle(lightGroup, {
    name: 'dir-enabled',
    label: 'Directional',
    help: 'Directional light on/off.',
    read: (s) => s.light.directional.enabled,
    write: (s, value) => { s.light.directional.enabled = value; },
  });
  const dirColor = addColor(lightGroup, {
    name: 'dir-color',
    label: 'Directional color',
    read: (s) => s.light.directional.color,
    write: (s, value) => { s.light.directional.color = value; },
  });
  addRange(lightGroup, {
    name: 'dir-intensity',
    label: 'Directional intensity',
    min: 0,
    max: 2,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.light.directional.intensity,
    write: (s, value) => { s.light.directional.intensity = value; },
  });
  const directionXyz = addXyz(lightGroup, {
    name: 'dir',
    label: 'Direction',
    min: -8,
    max: 8,
    read: (s) => s.light.directional.toLight,
    write: (s, value) => { s.light.directional.toLight = value; },
  });
  addToggle(lightGroup, {
    name: 'point-enabled',
    label: 'Point',
    help: 'Point light on/off.',
    read: (s) => s.light.point.enabled,
    write: (s, value) => { s.light.point.enabled = value; },
  });
  const pointColor = addColor(lightGroup, {
    name: 'point-color',
    label: 'Point color',
    read: (s) => s.light.point.color,
    write: (s, value) => { s.light.point.color = value; },
  });
  addRange(lightGroup, {
    name: 'point-intensity',
    label: 'Point intensity',
    min: 0,
    max: 3,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.light.point.intensity,
    write: (s, value) => { s.light.point.intensity = value; },
  });
  const pointXyz = addXyz(lightGroup, {
    name: 'point',
    label: 'Position',
    min: -4,
    max: 4,
    read: (s) => s.light.point.position,
    write: (s, value) => { s.light.point.position = value; },
  });
  addRange(lightGroup, {
    name: 'point-range',
    label: 'Point range',
    min: 0.1,
    max: 8,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.light.point.range,
    write: (s, value) => { s.light.point.range = value; },
  });
  const ambientColor = addColor(lightGroup, {
    name: 'ambient-color',
    label: 'Ambient color',
    read: (s) => s.light.ambientColor,
    write: (s, value) => { s.light.ambientColor = value; },
  });
  addRange(lightGroup, {
    name: 'ambient-intensity',
    label: 'Ambient intensity',
    min: 0,
    max: 1,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.light.ambientIntensity,
    write: (s, value) => { s.light.ambientIntensity = value; },
  });

  const shaderGroup = addGroup('shader', 'Shader');
  const shaderSelect = addSelect(shaderGroup, {
    name: 'shader-mode',
    label: 'Shader',
    options: [
      { value: 'normal', label: 'Normal' },
      { value: 'experimental', label: 'Experimental' },
    ],
    write: (s, value) => { s.experimental.mode = value; },
  });
  const bandCountInput = addRange(shaderGroup, {
    name: 'band-count',
    label: 'Band count',
    min: 2,
    max: 12,
    step: 1,
    format: (n) => String(Math.round(n)),
    read: (s) => s.experimental.bandCount,
    write: (s, value) => { s.experimental.bandCount = value; },
  });
  const bandOffsetInput = addRange(shaderGroup, {
    name: 'band-offset',
    label: 'Band offset',
    min: 0,
    max: 1,
    step: 0.01,
    format: (n) => Number(n).toFixed(2),
    read: (s) => s.experimental.bandOffset,
    write: (s, value) => { s.experimental.bandOffset = value; },
  });

  const resetMaterialsButton = document.createElement('button');
  resetMaterialsButton.type = 'button';
  resetMaterialsButton.dataset.control = 'reset-materials';
  resetMaterialsButton.textContent = 'Reset materials';
  resetMaterialsButton.addEventListener('click', () => {
    commit((next) => resetMaterials(next));
  });
  const resetViewButton = document.createElement('button');
  resetViewButton.type = 'button';
  resetViewButton.dataset.control = 'reset-view';
  resetViewButton.textContent = 'Reset view';
  resetViewButton.addEventListener('click', () => {
    const payload = clone(state);
    payload.uiRequest = 'reset-view';
    emit(payload);
  });
  panel.append(resetMaterialsButton, resetViewButton);

  const credits = document.createElement('p');
  credits.className = 'credits';
  credits.textContent = 'User maps: license unconfirmed. Listed in assets/materials/manifest.json.';
  panel.append(credits);

  const colors = [tintInput, dirColor, pointColor, ambientColor];
  const xyzRows = [directionXyz, pointXyz];

  function flagsFor(current) {
    const level = current.level;
    const contract = levelContract(level);
    const on = contract.controls;
    const experimental = current.experimental.mode === 'experimental';
    const flatNormal = !current.material.normalEnabled
      || current.material.normalId === 0
      || current.material.normalStrength === 0;
    let shaderNote = '';
    if (level === 3 && experimental && flatNormal) {
      shaderNote = 'Flat, disabled, or zero-strength normals hide the bands.';
    }
    return {
      lightsToggle: { enabled: on.lightsToggle, note: '' },
      normalToggle: { enabled: on.normals, note: '' },
      model: { enabled: on.model, note: '' },
      color: { enabled: on.color, note: '' },
      normals: { enabled: on.normals, note: '' },
      lights: { enabled: on.lightSwitches, note: '' },
      lightSwitches: { enabled: on.lightSwitches, note: '' },
      lightDetails: { enabled: on.lightDetails, note: '' },
      shader: { enabled: on.shader, note: shaderNote },
      bands: { enabled: on.bands && experimental, note: '' },
      resetMaterials: { enabled: on.resetMaterials, note: '' },
    };
  }

  function setRangeValue(input, value) {
    const shown = Number(input.value);
    if (document.activeElement === input && Number.isFinite(shown) && Math.abs(shown - Number(value)) < 1e-6) {
      return;
    }
    input.value = String(value);
  }

  function syncDom() {
    const flags = flagsFor(state);
    const level4Show = state.level === 4;
    panel.hidden = level4Show;
    modeLine.hidden = level4Show;
    levelNote.hidden = level4Show;
    modeLine.textContent = level4Show ? '' : MODE_LINES[state.level];
    levelNote.textContent = level4Show ? '' : LEVEL_NOTES[state.level];
    for (const button of levelButtons) {
      const on = Number(button.dataset.level) === state.level;
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    const toggleFlags = {
      lights: flags.lightsToggle,
      'normal-enabled': flags.normalToggle,
      'dir-enabled': flags.lightSwitches,
      'point-enabled': flags.lightSwitches,
    };
    for (const toggle of toggles) {
      const flag = toggleFlags[toggle.name];
      toggle.input.checked = toggle.read(state);
      toggle.input.disabled = flag ? !flag.enabled : false;
      toggle.wrap.hidden = flag ? !flag.enabled : false;
      toggle.wrap.classList.toggle('is-disabled', toggle.input.disabled);
      toggle.wrap.title = toggle.help;
    }

    function showGroup(group, enabled) {
      group.fieldset.hidden = !enabled;
      group.fieldset.disabled = !enabled;
    }
    function showControl(input, visible) {
      const row = input.closest('.xyz') || input.closest('label');
      if (row) row.hidden = !visible;
      input.disabled = !visible;
    }
    showGroup(groups.model, flags.model.enabled);
    setNote(groups.model.note, flags.model.note);
    showGroup(groups.color, flags.color.enabled);
    setNote(groups.color.note, flags.color.note);
    showGroup(groups.normals, flags.normals.enabled);
    setNote(groups.normals.note, flags.normals.note);
    showGroup(groups.lights, flags.lights.enabled);
    setNote(groups.lights.note, [flags.lights.note, directionNote].filter(Boolean).join(' '));
    const detailsOn = flags.lightDetails.enabled;
    for (const range of ranges) {
      if (range.name === 'dir-intensity' || range.name === 'point-intensity'
        || range.name === 'point-range' || range.name === 'ambient-intensity') {
        showControl(range.input, detailsOn);
      }
    }
    for (const color of [dirColor, pointColor, ambientColor]) showControl(color.input, detailsOn);
    for (const row of xyzRows) {
      const box = row.inputs[0] && row.inputs[0].closest('.xyz');
      if (box) box.hidden = !detailsOn;
      for (const input of row.inputs) input.disabled = !detailsOn;
    }
    showGroup(groups.shader, flags.shader.enabled);
    setNote(groups.shader.note, flags.shader.note);
    showControl(bandCountInput, flags.bands.enabled);
    showControl(bandOffsetInput, flags.bands.enabled);
    resetMaterialsButton.hidden = !flags.resetMaterials.enabled;

    if (modelSelect.value !== state.modelId) modelSelect.value = state.modelId;
    if (colorSelect.value !== String(state.material.colorId)) {
      colorSelect.value = String(state.material.colorId);
    }
    if (normalSelect.value !== String(state.material.normalId)) {
      normalSelect.value = String(state.material.normalId);
    }
    if (shaderSelect.value !== state.experimental.mode) shaderSelect.value = state.experimental.mode;

    for (const range of ranges) {
      const value = range.read(state);
      setRangeValue(range.input, value);
      range.value.textContent = range.format(value);
    }
    for (const color of colors) {
      if (document.activeElement !== color.input) color.input.value = rgbToHex(color.read(state));
    }
    for (const row of xyzRows) {
      const vec = row.read(state);
      row.inputs.forEach((input, index) => {
        const text = String(vec[index]);
        if (document.activeElement === input) {
          const raw = input.value.trim();
          if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
          const typed = Number(raw);
          if (Number.isFinite(typed) && Math.abs(typed - vec[index]) <= 1e-6) return;
        }
        if (input.value !== text) input.value = text;
      });
    }
  }

  container.append(overlay, panel, bar);
  syncDom();
  if (JSON.stringify(state) !== JSON.stringify(before)) emit(clone(state));

  return {
    getState() {
      return clone(state);
    },
    setState(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return;
      const clean = { ...patch };
      delete clean.uiRequest;
      const modelExplicit = Object.prototype.hasOwnProperty.call(clean, 'modelId');
      const mergedPatch = merge(clone(state), clean);
      const snapshot = clone(mergedPatch);
      state = normalize(mergedPatch, state, modelExplicit);
      syncDom();
      if (!emitting && JSON.stringify(state) !== JSON.stringify(snapshot)) emit(clone(state));
    },
    destroy() {
      overlay.remove();
      panel.remove();
      bar.remove();
    },
  };
}
