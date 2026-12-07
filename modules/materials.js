// Material catalog for the Project 3 tester.
//
// Color ids 0–3 bind texture units 0–3. Normal id 0 is the geometric normal
// and has no unit. Normal ids 1–3 bind units 4–6. Spot's texture is not part
// of this palette.
//
// Uploads go through helpers.js loadImage and createTexture (mipmaps and
// REPEAT), the same path as 11-04-textures-on-gpu and 7-texture.js. This
// module does not sample, compile shaders, or draw.
//
// Palette textures live until the page closes. deleteModel deletes
// model.texture; it must not be given these textures, and this module never
// calls deleteTexture.

/** Spot keeps its own image. It is not a teapot palette entry. */
export const SPOT_COLOR_FILE = 'models/spot_texture.png';

/**
 * Stable ids per role. `unit` is the texture image unit, or null when the
 * entry is not sampled. User-supplied maps keep license "unconfirmed".
 */
export const manifest = Object.freeze([
  Object.freeze({
    id: 0,
    role: 'color',
    name: 'Starter bricks',
    file: 'models/bricks.png',
    unit: 0,
    kind: 'tileable color',
    suppliedBy: 'course starter',
    license: 'unconfirmed',
  }),
  Object.freeze({
    id: 1,
    role: 'color',
    name: 'Bricks107A',
    file: 'assets/materials/Bricks107A_2K-PNG_Color.png',
    unit: 1,
    kind: 'tileable color',
    suppliedBy: 'user',
    license: 'unconfirmed',
  }),
  Object.freeze({
    id: 2,
    role: 'color',
    name: 'Marble021',
    file: 'assets/materials/Marble021_2K-PNG_Color.png',
    unit: 2,
    kind: 'tileable color',
    suppliedBy: 'user',
    license: 'unconfirmed',
  }),
  Object.freeze({
    id: 3,
    role: 'color',
    name: 'Planks037A',
    file: 'assets/materials/Planks037A_2K-PNG_Color.png',
    unit: 3,
    kind: 'tileable color',
    suppliedBy: 'user',
    license: 'unconfirmed',
  }),
  Object.freeze({
    id: 0,
    role: 'normal',
    name: 'None',
    file: null,
    unit: null,
    kind: 'geometric normal',
    suppliedBy: null,
    license: 'unconfirmed',
  }),
  Object.freeze({
    id: 1,
    role: 'normal',
    name: 'Bricks107A',
    file: 'assets/materials/Bricks107A_2K-PNG_NormalDX.png',
    unit: 4,
    kind: 'NormalDX',
    suppliedBy: 'user',
    license: 'unconfirmed',
  }),
  Object.freeze({
    id: 2,
    role: 'normal',
    name: 'Marble021',
    file: 'assets/materials/Marble021_2K-PNG_NormalDX.png',
    unit: 5,
    kind: 'NormalDX',
    suppliedBy: 'user',
    license: 'unconfirmed',
  }),
  Object.freeze({
    id: 3,
    role: 'normal',
    name: 'Planks037A',
    file: 'assets/materials/Planks037A_2K-PNG_NormalDX.png',
    unit: 6,
    kind: 'NormalDX',
    suppliedBy: 'user',
    license: 'unconfirmed',
  }),
]);

const textureByContext = new WeakMap();
const ownedTextures = new WeakSet();
let readyPalette = null;
let pending = null;

/** Color ids 0–3 use texture units 0–3. The unit is the id. */
export function colorUnit(id) {
  if (id !== 0 && id !== 1 && id !== 2 && id !== 3) {
    throw new RangeError(`colorUnit: ${id} is not a color id 0, 1, 2, or 3.`);
  }
  return id;
}

/**
 * Normal ids 1–3 use texture units 4–6 (3 + id).
 * Normal id 0 is the geometric normal and returns null.
 */
export function normalUnit(id) {
  if (id === 0) return null;
  if (id !== 1 && id !== 2 && id !== 3) {
    throw new RangeError(`normalUnit: ${id} is not a normal id 0, 1, 2, or 3.`);
  }
  return 3 + id;
}

/** True after loadPalette has uploaded every required image. */
export function isPaletteReady() {
  return readyPalette !== null;
}

/**
 * True for textures created by loadPalette.
 * deleteModel must skip these. This module never deletes them.
 */
export function isPaletteTexture(texture) {
  return ownedTextures.has(texture);
}

function cacheFor(gl) {
  let cache = textureByContext.get(gl);
  if (!cache) {
    cache = new Map();
    textureByContext.set(gl, cache);
  }
  return cache;
}

/**
 * Upload one image once per WebGL context.
 * Normal maps suppress browser color-space conversion for the upload only,
 * then restore the previous pixel-store value. Bytes are not gamma-corrected.
 */
async function uploadOnce(gl, url, { asNormal, loadImage, createTexture }) {
  const cache = cacheFor(gl);
  if (cache.has(url)) return cache.get(url);

  let image;
  try {
    image = await loadImage(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Material image failed (${url}): ${message}`);
  }

  let texture;
  if (asNormal) {
    const previous = gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    try {
      texture = createTexture(gl, image);
    } finally {
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, previous);
    }
  } else {
    texture = createTexture(gl, image);
  }

  cache.set(url, texture);
  ownedTextures.add(texture);
  return texture;
}

async function buildPalette(gl, helpers) {
  const color = [];
  const normal = [];
  const colors = manifest.filter((entry) => entry.role === 'color');
  const normals = manifest.filter((entry) => entry.role === 'normal');

  for (const entry of colors) {
    if (!entry.file) {
      throw new Error(`Color id ${entry.id} is missing a file.`);
    }
    color[entry.id] = await uploadOnce(gl, entry.file, {
      asNormal: false,
      loadImage: helpers.loadImage,
      createTexture: helpers.createTexture,
    });
  }

  for (const entry of normals) {
    if (entry.id === 0 || entry.file == null) {
      normal[entry.id] = null;
      continue;
    }
    // NormalDX: DirectX green-channel direction. The shader applies
    // uNormalYSign (start at -1). See the glTF 2.0 normal convention:
    // https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
    normal[entry.id] = await uploadOnce(gl, entry.file, {
      asNormal: true,
      loadImage: helpers.loadImage,
      createTexture: helpers.createTexture,
    });
  }

  for (let id = 0; id < 4; id += 1) {
    if (!color[id]) throw new Error(`Missing color texture for id ${id}.`);
  }
  if (normal[0] !== null) {
    throw new Error('Normal id 0 must stay empty so shading uses the geometric normal.');
  }
  for (let id = 1; id < 4; id += 1) {
    if (!normal[id]) throw new Error(`Missing normal texture for id ${id}.`);
  }

  gl.bindTexture(gl.TEXTURE_2D, null);

  const maxUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
  console.info(
    `Material palette ready: 7 texture units (color 0-3, normal 4-6). MAX_TEXTURE_IMAGE_UNITS=${maxUnits}.`
  );
  if (maxUnits < 7) {
    console.warn('MAX_TEXTURE_IMAGE_UNITS is below 7. Stamp binding uses units 0 through 6.');
  }

  return {
    gl,
    color,
    normal,
    manifest,
    spotColorFile: SPOT_COLOR_FILE,
    lifetime: 'page',
    deletedByDeleteModel: false,
  };
}

/**
 * Load and cache the teapot palette.
 * `loadImage` and `createTexture` are the helpers.js exports.
 * A second call with the same context returns the same WebGL textures.
 * Required images must all upload before this resolves.
 */
export async function loadPalette(gl, helpers) {
  if (!gl || typeof gl.pixelStorei !== 'function' || typeof gl.getParameter !== 'function') {
    throw new Error('loadPalette requires a WebGL2 context.');
  }
  if (!helpers || typeof helpers.loadImage !== 'function' || typeof helpers.createTexture !== 'function') {
    throw new Error('loadPalette requires { loadImage, createTexture }.');
  }
  if (readyPalette && readyPalette.gl === gl) return readyPalette;
  if (pending && pending.gl === gl) return pending.promise;
  if ((readyPalette && readyPalette.gl !== gl) || (pending && pending.gl !== gl)) {
    throw new Error('loadPalette is already bound to another WebGL context. Palette textures are not deleted.');
  }

  const promise = buildPalette(gl, helpers);
  pending = { gl, promise };
  try {
    readyPalette = await promise;
    return readyPalette;
  } catch (error) {
    readyPalette = null;
    throw error;
  } finally {
    if (pending && pending.promise === promise) pending = null;
  }
}
