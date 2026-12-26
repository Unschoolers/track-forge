import { crc32 } from '../../domain/contentStudio/raster.js'

/** Already-compressed artwork is stored without a second compression pass. */
export interface ZipEntry { readonly name: string; readonly bytes: Uint8Array }

export const MAX_STORED_ZIP_BYTES = 67_108_864 // 64 MiB
const MAX_ENTRIES = 0xffff
const UTF8_FLAG = 0x0800
const DOS_DATE = 0x0021 // January 1, 1980; deterministic exports.
const VERSION = 20
const LOCAL = { signature: 0x04034b50, length: 30, version: 4, flags: 6, date: 12, crc: 14, size: 18, uncompressed: 22, nameLength: 26 }
const CENTRAL = { signature: 0x02014b50, length: 46, madeBy: 4, version: 6, flags: 8, date: 14, crc: 16, size: 20, uncompressed: 24, nameLength: 28, localOffset: 42 }
const END = { signature: 0x06054b50, length: 22, diskEntries: 8, entries: 10, directorySize: 12, directoryOffset: 16 }

type Entry = ZipEntry & { readonly filename: Uint8Array; readonly checksum: number; readonly offset: number }

function safeName(name: string): boolean {
  return /^[a-zA-Z0-9@%._/-]+$/.test(name) && name.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

function prepare(entries: readonly ZipEntry[]): { entries: Entry[]; directoryOffset: number; directorySize: number } {
  if (entries.length > MAX_ENTRIES) throw new Error('Too many artwork files to export.')
  const encoder = new TextEncoder()
  const names = new Set<string>()
  const prepared: Entry[] = []
  let directoryOffset = 0, directorySize = 0
  for (const entry of entries) {
    if (!safeName(entry.name) || names.has(entry.name)) throw new Error('Invalid or duplicate ZIP entry.')
    const filename = encoder.encode(entry.name)
    if (filename.length > MAX_ENTRIES) throw new Error('ZIP filename too long.')
    const offset = directoryOffset
    directoryOffset += LOCAL.length + filename.length + entry.bytes.length
    directorySize += CENTRAL.length + filename.length
    if (directoryOffset + directorySize + END.length > MAX_STORED_ZIP_BYTES) throw new Error('Artwork ZIP exceeds the 64 MiB export limit.')
    names.add(entry.name)
    prepared.push({ ...entry, filename, checksum: crc32(entry.bytes, 0, entry.bytes.length), offset })
  }
  return { entries: prepared, directoryOffset, directorySize }
}

function writeLocal(view: DataView, entry: Entry): void {
  const { offset, checksum, bytes, filename } = entry
  view.setUint32(offset, LOCAL.signature, true)
  view.setUint16(offset + LOCAL.version, VERSION, true)
  view.setUint16(offset + LOCAL.flags, UTF8_FLAG, true)
  view.setUint16(offset + LOCAL.date, DOS_DATE, true)
  view.setUint32(offset + LOCAL.crc, checksum, true)
  view.setUint32(offset + LOCAL.size, bytes.length, true)
  view.setUint32(offset + LOCAL.uncompressed, bytes.length, true)
  view.setUint16(offset + LOCAL.nameLength, filename.length, true)
}

function writeCentral(view: DataView, offset: number, entry: Entry): void {
  view.setUint32(offset, CENTRAL.signature, true)
  view.setUint16(offset + CENTRAL.madeBy, VERSION, true)
  view.setUint16(offset + CENTRAL.version, VERSION, true)
  view.setUint16(offset + CENTRAL.flags, UTF8_FLAG, true)
  view.setUint16(offset + CENTRAL.date, DOS_DATE, true)
  view.setUint32(offset + CENTRAL.crc, entry.checksum, true)
  view.setUint32(offset + CENTRAL.size, entry.bytes.length, true)
  view.setUint32(offset + CENTRAL.uncompressed, entry.bytes.length, true)
  view.setUint16(offset + CENTRAL.nameLength, entry.filename.length, true)
  view.setUint32(offset + CENTRAL.localOffset, entry.offset, true)
}

export function createStoredZip(files: readonly ZipEntry[]): Uint8Array<ArrayBuffer> {
  const { entries, directoryOffset, directorySize } = prepare(files)
  const endOffset = directoryOffset + directorySize
  const output = new Uint8Array(endOffset + END.length)
  const view = new DataView(output.buffer)
  let centralOffset = directoryOffset
  for (const entry of entries) {
    writeLocal(view, entry)
    output.set(entry.filename, entry.offset + LOCAL.length)
    output.set(entry.bytes, entry.offset + LOCAL.length + entry.filename.length)
    writeCentral(view, centralOffset, entry)
    output.set(entry.filename, centralOffset + CENTRAL.length)
    centralOffset += CENTRAL.length + entry.filename.length
  }
  view.setUint32(endOffset, END.signature, true)
  view.setUint16(endOffset + END.diskEntries, entries.length, true)
  view.setUint16(endOffset + END.entries, entries.length, true)
  view.setUint32(endOffset + END.directorySize, directorySize, true)
  view.setUint32(endOffset + END.directoryOffset, directoryOffset, true)
  return output
}
