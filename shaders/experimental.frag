#version 300 es
// experimental.frag — world-space Phong, with alternating inverted normal relief.
//
// Link this fragment shader with shaders/normal.vert. That vertex shader already
// passes vWorldPosition, vWorldNormal, vTexCoord, and vWorldTangent. No new
// varyings. Lighting stays in this fragment shader.
//
// phongLight below is a copy of the helper in shaders/basic.frag. The lighting
// uniforms and the light sum match that file. The normal-map uniforms match
// shaders/normal.frag: uNormalMap, uNormalEnabled, uNormalTile, uNormalStrength,
// and uNormalYSign.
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
// Bands follow 11-04 slides 6-8 and 5-custom-interpolation.js: floor, mod, and
// uniforms, applied here to normal relief rather than barycentric colors.
// No gl_VertexID and no barycentric attributes. The math is next to nTS.xy.
//
// Tangent-space mapping is an extension, not a course radiometry model.
// The TBN frame, the rgb * 2 - 1 decode, uNormalYSign, and uNormalStrength
// live only in normalForLighting. Phong still shades with N, and the
// normalized interpolated geometric normal is still Ng from 13-01.
// Section 7 flips only the XY perturbation on alternate world-Y bands.
// It does not flip nTS.z and it does not invert Ng.
//
// Finite-range point falloff is the same extension as basic.frag:
//   A = 1.0 - smoothstep(0.0, range, distance)
//   so the point light is dark at and beyond its range. Directional attenuation is 1.
//
// uNormalYSign is an integrator uniform. These files are NormalDX, so the
// integrator starts that uniform at -1. This shader does not negate nTS.z.
// uNormalYSign is applied on Y alone, before the band flip.
precision highp float;

in vec2 vTexCoord;
in vec3 vWorldNormal;   // interpolated normals are no longer unit length: normalize() before use
in vec3 vWorldPosition;
in vec4 vWorldTangent;  // xyz interpolated tangent, w handedness (±1, snapped below)

uniform sampler2D uTexture;
uniform bool uHasTexture;     // false if the model has no texture coordinates
uniform vec3 uFallbackColor;  // used when uHasTexture is false
uniform float uTime;          // seconds, wraps around every 1000 s (see main.js). Declared so the
                              // existing frame upload still matches; this lighting pass does not read it.

uniform vec3 uCameraPosition; // world-space eye. Integrator uploads camera.getPosition() each frame.
uniform bool uLightingEnabled;

uniform vec3 uTint;
uniform float uColorTile;

uniform vec3 uAmbientColor;
uniform float uAmbientIntensity;

uniform bool uDirEnabled;
uniform vec3 uDirToLight;     // from the surface toward the light. Shader normalizes. JS default is
                              // normalize(vec3(0.5, 1.0, 0.3)).
uniform vec3 uDirColor;
uniform float uDirIntensity;

uniform bool uPointEnabled;
uniform vec3 uPointPosition;  // world-space Q
uniform vec3 uPointColor;
uniform float uPointIntensity;
uniform float uPointRange;

uniform float uShininess;
uniform float uSpecularStrength;

// Unit 1. The integrator binds the selected normal texture and sets this sampler to 1.
// There is no map-id uniform: Normal "None" is uNormalEnabled = false.
uniform sampler2D uNormalMap;
uniform bool uNormalEnabled;
uniform float uNormalTile;
uniform float uNormalStrength;
uniform float uNormalYSign;

uniform bool uOrbitEnabled;

// Section 7. Only this program reads these. Count is an int in 2-12.
// Offset is a float in 0-1. uYMin and uYMax are the teapot mesh y bounds.
uniform int uBandCount;
uniform float uBandOffset;
uniform float uYMin;
uniform float uYMax;

out vec4 fragColor;

// White specular. Not a separate uniform (spec section 4.3).
const vec3 SPECULAR_COLOR = vec3(1.0);
const float DIR_EPSILON = 1.0e-6;
const float POINT_EPSILON = 1.0e-4;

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

// N for diffuse and specular. Returns Ng exactly when mapping is off, strength
// is 0, or the tangent frame / sample cannot be used. Ng is already the
// normalized interpolated geometric normal (or zero when that normal is
// degenerate), which is the N basic.frag uses.
//
// If normal mapping is off, the normal id is unused because the integrator
// sets uNormalEnabled false. Strength 0 takes this same return. The band
// math below is not applied, so the bands disappear and lighting matches
// the geometric normal.
//
// texture() runs only under the uniform on/off test. A per-fragment reject
// before that call would make the implicit derivatives undefined.
vec3 normalForLighting(vec3 Ng, float nLen) {
  bool mappingOn = uNormalEnabled
      && uNormalStrength != 0.0
      && allFinite(uNormalStrength)
      && allFinite(uNormalYSign)
      && allFinite(uNormalTile);
  if (!mappingOn) {
    return Ng;
  }

  // Spec 6.3 decode. Tangent-space mapping is an extension.
  // Green convention on Y alone, before and independent of the band flip.
  // Do not flip nTS.z. Do not invert the geometric normal Ng.
  vec3 nTS = texture(uNormalMap, vTexCoord * uNormalTile).rgb * 2.0 - 1.0;
  nTS.y *= uNormalYSign;

  // floor/mod and uniforms follow 11-04 slides 6-8 and 5-custom-interpolation.js,
  // applied to normal relief rather than barycentric colors.
  // No gl_VertexID and no barycentric attributes.
  // Sharp world-Y bands. Even bands keep the stored XY relief. Odd bands negate it.
  // A decoded normal whose XY is already 0 stays on Ng, so a flat map shows no bands.
  float y01 = (vWorldPosition.y - uYMin) / max(uYMax - uYMin, 0.0001);
  float band = floor((y01 + uBandOffset) * float(uBandCount));
  float reliefSign = mod(band, 2.0) < 1.0 ? 1.0 : -1.0;
  nTS.xy *= reliefSign * uNormalStrength;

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

void main() {
  // uColorTile repeats the UV. uTint multiplies the sampled color; it does not replace it.
  // Band count, band offset, and normal strength do not change this sample.
  // Tint does not change the normal map.
  vec2 uv = vTexCoord * uColorTile;
  vec3 sampled = uHasTexture ? texture(uTexture, uv).rgb : uFallbackColor;
  vec3 base = sampled * uTint;

  // Unlit output is the T00 baseline: sampled texture times tint.
  // Black is only the T02 all-lights-off case, which still runs the light sum below.
  if (!uLightingEnabled) {
    fragColor = vec4(base, 1.0);
    return;
  }

  // 13-01: normalize the interpolated geometric normal. A degenerate normal cannot light.
  // Ng stays the geometric normal. Bands never invert Ng. This shader does not stamp.
  // Diffuse and specular use N.
  float nLen = length(vWorldNormal);
  vec3 Ng = nLen > DIR_EPSILON ? vWorldNormal / nLen : vec3(0.0);
  vec3 N = normalForLighting(Ng, nLen);
  vec3 toEye = uCameraPosition - vWorldPosition;
  float eyeLen = length(toEye);
  vec3 V = eyeLen > DIR_EPSILON ? toEye / eyeLen : vec3(0.0, 0.0, 1.0);

  // Ambient once, not inside each light. revised-10-03 slides 74-76.
  // Black is only the T02 all-lights-off case: this intensity is 0 and both lights are off.
  vec3 color = base * uAmbientColor * (uOrbitEnabled ? 0.06 : uAmbientIntensity);

  if (uOrbitEnabled && nLen > DIR_EPSILON) {
    vec3 orbit = vec3(cos(uTime), 0.65, sin(uTime)) * 2.4;
    vec3 first = orbit - vWorldPosition;
    vec3 second = vec3(-orbit.x, orbit.y, -orbit.z) - vWorldPosition;
    float firstDistance = length(first);
    float secondDistance = length(second);
    if (firstDistance > POINT_EPSILON) {
      float attenuation = 1.0 - smoothstep(0.0, 8.0, firstDistance);
      color += phongLight(base, N, V, first / firstDistance, vec3(1.0), 1.0, attenuation);
    }
    if (secondDistance > POINT_EPSILON) {
      float attenuation = 1.0 - smoothstep(0.0, 8.0, secondDistance);
      color += phongLight(base, N, V, second / secondDistance, vec3(1.0), 1.0, attenuation);
    }
  }

  if (!uOrbitEnabled && uDirEnabled && nLen > DIR_EPSILON) {
    float dirLen = length(uDirToLight);
    if (dirLen > DIR_EPSILON) {
      vec3 L = uDirToLight / dirLen;
      color += phongLight(base, N, V, L, uDirColor, uDirIntensity, 1.0);
    }
  }

  if (!uOrbitEnabled && uPointEnabled && nLen > DIR_EPSILON) {
    // 11-01 slides 3-5: L = normalize(Q - P). A fragment on the light has no direction.
    vec3 toLight = uPointPosition - vWorldPosition;
    float distanceToLight = length(toLight);
    if (distanceToLight > POINT_EPSILON && uPointRange > POINT_EPSILON) {
      vec3 L = toLight / distanceToLight;
      // Extension: finite-range falloff. Dark at and beyond uPointRange.
      // smoothstep is undefined when the two edges are equal, so range is guarded above.
      float attenuation = 1.0 - smoothstep(0.0, uPointRange, distanceToLight);
      color += phongLight(base, N, V, L, uPointColor, uPointIntensity, attenuation);
    }
  }

  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
