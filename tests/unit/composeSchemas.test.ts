import { describe, expect, it } from 'vitest';
import {
  ComposeSceneSchema,
  ComposeTimelineSchema,
  createDefaultComposeTimeline,
} from '../../src/schemas/compose.js';
import { parseGlbMesh } from '../../src/compose/gltfMiniParser.js';

/** Builds a minimal valid glTF 2.0 binary (.glb) containing a single triangle. */
function buildMinimalTriangleGlb(): Uint8Array {
  // 3 vertices * 3 float32 = 36 bytes, + 3 uint16 indices = 6 bytes -> padded to 44 bytes
  const binBuf = new ArrayBuffer(44);
  const binView = new DataView(binBuf);
  const verts = [0, 1, 0, -1, -1, 0, 1, -1, 0];
  verts.forEach((v, i) => binView.setFloat32(i * 4, v, true));
  binView.setUint16(36, 0, true);
  binView.setUint16(38, 1, true);
  binView.setUint16(40, 2, true);
  const binBytes = new Uint8Array(binBuf);

  const jsonObj = {
    asset: { version: '2.0' },
    meshes: [
      {
        primitives: [{ attributes: { POSITION: 0 }, indices: 1 }],
      },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 },
    ],
  };

  let jsonStr = JSON.stringify(jsonObj);
  while (jsonStr.length % 4 !== 0) {
    jsonStr += ' ';
  }
  const jsonBytes = new TextEncoder().encode(jsonStr);

  const totalLen = 12 + 8 + jsonBytes.byteLength + 8 + binBytes.byteLength;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);

  // Header
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalLen, true);

  // JSON chunk
  view.setUint32(12, jsonBytes.byteLength, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(jsonBytes, 20);

  // BIN chunk
  const binChunkOffset = 20 + jsonBytes.byteLength;
  view.setUint32(binChunkOffset, binBytes.byteLength, true);
  view.setUint32(binChunkOffset + 4, 0x004e4942, true); // 'BIN\0'
  out.set(binBytes, binChunkOffset + 8);

  return out;
}

describe('M8 Compose Schemas', () => {
  it('creates and validates the default compose timeline', () => {
    const timeline = createDefaultComposeTimeline();
    const parsed = ComposeTimelineSchema.parse(timeline);
    expect(parsed.aspectRatio).toBe('16:9');
    expect(parsed.fps).toBe(30);
    expect(parsed.scenes.length).toBeGreaterThanOrEqual(2);
    expect(parsed.scenes[0]?.characters.length).toBeGreaterThanOrEqual(1);
  });

  it('rejects invalid scene coordinates or empty narration', () => {
    const res = ComposeSceneSchema.safeParse({
      id: 'bad-scene',
      title: 'Bad',
      narration: '',
      durationSeconds: 5,
      cameraMove: 'static',
      backgroundPreset: 'sunny-grove',
      characters: [{ characterId: 'luma-leaf', x: 1.5, y: 0.5, scale: 1, expression: 'happy' }],
    });
    expect(res.success).toBe(false);
  });
});

describe('Pure-TS GLB Mini Parser (gltfMiniParser)', () => {
  it('parses a valid minimal glTF 2.0 binary (.glb) triangle mesh', () => {
    const glb = buildMinimalTriangleGlb();
    const mesh = parseGlbMesh(glb);

    expect(mesh.valid).toBe(true);
    expect(mesh.error).toBeNull();
    expect(mesh.vertexCount).toBe(3);
    expect(mesh.triangleCount).toBe(1);
    expect(Array.from(mesh.positions)).toEqual([0, 1, 0, -1, -1, 0, 1, -1, 0]);
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2]);
  });

  it('never throws on invalid, empty, or truncated buffers', () => {
    expect(parseGlbMesh(new Uint8Array(0)).valid).toBe(false);
    expect(parseGlbMesh(new Uint8Array([1, 2, 3, 4, 5])).valid).toBe(false);

    const valid = buildMinimalTriangleGlb();
    const truncated = valid.subarray(0, 24);
    const res = parseGlbMesh(truncated);
    expect(res.valid).toBe(false);
    expect(res.error).toBeTruthy();
  });
});
