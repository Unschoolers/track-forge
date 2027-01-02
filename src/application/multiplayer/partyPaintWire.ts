import { PAINT_COLUMNS, PAINT_PALETTE_HEX_LENGTH, PAINT_ROWS } from '@/domain/party/paint'
import { Packet, WIRE_PLAYER_COUNT } from './raceWire'

export const PARTY_PAINT_MARKER = 0
const SLOT_OFFSET = 2
const ROUND_OFFSET = 3
const SEQUENCE_OFFSET = ROUND_OFFSET + Uint16Array.BYTES_PER_ELEMENT
const PALETTE_OFFSET = SEQUENCE_OFFSET + Uint16Array.BYTES_PER_ELEMENT
const HEX_RADIX = 16
const HEX_CHARS_PER_BYTE = 2
const BASE64_CHARS_PER_GROUP = 4
const BASE64_BYTES_PER_GROUP = 3
const CELLS_OFFSET = PALETTE_OFFSET + PAINT_PALETTE_HEX_LENGTH / HEX_CHARS_PER_BYTE
const PACKET_BYTES = CELLS_OFFSET + PAINT_COLUMNS * PAINT_ROWS / BASE64_CHARS_PER_GROUP * BASE64_BYTES_PER_GROUP

interface PaintPayload {
  readonly slot: number
  readonly round: number
  readonly sequence: number
  readonly data: string
}

/** Packs a validated Nearby paint snapshot. The cell symbols already form unpadded Base64URL. */
export function encodePartyPaint({ slot, round, sequence, data }: PaintPayload): Uint8Array {
  const bytes = new Uint8Array(PACKET_BYTES)
  const view = new DataView(bytes.buffer)
  bytes[0] = Packet.Control
  bytes[1] = PARTY_PAINT_MARKER
  view.setUint8(SLOT_OFFSET, slot)
  view.setUint16(ROUND_OFFSET, round, true)
  view.setUint16(SEQUENCE_OFFSET, sequence, true)
  for (let offset = PALETTE_OFFSET; offset < CELLS_OFFSET; offset++) {
    const index = (offset - PALETTE_OFFSET) * HEX_CHARS_PER_BYTE
    bytes[offset] = Number.parseInt(data.slice(index, index + HEX_CHARS_PER_BYTE), HEX_RADIX)
  }
  const cells = atob(data.slice(PAINT_PALETTE_HEX_LENGTH).replaceAll('-', '+').replaceAll('_', '/'))
  for (let i = 0; i < cells.length; i++) bytes[CELLS_OFFSET + i] = cells.charCodeAt(i)
  return bytes
}

export function decodePartyPaint(bytes: Uint8Array): ({ type: 'party-paint' } & PaintPayload) | null {
  if (bytes.length !== PACKET_BYTES || bytes[0] !== Packet.Control || bytes[1] !== PARTY_PAINT_MARKER) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const slot = view.getUint8(SLOT_OFFSET)
  const round = view.getUint16(ROUND_OFFSET, true)
  const sequence = view.getUint16(SEQUENCE_OFFSET, true)
  if (slot >= WIRE_PLAYER_COUNT || sequence === 0) return null

  let palette = ''
  for (const value of bytes.subarray(PALETTE_OFFSET, CELLS_OFFSET)) {
    palette += value.toString(HEX_RADIX).padStart(HEX_CHARS_PER_BYTE, '0')
  }
  const cells = btoa(String.fromCharCode(...bytes.subarray(CELLS_OFFSET))).replaceAll('+', '-').replaceAll('/', '_')
  return { type: 'party-paint', slot, round, sequence, data: `${palette}${cells}` }
}
