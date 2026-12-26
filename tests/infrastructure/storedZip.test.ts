import { expect, it } from 'vitest'
import { createStoredZip, MAX_STORED_ZIP_BYTES } from '@/infrastructure/export/storedZip'

it('writes deterministic local headers, CRC-32, original bytes and a central directory', () => {
  const filename = 'original.png'
  const original = new TextEncoder().encode('123456789')
  const file = { name: filename, bytes: original }
  const zip = createStoredZip([file])
  const view = new DataView(zip.buffer)
  expect(view.getUint32(0, true)).toBe(0x04034b50)
  expect(view.getUint16(8, true)).toBe(0) // stored, not recompressed
  expect(view.getUint32(14, true)).toBe(0xcbf43926)
  expect(view.getUint32(18, true)).toBe(original.length)
  expect(view.getUint16(26, true)).toBe(filename.length)
  const dataStart = 30 + filename.length
  expect(new TextDecoder().decode(zip.slice(30, dataStart))).toBe(filename)
  expect(zip.slice(dataStart, dataStart + original.length)).toEqual(original)
  const end = zip.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  expect(view.getUint16(end + 10, true)).toBe(1)
  const central = view.getUint32(end + 16, true)
  expect(view.getUint32(central, true)).toBe(0x02014b50)
  expect(view.getUint32(central + 16, true)).toBe(0xcbf43926)
  expect(view.getUint32(central + 42, true)).toBe(0)
  expect(createStoredZip([file])).toEqual(zip)
})

it('rejects unsafe names, duplicate entries, and oversized archives', () => {
  const bytes = new Uint8Array([1])
  expect(() => createStoredZip([{ name: '../original.png', bytes }])).toThrow('Invalid or duplicate')
  expect(() => createStoredZip([{ name: 'original.png', bytes }, { name: 'original.png', bytes }])).toThrow('Invalid or duplicate')
  expect(() => createStoredZip([{ name: 'too-large.png', bytes: new Uint8Array(MAX_STORED_ZIP_BYTES) }])).toThrow('64 MiB')
})
