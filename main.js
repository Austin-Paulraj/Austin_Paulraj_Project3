// main.js — one render loop for the Project 3 tester.
// UI events write state. This frame reads that state and draws.

import { parseOBJ } from './obj-loader.js';
import {
  loadText, loadImage, showError, getWebGL2Context, resizeCanvasToDisplaySize,
  createProgram, getUniforms, createAttributeBuffer, createIndexBuffer, createTexture,
  OrbitCamera,
} from './helpers.js';
import {
  lightingUniformPayload,
  clampLightState,
  LIGHTING_UNIFORM_NAMES,
} from './modules/lighting.js';
import {
  loadPalette,
  isPaletteTexture,
  colorUnit,
  normalUnit,
} from './modules/materials.js';
import { defaultState, createTesterUI } from './modules/ui.js';
import { buildTangents } from './modules/tangents.js';
import { programFor } from './modules/level-contract.js';
import {
  applyStamp,
  undoStamp,
  resetStamps,
  packStamps,
  brushInfluence,
  closestHit,
  BRUSH_THRESHOLD,
} from './modules/stamps.js';
import {
  unprojectPointer,
  pointerGesture,
  effectiveReveal,
  stampChannelForButton,
  brushKeyStep,
  LEVEL4_CAMERA_FLAG,
} from './modules/interaction.js';

const { mat3, mat4, vec3 } = glMatrix;

const MODELS = {
  spot: { obj: 'models/spot.obj', texture: 'models/spot_texture.png' },
  teapot: { obj: 'models/teapot.obj' },
};

const ATTRIB = { position: 0, normal: 1, texCoord: 2, tangent: 3 };

const BACKGROUND_COLOR = [0.15, 0.15, 0.17, 1.0];
const LEVEL4_BACKGROUND = [0.025, 0.025, 0.035, 1.0];
const FALLBACK_COLOR = [1.0, 0.0, 1.0];
const FIELD_OF_VIEW = (45 * Math.PI) / 180;
const NEAR_PLANE = 0.05;
const FAR_PLANE = 100;
const EXPLORE_AMBIENT = 0.02;
const TIME_WRAP_SECONDS = 1000;

const SHARED_UNIFORM_NAMES = [
  'uModel', 'uView', 'uProjection', 'uNormalMatrix',
  'uTexture', 'uHasTexture', 'uFallbackColor', 'uTime',
  'uCameraPosition',
  ...LIGHTING_UNIFORM_NAMES,
];

const NORMAL_UNIFORM_NAMES = [
  'uNormalMap', 'uNormalEnabled', 'uNormalTile', 'uNormalStrength', 'uNormalYSign',
  'uOrbitEnabled',
];

const BAND_UNIFORM_NAMES = ['uBandCount', 'uBandOffset', 'uYMin', 'uYMax'];

const STAMP_EXTRA_NAMES = [
  'uNormalEnabled', 'uNormalTile', 'uNormalStrength', 'uNormalYSign',
  'uColor0', 'uColor1', 'uColor2', 'uColor3',
  'uNormal1', 'uNormal2', 'uNormal3',
  'uColorStampCount', 'uNormalStampCount',
  'uBaseColorId', 'uBaseNormalId',
  'uBrushActive', 'uReveal', 'uDebugMode',
];

const STAMP_ARRAY_NAMES = [
  'uColorStampCenterRange', 'uNormalStampCenterRange',
  'uColorStampEyeId', 'uNormalStampEyeId',
];

const SHOW_UNIFORM_NAMES = [
  'uModel', 'uView', 'uProjection', 'uNormalMatrix',
  'uTime', 'uCameraPosition', 'uHasTexture', 'uNormalYSign',
  'uColor0', 'uColor1', 'uColor2', 'uColor3',
  'uNormal1', 'uNormal2', 'uNormal3',
];

const BOOL_PAYLOAD = new Set(['uLightingEnabled', 'uDirEnabled', 'uPointEnabled']);

const programs = { basic: null, normal: null, experimental: null, stamp: null, show: null };
const uniformsByProgram = { basic: null, normal: null, experimental: null, stamp: null };

let gl;
let camera;
let palette = null;
let state = defaultState();
let ui = null;
let currentModel = null;
let latestLoadId = 0;
let acceptModelLoads = false;
let loopStarted = false;
let bandShaderNote = 'experimental.frag was not present at startup. Level 3 Experimental mode uses the normal program.';
let gpuLimits = null;
let lastStatus = '';
let statusFrame = 0;
let smoothedFrameMs = 0;
let glErrorCheckedFor = '';
let shiftHeld = false;
let pointerDown = null;
let pointerInside = false;
let lastPointer = null;
let shownPoint = [0, 0, 0];
let hitNote = 'n/a';
const cameraPosition = vec3.create();
const liveBrush = {
  valid: false,
  lightPosition: [0, 0, 0],
  rayOrigin: [0, 0, 0],
  rayDir: [0, 0, -1],
  forward: [0, 0, -1],
};

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  setStatus(message);
  showError(error);
});

async function main() {
  const canvas = document.getElementById('canvas');
  gl = getWebGL2Context(canvas);
  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);

  gpuLimits = {
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxTextureImageUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
    maxFragmentUniformVectors: gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS),
    maxVertexAttribs: gl.getParameter(gl.MAX_VERTEX_ATTRIBS),
  };
  console.info('GPU limits', gpuLimits);

  await linkRequiredPrograms();
  await tryLinkExperimental();
  console.info(
    'Linked programs:',
    'basic = shaders/basic.vert + shaders/basic.frag,',
    'normal = shaders/normal.vert + shaders/normal.frag,',
    'stamp = shaders/normal.vert + shaders/stamp.frag,',
    'show = shaders/normal.vert + shaders/show.frag,',
    programs.experimental
      ? 'experimental = shaders/normal.vert + shaders/experimental.frag'
      : bandShaderNote,
  );

  camera = new OrbitCamera(canvas);
  camera[LEVEL4_CAMERA_FLAG] = false;
  palette = await loadPalette(gl, { loadImage, createTexture });

  ui = createTesterUI(document.body, state, handleState);
  state = ui.getState();
  syncCameraLevelFlag();
  attachStampInput(canvas);
  acceptModelLoads = true;
  await loadModel(state.modelId);
  while (gl.getError() !== gl.NO_ERROR) {
    // Drop startup errors so the first draw check belongs to this frame.
  }
  startRenderLoop();
}

function handleState(next) {
  const request = next.uiRequest;
  if (Object.prototype.hasOwnProperty.call(next, 'uiRequest')) delete next.uiRequest;
  const modelChanged = next.modelId !== state.modelId;
  state = next;
  syncCameraLevelFlag();
  if (state.level !== 4) shiftHeld = false;
  if (state.paint && state.paint.status === 'Materials reset') {
    resetStamps(state);
    state.paint.status = 'Materials reset';
  }
  if (request === 'reset-view' && camera) camera.reset();
  if (acceptModelLoads && modelChanged) {
    loadModel(state.modelId).catch(showError);
  }
}

function syncCameraLevelFlag() {
  // Level 4 no longer uses Shift as reveal. Shift-drag pans at every level.
  if (camera) camera[LEVEL4_CAMERA_FLAG] = false;
}

async function linkRequiredPrograms() {
  const [basicVert, basicFrag, normalVert, normalFrag, stampFrag, showFrag] = await Promise.all([
    loadText('shaders/basic.vert'),
    loadText('shaders/basic.frag'),
    loadText('shaders/normal.vert'),
    loadText('shaders/normal.frag'),
    loadText('shaders/stamp.frag'),
    loadText('shaders/show.frag'),
  ]);
  programs.basic = linkPair('shaders/basic.vert', 'shaders/basic.frag', basicVert, basicFrag);
  programs.normal = linkPair('shaders/normal.vert', 'shaders/normal.frag', normalVert, normalFrag);
  programs.stamp = linkPair('shaders/normal.vert', 'shaders/stamp.frag', normalVert, stampFrag);
  programs.show = linkPair('shaders/normal.vert', 'shaders/show.frag', normalVert, showFrag);
  uniformsByProgram.show = getUniforms(gl, programs.show, SHOW_UNIFORM_NAMES);
  reportMissing('show', uniformsByProgram.show, SHOW_UNIFORM_NAMES);
  uniformsByProgram.basic = getUniforms(gl, programs.basic, SHARED_UNIFORM_NAMES);
  uniformsByProgram.normal = getUniforms(gl, programs.normal, [
    ...SHARED_UNIFORM_NAMES,
    ...NORMAL_UNIFORM_NAMES,
  ]);
  const stampNames = [
    ...SHARED_UNIFORM_NAMES.filter((name) => name !== 'uTexture'),
    ...STAMP_EXTRA_NAMES,
  ];
  uniformsByProgram.stamp = getUniforms(gl, programs.stamp, stampNames);
  for (const name of STAMP_ARRAY_NAMES) {
    uniformsByProgram.stamp[name] = gl.getUniformLocation(programs.stamp, `${name}[0]`)
      || gl.getUniformLocation(programs.stamp, name);
  }
  reportMissing('basic', uniformsByProgram.basic, SHARED_UNIFORM_NAMES);
  reportMissing('normal', uniformsByProgram.normal, [
    ...SHARED_UNIFORM_NAMES,
    ...NORMAL_UNIFORM_NAMES,
  ]);
  reportMissing('stamp', uniformsByProgram.stamp, [...stampNames, ...STAMP_ARRAY_NAMES]);
}

async function tryLinkExperimental() {
  let fragmentSource;
  try {
    fragmentSource = await loadText('shaders/experimental.frag');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('HTTP 404') || message.includes('Could not load "shaders/experimental.frag"')) {
      bandShaderNote = 'experimental.frag was not present at startup. Level 3 Experimental mode uses the normal program.';
      console.info(bandShaderNote);
      return;
    }
    const full = `Shader file failed (shaders/experimental.frag): ${message}`;
    console.error(full);
    setStatus(full);
    showError(new Error(full));
    bandShaderNote = full;
    return;
  }

  let vertexSource;
  try {
    vertexSource = await loadText('shaders/normal.vert');
    programs.experimental = linkPair(
      'shaders/normal.vert',
      'shaders/experimental.frag',
      vertexSource,
      fragmentSource,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const full = message.startsWith('Shader link failed')
      ? message
      : `Shader link failed (shaders/normal.vert + shaders/experimental.frag):\n${message}`;
    console.error(full);
    setStatus(full);
    showError(new Error(full));
    bandShaderNote = full;
    programs.experimental = null;
    return;
  }

  uniformsByProgram.experimental = getUniforms(gl, programs.experimental, [
    ...SHARED_UNIFORM_NAMES,
    ...NORMAL_UNIFORM_NAMES,
    ...BAND_UNIFORM_NAMES,
  ]);
  reportMissing('experimental', uniformsByProgram.experimental, [
    ...SHARED_UNIFORM_NAMES,
    ...NORMAL_UNIFORM_NAMES,
    ...BAND_UNIFORM_NAMES,
  ]);
  bandShaderNote = 'experimental linked (shaders/normal.vert + shaders/experimental.frag)';
}

function linkPair(vertexFile, fragmentFile, vertexSource, fragmentSource) {
  try {
    return createProgram(gl, vertexSource, fragmentSource);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Shader link failed (${vertexFile} + ${fragmentFile}):\n${detail}`);
  }
}

function reportMissing(label, uniforms, names) {
  const missing = names.filter((name) => name !== 'uTime' && uniforms[name] == null);
  if (missing.length) {
    console.warn(`${label} uniform locations are null (skipped at draw): ${missing.join(', ')}`);
  }
}

function activeProgramKey() {
  if (!currentModel || currentModel.name === 'spot') return 'basic';
  const mode = state.experimental ? state.experimental.mode : 'normal';
  const key = programFor(state.level, mode);
  if (key === 'experimental' && !programs.experimental) return 'normal';
  return key;
}

async function loadModel(name) {
  const files = MODELS[name];
  if (!files) throw new Error(`No model named "${name}" in MODELS (main.js).`);

  const loadId = ++latestLoadId;
  setStatus(`Loading ${name}…`);

  const requests = [loadText(files.obj)];
  if (files.texture) requests.push(loadImage(files.texture));
  const loaded = await Promise.all(requests);
  if (loadId !== latestLoadId) return;

  const mesh = parseOBJ(loaded[0]);
  const image = files.texture ? loaded[1] : null;
  const record = uploadModel(name, mesh, image);

  if (loadId !== latestLoadId) {
    deleteModel(record);
    return;
  }
  if (currentModel) deleteModel(currentModel);
  currentModel = record;
  camera.reset();
  publishStatus(activeProgramKey(), true);
}

function uploadModel(name, mesh, image) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffers = [
    createAttributeBuffer(gl, ATTRIB.position, mesh.positions, 3),
    createAttributeBuffer(gl, ATTRIB.normal, mesh.normals, 3),
    createAttributeBuffer(gl, ATTRIB.texCoord, mesh.uvs, 2),
  ];

  let tangentDiagnostics = null;
  let yMin = null;
  let yMax = null;
  if (name === 'teapot') {
    const built = buildTangents(mesh);
    buffers.push(createAttributeBuffer(gl, 3, built.tangents, 4));
    tangentDiagnostics = built.diagnostics;
    const bounds = boundsY(mesh.positions);
    yMin = bounds.yMin;
    yMax = bounds.yMax;
    console.info('Teapot tangent diagnostics', tangentDiagnostics, 'yMin', yMin, 'yMax', yMax);
  }

  buffers.push(createIndexBuffer(gl, mesh.indices));
  gl.bindVertexArray(null);

  return {
    name,
    vao,
    buffers,
    indexCount: mesh.indices.length,
    texture: image ? createTexture(gl, image) : null,
    hasUVs: mesh.hasUVs,
    tangentDiagnostics,
    yMin,
    yMax,
    vertexCount: mesh.positions.length / 3,
    triangleCount: mesh.indices.length / 3,
    cpu: { positions: mesh.positions, normals: mesh.normals, indices: mesh.indices },
    bounds: boundsXYZ(mesh.positions),
  };
}

function boundsXYZ(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[i + axis];
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  if (min.some((value) => !Number.isFinite(value))) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  return { min, max };
}

function boundsY(positions) {
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 1; i < positions.length; i += 3) {
    const y = positions[i];
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) return { yMin: 0, yMax: 0 };
  return { yMin, yMax };
}

function deleteModel(model) {
  gl.deleteVertexArray(model.vao);
  model.buffers.forEach((buffer) => gl.deleteBuffer(buffer));
  if (model.texture && !isPaletteTexture(model.texture)) {
    gl.deleteTexture(model.texture);
  }
}

function lightForUpload(light) {
  // Lights checkbox off is the T02 all-terms-off path. It zeros ambient and
  // disables both lights. It does not clear uLightingEnabled.
  if (light.lightsOn !== false) return clampLightState(light);
  return clampLightState({
    ambientIntensity: 0,
    ambientColor: light.ambientColor,
    directional: {
      toLight: light.directional.toLight,
      color: light.directional.color,
      intensity: light.directional.intensity,
      enabled: false,
    },
    point: {
      position: light.point.position,
      color: light.point.color,
      intensity: light.point.intensity,
      range: light.point.range,
      enabled: false,
    },
  }, light);
}

function startRenderLoop() {
  if (loopStarted) return;
  loopStarted = true;
  requestAnimationFrame(render);
}

function render(timeMs) {
  try {
    drawFrame(timeMs);
  } catch (error) {
    showError(error);
    loopStarted = false;
    return;
  }
  requestAnimationFrame(render);
}

function drawFrame(timeMs) {
  const delta = smoothedFrameMs ? timeMs - (drawFrame.lastMs || timeMs) : 16.7;
  drawFrame.lastMs = timeMs;
  smoothedFrameMs = smoothedFrameMs ? smoothedFrameMs * 0.9 + Math.max(delta, 0) * 0.1 : 16.7;

  resizeCanvasToDisplaySize(gl.canvas);
  gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
  syncCameraLevelFlag();
  const clear = state.level >= 3 ? LEVEL4_BACKGROUND : BACKGROUND_COLOR;
  gl.clearColor(...clear);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  if (!currentModel || !palette) return;

  const programKey = activeProgramKey();
  const program = programs[programKey];
  const uniforms = uniformsByProgram[programKey];
  if (!program || !uniforms) return;

  const model = mat4.create();
  const view = camera.getViewMatrix();
  const aspect = gl.canvas.width / Math.max(gl.canvas.height, 1);
  const projection = mat4.perspective(mat4.create(), FIELD_OF_VIEW, aspect, NEAR_PLANE, FAR_PLANE);
  const normalMatrix = mat3.normalFromMat4(mat3.create(), model);

  gl.useProgram(program);
  if (uniforms.uModel) gl.uniformMatrix4fv(uniforms.uModel, false, model);
  if (uniforms.uView) gl.uniformMatrix4fv(uniforms.uView, false, view);
  if (uniforms.uProjection) gl.uniformMatrix4fv(uniforms.uProjection, false, projection);
  if (uniforms.uNormalMatrix) gl.uniformMatrix3fv(uniforms.uNormalMatrix, false, normalMatrix);
  if (uniforms.uTime) gl.uniform1f(uniforms.uTime, (timeMs / 1000) % TIME_WRAP_SECONDS);

  uploadLighting(uniforms);
  uploadOrbit(uniforms);
  uploadMaps(uniforms, programKey);

  gl.bindVertexArray(currentModel.vao);
  gl.drawElements(gl.TRIANGLES, currentModel.indexCount, gl.UNSIGNED_INT, 0);
  gl.bindVertexArray(null);

  checkGlError(programKey);
  publishStatus(programKey, false);
}

function uploadLighting(uniforms) {
  // Level 0 is the unlit-texture path: uLightingEnabled false, so the shader
  // writes sampled texture times tint. A lit level keeps that flag true even
  // when the Lights checkbox has already zeroed every term.
  const lightingEnabled = state.level > 0;
  const source = lightForUpload(effectiveLight());
  shownPoint = source.point.position.slice();
  const payload = lightingUniformPayload(source, state.material, lightingEnabled);
  for (const name of LIGHTING_UNIFORM_NAMES) {
    const loc = uniforms[name];
    if (loc == null) continue;
    const value = payload[name];
    if (BOOL_PAYLOAD.has(name)) gl.uniform1i(loc, value ? 1 : 0);
    else if (Array.isArray(value)) gl.uniform3fv(loc, value);
    else gl.uniform1f(loc, value);
  }
  if (uniforms.uCameraPosition) {
    gl.uniform3fv(uniforms.uCameraPosition, camera.getPosition(cameraPosition));
  }
}

function uploadOrbit(uniforms) {
  const on = state.level === 3;
  if (uniforms.uOrbitEnabled) gl.uniform1i(uniforms.uOrbitEnabled, on ? 1 : 0);
}

function uploadMaps(uniforms, programKey) {
  if (programKey === 'show') {
    uploadShow(uniforms);
    return;
  }
  if (programKey === 'stamp') {
    uploadStamp(uniforms);
    return;
  }
  const spot = currentModel.name === 'spot';
  let colorTexture = currentModel.texture;
  if (!spot) {
    const colorId = colorUnit(state.material.colorId);
    colorTexture = palette.color[colorId];
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, colorTexture);
  if (uniforms.uTexture) gl.uniform1i(uniforms.uTexture, 0);
  if (uniforms.uHasTexture) gl.uniform1i(uniforms.uHasTexture, currentModel.hasUVs ? 1 : 0);
  if (uniforms.uFallbackColor) gl.uniform3fv(uniforms.uFallbackColor, FALLBACK_COLOR);

  if (programKey === 'basic') return;

  const normalId = state.material.normalId;
  const storedUnit = normalUnit(normalId);
  const mappingOn = !spot
    && state.material.normalEnabled
    && storedUnit != null
    && state.material.normalStrength !== 0;
  if (uniforms.uNormalEnabled) gl.uniform1i(uniforms.uNormalEnabled, mappingOn ? 1 : 0);
  if (uniforms.uNormalMap) gl.uniform1i(uniforms.uNormalMap, 1);
  if (uniforms.uNormalTile) gl.uniform1f(uniforms.uNormalTile, state.material.normalTile);
  if (uniforms.uNormalStrength) gl.uniform1f(uniforms.uNormalStrength, state.material.normalStrength);
  if (uniforms.uNormalYSign) gl.uniform1f(uniforms.uNormalYSign, state.material.normalYSign);
  if (mappingOn) {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, palette.normal[normalId]);
  }

  if (programKey !== 'experimental') return;
  if (uniforms.uBandCount != null) gl.uniform1i(uniforms.uBandCount, state.experimental.bandCount | 0);
  if (uniforms.uBandOffset != null) gl.uniform1f(uniforms.uBandOffset, state.experimental.bandOffset);
  if (uniforms.uYMin != null && currentModel.yMin != null) gl.uniform1f(uniforms.uYMin, currentModel.yMin);
  if (uniforms.uYMax != null && currentModel.yMax != null) gl.uniform1f(uniforms.uYMax, currentModel.yMax);
}

function checkGlError(programKey) {
  if (glErrorCheckedFor === programKey) return;
  const error = gl.getError();
  glErrorCheckedFor = programKey;
  if (error !== gl.NO_ERROR) {
    const message = `WebGL error ${error} after drawing with program ${programKey}`;
    console.error(message);
    setStatus(message);
  }
}

function publishStatus(programKey, force) {
  statusFrame += 1;
  if (!force && statusFrame % 12 !== 0) return;
  const text = diagnosticsText(programKey);
  if (text === lastStatus) return;
  lastStatus = text;
  setStatus(text);
}

function diagnosticsText(programKey) {
  const model = currentModel;
  const tangents = model.tangentDiagnostics;
  const tangentLine = tangents
    ? `degenerate ${tangents.degenerateCount}, fallback ${tangents.fallbackCount}, mirrored ${tangents.mirroredConflictCount}`
    : 'no location-3 buffer (spot uses basic)';
  const yLine = model.yMin == null
    ? 'y n/a'
    : `y ${model.yMin.toFixed(3)}..${model.yMax.toFixed(3)}`;
  hitNote = describeHit();
  const point = shownPoint;
  const lights = state.level > 0 && state.light.lightsOn ? 'on' : 'off';
  const orbit = state.level === 3 ? 'orbit on' : 'orbit off';
  const reveal = revealActive() ? 1 : 0;
  const paintOn = state.paint.mouseLightAndPaint ? 1 : 0;
  return [
    `${model.name}: ${model.triangleCount.toLocaleString()} triangles, ${model.vertexCount.toLocaleString()} vertices | program ${programKey} | lights ${lights} | ${orbit}`,
    `tangents ${tangentLine} | ${yLine}`,
    `color ${state.material.colorId} normal ${state.material.normalId} normalOn ${state.material.normalEnabled ? 1 : 0} strength ${state.material.normalStrength.toFixed(2)}`,
    `point (${point.map((n) => Number(n).toFixed(2)).join(', ')}) radius ${state.paint.radius.toFixed(2)} intensity ${state.paint.intensity.toFixed(2)} | paint ${paintOn} reveal ${reveal} | stamps c${state.paint.colorStamps.length} n${state.paint.normalStamps.length} | hit ${hitNote}`,
    `${bandShaderNote}`,
    `GPU units ${gpuLimits.maxTextureImageUnits} fragVec ${gpuLimits.maxFragmentUniformVectors} attribs ${gpuLimits.maxVertexAttribs} | frame ${smoothedFrameMs.toFixed(1)} ms`,
  ].join('\n');
}

function setStatus(text) {
  const box = document.getElementById('status');
  if (box) box.textContent = text;
}

function revealActive() {
  return state.level === 4 && effectiveReveal(shiftHeld, state.paint.reveal);
}

function effectiveLight() {
  if (state.level !== 4) return state.light;
  if (revealActive()) {
    return {
      lightsOn: state.light.lightsOn,
      ambientIntensity: state.light.ambientIntensity,
      ambientColor: state.light.ambientColor,
      directional: state.light.directional,
      point: {
        position: state.light.point.position,
        color: state.light.point.color,
        intensity: state.light.point.intensity,
        range: state.light.point.range,
        enabled: false,
      },
    };
  }
  const paintOn = state.paint.mouseLightAndPaint === true;
  const point = paintOn
    ? {
      position: liveBrush.valid ? liveBrush.lightPosition.slice() : state.light.point.position.slice(),
      color: state.light.point.color,
      intensity: state.paint.intensity,
      range: state.paint.radius,
      enabled: liveBrush.valid && state.paint.intensity > 0,
    }
    : state.light.point;
  return {
    lightsOn: state.light.lightsOn,
    ambientIntensity: EXPLORE_AMBIENT,
    ambientColor: state.light.ambientColor,
    directional: {
      toLight: state.light.directional.toLight,
      color: state.light.directional.color,
      intensity: state.light.directional.intensity,
      enabled: false,
    },
    point,
  };
}

function set1i(location, value) {
  if (location != null) gl.uniform1i(location, value);
}

function set1f(location, value) {
  if (location != null) gl.uniform1f(location, value);
}

function stampDebugMode() {
  const diagnostics = state.diagnostics || {};
  const mode = Number(diagnostics.debugMode);
  // stamp.frag uDebugMode: 0 shaded, 1 live brush mask, 2 color id, 3 normal id.
  if (mode === 2) return 2;
  if (diagnostics.showMask || mode === 1) return 1;
  if (diagnostics.showNormals || mode === 3) return 3;
  return 0;
}

function uploadShow(uniforms) {
  set1i(uniforms.uHasTexture, currentModel.hasUVs ? 1 : 0);
  set1f(uniforms.uNormalYSign, state.material.normalYSign);
  for (let id = 0; id < 4; id += 1) {
    const unit = colorUnit(id);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, palette.color[id]);
    set1i(uniforms[`uColor${id}`], unit);
  }
  for (let id = 1; id <= 3; id += 1) {
    const unit = normalUnit(id);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, palette.normal[id]);
    set1i(uniforms[`uNormal${id}`], unit);
  }
}

function uploadStamp(uniforms) {
  set1i(uniforms.uHasTexture, currentModel.hasUVs ? 1 : 0);
  if (uniforms.uFallbackColor) gl.uniform3fv(uniforms.uFallbackColor, FALLBACK_COLOR);
  set1i(uniforms.uNormalEnabled, state.material.normalEnabled ? 1 : 0);
  set1f(uniforms.uNormalTile, state.material.normalTile);
  set1f(uniforms.uNormalStrength, state.material.normalStrength);
  set1f(uniforms.uNormalYSign, state.material.normalYSign);

  for (let id = 0; id < 4; id += 1) {
    const unit = colorUnit(id);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, palette.color[id]);
    set1i(uniforms[`uColor${id}`], unit);
  }
  for (let id = 1; id <= 3; id += 1) {
    const unit = normalUnit(id);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, palette.normal[id]);
    set1i(uniforms[`uNormal${id}`], unit);
  }

  const packedColor = packStamps(state.paint.colorStamps);
  const packedNormal = packStamps(state.paint.normalStamps);
  set1i(uniforms.uColorStampCount, packedColor.count);
  set1i(uniforms.uNormalStampCount, packedNormal.count);
  if (uniforms.uColorStampCenterRange) gl.uniform4fv(uniforms.uColorStampCenterRange, packedColor.centerRange);
  if (uniforms.uColorStampEyeId) gl.uniform4fv(uniforms.uColorStampEyeId, packedColor.eyeId);
  if (uniforms.uNormalStampCenterRange) gl.uniform4fv(uniforms.uNormalStampCenterRange, packedNormal.centerRange);
  if (uniforms.uNormalStampEyeId) gl.uniform4fv(uniforms.uNormalStampEyeId, packedNormal.eyeId);
  set1i(uniforms.uBaseColorId, state.material.colorId);
  set1i(uniforms.uBaseNormalId, state.material.normalId);
  const reveal = revealActive();
  const brush = state.paint.mouseLightAndPaint && !reveal && liveBrush.valid;
  set1i(uniforms.uBrushActive, brush ? 1 : 0);
  set1i(uniforms.uReveal, reveal ? 1 : 0);
  set1i(uniforms.uDebugMode, stampDebugMode());
}

function cameraForward(view) {
  const inverse = mat4.create();
  if (!mat4.invert(inverse, view)) return [0, 0, -1];
  const x = -inverse[8];
  const y = -inverse[9];
  const z = -inverse[10];
  const len = Math.hypot(x, y, z);
  if (!(len > 1e-8)) return [0, 0, -1];
  return [x / len, y / len, z / len];
}

function refreshBrush(clientX, clientY) {
  if (!camera || !currentModel || !currentModel.bounds) {
    liveBrush.valid = false;
    if (state.paint) state.paint.cursorValid = false;
    return;
  }
  const rect = gl.canvas.getBoundingClientRect();
  const view = camera.getViewMatrix();
  const aspect = gl.canvas.width / Math.max(gl.canvas.height, 1);
  const projection = mat4.perspective(mat4.create(), FIELD_OF_VIEW, aspect, NEAR_PLANE, FAR_PLANE);
  const eye = camera.getPosition(cameraPosition);
  const result = unprojectPointer({
    clientX,
    clientY,
    rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    projection,
    view,
    cameraPosition: eye,
    meshBounds: currentModel.bounds,
    nearPlane: NEAR_PLANE,
  });
  liveBrush.valid = result.valid;
  liveBrush.lightPosition = result.lightPosition.slice();
  liveBrush.rayOrigin = result.rayOrigin.slice();
  liveBrush.rayDir = result.rayDir.slice();
  liveBrush.forward = cameraForward(view);
  if (!state.paint) return;
  state.paint.cursorValid = result.valid;
  if (result.valid) state.paint.lightPosition = result.lightPosition.slice();
}

function describeHit() {
  if (state.level !== 4) return 'n/a';
  if (!state.paint.mouseLightAndPaint) return 'paint-off';
  if (!liveBrush.valid) return 'invalid';
  if (!currentModel || !currentModel.cpu) return 'no-mesh';
  const hit = closestHit(liveBrush.rayOrigin, liveBrush.rayDir, currentModel.cpu, {
    nearClip: NEAR_PLANE,
    farClip: FAR_PLANE,
    forward: liveBrush.forward,
  });
  if (!hit) return 'miss';
  const influence = brushInfluence(
    hit.P,
    hit.Ng,
    liveBrush.lightPosition,
    state.paint.radius,
    liveBrush.rayOrigin,
  );
  return influence > BRUSH_THRESHOLD ? 'eligible' : 'low';
}

function pushPaintToUI() {
  if (!ui) return;
  const paint = state.paint;
  ui.setState({
    paint: {
      colorStamps: paint.colorStamps,
      normalStamps: paint.normalStamps,
      actions: paint.actions,
      seed: paint.seed,
      nextOrder: paint.nextOrder,
      status: paint.status,
      cursorValid: paint.cursorValid,
      lightPosition: paint.lightPosition,
    },
  });
  state = ui.getState();
  syncCameraLevelFlag();
}

function editingTarget(event) {
  const tag = event.target && event.target.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

function attachStampInput(canvas) {
  canvas.addEventListener('contextmenu', (event) => {
    if (state.level === 4 && state.paint.mouseLightAndPaint) event.preventDefault();
  });

  canvas.addEventListener('pointerdown', (event) => {
    pointerInside = true;
    pointerDown = {
      pointerId: event.pointerId,
      button: event.button,
      clientX: event.clientX,
      clientY: event.clientY,
    };
    lastPointer = { clientX: event.clientX, clientY: event.clientY };
  });

  canvas.addEventListener('pointermove', (event) => {
    pointerInside = true;
    lastPointer = { clientX: event.clientX, clientY: event.clientY };
  });

  canvas.addEventListener('pointerup', (event) => {
    const down = pointerDown;
    pointerDown = null;
    lastPointer = { clientX: event.clientX, clientY: event.clientY };
    if (!down || down.pointerId !== event.pointerId || down.button !== event.button) return;
    if (state.level === 4) return;
    const channel = stampChannelForButton(down.button);
    if (!channel || !currentModel || currentModel.name !== 'teapot') return;
    const rect = canvas.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.left + rect.width
      && event.clientY >= rect.top && event.clientY <= rect.top + rect.height;
    if (!inside) {
      liveBrush.valid = false;
      state.paint.cursorValid = false;
      return;
    }
    refreshBrush(event.clientX, event.clientY);
    const snapshot = {
      lightPosition: liveBrush.lightPosition.slice(),
      rayOrigin: liveBrush.rayOrigin.slice(),
      rayDir: liveBrush.rayDir.slice(),
      forward: liveBrush.forward.slice(),
      valid: liveBrush.valid,
    };
    state.paint.lightPosition = snapshot.lightPosition;
    state.paint.cursorValid = snapshot.valid;
    const gesture = pointerGesture(down, event);
    const result = applyStamp(state, {
      channel,
      gesture,
      revealActive: effectiveReveal(shiftHeld, state.paint.reveal),
      mesh: currentModel.cpu,
      rayOrigin: snapshot.rayOrigin,
      rayDir: snapshot.rayDir,
      nearClip: NEAR_PLANE,
      farClip: FAR_PLANE,
      forward: snapshot.forward,
    });
    if (gesture === 'click') {
      console.info('stamp', channel, result.reason, result.status, result.stamp ? result.stamp.mapId : '');
    }
    pushPaintToUI();
  });

  canvas.addEventListener('pointercancel', () => { pointerDown = null; });
  canvas.addEventListener('pointerleave', () => {
    if (pointerDown) return;
    pointerInside = false;
    liveBrush.valid = false;
    if (state.paint) state.paint.cursorValid = false;
  });

  const undoButton = document.querySelector('[data-control="undo"]');
  if (undoButton) {
    undoButton.addEventListener('click', (event) => {
      if (event.button !== 0) return;
      event.stopImmediatePropagation();
      undoStamp(state);
      pushPaintToUI();
    }, true);
  }

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Shift' && state.level === 4) shiftHeld = true;
    const step = brushKeyStep(event.key);
    if (!step || editingTarget(event) || state.level !== 4) return;
    event.preventDefault();
    ui.setState({
      paint: {
        radius: state.paint.radius + step.radius,
        intensity: state.paint.intensity + step.intensity,
      },
    });
    state = ui.getState();
    syncCameraLevelFlag();
  });

  window.addEventListener('keyup', (event) => {
    if (event.key === 'Shift') shiftHeld = event.shiftKey && state.level === 4;
  });
  function clearHeldPointer() {
    shiftHeld = false;
    const held = pointerDown;
    pointerDown = null;
    if (held != null && typeof canvas.hasPointerCapture === 'function'
      && canvas.hasPointerCapture(held.pointerId)) {
      canvas.releasePointerCapture(held.pointerId);
    }
    // dragMode lives in OrbitCamera's listener. pointercancel is its endDrag.
    canvas.dispatchEvent(new Event('pointercancel'));
  }
  window.addEventListener('blur', clearHeldPointer);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearHeldPointer();
  });
}
