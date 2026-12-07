// tangents.js — pure indexed tangent basis for the Project 3 tester.
//
// Tangent-space mapping is an extension beyond the course decks. It sits next
// to two things the starter already does: the normal matrix
// (mat3.normalFromMat4) turns the geometric normal into world space, and the
// UVs are what the fragment shader samples. This function only builds the
// missing per-vertex tangent and a handedness sign so a later shader can form
// the tangent / bitangent / normal frame. It does not change the mesh, split
// vertices, or switch the draw from indexed elements to drawArrays. The
// integrator decides later whether a mirrored-UV conflict needs a split.
//
// Input is the indexed mesh from parseOBJ, after that loader has flipped V
// (stored v = 1 - file v). Do not flip V again here.

const UV_DET_EPSILON = 1e-8;
const AREA_EPSILON_FACTOR = 1e-8;
const ORTHO_EPSILON = 1e-8;
const ORIENT_EPSILON = 1e-12;

/**
 * Build a tangent and a handedness sign for every vertex of an indexed mesh.
 *
 * @param {{positions: ArrayLike<number>, normals: ArrayLike<number>,
 *          uvs: ArrayLike<number>, indices: ArrayLike<number>}} mesh
 *   Arrays from parseOBJ. positions and normals are xyz, uvs are xy,
 *   indices are triangle triplets. UVs are already in post-flip space.
 * @returns {{tangents: Float32Array, diagnostics: object}}
 *   tangents is xyz tangent plus w handedness, length vertexCount * 4.
 *   diagnostics counts rejected triangles, orthogonalization fallbacks,
 *   and vertices whose triangles disagree about UV handedness.
 */
export function buildTangents(mesh) {
  const { positions, normals, uvs, indices, vertexCount } = validateMesh(mesh);
  const triangleCount = indices.length / 3;

  const tanX = new Float64Array(vertexCount);
  const tanY = new Float64Array(vertexCount);
  const tanZ = new Float64Array(vertexCount);
  const bitX = new Float64Array(vertexCount);
  const bitY = new Float64Array(vertexCount);
  const bitZ = new Float64Array(vertexCount);
  // Bit 1: a triangle wanted handedness +1. Bit 2: a triangle wanted -1.
  const handBits = new Uint8Array(vertexCount);

  const positionScale = longestSide(positions, vertexCount);
  const areaEpsilon = AREA_EPSILON_FACTOR * positionScale * positionScale;

  let degenerateCount = 0;
  let degenerateUvCount = 0;
  let zeroAreaCount = 0;

  for (let t = 0; t < triangleCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    const p0 = read3(positions, i0);
    const p1 = read3(positions, i1);
    const p2 = read3(positions, i2);
    const uv0 = read2(uvs, i0);
    const uv1 = read2(uvs, i1);
    const uv2 = read2(uvs, i2);

    if (!p0 || !p1 || !p2 || !uv0 || !uv1 || !uv2) {
      degenerateCount++;
      degenerateUvCount++;
      continue;
    }

    const e1x = p1.x - p0.x;
    const e1y = p1.y - p0.y;
    const e1z = p1.z - p0.z;
    const e2x = p2.x - p0.x;
    const e2y = p2.y - p0.y;
    const e2z = p2.z - p0.z;

    const d1x = uv1.x - uv0.x;
    const d1y = uv1.y - uv0.y;
    const d2x = uv2.x - uv0.x;
    const d2y = uv2.y - uv0.y;

    // Spec section 6.2. q is twice the signed UV area of the triangle.
    const q = d1x * d2y - d1y * d2x;
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const crossLen = Math.hypot(cx, cy, cz);

    const uvDegenerate = !(Math.abs(q) >= UV_DET_EPSILON);
    const areaDegenerate = !(crossLen >= areaEpsilon);
    if (uvDegenerate || areaDegenerate) {
      degenerateCount++;
      if (uvDegenerate) degenerateUvCount++;
      if (areaDegenerate) zeroAreaCount++;
      continue;
    }

    // Traw / Braw are the numerators. Dividing by q solves for the axes
    // aligned with increasing U and increasing V. Area weight lets larger
    // triangles dominate the shared-vertex sum; the weight is positive, so
    // it does not flip handedness.
    const trx = e1x * d2y - e2x * d1y;
    const try_ = e1y * d2y - e2y * d1y;
    const trz = e1z * d2y - e2z * d1y;
    const brx = e2x * d1x - e1x * d2x;
    const bry = e2y * d1x - e1y * d2x;
    const brz = e2z * d1x - e1z * d2x;

    const invQ = 1 / q;
    const weight = crossLen;
    const tx = trx * invQ * weight;
    const ty = try_ * invQ * weight;
    const tz = trz * invQ * weight;
    const bx = brx * invQ * weight;
    const by = bry * invQ * weight;
    const bz = brz * invQ * weight;
    if (!Number.isFinite(tx + ty + tz + bx + by + bz)) {
      degenerateCount++;
      degenerateUvCount++;
      continue;
    }

    const corners = [i0, i1, i2];
    for (let k = 0; k < 3; k++) {
      const idx = corners[k];
      tanX[idx] += tx;
      tanY[idx] += ty;
      tanZ[idx] += tz;
      bitX[idx] += bx;
      bitY[idx] += by;
      bitZ[idx] += bz;

      // Per-corner sign of dot(cross(N, T), B), which is N · (T × B).
      // Traw × Braw has the same sign as T × B, without dividing by q.
      const n = readUnit3(normals, idx);
      if (!n) continue;
      const orient =
        n.x * (try_ * brz - trz * bry) +
        n.y * (trz * brx - trx * brz) +
        n.z * (trx * bry - try_ * brx);
      const scale = Math.hypot(trx, try_, trz) * Math.hypot(brx, bry, brz);
      const limit = ORIENT_EPSILON * Math.max(scale, 1);
      if (orient > limit) handBits[idx] |= 1;
      else if (orient < -limit) handBits[idx] |= 2;
    }
  }

  const tangents = new Float32Array(vertexCount * 4);
  let fallbackCount = 0;
  let mirroredConflictCount = 0;

  for (let i = 0; i < vertexCount; i++) {
    if ((handBits[i] & 3) === 3) mirroredConflictCount++;

    const n = readUnit3(normals, i);
    const sx = tanX[i];
    const sy = tanY[i];
    const sz = tanZ[i];
    const tLen = Math.hypot(sx, sy, sz);

    let ox = 0;
    let oy = 0;
    let oz = 0;
    let oLen = 0;
    if (n && tLen > ORTHO_EPSILON) {
      // Gram-Schmidt: T = normalize(Tsum - N * dot(N, Tsum)).
      const dot = n.x * sx + n.y * sy + n.z * sz;
      ox = sx - n.x * dot;
      oy = sy - n.y * dot;
      oz = sz - n.z * dot;
      oLen = Math.hypot(ox, oy, oz);
    }

    const base = i * 4;
    if (!n || !(oLen > ORTHO_EPSILON * Math.max(tLen, 1))) {
      const fallback = n ? perpendicularTo(n.x, n.y, n.z) : [1, 0, 0];
      tangents[base] = fallback[0];
      tangents[base + 1] = fallback[1];
      tangents[base + 2] = fallback[2];
      tangents[base + 3] = 1;
      fallbackCount++;
      continue;
    }

    ox /= oLen;
    oy /= oLen;
    oz /= oLen;
    // sign = (dot(cross(N, T), Bsum) < 0) ? -1 : +1
    const hx = n.y * oz - n.z * oy;
    const hy = n.z * ox - n.x * oz;
    const hz = n.x * oy - n.y * ox;
    const handed = hx * bitX[i] + hy * bitY[i] + hz * bitZ[i];
    tangents[base] = ox;
    tangents[base + 1] = oy;
    tangents[base + 2] = oz;
    tangents[base + 3] = handed < 0 ? -1 : 1;
  }

  return {
    tangents,
    diagnostics: {
      vertexCount,
      triangleCount,
      degenerateCount,
      degenerateUvCount,
      zeroAreaCount,
      fallbackCount,
      mirroredConflictCount,
    },
  };
}

function validateMesh(mesh) {
  if (!mesh || typeof mesh !== 'object') {
    throw new Error('buildTangents: mesh is required');
  }
  const { positions, normals, uvs, indices } = mesh;
  if (!positions || !normals || !uvs || !indices) {
    throw new Error('buildTangents: mesh needs positions, normals, uvs, and indices');
  }
  if (positions.length % 3 !== 0 || normals.length !== positions.length) {
    throw new Error('buildTangents: positions and normals must be xyz and the same length');
  }
  const vertexCount = positions.length / 3;
  if (uvs.length !== vertexCount * 2) {
    throw new Error('buildTangents: uvs must be xy, one pair per vertex');
  }
  if (indices.length % 3 !== 0) {
    throw new Error('buildTangents: indices length must be a multiple of 3');
  }
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
      throw new Error(`buildTangents: index ${idx} is outside 0..${vertexCount - 1}`);
    }
  }
  return { positions, normals, uvs, indices, vertexCount };
}

function read3(array, index) {
  const o = index * 3;
  const x = array[o];
  const y = array[o + 1];
  const z = array[o + 2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return { x, y, z };
}

function read2(array, index) {
  const o = index * 2;
  const x = array[o];
  const y = array[o + 1];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function readUnit3(array, index) {
  const v = read3(array, index);
  if (!v) return null;
  const len = Math.hypot(v.x, v.y, v.z);
  if (!(len > ORTHO_EPSILON)) return null;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/** Unit vector perpendicular to N. The helper axis is the one least parallel to N. */
function perpendicularTo(nx, ny, nz) {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  let rx = 0;
  let ry = 0;
  let rz = 0;
  if (ax <= ay && ax <= az) rx = 1;
  else if (ay <= az) ry = 1;
  else rz = 1;
  const cx = ny * rz - nz * ry;
  const cy = nz * rx - nx * rz;
  const cz = nx * ry - ny * rx;
  const len = Math.hypot(cx, cy, cz);
  if (!(len > 0)) return [1, 0, 0];
  return [cx / len, cy / len, cz / len];
}

function longestSide(positions, vertexCount) {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let any = false;
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    any = true;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!any) return 1;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  return span > 0 ? span : 1;
}
