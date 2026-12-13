/**
 * Minimal zero-dependency glTF 2.0 geometry parser for the inline preview:
 * binary `.glb`, or `.gltf` with embedded base64 buffers. It never follows an
 * external URI. Triangle positions are normalised around the origin.
 */
export interface ParsedGlbMesh {
  /** Flat triangle vertex positions (x, y, z). */
  positions: Float32Array;
  /** Flat per-vertex normals. */
  normals: Float32Array;
  triangleCount: number;
  vertexCount: number;
}

/** Upper bound on elements read, so a hostile file cannot exhaust memory. */
export const GLB_MAX_ELEMENTS = 3_000_000;

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
}
interface BufferView {
  buffer?: number;
  byteOffset?: number;
  byteStride?: number;
}
interface Document {
  buffers?: Array<{ uri?: string }>;
  accessors?: Accessor[];
  bufferViews?: BufferView[];
  meshes?: Array<{
    primitives?: Array<{
      attributes?: Record<string, number>;
      indices?: number;
      mode?: number;
    }>;
  }>;
}

export function parseGltfOrGlbBuffer(buffer: ArrayBuffer): ParsedGlbMesh {
  if (
    buffer.byteLength >= 4 &&
    new DataView(buffer).getUint32(0, true) === GLB_MAGIC
  )
    return parseGlbBuffer(buffer);
  const text = new TextDecoder().decode(new Uint8Array(buffer)).trim();
  if (!text.startsWith('{')) throw new Error('Unsupported 3D model format.');
  const document = JSON.parse(text) as Document;
  if (!document.buffers?.length) throw new Error('The model has no buffers.');
  const buffers = document.buffers.map((entry) => {
    const marker = ';base64,';
    const at = entry.uri?.indexOf(marker) ?? -1;
    if (!entry.uri?.startsWith('data:') || at === -1)
      throw new Error('Only self-contained models can be previewed.');
    const binary = atob(entry.uri.slice(at + marker.length));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++)
      bytes[index] = binary.charCodeAt(index);
    return new DataView(bytes.buffer);
  });
  return buildMesh(document, buffers);
}

export function parseGlbBuffer(buffer: ArrayBuffer): ParsedGlbMesh {
  if (buffer.byteLength < 20) throw new Error('The model is truncated.');
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2)
    throw new Error('Unsupported 3D model format.');
  const total = view.getUint32(8, true);
  if (total > buffer.byteLength) throw new Error('The model is truncated.');
  let offset = 12;
  let document: Document | null = null;
  let binary: DataView | null = null;
  while (offset + 8 <= total) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + length > buffer.byteLength)
      throw new Error('The model is truncated.');
    if (type === CHUNK_JSON)
      document = JSON.parse(
        new TextDecoder().decode(new Uint8Array(buffer, start, length)),
      ) as Document;
    else if (type === CHUNK_BIN) binary = new DataView(buffer, start, length);
    offset = start + length;
  }
  if (!document || !binary) throw new Error('The model has no geometry.');
  return buildMesh(document, [binary]);
}

/** Read an accessor as flat numbers, checking its size first. */
function read(
  document: Document,
  buffers: DataView[],
  index: number,
  components: 1 | 3,
): number[] {
  const accessor = document.accessors?.[index];
  const bufferView = document.bufferViews?.[accessor?.bufferView ?? -1];
  const data = buffers[bufferView?.buffer ?? 0];
  if (!accessor || !bufferView || !data)
    throw new Error('The model has an invalid accessor.');
  const isVector = components === 3;
  if (accessor.type !== (isVector ? 'VEC3' : 'SCALAR'))
    throw new Error('The model has an invalid accessor.');
  if (isVector && accessor.componentType !== 5126)
    throw new Error('The model has unsupported positions.');
  const size = isVector
    ? 4
    : accessor.componentType === 5125
      ? 4
      : accessor.componentType === 5123
        ? 2
        : 1;
  const count = accessor.count;
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count * components > GLB_MAX_ELEMENTS
  )
    throw new Error('The model is too large to preview.');
  const start = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = bufferView.byteStride ?? size * components;
  const out = new Array<number>(count * components);
  for (let item = 0; item < count; item++) {
    for (let part = 0; part < components; part++) {
      const at = start + item * stride + part * size;
      out[item * components + part] = isVector
        ? data.getFloat32(at, true)
        : size === 4
          ? data.getUint32(at, true)
          : size === 2
            ? data.getUint16(at, true)
            : data.getUint8(at);
    }
  }
  return out;
}

function buildMesh(document: Document, buffers: DataView[]): ParsedGlbMesh {
  const raw: number[] = [];
  const push = (vertices: number[], index: number) => {
    const base = index * 3;
    if (base + 2 >= vertices.length)
      throw new Error('The model has an invalid index.');
    if (raw.length >= GLB_MAX_ELEMENTS)
      throw new Error('The model is too large to preview.');
    raw.push(vertices[base], vertices[base + 1], vertices[base + 2]);
  };
  for (const mesh of document.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const position = primitive.attributes?.POSITION;
      if ((primitive.mode ?? 4) !== 4 || position === undefined) continue;
      const vertices = read(document, buffers, position, 3);
      const indices =
        primitive.indices === undefined
          ? null
          : read(document, buffers, primitive.indices, 1);
      const count = indices ? indices.length : vertices.length / 3;
      for (let at = 0; at + 2 < count; at += 3)
        for (let corner = 0; corner < 3; corner++)
          push(vertices, indices ? indices[at + corner] : at + corner);
    }
  }
  if (raw.length < 9) throw new Error('The model has no triangles.');

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < raw.length; at++) {
    const axis = at % 3;
    if (raw[at] < min[axis]) min[axis] = raw[at];
    if (raw[at] > max[axis]) max[axis] = raw[at];
  }
  const extent = Math.max(
    max[0] - min[0],
    max[1] - min[1],
    max[2] - min[2],
    1e-6,
  );
  const scale = 1.6 / extent;
  const positions = new Float32Array(raw.length);
  for (let at = 0; at < raw.length; at++) {
    const axis = at % 3;
    positions[at] = (raw[at] - (min[axis] + max[axis]) / 2) * scale;
  }
  const normals = new Float32Array(raw.length);
  for (let at = 0; at < positions.length; at += 9) {
    const p = positions;
    const ux = p[at + 3] - p[at];
    const uy = p[at + 4] - p[at + 1];
    const uz = p[at + 5] - p[at + 2];
    const vx = p[at + 6] - p[at];
    const vy = p[at + 7] - p[at + 1];
    const vz = p[at + 8] - p[at + 2];
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(...normal) || 1;
    for (let part = 0; part < 9; part++)
      normals[at + part] = normal[part % 3] / length;
  }
  return {
    positions,
    normals,
    vertexCount: positions.length / 3,
    triangleCount: positions.length / 9,
  };
}
