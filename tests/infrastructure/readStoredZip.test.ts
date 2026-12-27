import { describe, expect, it } from 'vitest'
import { crc32 } from '@/domain/contentStudio/raster'
import { readStoredZip } from '@/infrastructure/export/readStoredZip'
import { createStoredZip } from '@/infrastructure/export/storedZip'

const text = new TextEncoder().encode('123456789')
const LOCAL_HEADER_SIZE = 30
const CENTRAL_HEADER_SIZE = 46
const NAME = 'a.png'
const ZIP_END_SIZE = 22

describe('CRC32', () => {
  it('matches the standard 123456789 check value', () => {
    expect(crc32(text, 0, text.length)).toBe(0xcbf43926)
  })

  it('checks only the requested subrange', () => {
    const bytes = new TextEncoder().encode('xx123456789yy')
    expect(crc32(bytes, 2, 11)).toBe(0xcbf43926)
  })
})

function archive() { return createStoredZip([{ name: NAME, bytes: text }]) }

function centralOffset(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(bytes.length - ZIP_END_SIZE + 16, true)
}

describe('stored ZIP reader', () => {
  it('reads deterministic writer output, including an offset view', () => {
    const bytes = archive()
    const embedded = new Uint8Array(bytes.length + 2)
    embedded.set(bytes, 1)
    expect(readStoredZip(embedded.subarray(1, -1))).toEqual([{ name: NAME, bytes: text }])
  })

  it('accepts stored Info-ZIP directory markers and different local/central extra fields', () => {
    const fixture = 'UEsDBAoAAAAAAIuQml0AAAAAAAAAAAAAAAAHABwAbGF5ZXJzL1VUCQAD9kcwa/ZHMGt1eAsAAQToAwAABOgDAABQSwMECgAAAAAAi5CaXSY59MsJAAAACQAAAAwAHABsYXllcnMvYS5wbmdVVAkAA/ZHMGv2RzBrdXgLAAEE6AMAAAToAwAAMTIzNDU2Nzg5UEsBAh4DCgAAAAAAi5CaXQAAAAAAAAAAAAAAAAcAGAAAAAAAAAAQAO1BAAAAAGxheWVycy9VVAUAA/ZHMGt1eAsAAQToAwAABOgDAABQSwECHgMKAAAAAACLkJpdJjn0ywkAAAAJAAAADAAYAAAAAAAAAAAApIFBAAAAbGF5ZXJzL2EucG5nVVQFAAP2RzBrdXgLAAEE6AMAAAToAwAAUEsFBgAAAAACAAIAnwAAAJAAAAAAAA=='
    const bytes = Uint8Array.from(atob(fixture), char => char.charCodeAt(0))
    expect(readStoredZip(bytes)).toEqual([{ name: 'layers/a.png', bytes: text }])
  })

  it('enforces archive size and entry limits', () => {
    expect(() => readStoredZip(archive(), 10)).toThrow()
    const two = createStoredZip([{ name: NAME, bytes: text }, { name: 'b.png', bytes: text }])
    expect(() => readStoredZip(two, two.length, 1)).toThrow()
  })

  it('rejects compressed archives and bad central metadata', () => {
    const compressed = archive()
    new DataView(compressed.buffer).setUint16(8, 8, true)
    expect(() => readStoredZip(compressed)).toThrow()
    const inconsistent = archive()
    new DataView(inconsistent.buffer).setUint32(centralOffset(inconsistent) + 20, text.length + 1, true)
    expect(() => readStoredZip(inconsistent)).toThrow()
  })

  it('rejects corrupted bytes and truncated entries', () => {
    const bytes = archive()
    bytes[LOCAL_HEADER_SIZE + NAME.length] = 0
    expect(() => readStoredZip(bytes)).toThrow()
    expect(() => readStoredZip(archive().subarray(0, -1))).toThrow()
  })

  it('rejects path traversal and duplicate names even if both headers agree', () => {
    const unsafe = archive()
    const path = new TextEncoder().encode('../xx')
    unsafe.set(path, LOCAL_HEADER_SIZE)
    unsafe.set(path, centralOffset(unsafe) + CENTRAL_HEADER_SIZE)
    expect(() => readStoredZip(unsafe)).toThrow()

    const duplicate = createStoredZip([{ name: NAME, bytes: text }, { name: 'b.png', bytes: text }])
    const local = LOCAL_HEADER_SIZE + NAME.length + text.length
    const central = centralOffset(duplicate)
    duplicate[local + LOCAL_HEADER_SIZE] = 97
    duplicate[central + CENTRAL_HEADER_SIZE + NAME.length + CENTRAL_HEADER_SIZE] = 97
    expect(() => readStoredZip(duplicate)).toThrow()
  })
})
