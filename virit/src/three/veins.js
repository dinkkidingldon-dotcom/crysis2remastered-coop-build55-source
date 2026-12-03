// Virit in the green zones, in relief: glowing veins that stand out of the ground like roots and
// clusters of crystal shards on their knots. Both sink back into the ground as a field is mined
// out (the vertex shaders read the field texture: R zone mask, G virit left) and grow back with
// it. The veins pulse like the painted ones in the ground shader.
import * as THREE from 'three';
import { mulberry32 } from '../rng.js';
import { withFow } from './shared.js';

const STEP = 0.2;                          // vein segment length, tiles
const PROFILE = [-1, -0.62, 0, 0.62, 1];   // cross-section across the vein
const LIFT = [-0.25, 0.72, 1, 0.72, -0.25];

// virit left at a world point, from the field texture (0 mined out .. 1 full)
const FIELD_AMT = `
  float viritAmt(vec2 xz) {
    vec4 fld = texture2D(uField, xz / uMapSize);
    return clamp(fld.g / max(fld.r, 0.02), 0.0, 1.0) * step(0.02, fld.r);
  }`;

// a hexagonal crystal: a prism with a pointed top, one unit tall, faceted
function shardGeometry() {
  const g = new THREE.CylinderGeometry(0.62, 1, 0.72, 6, 1, false);
  g.translate(0, 0.36, 0);
  const tip = new THREE.ConeGeometry(0.62, 0.28, 6, 1, true);
  tip.translate(0, 0.72 + 0.14, 0);
  const merged = new THREE.BufferGeometry();
  const a = g.toNonIndexed(), b = tip.toNonIndexed();
  const pos = new Float32Array(a.attributes.position.array.length + b.attributes.position.array.length);
  pos.set(a.attributes.position.array, 0);
  pos.set(b.attributes.position.array, a.attributes.position.array.length);
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.computeVertexNormals();
  g.dispose(); tip.dispose(); a.dispose(); b.dispose();
  return merged;
}

export function buildVirit(world, terrain, quality = 'high') {
  const map = world.map, n = map.w;
  const rand = mulberry32((map.seed || 1) ^ 0xc0ffee);
  const inField = (X, Z) => {
    const x = Math.floor(X), z = Math.floor(Z);
    return map.inside(x, z) && map.fieldId[z * n + x] >= 0;
  };
  // veins keep a little inside the zone
  const deep = (X, Z) => inField(X, Z) && inField(X + 0.4, Z) && inField(X - 0.4, Z) && inField(X, Z + 0.4) && inField(X, Z - 0.4);
  const veins = [], knots = [];
  const grow = (X, Z, a, w, len, depth) => {
    const pts = [[X, Z]];
    for (let i = 0; i < len; i++) {
      let ok = false;
      for (let tr = 0; tr < 7 && !ok; tr++) {
        const na = a + (rand() - 0.5) * (0.6 + tr * 0.9);
        const nx = X + Math.cos(na) * STEP, nz = Z + Math.sin(na) * STEP;
        if (deep(nx, nz)) { X = nx; Z = nz; a = na; ok = true; }
      }
      if (!ok) break;
      pts.push([X, Z]);
      if (depth < 2 && i > 2 && rand() < 0.07) {
        knots.push([X, Z]);
        grow(X, Z, a + (rand() < 0.5 ? 1 : -1) * (0.6 + rand() * 0.7), w * 0.65, Math.floor(len * 0.55), depth + 1);
      }
    }
    if (pts.length >= 4) { veins.push({ pts, w }); knots.push(pts[pts.length - 1]); }
  };
  const dense = quality === 'low' ? 0.5 : 1;
  for (const f of world.fields) {
    if (!f.tiles.length) continue;
    const count = Math.max(2, Math.round((f.tiles.length / 5) * dense));
    for (let k = 0; k < count; k++) {
      const t = f.tiles[Math.floor(rand() * f.tiles.length)];
      const X = (t % n) + 0.2 + rand() * 0.6, Z = Math.floor(t / n) + 0.2 + rand() * 0.6;
      if (!deep(X, Z)) continue;
      knots.push([X, Z]);
      grow(X, Z, rand() * Math.PI * 2, 0.07 + rand() * 0.06, 14 + Math.floor(rand() * 20), 0);
    }
  }

  // ---- vein ridges ----
  const pos = [], aux = [], idx = [];
  for (const { pts, w } of veins) {
    const N = pts.length, base = pos.length / 3;
    let dist = rand() * 10;
    for (let i = 0; i < N; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(N - 1, i + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      if (i) dist += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      // thick in the middle, tapering to points; a little swelling along the way
      const t = i / (N - 1);
      const taper = Math.pow(Math.sin(Math.PI * Math.min(1, 0.08 + t * 0.92)), 0.55) * (0.85 + 0.3 * Math.sin(dist * 5.3 + w * 40));
      const hw = w * taper, hh = w * 0.95 * taper;
      for (let j = 0; j < PROFILE.length; j++) {
        const x = p[0] - tz * PROFILE[j] * hw, z = p[1] + tx * PROFILE[j] * hw;
        const lift = LIFT[j] * hh;
        pos.push(x, terrain.heightAt(x, z) + lift - 0.012, z);
        aux.push(dist, Math.max(0, lift), 1 - Math.abs(PROFILE[j]));
      }
    }
    const S = PROFILE.length;
    for (let i = 0; i < N - 1; i++) for (let j = 0; j < S - 1; j++) {
      const a = base + i * S + j, b = a + S;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const group = new THREE.Group();
  const disposables = [];
  if (pos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aVein', new THREE.Float32BufferAttribute(aux, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = withFow(new THREE.MeshStandardMaterial({ color: '#3b0c4c', roughness: 0.24, metalness: 0.05, envMapIntensity: 1.3 }), 'viritVein', (fs) => fs
      .replace('#include <common>', '#include <common>\nvarying vec3 vVein; varying float vAmt;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float pulse = 0.5 + 0.5 * sin(uTime * 2.3 - vVein.x * 2.1);
          float top = pow(vVein.z, 1.6);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.13, 0.1), 1.0 - vAmt);
          totalEmissiveRadiance += vec3(0.62, 0.17, 1.0) * (0.15 + 0.85 * top) * (0.35 + 0.65 * pulse) * vAmt * 0.9;
        }`), (vs) => vs
      // after the fog-of-war declarations (uMapSize)
      .replace('varying vec2 vWorldXZ;', `varying vec2 vWorldXZ;\nuniform sampler2D uField; uniform float uTime;\nattribute vec3 aVein;\nvarying vec3 vVein; varying float vAmt;\n${FIELD_AMT}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        float vk = smoothstep(0.0, 0.5, viritAmt(position.xz));
        objectNormal = normalize(vec3(objectNormal.x * vk, objectNormal.y, objectNormal.z * vk));`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // a mined-out vein shrinks into the ground; a full one breathes a little
        transformed.y -= aVein.y * (1.0 - vk) + (1.0 - vk) * 0.03;
        transformed.y += aVein.y * vk * 0.12 * sin(uTime * 1.6 + aVein.x * 1.3);
        vVein = aVein; vAmt = vk;`));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo, mat);
  }

  // ---- crystal clusters on the knots ----
  const shards = [];
  const e = new THREE.Euler(), q = new THREE.Quaternion(), m = new THREE.Matrix4(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  for (const [X, Z] of knots) {
    if (rand() > 0.55) continue;
    const k = 2 + Math.floor(rand() * 4), big = 0.7 + rand() * 0.6;
    for (let i = 0; i < k; i++) {
      const a = rand() * Math.PI * 2, r = i ? 0.04 + rand() * 0.1 : 0;
      const x = X + Math.cos(a) * r, z = Z + Math.sin(a) * r;
      if (!deep(x, z)) continue;
      // shards lean outwards from the middle of the cluster
      const lean = i ? 0.25 + rand() * 0.45 : rand() * 0.2;
      e.set(Math.sin(a) * lean, rand() * Math.PI, -Math.cos(a) * lean, 'YXZ');
      q.setFromEuler(e);
      const hgt = (i ? 0.14 + rand() * 0.2 : 0.3 + rand() * 0.18) * big, rad = hgt * (0.14 + rand() * 0.06);
      m.compose(v.set(x, terrain.heightAt(x, z) - 0.03, z), q, sc.set(rad, hgt, rad));
      shards.push(m.clone());
    }
  }
  if (shards.length) {
    const geo = shardGeometry();
    const mat = withFow(new THREE.MeshStandardMaterial({ color: '#7a32b8', roughness: 0.12, metalness: 0.1, envMapIntensity: 1.6 }), 'viritShard', (fs) => fs
      .replace('#include <common>', '#include <common>\nvarying float vUp; varying float vAmt; varying float vSeed;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(0.66, 0.24, 1.0) * (0.3 + 0.7 * vUp) * (0.55 + 0.45 * sin(uTime * 1.9 + vSeed)) * vAmt * 1.1;`), (vs) => vs
      .replace('varying vec2 vWorldXZ;', `varying vec2 vWorldXZ;\nuniform sampler2D uField;\nvarying float vUp; varying float vAmt; varying float vSeed;\n${FIELD_AMT}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec2 sxz = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        float sa = viritAmt(sxz);
        // shards shrink back into the ground as the field is mined; gone when it is empty
        transformed *= smoothstep(0.02, 0.45, sa);
        vUp = position.y; vAmt = sa; vSeed = sxz.x * 3.1 + sxz.y * 1.7;`));
    const mesh = new THREE.InstancedMesh(geo, mat, shards.length);
    shards.forEach((mm, i) => mesh.setMatrixAt(i, mm));
    mesh.castShadow = quality !== 'low';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo, mat);
  }
  return { group, dispose: () => disposables.forEach((d) => d.dispose()) };
}
