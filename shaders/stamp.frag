#version 300 es
// stamp.frag — Phong plus color and normal stamps. Link with shaders/normal.vert.
// That vertex shader already passes vWorldPosition, vWorldNormal, vTexCoord,
// and vWorldTangent. No new varyings.
//
// phongLight below is a copy of the helper in shaders/basic.frag.
// The TBN decode below is a copy of normalForLighting in shaders/normal.frag.
// The texture() line from that copy is not here: the caller passes a
// textureGrad sample. Stamp ids are chosen per fragment, so the implicit
// derivatives inside texture() would be undefined. Derivatives are computed
// in main before any divergent branch.
//
// Course sources (Phong, not Blinn), same as basic.frag:
//   revised-10-03-shading-lighting.pptx
//     slides 36-41  Lambert diffuse, max(dot(N, L), 0)
//     slides 48-62  Phong specular: R = reflect(-L, N), pow(max(dot(R, V), 0), shininess)
//     slides 74-76  ambient is its own term
//   11-01-lights-textures.pptx slides 3-5
//     point light L = normalize(Q - P), which changes per fragment
//   13-01-shading.pptx
//     normalize the interpolated fragment normal before lighting
//
// Extensions, not course radiometry:
//   finite-range point falloff A = 1.0 - smoothstep(0.0, range, distance)
//   brushInfluence and the 0.10 gate (spec 8.2). The gate tests Ng, the
//   geometric normal, never the perturbed normal.
//   Tangent-space mapping. uNormalYSign starts at -1 for these NormalDX files.
//   This shader does not negate nTS.z.
//
// Sampler units (integrator binds these; the shader does not set them):
//   uColor0 unit 0, uColor1 unit 1, uColor2 unit 2, uColor3 unit 3
//   uNormal1 unit 4, uNormal2 unit 5, uNormal3 unit 6
//   There is no sampler for normal id 0. That id is the geometric normal.
// MAX_STAMPS is 16, the same cap as modules/stamps.js.
//
// uDebugMode: 0 shaded, 1 live brush mask, 2 effective color id, 3 effective
// normal id. Alpha is 1 in every path.
//
// Explore (uBrushActive and not uReveal): the point light is multiplied by
// the soft brush gate. The integrator keeps exploration dark by uploading a
// small ambient and turning the directional light off. Reveal does not apply
// that gate. Stamps still select materials in both modes. The integrator
// uploads the saved directional and ambient for reveal and leaves the cursor
// gate off; this shader does not overwrite those light uniforms.
precision highp float;

in vec2 vTexCoord;
in vec3 vWorldNormal;   // interpolated normals are no longer unit length: normalize() before use
in vec3 vWorldPosition;
in vec4 vWorldTangent;  // xyz interpolated tangent, w handedness (±1, snapped below)

uniform bool uHasTexture;
uniform vec3 uFallbackColor;
uniform float uTime;          // declared so the existing frame upload still matches; not read
uniform vec3 uCameraPosition;
uniform bool uLightingEnabled;

uniform vec3 uTint;
uniform float uColorTile;

uniform vec3 uAmbientColor;
uniform float uAmbientIntensity;

uniform bool uDirEnabled;
uniform vec3 uDirToLight;
uniform vec3 uDirColor;
uniform float uDirIntensity;

uniform bool uPointEnabled;
uniform vec3 uPointPosition;
uniform vec3 uPointColor;
uniform float uPointIntensity;
uniform float uPointRange;

uniform float uShininess;
uniform float uSpecularStrength;

uniform bool uNormalEnabled;
uniform float uNormalTile;
uniform float uNormalStrength;
uniform float uNormalYSign;

// Palette. Units are assigned by the integrator, not by layout order alone.
uniform sampler2D uColor0;   // unit 0, color id 0
uniform sampler2D uColor1;   // unit 1, color id 1
uniform sampler2D uColor2;   // unit 2, color id 2
uniform sampler2D uColor3;   // unit 3, color id 3
uniform sampler2D uNormal1;  // unit 4, normal id 1
uniform sampler2D uNormal2;  // unit 5, normal id 2
uniform sampler2D uNormal3;  // unit 6, normal id 3

const int MAX_STAMPS = 16;
uniform int uColorStampCount;
uniform int uNormalStampCount;
uniform vec4 uColorStampCenterRange[16]; // xyz center, w range
uniform vec4 uNormalStampCenterRange[16];
uniform vec4 uColorStampEyeId[16];       // xyz eye, w map id
uniform vec4 uNormalStampEyeId[16];
uniform int uBaseColorId;
uniform int uBaseNormalId;
uniform bool uBrushActive;
uniform bool uReveal;
uniform int uDebugMode;

out vec4 fragColor;

// White specular. Not a separate uniform (spec section 4.3).
const vec3 SPECULAR_COLOR = vec3(1.0);
const float DIR_EPSILON = 1.0e-6;
const float POINT_EPSILON = 1.0e-4;
const float BRUSH_THRESHOLD = 0.10;
const float BRUSH_GATE_WIDTH = 0.12;

// Copy of phongLight from shaders/basic.frag. Same body.
// One light's Lambert diffuse plus Phong specular.
// Specular runs only when the light faces the surface (dot(N, L) > 0).
// revised-10-03 slides 36-41 and 48-62. Not Blinn.
vec3 phongLight(vec3 base, vec3 N, vec3 V, vec3 L, vec3 rgb,
                float intensity, float attenuation) {
  float ndotl = max(dot(N, L), 0.0);
  if (ndotl <= 0.0) {
    return vec3(0.0);
  }
  vec3 R = reflect(-L, N);
  float spec = pow(max(dot(R, V), 0.0), max(uShininess, 1.0));
  return rgb * intensity * attenuation *
         (base * ndotl + uSpecularStrength * SPECULAR_COLOR * spec);
}

bool allFinite(float x) {
  return !isnan(x) && !isinf(x);
}

bool allFinite(vec3 v) {
  return !any(isnan(v)) && !any(isinf(v));
}

// Copy of perpendicularToNg from shaders/normal.frag.
// Same axis choice as modules/tangents.js perpendicularTo: the world axis
// least parallel to N. Used only when the interpolated tangent collapses.
vec3 perpendicularToNg(vec3 n) {
  vec3 a = abs(n);
  vec3 axis = vec3(0.0);
  if (a.x <= a.y && a.x <= a.z) axis.x = 1.0;
  else if (a.y <= a.z) axis.y = 1.0;
  else axis.z = 1.0;
  return cross(n, axis);
}

// Copy of the TBN decode from shaders/normal.frag normalForLighting.
// The texture() line is not in this copy. sampledRgb is a textureGrad fetch
// the caller already made. Returns Ng exactly when mapping is off, strength
// is 0, or the tangent frame / sample cannot be used.
vec3 normalFromSample(vec3 sampledRgb, vec3 Ng, float nLen) {
  bool mappingOn = uNormalEnabled
      && uNormalStrength != 0.0
      && allFinite(uNormalStrength)
      && allFinite(uNormalYSign)
      && allFinite(uNormalTile);
  if (!mappingOn) {
    return Ng;
  }

  // Spec 6.3 decode. Tangent-space mapping is an extension.
  // Do not flip nTS.z. Inverted relief is not this shader.
  vec3 nTS = sampledRgb * 2.0 - 1.0;
  nTS.y *= uNormalYSign;
  nTS.xy *= uNormalStrength;

  if (nLen <= DIR_EPSILON || !allFinite(nTS)) {
    return Ng;
  }
  if (!allFinite(vWorldTangent.xyz) || !allFinite(vWorldTangent.w)) {
    return Ng;
  }

  // Gram-Schmidt on the interpolated tangent. Not normalized in the vertex shader.
  vec3 T = vWorldTangent.xyz - Ng * dot(Ng, vWorldTangent.xyz);
  float tLen = length(T);
  if (!(tLen > DIR_EPSILON)) {
    T = perpendicularToNg(Ng);
    tLen = length(T);
    if (!(tLen > DIR_EPSILON) || !allFinite(T)) {
      return Ng;
    }
  }
  T /= tLen;

  // Snap an interpolated sign back to ±1. Teapot vertices of one triangle agree.
  float hand = vWorldTangent.w < 0.0 ? -1.0 : 1.0;
  vec3 B = cross(Ng, T);
  float bLen = length(B);
  if (!(bLen > DIR_EPSILON) || !allFinite(B)) {
    return Ng;
  }
  B = hand * (B / bLen);

  mat3 TBN = mat3(T, B, Ng); // columns: tangent, bitangent, geometric normal

  float tsLen = length(nTS);
  if (!(tsLen > DIR_EPSILON)) {
    return Ng;
  }
  vec3 mapped = TBN * (nTS / tsLen);
  float mappedLen = length(mapped);
  if (!(mappedLen > DIR_EPSILON) || !allFinite(mapped)) {
    return Ng;
  }
  return mapped / mappedLen;
}

// Spec 8.2. Same formula as modules/stamps.js brushInfluence.
// Ng is the geometric normal. The perturbed normal is not an argument.
float brushInfluence(vec3 P, vec3 Ng, vec3 Q, float range, vec3 eye) {
  vec3 delta = Q - P;
  float d = length(delta);
  if (d < 0.00001 || d >= range) return 0.0;
  vec3 L = delta / d;
  vec3 toEye = eye - P;
  if (length(toEye) < 0.00001 || dot(Ng, normalize(toEye)) <= 0.0) return 0.0;
  float A = 1.0 - smoothstep(0.0, range, d);
  return A * max(dot(Ng, L), 0.0);
}

// Named samplers only. No array of samplers indexed by a fragment id.
vec3 sampleColorById(int id, vec2 uv, vec2 dx, vec2 dy) {
  if (id == 1) return textureGrad(uColor1, uv, dx, dy).rgb;
  if (id == 2) return textureGrad(uColor2, uv, dx, dy).rgb;
  if (id == 3) return textureGrad(uColor3, uv, dx, dy).rgb;
  return textureGrad(uColor0, uv, dx, dy).rgb;
}

// Normal id 0 is not sampled. Call this only for ids 1, 2, and 3.
vec3 sampleNormalById(int id, vec2 uv, vec2 dx, vec2 dy) {
  if (id == 2) return textureGrad(uNormal2, uv, dx, dy).rgb;
  if (id == 3) return textureGrad(uNormal3, uv, dx, dy).rgb;
  return textureGrad(uNormal1, uv, dx, dy).rgb;
}

void main() {
  // Spec 10.2. Derivatives in uniform flow, before the per-fragment id tests.
  vec2 cuv = vTexCoord * uColorTile;
  vec2 nuv = vTexCoord * uNormalTile;
  vec2 cdx = dFdx(cuv);
  vec2 cdy = dFdy(cuv);
  vec2 ndx = dFdx(nuv);
  vec2 ndy = dFdy(nuv);

  // 13-01. Ng stays geometric for stamp tests and for the brush gate.
  float nLen = length(vWorldNormal);
  vec3 Ng = nLen > DIR_EPSILON ? vWorldNormal / nLen : vec3(0.0);

  // Last match in each channel wins. The break on count is uniform.
  // Extension beyond the course decks: this region test rechecks each stamp
  // record against the fragment position the starter already lights.
  // Finite-range falloff and tangent-space mapping stay labeled above.
  int colorId = uBaseColorId;
  for (int i = 0; i < MAX_STAMPS; ++i) {
    if (i >= uColorStampCount) break;
    vec4 cr = uColorStampCenterRange[i];
    vec4 ei = uColorStampEyeId[i];
    if (brushInfluence(vWorldPosition, Ng, cr.xyz, cr.w, ei.xyz) > BRUSH_THRESHOLD) {
      colorId = int(ei.w + 0.5);
    }
  }
  int normalId = uBaseNormalId;
  for (int i = 0; i < MAX_STAMPS; ++i) {
    if (i >= uNormalStampCount) break;
    vec4 cr = uNormalStampCenterRange[i];
    vec4 ei = uNormalStampEyeId[i];
    if (brushInfluence(vWorldPosition, Ng, cr.xyz, cr.w, ei.xyz) > BRUSH_THRESHOLD) {
      normalId = int(ei.w + 0.5);
    }
  }

  if (uDebugMode == 1) {
    float influence = brushInfluence(vWorldPosition, Ng, uPointPosition, uPointRange, uCameraPosition);
    float mask = influence > BRUSH_THRESHOLD ? 1.0 : 0.0;
    fragColor = vec4(mask, mask, mask, 1.0);
    return;
  }
  if (uDebugMode == 2) {
    float g = clamp(float(colorId) / 3.0, 0.0, 1.0);
    fragColor = vec4(g, 0.15, 1.0 - g, 1.0);
    return;
  }
  if (uDebugMode == 3) {
    float g = clamp(float(normalId) / 3.0, 0.0, 1.0);
    fragColor = vec4(0.15, g, 1.0 - g, 1.0);
    return;
  }

  // Lights off: black. Same contract as basic.frag. Alpha 1.
  if (!uLightingEnabled) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 sampled = uHasTexture ? sampleColorById(colorId, cuv, cdx, cdy) : uFallbackColor;
  vec3 base = sampled * uTint;

  // Normal id 0, mapping off, or strength 0: Ng exactly. Do not sample id 0.
  bool geometricNormal = normalId == 0
      || !uNormalEnabled
      || uNormalStrength == 0.0
      || !allFinite(uNormalStrength);
  vec3 N = Ng;
  if (!geometricNormal) {
    vec3 nSample = sampleNormalById(normalId, nuv, ndx, ndy);
    N = normalFromSample(nSample, Ng, nLen);
  }

  vec3 toEye = uCameraPosition - vWorldPosition;
  float eyeLen = length(toEye);
  vec3 V = eyeLen > DIR_EPSILON ? toEye / eyeLen : vec3(0.0, 0.0, 1.0);

  // Ambient once. revised-10-03 slides 74-76.
  // Reveal and explore both use whatever ambient the integrator uploaded.
  vec3 color = base * uAmbientColor * uAmbientIntensity;

  if (uDirEnabled && nLen > DIR_EPSILON) {
    float dirLen = length(uDirToLight);
    if (dirLen > DIR_EPSILON) {
      vec3 L = uDirToLight / dirLen;
      color += phongLight(base, N, V, L, uDirColor, uDirIntensity, 1.0);
    }
  }

  if (uPointEnabled && nLen > DIR_EPSILON) {
    // 11-01 slides 3-5: L = normalize(Q - P).
    vec3 toLight = uPointPosition - vWorldPosition;
    float distanceToLight = length(toLight);
    if (distanceToLight > POINT_EPSILON && uPointRange > POINT_EPSILON) {
      vec3 L = toLight / distanceToLight;
      float attenuation = 1.0 - smoothstep(0.0, uPointRange, distanceToLight);
      // Explore brush: point falloff times the soft gate. Reveal skips the gate
      // so the whole visible object can light. Stamps already selected above.
      if (uBrushActive && !uReveal) {
        float influence = brushInfluence(vWorldPosition, Ng, uPointPosition, uPointRange, uCameraPosition);
        float gate = smoothstep(BRUSH_THRESHOLD, BRUSH_THRESHOLD + BRUSH_GATE_WIDTH, influence);
        attenuation *= gate;
      }
      color += phongLight(base, N, V, L, uPointColor, uPointIntensity, attenuation);
    }
  }

  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
