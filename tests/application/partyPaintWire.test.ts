import { describe, expect, it } from 'vitest'
import { decodePartyPaint, encodePartyPaint } from '@/application/multiplayer/partyPaintWire'
import { Packet } from '@/application/multiplayer/raceWire'
import { EMPTY_PARTY_PAINT, PaintGrid } from '@/domain/party/paint'

const empty = { type: 'party-paint', slot: 0, round: 0, sequence: 1, data: EMPTY_PARTY_PAINT } as const

describe('Nearby binary paint', () => {
  it('packs a 96 × 48 snapshot using every palette index into a fixed-size control frame', () => {
    const grid = new PaintGrid()
    grid.palette.forEach((_, index) => {
      if (index > 0) grid.palette[index] = index * 0x123456 & 0xffffff
    })
    let seed = 0x1fe10d83
    grid.cells.forEach((_, index) => {
      seed = Math.imul(seed, 1_664_525) + 1_013_904_223
      grid.cells[index] = seed >>> 26
    })
    grid.cells.set([0, 1, 2, 3])
    expect(grid.cells).toHaveLength(96 * 48)
    expect(new Set(grid.cells).size).toBe(64)
    const message = { ...empty, data: grid.encode() }
    const bytes = encodePartyPaint(message)
    expect(bytes).toHaveLength(3652)
    expect(bytes.subarray(0, 10)).toEqual(Uint8Array.of(Packet.Control, 0, 0, 0, 0, 1, 0, 0x12, 0x34, 0x56))
    expect(bytes.subarray(196, 199)).toEqual(Uint8Array.of(0, 0x10, 0x83))
    expect(decodePartyPaint(bytes)).toEqual(message)
  })

  it('reads unsigned little-endian header values from an offset packet view', () => {
    const message = { ...empty, slot: 7, round: 65_535, sequence: 65_535 }
    const bytes = encodePartyPaint(message)
    const padding = 4
    const buffer = new Uint8Array(bytes.length + padding * 2).fill(255)
    buffer.set(bytes, padding)
    expect(decodePartyPaint(buffer.subarray(padding, padding + bytes.length))).toEqual(message)

    const ordered = encodePartyPaint({ ...message, round: 0x1234, sequence: 0x5678 })
    expect(ordered.subarray(2, 7)).toEqual(Uint8Array.of(7, 0x34, 0x12, 0x78, 0x56))
  })

  it('rejects short or oversized packets, the wrong envelope, and invalid slots or sequences', () => {
    const bytes = encodePartyPaint(empty)
    expect(decodePartyPaint(bytes.subarray(0, -1))).toBeNull()
    expect(decodePartyPaint(Uint8Array.of(...bytes, 0))).toBeNull()

    const badHeaders = [[Packet.Pose, 0, 0, 0, 0, 1, 0], [Packet.Control, 1, 0, 0, 0, 1, 0],
      [Packet.Control, 0, 8, 0, 0, 1, 0], [Packet.Control, 0, 0, 0, 0, 0, 0]]
    for (const header of badHeaders) {
      bytes.set(header)
      expect(decodePartyPaint(bytes)).toBeNull()
    }
  })
})
