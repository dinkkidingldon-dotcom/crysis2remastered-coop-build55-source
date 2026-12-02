// Uniforms and shader hooks shared by the renderer and the asset loader.
import * as THREE from 'three';

// uniforms shared by every material that takes part in fog of war
export const U = {
  uFow: { value: null }, uMapSize: { value: new THREE.Vector2(64, 64) }, uTime: { value: 0 },
  uWeb: { value: null }, uVein: { value: null }, uDetail: { value: null }, uDecal: { value: null },
  // photographic ground layers (see terrain.js): texture arrays, splat weights and tiling
  uGCol: { value: null }, uGNrm: { value: null }, uSplat: { value: null },
  uSplatRect: { value: new THREE.Vector4(0, 0, 1, 1) }, uGScale: { value: 0.22 },
  // green zones (R field mask, G virit left) per map tile; road paint over the splat area
  uField: { value: null }, uMark: { value: null },
};

export function withFow(mat, key = 'fow', extraFrag = null, extraVert = null) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uMapSize;\nvarying vec2 vFowUv;\nvarying vec2 vWorldXZ;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 fowWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fowWp = instanceMatrix * fowWp;
        #endif
        fowWp = modelMatrix * fowWp;
        vWorldXZ = fowWp.xz;
        vFowUv = fowWp.xz / uMapSize;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uFow; uniform vec2 uMapSize; uniform float uTime;
        uniform sampler2D uWeb; uniform sampler2D uVein; uniform sampler2D uDetail; uniform sampler2D uDecal;
        uniform sampler2D uField; uniform sampler2D uMark;
        varying vec2 vFowUv; varying vec2 vWorldXZ;
        float fowAt(vec2 uv) {
          vec2 e = min(uv, 1.0 - uv);
          float inside = smoothstep(-0.004, 0.004, min(e.x, e.y));
          return mix(0.5, texture2D(uFow, clamp(uv, 0.0, 1.0)).r, inside);
        }`)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= fowAt(vFowUv);');
    if (extraVert) sh.vertexShader = extraVert(sh.vertexShader);
    if (extraFrag) sh.fragmentShader = extraFrag(sh.fragmentShader);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

