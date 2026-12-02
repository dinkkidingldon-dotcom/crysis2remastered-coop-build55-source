// GPU-compressed textures (KTX2 / Basis UASTC) for the asset pipeline.
// UASTC transcodes on the device to ASTC, ETC2 or BC7, so a texture stays compressed
// in video memory: a 2K texture takes about as much memory as an uncompressed 1K one.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { encodeToKTX2 } from 'ktx2-encoder';
import { ktx2 } from 'ktx2-encoder/gltf-transform';
import sharp from 'sharp';

const imageDecoder = async (buffer) => {
  const { data, info } = await sharp(Buffer.from(buffer)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};

const BASE = { isUASTC: true, uastcLDRQualityLevel: 2, needSupercompression: true, generateMipmap: true, enableDebug: false, imageDecoder };
export const COLOR = { ...BASE, isPerceptual: true, isSetKTX2SRGBTransferFunc: true };
export const DATA = { ...BASE, isPerceptual: false, isSetKTX2SRGBTransferFunc: false };
export const NORMAL = { ...DATA, isNormalMap: true };

// silence the encoder's progress output
async function quiet(fn) {
  const log = console.log;
  console.log = () => {};
  try { return await fn(); } finally { console.log = log; }
}

export async function imageToKtx2(buffer, opts) {
  return quiet(() => encodeToKTX2(new Uint8Array(buffer), opts));
}

// every texture of a glTF file: normal maps, colour maps, then the rest (metal/rough, occlusion)
export async function gltfToKtx2(src, dst) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(src);
  await quiet(async () => {
    await doc.transform(ktx2({ ...NORMAL, slots: /normalTexture/ }));
    await doc.transform(ktx2({ ...COLOR, slots: /baseColorTexture|emissiveTexture|diffuseTexture/ }));
    await doc.transform(ktx2({ ...DATA }));
  });
  await io.write(dst, doc);
}
