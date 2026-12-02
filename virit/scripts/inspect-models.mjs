// Prints size, node tree, materials and animations of optimized models: node scripts/inspect-models.mjs [key...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(ROOT, 'public/models');
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const keys = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(dir).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4));
const deep = process.argv.includes('--deep');
for (const key of keys) {
  if (key.startsWith('--')) continue;
  const doc = await io.read(path.join(dir, key + '.glb'));
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const b = getBounds(scene);
  const sz = b.max.map((v, i) => +(v - b.min[i]).toFixed(2));
  let tris = 0;
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
  console.log(`\n## ${key}: size ${sz.join(' x ')}  min ${b.min.map((v) => +v.toFixed(2)).join(',')}  tris ${Math.round(tris)}  meshes ${root.listMeshes().length}  mats ${root.listMaterials().length}  skins ${root.listSkins().length}  ${(fs.statSync(path.join(dir, key + '.glb')).size / 1e6).toFixed(2)}MB`);
  console.log('  anims: ' + root.listAnimations().map((a) => { let d = 0; for (const s of a.listSamplers()) d = Math.max(d, s.getInput().getMax([])[0]); return `${a.getName()}(${d.toFixed(2)}s)`; }).join(', '));
  console.log('  mats: ' + root.listMaterials().map((m) => m.getName()).join(', '));
  const walk = (n, depth) => {
    if (depth > (deep ? 12 : 4)) return;
    const t = n.getTranslation().map((v) => +v.toFixed(2));
    console.log('  ' + '  '.repeat(depth) + `${n.getName() || '(node)'}${n.getMesh() ? ' [mesh]' : ''}${n.getSkin() ? ' [skin]' : ''} t=${t}`);
    for (const c of n.listChildren()) walk(c, depth + 1);
  };
  if (!keys.includes('--brief')) for (const n of scene.listChildren()) walk(n, 0);
}
