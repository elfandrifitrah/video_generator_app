export interface ParsedGlbMesh {
  readonly valid: boolean;
  /** Interleaved XYZ float32 vertex positions (length = vertexCount * 3). */
  readonly positions: Float32Array;
  /** Triangle vertex indices (length = triangleCount * 3). */
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly error: string | null;
}

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942; // 'BIN\0'

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType?: number;
  count?: number;
  type?: string;
}

interface GltfBufferView {
  byteOffset?: number;
  byteLength?: number;
  byteStride?: number;
}

interface GltfJson {
  meshes?: Array<{
    primitives?: Array<{
      attributes?: { POSITION?: number };
      indices?: number;
    }>;
  }>;
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
}

function invalidResult(error: string): ParsedGlbMesh {
  return {
    valid: false,
    positions: new Float32Array(0),
    indices: new Uint32Array(0),
    vertexCount: 0,
    triangleCount: 0,
    error,
  };
}

/**
 * Pure-TS, zero-dependency glTF 2.0 binary (`.glb`) mesh parser.
 * Extracts `POSITION` (`VEC3` float32) vertices and triangle indices from the
 * first mesh primitive. Never throws uncaught exceptions on malformed buffers.
 */
export function parseGlbMesh(bytes: Uint8Array): ParsedGlbMesh {
  try {
    if (bytes.byteLength < 20) {
      return invalidResult('Buffer too small to be a valid GLB file.');
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(0, true);
    const version = view.getUint32(4, true);
    const totalLength = view.getUint32(8, true);

    if (magic !== GLB_MAGIC) {
      return invalidResult('Invalid GLB magic header.');
    }
    if (version !== 2) {
      return invalidResult(`Unsupported glTF version ${version}.`);
    }
    if (totalLength > bytes.byteLength) {
      return invalidResult('Truncated GLB buffer.');
    }

    let offset = 12;
    let jsonChunk: Uint8Array | null = null;
    let binChunk: Uint8Array | null = null;

    while (offset + 8 <= totalLength) {
      const chunkLength = view.getUint32(offset, true);
      const chunkType = view.getUint32(offset + 4, true);
      const dataStart = offset + 8;
      const dataEnd = dataStart + chunkLength;

      if (dataEnd > totalLength) {
        return invalidResult('Truncated GLB chunk.');
      }

      if (chunkType === CHUNK_JSON && !jsonChunk) {
        jsonChunk = bytes.subarray(dataStart, dataEnd);
      } else if (chunkType === CHUNK_BIN && !binChunk) {
        binChunk = bytes.subarray(dataStart, dataEnd);
      }

      offset = dataEnd;
    }

    if (!jsonChunk || !binChunk) {
      return invalidResult('Missing JSON or BIN chunk in GLB.');
    }

    const gltf = JSON.parse(new TextDecoder().decode(jsonChunk)) as GltfJson;
    const primitive = gltf.meshes?.[0]?.primitives?.[0];
    const posAccessorIdx = primitive?.attributes?.POSITION;
    if (posAccessorIdx === undefined) {
      return invalidResult('GLB mesh has no POSITION attribute.');
    }

    const posAccessor = gltf.accessors?.[posAccessorIdx];
    if (
      !posAccessor ||
      posAccessor.componentType !== 5126 || // FLOAT
      posAccessor.type !== 'VEC3' ||
      posAccessor.bufferView === undefined ||
      !posAccessor.count
    ) {
      return invalidResult('Unsupported POSITION accessor format.');
    }

    const posView = gltf.bufferViews?.[posAccessor.bufferView];
    if (!posView) {
      return invalidResult('Missing POSITION bufferView.');
    }

    const binDataView = new DataView(binChunk.buffer, binChunk.byteOffset, binChunk.byteLength);
    const posOffset = (posView.byteOffset ?? 0) + (posAccessor.byteOffset ?? 0);
    const stride = posView.byteStride ?? 12;
    const vertexCount = posAccessor.count;

    if (posOffset + (vertexCount - 1) * stride + 12 > binChunk.byteLength) {
      return invalidResult('POSITION accessor exceeds BIN chunk length.');
    }

    const positions = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i += 1) {
      const base = posOffset + i * stride;
      positions[i * 3] = binDataView.getFloat32(base, true);
      positions[i * 3 + 1] = binDataView.getFloat32(base + 4, true);
      positions[i * 3 + 2] = binDataView.getFloat32(base + 8, true);
    }

    let indices: Uint32Array;
    if (primitive?.indices !== undefined) {
      const idxAccessor = gltf.accessors?.[primitive.indices];
      const idxView =
        idxAccessor?.bufferView !== undefined
          ? gltf.bufferViews?.[idxAccessor.bufferView]
          : undefined;
      if (!idxAccessor || !idxView || !idxAccessor.count) {
        return invalidResult('Invalid indices accessor.');
      }

      const idxOffset = (idxView.byteOffset ?? 0) + (idxAccessor.byteOffset ?? 0);
      const count = idxAccessor.count;
      const compType = idxAccessor.componentType;
      const bytesPerIdx = compType === 5121 ? 1 : compType === 5123 ? 2 : compType === 5125 ? 4 : 0;

      if (bytesPerIdx === 0 || idxOffset + count * bytesPerIdx > binChunk.byteLength) {
        return invalidResult('Unsupported or out-of-bounds index buffer.');
      }

      indices = new Uint32Array(count);
      for (let i = 0; i < count; i += 1) {
        const base = idxOffset + i * bytesPerIdx;
        indices[i] =
          compType === 5121
            ? binDataView.getUint8(base)
            : compType === 5123
              ? binDataView.getUint16(base, true)
              : binDataView.getUint32(base, true);
      }
    } else {
      indices = new Uint32Array(vertexCount);
      for (let i = 0; i < vertexCount; i += 1) {
        indices[i] = i;
      }
    }

    return {
      valid: true,
      positions,
      indices,
      vertexCount,
      triangleCount: Math.floor(indices.length / 3),
      error: null,
    };
  } catch (err) {
    return invalidResult(err instanceof Error ? err.message : 'Failed to parse GLB.');
  }
}
