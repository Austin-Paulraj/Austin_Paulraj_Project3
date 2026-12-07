// stamps.js — color and normal stamp records for the Project 3 tester.
//
// No DOM and no WebGL. The fragment shader retests each record. This module
// does not edit pixels or the mesh.
//
// brushInfluence is the spec 8.2 helper, including the 0.10 threshold. The
// same formula is in shaders/stamp.frag. A change to one has to be copied to
// the other.
//
// A stamp is { center, radius, eye, mapId, order }. center is the light
// position at the click, not the hit point. eye is the camera position at
// the click. radius is the brush radius at the click. Later slider changes
// do not resize old stamps. colorStamps and normalStamps are separate.
// The last stamp in that channel whose influence is above the threshold wins.
// actions entries are { channel: 'color'|'normal', order }, matching ui.js.
//
// Spatial stamp records are an extension beyond the course decks. They are
// related to the fragment lighting already in the starter: stamp.frag retests
// each record on the lit fragment. Finite-range falloff stays labeled on
// brushInfluence.
//
// Map ids match modules/materials.js. Color ids are 0–3. Normal ids are 0–3,
// and 0 is a valid flat stamp (geometric normal, no sampler).

export const MAX_STAMPS = 16;
export const BRUSH_THRESHOLD = 0.10;
export const DEFAULT_SEED = 12345;
export const COLOR_IDS = Object.freeze([0, 1, 2, 3]);
export const NORMAL_IDS = Object.freeze([0, 1, 2, 3]);

const LENGTH_EPSILON = 0.00001;
const TRI_EPSILON = 1e-8;

function finite3(value) {
  if (value == null || value.length < 3) return null;
  const out = [Number(value[0]), Number(value[1]), Number(value[2])];
  if (out.some((n) => !Number.isFinite(n))) return null;
  return out;
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!(len > 0) || !Number.isFinite(len)) return null;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function at3(array, index) {
  if (!Number.isInteger(index) || index < 0) return null;
  const o = index * 3;
  if (o + 2 >= array.length) return null;
  return finite3([array[o], array[o + 1], array[o + 2]]);
}

/** GLSL smoothstep(edge0, edge1, x). */
function smoothstep(edge0, edge1, x) {
  const span = edge1 - edge0;
  if (!(span > 0)) return x <= edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - edge0) / span));
  return t * t * (3 - 2 * t);
}

/**
 * Spec 8.2. Eligible when the result is greater than BRUSH_THRESHOLD.
 * Ng is the geometric normal. P === Q, a back face, and d >= range return 0.
 * Non-finite input returns 0 so a bad cursor cannot become a stamp.
 *
 * @param {ArrayLike<number>} P surface point
 * @param {ArrayLike<number>} Ng geometric normal
 * @param {ArrayLike<number>} Q light / stamp center
 * @param {number} range brush radius stored on the stamp
 * @param {ArrayLike<number>} eye camera position stored on the stamp
 * @returns {number}
 */
export function brushInfluence(P, Ng, Q, range, eye) {
  const point = finite3(P);
  const normal = finite3(Ng);
  const light = finite3(Q);
  const view = finite3(eye);
  const radius = Number(range);
  if (!point || !normal || !light || !view || !Number.isFinite(radius)) return 0;

  const delta = sub(light, point);
  const d = Math.hypot(delta[0], delta[1], delta[2]);
  if (d < LENGTH_EPSILON || d >= radius) return 0;
  const L = [delta[0] / d, delta[1] / d, delta[2] / d];
  const toEye = sub(view, point);
  const eyeLen = Math.hypot(toEye[0], toEye[1], toEye[2]);
  if (eyeLen < LENGTH_EPSILON) return 0;
  const facing = dot(normal, [toEye[0] / eyeLen, toEye[1] / eyeLen, toEye[2] / eyeLen]);
  if (facing <= 0) return 0;
  const falloff = 1 - smoothstep(0, radius, d);
  return falloff * Math.max(dot(normal, L), 0);
}

/**
 * xorshift32. A zero state is replaced so the generator does not stick at 0.
 * @param {number} state
 * @returns {number} next uint32
 */
export function xorshift32(state) {
  let x = Number(state) >>> 0;
  if (x === 0) x = 0x6d2b79f5;
  x ^= x << 13;
  x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

/**
 * Pick an id other than prior. The same seed returns the same id.
 * Normal id 0 is a legal choice when it is in `ids`.
 *
 * @param {ArrayLike<number>} ids
 * @param {number} prior effective id already on the hit
 * @param {number} seed paint.seed, or a later word in that stream
 * @returns {{ mapId: number, seed: number }}
 */
export function chooseDifferentId(ids, prior, seed) {
  const list = [];
  const source = Array.isArray(ids) ? ids : [];
  for (let i = 0; i < source.length; i += 1) {
    const id = Number(source[i]);
    if (Number.isInteger(id)) list.push(id);
  }
  const pool = list.filter((id) => id !== Number(prior));
  const choices = pool.length > 0 ? pool : list;
  const next = xorshift32(seed);
  if (choices.length === 0) return { mapId: 0, seed: next };
  return { mapId: choices[next % choices.length], seed: next };
}

function seedAtOrder(seed, order) {
  let x = Number(seed) >>> 0;
  const steps = Number.isInteger(order) && order > 0 ? order : 0;
  for (let i = 0; i < steps; i += 1) x = xorshift32(x);
  return x;
}

/**
 * Last matching stamp in this channel wins. History order is chronological.
 * @param {Array<{center: ArrayLike<number>, radius: number, eye: ArrayLike<number>, mapId: number}>} history
 * @param {number} baseId
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} Ng
 * @returns {number}
 */
export function effectiveMapId(history, baseId, P, Ng) {
  let id = Number(baseId);
  if (!Number.isInteger(id)) id = 0;
  const list = Array.isArray(history) ? history : [];
  for (let i = 0; i < list.length; i += 1) {
    const stamp = list[i];
    if (!stamp) continue;
    const influence = brushInfluence(P, Ng, stamp.center, stamp.radius, stamp.eye);
    if (influence > BRUSH_THRESHOLD) id = stamp.mapId;
  }
  return id;
}

/**
 * Two-sided Möller–Trumbore. Culling is off, so either winding can hit.
 * Closest positive t wins. t <= nearClip and t beyond farClip are skipped.
 * When options.forward is set, the clip test uses dot(P - eye, forward)
 * instead of the ray parameter.
 *
 * @param {ArrayLike<number>} rayOrigin
 * @param {ArrayLike<number>} rayDir
 * @param {{positions: ArrayLike<number>, normals?: ArrayLike<number>, indices: ArrayLike<number>}} mesh
 * @param {{nearClip?: number, farClip?: number, forward?: ArrayLike<number>}} [options]
 * @returns {{P: number[], Ng: number[], t: number, u: number, v: number} | null}
 */
export function closestHit(rayOrigin, rayDir, mesh, options = {}) {
  const origin = finite3(rayOrigin);
  const dir = finite3(rayDir);
  if (!origin || !dir || !mesh || mesh.positions == null || mesh.indices == null) return null;
  const positions = mesh.positions;
  const normals = mesh.normals;
  const indices = mesh.indices;
  const nearClip = Number.isFinite(options.nearClip) ? options.nearClip : 1e-4;
  const farClip = Number.isFinite(options.farClip) ? options.farClip : Infinity;
  const forward = finite3(options.forward);

  let bestT = Infinity;
  let best = null;
  const triangleCount = Math.floor(indices.length / 3);
  for (let tri = 0; tri < triangleCount; tri += 1) {
    const i0 = indices[tri * 3];
    const i1 = indices[tri * 3 + 1];
    const i2 = indices[tri * 3 + 2];
    const p0 = at3(positions, i0);
    const p1 = at3(positions, i1);
    const p2 = at3(positions, i2);
    if (!p0 || !p1 || !p2) continue;

    const e1 = sub(p1, p0);
    const e2 = sub(p2, p0);
    const h = cross(dir, e2);
    const a = dot(e1, h);
    if (Math.abs(a) < TRI_EPSILON) continue;
    const f = 1 / a;
    const s = sub(origin, p0);
    const u = f * dot(s, h);
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1);
    const v = f * dot(dir, q);
    if (v < 0 || u + v > 1) continue;
    const t = f * dot(e2, q);
    if (!Number.isFinite(t) || !(t < bestT)) continue;

    const P = [origin[0] + t * dir[0], origin[1] + t * dir[1], origin[2] + t * dir[2]];
    let depth = t;
    if (forward) depth = dot(sub(P, origin), forward);
    if (!(depth > nearClip) || !(depth < farClip)) continue;

    const w = 1 - u - v;
    let Ng = null;
    if (normals) {
      const n0 = at3(normals, i0);
      const n1 = at3(normals, i1);
      const n2 = at3(normals, i2);
      if (n0 && n1 && n2) {
        Ng = normalize([
          w * n0[0] + u * n1[0] + v * n2[0],
          w * n0[1] + u * n1[1] + v * n2[1],
          w * n0[2] + u * n1[2] + v * n2[2],
        ]);
      }
    }
    if (!Ng) Ng = normalize(cross(e1, e2));
    if (!Ng) continue;

    bestT = t;
    best = { P, Ng, t, u, v };
  }
  return best;
}

function reject(paint, status, reason) {
  paint.status = status;
  return { accepted: false, reason, status };
}

function channelHistory(paint, channel) {
  if (channel === 'color') return paint.colorStamps;
  if (channel === 'normal') return paint.normalStamps;
  return null;
}

function channelCap(paint) {
  const requested = Number(paint.maxPerChannel);
  if (!Number.isInteger(requested) || requested < 1) return MAX_STAMPS;
  return Math.min(MAX_STAMPS, requested);
}

/**
 * Click-only stamp. Rejects without deleting older stamps when the level is
 * not 4, reveal is active, the gesture is a drag, the cursor is invalid,
 * intensity is 0, mouse light and paint is off, or that channel already
 * holds its cap (16). No hit, or influence at or below the threshold, does
 * not create a stamp.
 *
 * request.revealActive is the Shift hold OR the reveal button. paint.reveal
 * is checked as well, so a held Shift blocks painting even when the button
 * is off.
 *
 * @param {object} state tester state (level, material, paint)
 * @param {object} request
 * @returns {{accepted: boolean, reason: string, status: string, stamp?: object}}
 */
export function applyStamp(state, request) {
  if (!state || !state.paint) {
    return { accepted: false, reason: 'state', status: 'No paint state' };
  }
  const paint = state.paint;
  if (!Array.isArray(paint.colorStamps)) paint.colorStamps = [];
  if (!Array.isArray(paint.normalStamps)) paint.normalStamps = [];
  if (!Array.isArray(paint.actions)) paint.actions = [];

  const ask = request || {};
  const channel = ask.channel;
  if (channel !== 'color' && channel !== 'normal') {
    return reject(paint, 'Stamp channel must be color or normal.', 'channel');
  }
  if (state.level !== 4) {
    return reject(paint, 'Stamps apply at level 4.', 'level');
  }
  const revealActive = Boolean(ask.revealActive) || Boolean(paint.reveal);
  if (revealActive) {
    return reject(paint, 'Reveal is on, so painting is blocked.', 'reveal');
  }
  if (ask.gesture !== 'click') {
    return reject(paint, 'Drag does not stamp.', 'drag');
  }
  if (!paint.cursorValid) {
    return reject(paint, 'Cursor is not on the surface.', 'cursor');
  }
  if (!(Number(paint.intensity) > 0)) {
    return reject(paint, 'Intensity is 0.', 'intensity');
  }
  if (paint.mouseLightAndPaint !== true) {
    return reject(paint, 'Mouse light and paint is off.', 'paint-off');
  }

  const history = channelHistory(paint, channel);
  const cap = channelCap(paint);
  if (history.length >= cap) {
    const which = channel === 'color' ? 'Color' : 'Normal';
    return reject(paint, `${which} history is full (${cap}). Undo or reset to add more.`, 'cap');
  }

  const light = finite3(paint.lightPosition);
  const origin = finite3(ask.rayOrigin);
  const dir = finite3(ask.rayDir);
  const dirLen = dir ? Math.hypot(dir[0], dir[1], dir[2]) : 0;
  if (!light || !origin || !dir || !(dirLen > LENGTH_EPSILON)) {
    return reject(paint, 'Cursor is not on the surface.', 'cursor');
  }
  const rayDir = [dir[0] / dirLen, dir[1] / dirLen, dir[2] / dirLen];
  const radius = Number(paint.radius);
  if (!(radius > 0)) {
    return reject(paint, 'Move the light onto the surface / increase radius.', 'miss');
  }

  const hit = closestHit(origin, rayDir, ask.mesh, {
    nearClip: ask.nearClip,
    farClip: ask.farClip,
    forward: ask.forward,
  });
  if (!hit) {
    return reject(paint, 'Move the light onto the surface / increase radius.', 'miss');
  }
  const influence = brushInfluence(hit.P, hit.Ng, light, radius, origin);
  if (!(influence > BRUSH_THRESHOLD)) {
    return reject(paint, 'Move the light onto the surface / increase radius.', 'miss');
  }

  const material = state.material || {};
  const baseId = channel === 'color' ? material.colorId : material.normalId;
  const prior = effectiveMapId(history, baseId, hit.P, hit.Ng);
  const ids = channel === 'color' ? COLOR_IDS : NORMAL_IDS;
  const drawSeed = seedAtOrder(paint.seed, paint.nextOrder);
  const choice = chooseDifferentId(ids, prior, drawSeed);
  const order = Number.isInteger(paint.nextOrder) && paint.nextOrder >= 0 ? paint.nextOrder : 0;
  const stamp = {
    center: [light[0], light[1], light[2]],
    radius,
    eye: [origin[0], origin[1], origin[2]],
    mapId: choice.mapId,
    order,
  };
  history.push(stamp);
  paint.actions.push({ channel, order });
  paint.nextOrder = order + 1;
  paint.status = channel === 'color' ? 'Stamped color.' : 'Stamped normal.';
  return { accepted: true, reason: 'ok', status: paint.status, stamp };
}

/**
 * Remove the last action from the matching channel. Other channel stays.
 * An empty log sets status and does not throw.
 * @param {object} state
 * @returns {{accepted: boolean, status: string}}
 */
export function undoStamp(state) {
  const paint = state && state.paint;
  if (!paint) return { accepted: false, status: 'No paint state' };
  const actions = Array.isArray(paint.actions) ? paint.actions : [];
  const last = actions[actions.length - 1];
  const channel = last && (last.channel === 'color' || last.channel === 'normal') ? last.channel : null;
  if (!channel || typeof last.order !== 'number') {
    paint.actions = actions.slice(0, -1);
    paint.status = 'Nothing to undo';
    return { accepted: false, status: paint.status };
  }
  const key = channel === 'color' ? 'colorStamps' : 'normalStamps';
  const stamps = Array.isArray(paint[key]) ? paint[key] : [];
  const kept = stamps.filter((stamp) => !stamp || stamp.order !== last.order);
  paint.actions = actions.slice(0, -1);
  paint[key] = kept;
  paint.status = kept.length === stamps.length
    ? 'Nothing to undo'
    : (channel === 'color' ? 'Undid color stamp' : 'Undid normal stamp');
  return { accepted: kept.length !== stamps.length, status: paint.status };
}

/**
 * Clear both histories and the action log, and restore the seed and order.
 * Does not change materials, lights, or the reveal button. ui.js reset does
 * those when the integrator calls it.
 * @param {object} state
 * @returns {{status: string}}
 */
export function resetStamps(state) {
  const paint = state && state.paint;
  if (!paint) return { status: 'No paint state' };
  paint.colorStamps = [];
  paint.normalStamps = [];
  paint.actions = [];
  paint.seed = DEFAULT_SEED;
  paint.nextOrder = 0;
  paint.status = 'Stamps reset';
  return { status: paint.status };
}

function packComponent(vector, index) {
  if (!vector || vector.length <= index) return 0;
  const n = Number(vector[index]);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Fixed upload arrays. Index i is stamp i (oldest first).
 * centerRange xyz is center, w is radius.
 * eyeId xyz is eye, w is map id.
 * Both Float32Arrays have length MAX_STAMPS * 4. Unused entries stay 0.
 *
 * @param {Array<object>} history
 * @returns {{centerRange: Float32Array, eyeId: Float32Array, count: number}}
 */
export function packStamps(history) {
  const centerRange = new Float32Array(MAX_STAMPS * 4);
  const eyeId = new Float32Array(MAX_STAMPS * 4);
  const list = Array.isArray(history) ? history : [];
  const count = Math.min(list.length, MAX_STAMPS);
  for (let i = 0; i < count; i += 1) {
    const stamp = list[i];
    if (!stamp) continue;
    const o = i * 4;
    centerRange[o] = packComponent(stamp.center, 0);
    centerRange[o + 1] = packComponent(stamp.center, 1);
    centerRange[o + 2] = packComponent(stamp.center, 2);
    const radius = Number(stamp.radius);
    centerRange[o + 3] = Number.isFinite(radius) ? radius : 0;
    eyeId[o] = packComponent(stamp.eye, 0);
    eyeId[o + 1] = packComponent(stamp.eye, 1);
    eyeId[o + 2] = packComponent(stamp.eye, 2);
    const mapId = Number(stamp.mapId);
    eyeId[o + 3] = Number.isFinite(mapId) ? mapId : 0;
  }
  return { centerRange, eyeId, count };
}
