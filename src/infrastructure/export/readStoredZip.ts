import { crc32 } from '../../domain/contentStudio/raster.js'
import type { ZipEntry } from './storedZip.js'

const DEFAULT_BYTE_LIMIT = 33_554_432 // 32 MiB
const DEFAULT_ENTRY_LIMIT = 32
const EOCD = { signature: 0x06054b50, length: 22, disk: 4, centralDisk: 6, diskEntries: 8, entries: 10, size: 12, offset: 16, comment: 20 }
const CENTRAL = { signature: 0x02014b50, length: 46, madeBy: 4, version: 6, flags: 8, method: 10, time: 12, date: 14, crc: 16, size: 20, uncompressed: 24, name: 28, extra: 30, comment: 32, disk: 34, external: 38, local: 42 }
const LOCAL = { signature: 0x04034b50, length: 30, version: 4, flags: 6, method: 8, time: 10, date: 12, crc: 14, size: 18, uncompressed: 22, name: 26, extra: 28 }
const EXTRA = { header: 4, length: 2, zip64Id: 0x0001 }
const MAX_COMMENT = 0xffff
const UTF8_FLAG = 0x0800
const UNIX_OS = 3
const UNIX_FILE_TYPE = 0xf000
const UNIX_SYMLINK = 0xa000
const NAME_MAX = 160

type Header = {
  readonly version: number
  readonly flags: number
  readonly method: number
  readonly time: number
  readonly date: number
  readonly checksum: number
  readonly size: number
  readonly uncompressed: number
}

type CentralEntry = Header & { readonly name: string; readonly local: number; readonly directory: boolean }

function u16(view: DataView, offset: number) { return view.getUint16(offset, true) }
function u32(view: DataView, offset: number) { return view.getUint32(offset, true) }

function fail(): never { throw new Error('Invalid or unsupported stored ZIP archive.') }

function findCentralEnd(view: DataView): number {
  const last = view.byteLength - EOCD.length
  const first = Math.max(0, last - MAX_COMMENT)
  for (let offset = last; offset >= first; offset--) {
    if (u32(view, offset) === EOCD.signature && offset + EOCD.length + u16(view, offset + EOCD.comment) === view.byteLength) return offset
  }
  return fail()
}

function readDirectory(view: DataView, maxEntries: number) {
  const end = findCentralEnd(view)
  const entries = u16(view, end + EOCD.entries)
  const offset = u32(view, end + EOCD.offset)
  const size = u32(view, end + EOCD.size)
  if (u16(view, end + EOCD.disk) !== 0 || u16(view, end + EOCD.centralDisk) !== 0 || u16(view, end + EOCD.diskEntries) !== entries) fail()
  if (!entries || entries > maxEntries || offset + size !== end) fail()
  return { entries, offset, end }
}

function readName(bytes: Uint8Array, start: number, size: number): string {
  if (size === 0 || size > NAME_MAX) fail()
  const name = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, start + size))
  // Match the writer's ASCII-safe entry names, additionally allowing explicit directories.
  const path = name.endsWith('/') ? name.slice(0, -1) : name
  if (!/^[a-zA-Z0-9@%._/-]+$/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) fail()
  return name
}

function readExtras(view: DataView, start: number, length: number) {
  const end = start + length
  let offset = start
  while (offset < end) {
    if (offset + EXTRA.header > end || u16(view, offset) === EXTRA.zip64Id) fail()
    offset += EXTRA.header + u16(view, offset + EXTRA.length)
    if (offset > end) fail()
  }
}

function readHeader(view: DataView, offset: number, fields: typeof CENTRAL | typeof LOCAL): Header {
  const header = {
    version: u16(view, offset + fields.version), flags: u16(view, offset + fields.flags),
    method: u16(view, offset + fields.method), time: u16(view, offset + fields.time), date: u16(view, offset + fields.date),
    checksum: u32(view, offset + fields.crc), size: u32(view, offset + fields.size), uncompressed: u32(view, offset + fields.uncompressed),
  }
  if (header.method !== 0 || header.size !== header.uncompressed || (header.flags & ~UTF8_FLAG) !== 0) fail()
  return header
}

function readCentralEntry(bytes: Uint8Array, view: DataView, offset: number, end: number) {
  if (offset + CENTRAL.length > end || u32(view, offset) !== CENTRAL.signature || u16(view, offset + CENTRAL.disk) !== 0) fail()
  const nameStart = offset + CENTRAL.length
  const nameLength = u16(view, offset + CENTRAL.name)
  const extras = nameStart + nameLength
  const extraLength = u16(view, offset + CENTRAL.extra)
  const next = extras + extraLength + u16(view, offset + CENTRAL.comment)
  if (next > end) fail()
  const name = readName(bytes, nameStart, nameLength)
  readExtras(view, extras, extraLength)
  const header = readHeader(view, offset, CENTRAL)
  const directory = name.endsWith('/')
  if (directory && (header.size !== 0 || header.checksum !== 0)) fail()
  const external = u32(view, offset + CENTRAL.external)
  const platform = view.getUint8(offset + CENTRAL.madeBy + 1)
  if (platform === UNIX_OS && (external >>> 16 & UNIX_FILE_TYPE) === UNIX_SYMLINK) fail()
  const local = u32(view, offset + CENTRAL.local)
  return { entry: { ...header, name, local, directory }, next }
}

function readCentral(bytes: Uint8Array, view: DataView, directory: ReturnType<typeof readDirectory>): CentralEntry[] {
  const entries: CentralEntry[] = []
  const names = new Set<string>()
  let offset = directory.offset
  for (let i = 0; i < directory.entries; i++) {
    const { entry, next } = readCentralEntry(bytes, view, offset, directory.end)
    const path = entry.directory ? entry.name.slice(0, -1) : entry.name
    if (names.has(path)) fail()
    names.add(path)
    entries.push(entry)
    offset = next
  }
  if (offset !== directory.end) fail()
  return entries.sort((a, b) => a.local - b.local)
}

function headersMatch(a: Header, b: Header): boolean {
  return a.version === b.version && a.flags === b.flags && a.method === b.method && a.time === b.time &&
    a.date === b.date && a.checksum === b.checksum && a.size === b.size && a.uncompressed === b.uncompressed
}

function readLocal(bytes: Uint8Array, view: DataView, entry: CentralEntry, limit: number) {
  const offset = entry.local
  if (offset + LOCAL.length > limit || u32(view, offset) !== LOCAL.signature) fail()
  const header = readHeader(view, offset, LOCAL)
  if (!headersMatch(header, entry)) fail()
  const nameStart = offset + LOCAL.length
  const nameLength = u16(view, offset + LOCAL.name)
  const extras = nameStart + nameLength
  const extraLength = u16(view, offset + LOCAL.extra)
  const start = extras + extraLength
  const end = start + entry.size
  if (end !== limit || readName(bytes, nameStart, nameLength) !== entry.name) fail()
  readExtras(view, extras, extraLength)
  if (crc32(bytes, start, end) !== entry.checksum) fail()
  return bytes.subarray(start, end)
}

/** Read bounded, non-encrypted, stored-only ZIPs. Directory markers and local
 * extra fields are supported; no filenames are ever resolved to a filesystem.
 */
export function readStoredZip(bytes: Uint8Array, maxBytes = DEFAULT_BYTE_LIMIT, maxEntries = DEFAULT_ENTRY_LIMIT): readonly ZipEntry[] {
  if (bytes.length < EOCD.length || bytes.length > maxBytes) fail()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const directory = readDirectory(view, maxEntries)
  const central = readCentral(bytes, view, directory)
  if (central[0]?.local !== 0) fail()
  const entries: ZipEntry[] = []
  for (let index = 0; index < central.length; index++) {
    const entry = central[index]
    if (!entry) fail()
    const data = readLocal(bytes, view, entry, central[index + 1]?.local ?? directory.offset)
    if (!entry.directory) entries.push({ name: entry.name, bytes: data })
  }
  return entries
}
