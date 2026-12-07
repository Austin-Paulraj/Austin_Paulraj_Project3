#version 300 es
// show.frag — Level 4 timed mix of tiled color maps and normal maps.
//
// Linked with normal.vert. The clock is uTime, already uploaded by main.js.
// floor(uTime / beat) holds one arrangement, then jumps. That step is the strobe.
// floor, sin, and uTime follow 5-custom-interpolation.js and 11-04 slides 6-8.
// Choosing a map per tile cell is an extension of that pattern.
//
// Phong, not Blinn: reflect(-L, N) from revised-10-03 slides 48-62.
// The point light L = normalize(Q - P) is 11-01 slides 3-5.
// Normalize the interpolated normal: 13-01. Tangent-space mapping is an extension.
precision highp float;

in vec2 vTexCoord;
in vec3 vWorldNormal;
in vec3 vWorldPosition;
in vec4 vWorldTangent;

uniform float uTime;
uniform vec3 uCameraPosition;
uniform bool uHasTexture;
uniform float uNormalYSign;

uniform sampler2D uColor0;
uniform sampler2D uColor1;
uniform sampler2D uColor2;
uniform sampler2D uColor3;
uniform sampler2D uNormal1;
uniform sampler2D uNormal2;
uniform sampler2D uNormal3;

out vec4 fragColor;

const float DIR_EPSILON = 1.0e-6;
const float COLOR_BEAT = 0.45;
const float NORMAL_BEAT = 0.62;
const float LIGHT_RADIUS = 2.4;
const float LIGHT_RANGE = 8.0;

float hash11(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float tileCount(float beat) {
  float h = hash11(beat);
  if (h < 0.25) return 1.0;
  if (h < 0.50) return 2.0;
  if (h < 0.75) return 4.0;
  return 8.0;
}

vec3 sampleColor(int id, vec2 uv, vec2 dx, vec2 dy) {
  vec3 c0 = textureGrad(uColor0, uv, dx, dy).rgb;
  vec3 c1 = textureGrad(uColor1, uv, dx, dy).rgb;
  vec3 c2 = textureGrad(uColor2, uv, dx, dy).rgb;
  vec3 c3 = textureGrad(uColor3, uv, dx, dy).rgb;
  if (id == 1) return c1;
  if (id == 2) return c2;
  if (id == 3) return c3;
  return c0;
}

vec3 sampleNormal(int id, vec2 uv, vec2 dx, vec2 dy) {
  vec3 n1 = textureGrad(uNormal1, uv, dx, dy).rgb;
  vec3 n2 = textureGrad(uNormal2, uv, dx, dy).rgb;
  vec3 n3 = textureGrad(uNormal3, uv, dx, dy).rgb;
  if (id == 2) return n2;
  if (id == 3) return n3;
  return n1;
}

vec3 paletteColor(int index) {
  if (index == 0) return vec3(1.0, 0.35, 0.22);
  if (index == 1) return vec3(0.28, 0.72, 1.0);
  if (index == 2) return vec3(1.0, 0.88, 0.30);
  return vec3(0.72, 0.32, 1.0);
}

vec3 perturb(vec3 Ng, vec3 nTS) {
  vec3 T = vWorldTangent.xyz - Ng * dot(Ng, vWorldTangent.xyz);
  float tLen = length(T);
  if (!(tLen > DIR_EPSILON)) return Ng;
  T /= tLen;
  float hand = vWorldTangent.w < 0.0 ? -1.0 : 1.0;
  vec3 B = hand * normalize(cross(Ng, T));
  vec3 mapped = mat3(T, B, Ng) * normalize(nTS);
  float mappedLen = length(mapped);
  if (!(mappedLen > DIR_EPSILON)) return Ng;
  return mapped / mappedLen;
}

vec3 phongPoint(vec3 base, vec3 N, vec3 V, vec3 L, vec3 rgb, float attenuation) {
  float ndotl = max(dot(N, L), 0.0);
  if (ndotl <= 0.0) return vec3(0.0);
  vec3 R = reflect(-L, N);
  float spec = pow(max(dot(R, V), 0.0), 48.0);
  return rgb * attenuation * (base * ndotl + vec3(0.45 * spec));
}

void main() {
  float colorBeat = floor(uTime / COLOR_BEAT);
  float normalBeat = floor(uTime / NORMAL_BEAT);
  float colorTiles = tileCount(colorBeat + 3.0);
  float normalTiles = tileCount(normalBeat + 11.0);

  vec2 colorUv = vTexCoord * colorTiles;
  vec2 colorDx = dFdx(colorUv);
  vec2 colorDy = dFdy(colorUv);
  vec2 colorCell = floor(colorUv);
  float colorPick = hash21(colorCell + vec2(hash11(colorBeat), hash11(colorBeat + 4.0)));
  int colorId = int(min(floor(colorPick * 4.0), 3.0));
  vec3 base = uHasTexture
    ? sampleColor(colorId, colorUv, colorDx, colorDy)
    : vec3(1.0, 0.0, 1.0);

  vec2 normalUv = vTexCoord * normalTiles;
  vec2 normalDx = dFdx(normalUv);
  vec2 normalDy = dFdy(normalUv);
  vec2 normalCell = floor(normalUv);
  float normalPick = hash21(normalCell + vec2(hash11(normalBeat + 2.0), hash11(normalBeat + 8.0)));

  float nLen = length(vWorldNormal);
  vec3 Ng = nLen > DIR_EPSILON ? vWorldNormal / nLen : vec3(0.0, 1.0, 0.0);
  vec3 N = Ng;
  if (normalPick >= 0.28) {
    int normalId = 1 + int(min(floor((normalPick - 0.28) / 0.72 * 3.0), 2.0));
    vec3 nTS = sampleNormal(normalId, normalUv, normalDx, normalDy) * 2.0 - 1.0;
    nTS.y *= uNormalYSign;
    N = perturb(Ng, nTS);
  }

  vec3 toEye = uCameraPosition - vWorldPosition;
  float eyeLen = length(toEye);
  vec3 V = eyeLen > DIR_EPSILON ? toEye / eyeLen : vec3(0.0, 0.0, 1.0);

  // Two point lights share one orbit and stay 180 degrees apart.
  // Their colors jump with the strobe and are always different palette entries.
  int colorA = int(min(floor(hash11(colorBeat + 19.0) * 4.0), 3.0));
  int colorB = (colorA + 1) % 4;
  vec3 orbit = vec3(cos(uTime), 0.65, sin(uTime)) * LIGHT_RADIUS;
  vec3 lights[2];
  vec3 colors[2];
  lights[0] = orbit;
  lights[1] = vec3(-orbit.x, orbit.y, -orbit.z);
  colors[0] = paletteColor(colorA);
  colors[1] = paletteColor(colorB);

  vec3 color = base * vec3(0.06);
  for (int i = 0; i < 2; i++) {
    vec3 toLight = lights[i] - vWorldPosition;
    float distanceToLight = length(toLight);
    if (distanceToLight > DIR_EPSILON) {
      vec3 L = toLight / distanceToLight;
      float attenuation = 1.0 - smoothstep(0.0, LIGHT_RANGE, distanceToLight);
      color += phongPoint(base, N, V, L, colors[i], attenuation);
    }
  }

  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
