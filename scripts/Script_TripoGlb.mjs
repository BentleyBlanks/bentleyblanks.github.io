import fs from "node:fs/promises";

export const meshoptCompression = "EXT_meshopt_compression";
const invalid = "Tripo 压缩 GLB 的缓冲区不完整";
const align = size => Math.ceil(size / 4) * 4;

function SliceBuffer(binary, view) {
  const { buffer, byteOffset = 0, byteLength } = view;
  if (buffer !== 0 || !Number.isSafeInteger(byteOffset) || byteOffset < 0
      || !Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > binary.length - byteOffset) {
    throw new Error(invalid);
  }
  return binary.subarray(byteOffset, byteOffset + byteLength);
}

export async function DecodeTripoGlb(file, document, jsonLength, byteLimit) {
  const source = await fs.readFile(file);
  const binaryHeader = 20 + jsonLength;
  if (source.length < binaryHeader + 8 || source.toString("ascii", binaryHeader + 4, binaryHeader + 8) !== "BIN\0") {
    throw new Error(invalid);
  }
  const binary = source.subarray(binaryHeader + 8);
  if (!binary.length || source.readUInt32LE(binaryHeader) !== binary.length) throw new Error(invalid);

  // Repack the buffer views in their original order. Accessors and embedded textures keep their view IDs.
  const views = [];
  let binaryLength = 0;
  const lengths = [];
  for (const view of document.bufferViews) {
    const compression = view.extensions?.[meshoptCompression];
    const input = SliceBuffer(binary, compression || view);
    const length = compression ? compression.count * compression.byteStride : input.length;
    if (!Number.isSafeInteger(length) || length < 0 || length !== view.byteLength) throw new Error(invalid);
    if (compression && (!Number.isSafeInteger(compression.count) || compression.count < 1
        || !Number.isSafeInteger(compression.byteStride) || compression.byteStride < 1)) throw new Error(invalid);
    views.push({ ...view, buffer: 0, byteOffset: binaryLength });
    lengths.push({ length, input, compression });
    binaryLength += align(length);
    if (binaryLength > byteLimit) throw new Error("Tripo 解压后的 GLB 超过 256 MiB");
    if (compression) {
      const extensions = { ...view.extensions };
      delete extensions[meshoptCompression];
      if (Object.keys(extensions).length) views.at(-1).extensions = extensions;
      else delete views.at(-1).extensions;
    }
  }

  const output = { ...document, bufferViews: views, buffers: [{ byteLength: binaryLength }] };
  for (const key of ["extensionsUsed", "extensionsRequired"]) {
    if (!output[key]) continue;
    output[key] = output[key].filter(extension => extension !== meshoptCompression);
    if (!output[key].length) delete output[key];
  }
  const json = Buffer.from(JSON.stringify(output));
  const paddedJson = align(json.length);
  const totalLength = 28 + paddedJson + binaryLength;
  if (totalLength > byteLimit) throw new Error("Tripo 解压后的 GLB 超过 256 MiB");

  const { MeshoptDecoder } = await import("./vendor/meshoptimizer/meshopt_decoder.module.mjs");
  await MeshoptDecoder.ready;
  const result = Buffer.alloc(totalLength);
  result.write("glTF", 0);
  result.writeUInt32LE(2, 4);
  result.writeUInt32LE(totalLength, 8);
  result.writeUInt32LE(paddedJson, 12);
  result.write("JSON", 16);
  result.fill(0x20, 20, 20 + paddedJson);
  json.copy(result, 20);
  result.writeUInt32LE(binaryLength, 20 + paddedJson);
  result.write("BIN\0", 24 + paddedJson);

  for (const [index, { length, input, compression }] of lengths.entries()) {
    const offset = 28 + paddedJson + views[index].byteOffset;
    if (compression) {
      MeshoptDecoder.decodeGltfBuffer(result.subarray(offset, offset + length), compression.count, compression.byteStride,
        input, compression.mode, compression.filter || "NONE");
    } else input.copy(result, offset);
  }
  await fs.writeFile(file, result);
}
