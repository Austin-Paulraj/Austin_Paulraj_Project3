#version 300 es
// basic.frag — world-space Phong fragment lighting for the Project 3 tester.
//
// Course sources (Phong, not Blinn):
//   revised-10-03-shading-lighting.pptx
//     slides 36-41  Lambert diffuse, max(dot(N, L), 0)
//     slides 48-62  Phong specular: R = reflect(-L, N), pow(max(dot(R, V), 0), shininess)
//     slides 74-76  ambient is its own term (the deck's cube line 0.3 + 0.7 * brightness
//                   is the same idea; this shader adds ambient once, then each light)
//   11-01-lights-textures.pptx slides 3-5
//     point light L = normalize(Q - P), which changes per fragment
//   13-01-shading.pptx
//     normalize the interpolated fragment normal before lighting
//     (the vertex shader already transforms normals with uNormalMatrix /
//     mat3.normalFromMat4; interpolation shortens them)
//
// Extension, not a course radiometry model: finite-range point falloff
//   A = 1.0 - smoothstep(0.0, range, distance)
//   so the point light is dark at and beyond its range. Directional attenuation is 1.
precision highp float;

in vec2 vTexCoord;
in vec3 vWorldNormal;   // interpolated normals are no longer unit length: normalize() before use
in vec3 vWorldPosition;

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

out vec4 fragColor;

// White specular. Not a separate uniform (spec section 4.3).
const vec3 SPECULAR_COLOR = vec3(1.0);
const float DIR_EPSILON = 1.0e-6;
const float POINT_EPSILON = 1.0e-4;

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

void main() {
  // uColorTile repeats the UV. uTint multiplies the sampled color; it does not replace it.
  vec2 uv = vTexCoord * uColorTile;
  vec3 sampled = uHasTexture ? texture(uTexture, uv).rgb : uFallbackColor;
  vec3 base = sampled * uTint;

  // Unlit output is the T00 baseline: sampled texture times tint.
  // Black is only the T02 all-lights-off case, which still runs the light sum below.
  if (!uLightingEnabled) {
    fragColor = vec4(base, 1.0);
    return;
  }

  // 13-01: normalize the interpolated normal. A degenerate normal cannot light.
  float nLen = length(vWorldNormal);
  vec3 N = nLen > DIR_EPSILON ? vWorldNormal / nLen : vec3(0.0);
  vec3 toEye = uCameraPosition - vWorldPosition;
  float eyeLen = length(toEye);
  vec3 V = eyeLen > DIR_EPSILON ? toEye / eyeLen : vec3(0.0, 0.0, 1.0);

  // Ambient once, not inside each light. revised-10-03 slides 74-76.
  // Black is only the T02 all-lights-off case: this intensity is 0 and both lights are off.
  vec3 color = base * uAmbientColor * uAmbientIntensity;

  if (uDirEnabled && nLen > DIR_EPSILON) {
    float dirLen = length(uDirToLight);
    if (dirLen > DIR_EPSILON) {
      vec3 L = uDirToLight / dirLen;
      color += phongLight(base, N, V, L, uDirColor, uDirIntensity, 1.0);
    }
  }

  if (uPointEnabled && nLen > DIR_EPSILON) {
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
