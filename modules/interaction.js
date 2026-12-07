// interaction.js — pointer ray, click-versus-drag, and Level 4 reveal.
//
// No DOM and no WebGL. main.js calls these from the pointer and key handlers
// it already owns. This file does not attach listeners and does not import
// helpers.js, so it does not add a second orbit/pan handler.
//
// Matrices are column-major, the same layout as gl-matrix. The inverse lives
// here so node tests do not need the browser copy of gl-matrix.
//
// Shift-drag conflict
// ------------------
// helpers.js OrbitCamera._attachEvents always does this on pointerdown:
//
//   dragMode = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
//
// That is correct for levels 0–3: Shift-drag pans, right-drag pans, left-drag
// orbits. At level 4, Shift reveals and left-drag should keep orbiting.
// Right-drag still pans. The listener is private and does not know the level,
// so this file cannot turn that pan off.
//
// helpers.js was not edited. The one later change, in helpers.js, is to
// replace that line with:
//
//   dragMode = (e.button === 2 || (e.shiftKey && !this.level4Reveal)) ? 'pan' : 'orbit';
//
// main.js sets camera.level4Reveal = (state.level === 4) when the level
// changes, and leaves it false at levels 0–3. Do not register another
// pointerdown that also orbits or pans. cameraDragMode below is the same
// rule if that listener is ever moved out of OrbitCamera.
//
// The starter already calls preventDefault on the canvas contextmenu, so
// level 4 right-click does not need a second menu blocker.

/** CSS pixels. A longer move is a drag and must not stamp. Spec section 11. */
export const DRAG_THRESHOLD_PX = 5;

/** Property main.js sets on the OrbitCamera instance. See the file header. */
export const LEVEL4_CAMERA_FLAG = 'level4Reveal';

/**
 * The one helpers.js change still required. Levels 0–3 keep Shift-drag pan.
 * At level 4, Shift reveals, left-drag orbits, and right-drag pans.
 */
export const SHIFT_DRAG_CONFLICT = [
  'OrbitCamera in helpers.js pans on Shift at every level',
  '(pointerdown: dragMode = (e.button === 2 || e.shiftKey) ? \'pan\' : \'orbit\').',
  'Level 4 needs Shift to reveal and left-drag to orbit; right-drag still pans.',
  'Levels 0–3 must keep Shift-drag pan.',
  'helpers.js was not edited.',
  'Change that one line to',
  'dragMode = (e.button === 2 || (e.shiftKey && !this.level4Reveal)) ? \'pan\' : \'orbit\'.',
  'main.js sets camera.level4Reveal = (state.level === 4) and does not add a second drag handler.',
  'cameraDragMode(level, button, shiftKey) is the same split.',
].join(' ');

const NEAR_PLANE = 0.05;
const NEAR_CLEARANCE = 0.05;
const PLANE_OFFSET = 0.10;
const DEN_EPSILON = 1e-8;
const PIVOT_EPSILON = 1e-12;

function finite3(value) {
  if (value == null || value.length < 3) return null;
  const out = [Number(value[0]), Number(value[1]), Number(value[2])];
  if (out.some((n) => !Number.isFinite(n))) return null;
  return out;
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!(len > DEN_EPSILON) || !Number.isFinite(len)) return null;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function asMat4(value) {
  if (value == null || value.length < 16) return null;
  const out = new Float64Array(16);
  for (let i = 0; i < 16; i += 1) {
    const n = Number(value[i]);
    if (!Number.isFinite(n)) return null;
    out[i] = n;
  }
  return out;
}

/**
 * Inverse of a column-major 4x4. Returns null when the matrix is singular
 * or any output is non-finite.
 * @param {ArrayLike<number>} matrix
 * @returns {Float64Array | null}
 */
export function invertMat4(matrix) {
  const source = asMat4(matrix);
  if (!source) return null;
  const a = new Float64Array(source);
  const inv = new Float64Array(16);
  inv[0] = 1;
  inv[5] = 1;
  inv[10] = 1;
  inv[15] = 1;

  for (let col = 0; col < 4; col += 1) {
    let pivot = col;
    let max = Math.abs(a[col * 4 + col]);
    for (let row = col + 1; row < 4; row += 1) {
      const value = Math.abs(a[col * 4 + row]);
      if (value > max) {
        max = value;
        pivot = row;
      }
    }
    if (!(max > PIVOT_EPSILON)) return null;
    if (pivot !== col) {
      for (let c = 0; c < 4; c += 1) {
        const i0 = c * 4 + col;
        const i1 = c * 4 + pivot;
        const tmpA = a[i0];
        a[i0] = a[i1];
        a[i1] = tmpA;
        const tmpI = inv[i0];
        inv[i0] = inv[i1];
        inv[i1] = tmpI;
      }
    }
    const diag = a[col * 4 + col];
    for (let c = 0; c < 4; c += 1) {
      a[c * 4 + col] /= diag;
      inv[c * 4 + col] /= diag;
    }
    for (let row = 0; row < 4; row += 1) {
      if (row === col) continue;
      const factor = a[col * 4 + row];
      if (factor === 0) continue;
      for (let c = 0; c < 4; c += 1) {
        a[c * 4 + row] -= factor * a[c * 4 + col];
        inv[c * 4 + row] -= factor * inv[c * 4 + col];
      }
    }
  }

  for (let i = 0; i < 16; i += 1) {
    if (!Number.isFinite(inv[i])) return null;
  }
  return inv;
}

function multiplyMat4(a, b) {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) {
        sum += a[k * 4 + row] * b[col * 4 + k];
      }
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

function transformPoint(matrix, v) {
  const x = v[0];
  const y = v[1];
  const z = v[2];
  const w = v[3];
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12] * w,
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13] * w,
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14] * w,
    matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15] * w,
  ];
}

function transformDirection(matrix, v) {
  return [
    matrix[0] * v[0] + matrix[4] * v[1] + matrix[8] * v[2],
    matrix[1] * v[0] + matrix[5] * v[1] + matrix[9] * v[2],
    matrix[2] * v[0] + matrix[6] * v[1] + matrix[10] * v[2],
  ];
}

function homogenize(point) {
  const w = point[3];
  if (!Number.isFinite(w) || Math.abs(w) < DEN_EPSILON) return null;
  const out = [point[0] / w, point[1] / w, point[2] / w];
  if (out.some((n) => !Number.isFinite(n))) return null;
  return out;
}

/**
 * Ray against a plane. t <= 0 and a near-zero denominator return null.
 * @returns {{t: number, point: number[]} | null}
 */
export function rayPlanePoint(eye, rayDir, planePoint, planeNormal) {
  const origin = finite3(eye);
  const dir = finite3(rayDir);
  const point = finite3(planePoint);
  const normal = finite3(planeNormal);
  if (!origin || !dir || !point || !normal) return null;
  const den = dot(dir, normal);
  if (!Number.isFinite(den) || Math.abs(den) < DEN_EPSILON) return null;
  const t = dot(sub(point, origin), normal) / den;
  if (!Number.isFinite(t) || !(t > 0)) return null;
  const hit = [
    origin[0] + t * dir[0],
    origin[1] + t * dir[1],
    origin[2] + t * dir[2],
  ];
  if (hit.some((n) => !Number.isFinite(n))) return null;
  return { t, point: hit };
}

function invalid(reason) {
  return {
    valid: false,
    lightPosition: [0, 0, 0],
    rayOrigin: [0, 0, 0],
    rayDir: [0, 0, -1],
    reason,
  };
}

function aabbCorners(min, max) {
  const corners = [];
  for (let x = 0; x < 2; x += 1) {
    for (let y = 0; y < 2; y += 1) {
      for (let z = 0; z < 2; z += 1) {
        corners.push([
          x ? max[0] : min[0],
          y ? max[1] : min[1],
          z ? max[2] : min[2],
        ]);
      }
    }
  }
  return corners;
}

/**
 * Spec section 8. NDC from CSS pixels and the canvas rect (not the drawing
 * buffer). World near/far come from inverse(projection * view). The light
 * sits on a plane parallel to the image, just in front of the mesh AABB.
 *
 * Extension beyond the course decks. It uses the projection and view
 * matrices the starter camera already builds.
 *
 * @param {object} args
 * @param {number} args.clientX
 * @param {number} args.clientY
 * @param {{left: number, top: number, width: number, height: number}} args.rect
 * @param {ArrayLike<number>} args.projection column-major
 * @param {ArrayLike<number>} args.view column-major
 * @param {ArrayLike<number>} args.cameraPosition
 * @param {{min: ArrayLike<number>, max: ArrayLike<number>}} args.meshBounds
 * @param {number} [args.nearPlane] camera near clip. Default 0.05, matching main.js.
 * @returns {{valid: boolean, lightPosition: number[], rayOrigin: number[], rayDir: number[], reason: string}}
 */
export function unprojectPointer(args) {
  const input = args || {};
  const rect = input.rect || {};
  const width = Number(rect.width);
  const height = Number(rect.height);
  const left = Number(rect.left);
  const top = Number(rect.top);
  if (![width, height, left, top].every(Number.isFinite) || !(width > 0) || !(height > 0)) {
    return invalid('empty-rect');
  }

  const clientX = Number(input.clientX);
  const clientY = Number(input.clientY);
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return invalid('outside');
  if (clientX < left || clientX > left + width || clientY < top || clientY > top + height) {
    return invalid('outside');
  }

  const eye = finite3(input.cameraPosition);
  const projection = asMat4(input.projection);
  const view = asMat4(input.view);
  const boundsMin = input.meshBounds && finite3(input.meshBounds.min);
  const boundsMax = input.meshBounds && finite3(input.meshBounds.max);
  if (!eye || !projection || !view || !boundsMin || !boundsMax) return invalid('inverse');

  const x = 2 * (clientX - left) / width - 1;
  const y = 1 - 2 * (clientY - top) / height;
  const viewProjection = multiplyMat4(projection, view);
  const inverseVP = invertMat4(viewProjection);
  const inverseView = invertMat4(view);
  if (!inverseVP || !inverseView) return invalid('inverse');

  const nearPoint = homogenize(transformPoint(inverseVP, [x, y, -1, 1]));
  const farPoint = homogenize(transformPoint(inverseVP, [x, y, 1, 1]));
  if (!nearPoint || !farPoint) return invalid('inverse');
  const rayDir = normalize(sub(farPoint, nearPoint));
  const forward = normalize(transformDirection(inverseView, [0, 0, -1]));
  if (!rayDir || !forward) return invalid('inverse');

  let frontDepth = Infinity;
  const corners = aabbCorners(boundsMin, boundsMax);
  for (let i = 0; i < corners.length; i += 1) {
    const depth = dot(sub(corners[i], eye), forward);
    if (Number.isFinite(depth) && depth < frontDepth) frontDepth = depth;
  }
  if (!Number.isFinite(frontDepth)) return invalid('bounds');

  const nearPlane = Number.isFinite(input.nearPlane) ? input.nearPlane : NEAR_PLANE;
  if (frontDepth <= nearPlane + NEAR_CLEARANCE) return invalid('too-close');

  const planeDepth = Math.max(nearPlane + NEAR_CLEARANCE, frontDepth - PLANE_OFFSET);
  const planePoint = [
    eye[0] + forward[0] * planeDepth,
    eye[1] + forward[1] * planeDepth,
    eye[2] + forward[2] * planeDepth,
  ];
  const hit = rayPlanePoint(eye, rayDir, planePoint, forward);
  if (!hit) return invalid(Math.abs(dot(rayDir, forward)) < DEN_EPSILON ? 'parallel' : 'behind');

  const lightPosition = hit.point;
  const rayOrigin = [eye[0], eye[1], eye[2]];
  const ray = [rayDir[0], rayDir[1], rayDir[2]];
  const finite = [...lightPosition, ...rayOrigin, ...ray].every(Number.isFinite);
  if (!finite) return invalid('non-finite');
  return {
    valid: true,
    lightPosition,
    rayOrigin,
    rayDir: ray,
    reason: '',
  };
}

/**
 * 'drag' when the pointer moved more than 5 CSS pixels. Equal to 5 stays a click.
 * A non-finite position is a drag so it cannot stamp.
 * @param {{clientX: number, clientY: number}} down
 * @param {{clientX: number, clientY: number}} up
 * @returns {'click' | 'drag'}
 */
export function pointerGesture(down, up) {
  if (!down || !up) return 'drag';
  const dx = Number(up.clientX) - Number(down.clientX);
  const dy = Number(up.clientY) - Number(down.clientY);
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return 'drag';
  if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) return 'drag';
  return 'click';
}

/**
 * Shift hold OR the reveal button. Releasing Shift leaves a toggled button on.
 * Painting stays blocked while this is true.
 * @param {boolean} shiftHeld
 * @param {boolean} buttonToggle paint.reveal
 * @returns {boolean}
 */
export function effectiveReveal(shiftHeld, buttonToggle) {
  return Boolean(shiftHeld) || Boolean(buttonToggle);
}

/**
 * Camera drag that section 11 asks for.
 * Levels 0–3: right button or Shift pans, otherwise orbit.
 * Level 4: right button pans, otherwise orbit. Shift does not pan.
 * @param {number} level
 * @param {number} button 0 left, 2 right
 * @param {boolean} shiftKey
 * @returns {'orbit' | 'pan'}
 */
export function cameraDragMode(level, button, shiftKey) {
  const right = button === 2;
  if (level === 4) return right ? 'pan' : 'orbit';
  return (right || Boolean(shiftKey)) ? 'pan' : 'orbit';
}

/**
 * Left click stamps color. Right click stamps a normal. Other buttons do not.
 * @param {number} button
 * @returns {'color' | 'normal' | null}
 */
export function stampChannelForButton(button) {
  if (button === 0) return 'color';
  if (button === 2) return 'normal';
  return null;
}

/**
 * Level 4 arrow steps. Clamping stays in ui.js (radius 0.25–2, intensity 0–3).
 * @param {string} key
 * @returns {{radius: number, intensity: number} | null}
 */
export function brushKeyStep(key) {
  if (key === 'ArrowUp') return { radius: 0, intensity: 0.1 };
  if (key === 'ArrowDown') return { radius: 0, intensity: -0.1 };
  if (key === 'ArrowRight') return { radius: 0.05, intensity: 0 };
  if (key === 'ArrowLeft') return { radius: -0.05, intensity: 0 };
  return null;
}
