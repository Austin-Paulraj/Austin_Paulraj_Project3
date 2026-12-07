#version 300 es
// normal.vert — world position, geometric normal, UV, and tangent for normal.frag.
//
// Locations 0, 1, and 2 match shaders/basic.vert so the existing teapot buffers
// stay valid. Location 3 is new: xyz is the object-space tangent, w is the
// handedness from buildTangents (±1). The integrator enables location 3 only
// on the teapot VAO. Spot is not drawn with this program.
//
// Tangent-space mapping is an extension. The geometric normal still uses
// uNormalMatrix, the same inverse-transpose path as basic.vert (13-01,
// mat3.normalFromMat4). The tangent is a direction, so xyz is multiplied by
// mat3(uModel), not by that inverse transpose. The model is identity, so this
// multiply is a copy and w is passed through unchanged. A later reflection
// would also need to flip w by the sign of the model determinant; that is not
// done here. Do not normalize the tangent or the normal in this shader.
// normal.frag orthogonalizes the interpolated tangent.

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aTexCoord;
layout(location = 3) in vec4 aTangent;

uniform mat4 uModel;         // object space -> world space. Identity for this tester.
uniform mat4 uView;          // world space  -> camera (view) space
uniform mat4 uProjection;    // view space   -> clip space
uniform mat3 uNormalMatrix;  // transforms normals into world space (inverse transpose of uModel)

out vec2 vTexCoord;
out vec3 vWorldNormal;    // geometric normal, not normalized here
out vec3 vWorldPosition;
out vec4 vWorldTangent;   // xyz transformed by mat3(uModel), w handedness unchanged

void main() {
  vec4 worldPosition = uModel * vec4(aPosition, 1.0);

  vTexCoord = aTexCoord;
  vWorldNormal = uNormalMatrix * aNormal;
  vWorldTangent = vec4(mat3(uModel) * aTangent.xyz, aTangent.w);
  vWorldPosition = worldPosition.xyz;

  gl_Position = uProjection * uView * worldPosition;
}
