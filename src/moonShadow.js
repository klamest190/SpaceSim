import * as THREE from 'three';

// Shadows on the Moon's ground (moonSurface.js) from what stands on it: the ship, its legs, the boulders and the
// astronaut. The ground's own shadows (hills, crater walls) are traced on the height field; these come from a
// depth picture taken from the Sun, taken fresh every frame while landed. Everything that should cast one is put
// in SHADOW_LAYER; everything that should receive one samples the picture: the ground in its own shader, the
// astronaut and the boulders through patchMoonShadow().
//
// The uniforms are shared: moonSurface fills them, the materials only read them. Off (uShOn 0), nothing changes.

export const SHADOW_LAYER = 7;

export const MOON_SHADOW = {
  uShMap: { value: null },
  uShFromView: { value: new THREE.Matrix4() },   // view space of the camera drawing -> the Sun's depth picture
  uShOn: { value: 0 },
  uShTexel: { value: 1 / 2048 },
  uShBias: { value: 0.0001 },
};

export const SHADOW_GLSL = `
uniform sampler2D uShMap;
uniform mat4 uShFromView;
uniform float uShOn;
uniform float uShTexel;
uniform float uShBias;
// 1 in the Sun, 0 in the shadow of something standing on the ground; the edge a few centimetres soft
float moonShadow(vec3 viewPos) {
  if (uShOn < 0.5) return 1.0;
  vec4 c = uShFromView * vec4(viewPos, 1.0);
  vec3 s = c.xyz / c.w;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0 || s.z > 1.0) return 1.0;
  float sum = 0.0;
  for (int i = -2; i <= 2; i++) {
    for (int j = -2; j <= 2; j++) {
      vec2 o = vec2(float(i), float(j)) * uShTexel * 0.9;
      sum += step(s.z - uShBias, textureLod(uShMap, s.xy + o, 0.0).r);
    }
  }
  return sum / 25.0;
}`;

// A three material that should go dark in those shadows (and in the ground's own: ground is a uniform 0..1 that
// the caller keeps up to date, e.g. the traced shade where the astronaut stands). Only the Sun (the first
// directional light of the scene) is touched; earthshine and the sky light stay.
export function patchMoonShadow(mat, ground) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, renderer) => {
    if (prev) prev(sh, renderer);
    Object.assign(sh.uniforms, MOON_SHADOW, { uShGround: ground });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vShView;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vShView = mvPosition.xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vShView;\nuniform float uShGround;\n${SHADOW_GLSL}`)
      .replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        'getDirectionalLightInfo( directionalLight, directLight );\n\t\tif ( UNROLLED_LOOP_INDEX == 0 ) directLight.color *= moonShadow( vShView ) * uShGround;',
      );
  };
  mat.customProgramCacheKey = () => 'moonshadow';
  return mat;
}
