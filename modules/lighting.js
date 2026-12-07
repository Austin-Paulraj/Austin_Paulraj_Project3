// modules/lighting.js
// Default light and material-lighting state for spec section 3.2, plus the
// numeric uniform payload for shaders/basic.frag. No WebGL and no three.js.
//
// The integrator uploads the payload each frame. This module does not.
// uCameraPosition is not in the payload: upload camera.getPosition() with
// gl.uniform3fv every frame. Orbit changes the eye, so the specular highlight
// moves only if that uniform is refreshed.
//
// Course default direction is normalize(vec3(0.5, 1.0, 0.3))
// (revised-10-03 directional example; spec section 4.1). The fragment shader
// normalizes uDirToLight again. A zero vector is never normalized here.

const DIR_EPSILON = 1e-8;

/** Course literal before normalization. Spec section 3.2 writes this triple. */
export const COURSE_DIR_TO_LIGHT = Object.freeze([0.5, 1.0, 0.3]);

function normalizeDirection(value) {
  if (value == null || value.length < 3) return null;
  const x = Number(value[0]);
  const y = Number(value[1]);
  const z = Number(value[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const len = Math.hypot(x, y, z);
  // Zero (and anything too small to be a direction) must not be normalized.
  if (!(len > DIR_EPSILON)) return null;
  return [x / len, y / len, z / len];
}

const normalizedCourseDir = normalizeDirection(COURSE_DIR_TO_LIGHT);
if (!normalizedCourseDir) {
  throw new Error('Course light direction (0.5, 1.0, 0.3) cannot be normalized.');
}

/** Unit-length default stored in state. Matches normalize(vec3(0.5, 1.0, 0.3)). */
export const DEFAULT_DIR_TO_LIGHT = Object.freeze(normalizedCourseDir);

/**
 * state.light from spec section 3.2.
 * directional.toLight is the normalized course direction, not the raw triple.
 * Copy with clampLightState before mutating. These objects are frozen.
 */
export const DEFAULT_LIGHT = Object.freeze({
  ambientIntensity: 0.22,
  ambientColor: Object.freeze([1, 1, 1]),
  directional: Object.freeze({
    toLight: DEFAULT_DIR_TO_LIGHT,
    color: Object.freeze([1, 1, 1]),
    intensity: 0.55,
    enabled: true,
  }),
  point: Object.freeze({
    position: Object.freeze([1.5, 1.0, 1.5]),
    color: Object.freeze([1, 0.95, 0.85]),
    intensity: 0.8,
    range: 4.0,
    enabled: true,
  }),
});

/**
 * Lighting fields of state.material from spec section 3.2.
 * colorId and the normal-map fields belong to other modules; merge these in.
 */
export const DEFAULT_MATERIAL_LIGHTING = Object.freeze({
  tint: Object.freeze([1, 1, 1]),
  colorTile: 1,
  shininess: 32,
  specularStrength: 0.35,
});

/**
 * Fragment uniforms this module fills, in spec section 4.3 order.
 * Bool slots are 0 or 1 for gl.uniform1i. Floats go to gl.uniform1f.
 * vec3 arrays go to gl.uniform3fv.
 */
export const LIGHTING_UNIFORM_NAMES = Object.freeze([
  'uLightingEnabled',
  'uTint',
  'uAmbientColor',
  'uAmbientIntensity',
  'uDirEnabled',
  'uDirToLight',
  'uDirColor',
  'uDirIntensity',
  'uPointEnabled',
  'uPointPosition',
  'uPointColor',
  'uPointIntensity',
  'uPointRange',
  'uShininess',
  'uSpecularStrength',
  'uColorTile',
]);

/** Not in the payload. Integrator: gl.uniform3fv(loc, camera.getPosition()). */
export const CAMERA_POSITION_UNIFORM = 'uCameraPosition';

function finiteVec3(value) {
  if (value == null || value.length < 3) return null;
  const x = Number(value[0]);
  const y = Number(value[1]);
  const z = Number(value[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function resolveColor(incoming, previous, fallback) {
  return finiteVec3(incoming) || finiteVec3(previous) || fallback.slice();
}

/**
 * Missing or non-finite values keep the previous finite intensity, then the default.
 * A negative number is clamped to 0 so it cannot pass through.
 */
function resolveIntensity(value, previous, fallback) {
  const n = Number(value);
  if (Number.isFinite(n)) return n < 0 ? 0 : n;
  const prev = Number(previous);
  if (Number.isFinite(prev) && prev >= 0) return prev;
  const fb = Number(fallback);
  if (Number.isFinite(fb) && fb >= 0) return fb;
  return 0;
}

function resolveRange(value, previous) {
  const n = Number(value);
  if (Number.isFinite(n)) return n < 0 ? 0 : n;
  const prev = Number(previous);
  if (Number.isFinite(prev) && prev >= 0) return prev;
  return DEFAULT_LIGHT.point.range;
}

function resolveEnabled(value, previous, fallback) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  if (previous === true || previous === false) return previous;
  return fallback;
}

function resolveDirection(incoming, previous) {
  return normalizeDirection(incoming)
    || normalizeDirection(previous)
    || DEFAULT_DIR_TO_LIGHT.slice();
}

function part(source, key) {
  const value = source && source[key];
  return value && typeof value === 'object' ? value : {};
}

/**
 * Return a new light state. NaN and negative intensity cannot pass through.
 * A zero toLight is not normalized: the previous valid direction is kept,
 * otherwise the course default.
 *
 * @param {object} [light] incoming state.light, possibly partial or dirty
 * @param {object} [previous] last accepted light state
 */
export function clampLightState(light, previous) {
  const src = light && typeof light === 'object' ? light : {};
  const prev = previous && typeof previous === 'object' ? previous : DEFAULT_LIGHT;
  const dirIn = part(src, 'directional');
  const dirPrev = part(prev, 'directional');
  const pointIn = part(src, 'point');
  const pointPrev = part(prev, 'point');

  return {
    ambientIntensity: resolveIntensity(
      src.ambientIntensity,
      prev.ambientIntensity,
      DEFAULT_LIGHT.ambientIntensity,
    ),
    ambientColor: resolveColor(src.ambientColor, prev.ambientColor, DEFAULT_LIGHT.ambientColor),
    directional: {
      toLight: resolveDirection(dirIn.toLight, dirPrev.toLight),
      color: resolveColor(dirIn.color, dirPrev.color, DEFAULT_LIGHT.directional.color),
      intensity: resolveIntensity(
        dirIn.intensity,
        dirPrev.intensity,
        DEFAULT_LIGHT.directional.intensity,
      ),
      enabled: resolveEnabled(dirIn.enabled, dirPrev.enabled, DEFAULT_LIGHT.directional.enabled),
    },
    point: {
      position: resolveColor(pointIn.position, pointPrev.position, DEFAULT_LIGHT.point.position),
      color: resolveColor(pointIn.color, pointPrev.color, DEFAULT_LIGHT.point.color),
      intensity: resolveIntensity(
        pointIn.intensity,
        pointPrev.intensity,
        DEFAULT_LIGHT.point.intensity,
      ),
      range: resolveRange(pointIn.range, pointPrev.range),
      enabled: resolveEnabled(pointIn.enabled, pointPrev.enabled, DEFAULT_LIGHT.point.enabled),
    },
  };
}

function resolveUnitInterval(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function resolveShininess(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_MATERIAL_LIGHTING.shininess;
  // Spec 4.1: shininess is a positive exponent. The shader also uses max(shininess, 1).
  if (n < 1) return 1;
  return n;
}

function resolveColorTile(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_MATERIAL_LIGHTING.colorTile;
  return n;
}

/**
 * Lighting fields only. Extra material keys (color id, normal map) are ignored
 * so this module does not own them.
 */
export function clampMaterialLighting(material) {
  const src = material && typeof material === 'object' ? material : {};
  return {
    tint: resolveColor(src.tint, null, DEFAULT_MATERIAL_LIGHTING.tint),
    colorTile: resolveColorTile(src.colorTile),
    shininess: resolveShininess(src.shininess),
    specularStrength: resolveUnitInterval(
      src.specularStrength,
      DEFAULT_MATERIAL_LIGHTING.specularStrength,
    ),
  };
}

function flag01(enabled) {
  return enabled ? 1 : 0;
}

/**
 * Numbers the integrator uploads for one frame. No GL calls.
 * Pass the effective light (Level 4 reveal already applied). Saved Level 2
 * settings are not modified here.
 *
 * @param {object} [light]
 * @param {object} [material] full material or just the lighting fields
 * @param {boolean|number} [lightingEnabled=true] master switch. false/0 forces black in the shader.
 * @returns {object} plain numbers and number arrays, one key per LIGHTING_UNIFORM_NAMES entry
 */
export function lightingUniformPayload(light, material, lightingEnabled = true) {
  const safeLight = clampLightState(light, DEFAULT_LIGHT);
  const safeMaterial = clampMaterialLighting(material);
  const masterOn = !(lightingEnabled === false || lightingEnabled === 0);
  return {
    uLightingEnabled: masterOn ? 1 : 0,
    uTint: safeMaterial.tint,
    uAmbientColor: safeLight.ambientColor,
    uAmbientIntensity: safeLight.ambientIntensity,
    uDirEnabled: flag01(safeLight.directional.enabled),
    uDirToLight: safeLight.directional.toLight,
    uDirColor: safeLight.directional.color,
    uDirIntensity: safeLight.directional.intensity,
    uPointEnabled: flag01(safeLight.point.enabled),
    uPointPosition: safeLight.point.position,
    uPointColor: safeLight.point.color,
    uPointIntensity: safeLight.point.intensity,
    uPointRange: safeLight.point.range,
    uShininess: safeMaterial.shininess,
    uSpecularStrength: safeMaterial.specularStrength,
    uColorTile: safeMaterial.colorTile,
  };
}
