const MAX_CHUNKS = 1024
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const CRC_POLYNOMIAL = 0xedb88320
const BYTE_BITS = 8
const BYTE_MASK = 0xff
// Use the same checksum for PNG chunks and ZIP entries without revisiting every bit in a kit.
const CRC_TABLE = Uint32Array.from({ length: BYTE_MASK + 1 }, (_, index) => {
  let crc = index
  for (let bit = 0; bit < BYTE_BITS; bit++) crc = crc >>> 1 ^ (crc & 1 ? CRC_POLYNOMIAL : 0)
  return crc >>> 0
})
function tag(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.slice(offset, offset + 4))
}
export function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff
  for (let i = start; i < end; i++) crc = crc >>> BYTE_BITS ^ (CRC_TABLE[(crc ^ (bytes[i] ?? 0)) & BYTE_MASK] ?? 0)
  return (crc ^ 0xffffffff) >>> 0
}
function pngChunkEnd(bytes: Uint8Array, view: DataView, offset: number, count: number): number {
  if (count > MAX_CHUNKS || offset + 12 > bytes.length) throw new Error('Invalid PNG chunks')
  const end = offset + 12 + view.getUint32(offset)
  if (end > bytes.length || crc32(bytes, offset + 4, end - 4) !== view.getUint32(end - 4)) throw new Error('Invalid PNG chunk or checksum')
  return end
}
function pngHeader(view: DataView, offset: number, size: number, kind: string): readonly [number, number] {
  if (kind !== 'IHDR' || size !== 13) throw new Error('Invalid PNG header')
  const width = view.getUint32(offset + 8), height = view.getUint32(offset + 12)
  if (!width || !height) throw new Error('Invalid PNG dimensions')
  return [width, height]
}
export function pngDimensions(bytes: Uint8Array): readonly [number, number] {
  if (bytes.length < 45 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) throw new Error('Invalid PNG signature')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8, count = 0, width = 0, height = 0, hasData = false
  while (offset < bytes.length) {
    const end = pngChunkEnd(bytes, view, offset, ++count)
    const size = view.getUint32(offset)
    const kind = tag(bytes, offset + 4)
    if (count === 1) {
      ;[width, height] = pngHeader(view, offset, size, kind)
    } else if (kind === 'IHDR') throw new Error('Duplicate PNG header')
    if (kind === 'IDAT' && size > 0) hasData = true
    if (kind === 'IEND') {
      if (size !== 0 || !hasData || end !== bytes.length) throw new Error('Invalid PNG ending')
      return [width, height]
    }
    offset = end
  }
  throw new Error('Incomplete PNG image')
}
function webpImageDimensions(bytes: Uint8Array, view: DataView, kind: string, start: number, size: number): readonly [number, number] {
  if (kind === 'VP8L' && size > 5 && bytes[start] === 47 && (view.getUint8(start + 4) & 224) === 0) {
    const bits = view.getUint32(start + 1, true)
    return [(bits & 16383) + 1, (bits >>> 14 & 16383) + 1]
  }
  if (kind === 'VP8 ' && size > 10 && bytes[start + 3] === 157 && bytes[start + 4] === 1 && bytes[start + 5] === 42) return [view.getUint16(start + 6, true) & 16383, view.getUint16(start + 8, true) & 16383]
  throw new Error('Invalid WebP image header')
}
function webpChunkEnd(bytes: Uint8Array, view: DataView, offset: number, count: number): number {
  if (count > MAX_CHUNKS || offset + 8 > bytes.length) throw new Error('Invalid WebP chunks')
  const size = view.getUint32(offset + 4, true)
  const end = offset + 8 + size + size % 2
  if (end > bytes.length || (size % 2 && bytes[end - 1] !== 0)) throw new Error('Invalid WebP chunk size')
  return end
}
function webpCanvas(view: DataView, start: number, size: number, count: number): readonly [number, number] {
  if (count !== 1 || size !== 10 || (view.getUint8(start) & 2)) throw new Error('Invalid or animated WebP header')
  return [1 + view.getUint8(start + 4) + (view.getUint8(start + 5) << 8) + (view.getUint8(start + 6) << 16), 1 + view.getUint8(start + 7) + (view.getUint8(start + 8) << 8) + (view.getUint8(start + 9) << 16)]
}
function verifyWebpImage(image: readonly [number, number] | undefined, canvas: readonly [number, number] | undefined): readonly [number, number] {
  if (!image?.[0] || !image[1] || (canvas && (canvas[0] !== image[0] || canvas[1] !== image[1]))) throw new Error('Incomplete or inconsistent WebP image')
  return image
}
export function webpDimensions(bytes: Uint8Array): readonly [number, number] {
  if (bytes.length < 20 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WEBP') throw new Error('Invalid WebP signature')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(4, true) + 8 !== bytes.length) throw new Error('Invalid WebP size')
  let offset = 12, count = 0, canvas: readonly [number, number] | undefined, image: readonly [number, number] | undefined
  while (offset < bytes.length) {
    const end = webpChunkEnd(bytes, view, offset, ++count)
    const size = view.getUint32(offset + 4, true), start = offset + 8
    const kind = tag(bytes, offset)
    if (kind === 'ANIM' || kind === 'ANMF') throw new Error('Animated WebP is not supported')
    if (kind === 'VP8X') canvas = webpCanvas(view, start, size, count)
    if (kind === 'VP8 ' || kind === 'VP8L') {
      if (image) throw new Error('Multiple WebP images')
      image = webpImageDimensions(bytes, view, kind, start, size)
    }
    offset = end
  }
  return verifyWebpImage(image, canvas)
}
