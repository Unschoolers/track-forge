import { describe, expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { decodeTrack } from '@/domain/track/trackCodec'
import {
  classifyGhostDuration,
  isTrackShortCode,
  isTrackTag,
  normalizeTrackTags,
  TRACK_TAGS,
} from '@/domain/track/trackDiscovery'

describe('track discovery descriptors', () => {
  it('exposes stable tag IDs and readable labels', () => {
    expect(TRACK_TAGS).toEqual([
      { id: 'technical', label: 'Technical' },
      { id: 'high-speed', label: 'High Speed' },
      { id: 'jumps', label: 'Jumps' },
      { id: 'bridges', label: 'Bridges' },
      { id: 'off-road', label: 'Off-road' },
      { id: 'beginner-friendly', label: 'Beginner Friendly' },
    ])
    expect(isTrackTag('high-speed')).toBe(true)
    expect(isTrackTag('High Speed')).toBe(false)
  })

  it('keeps retired tag data readable without offering it as a race tag', () => {
    const track = createStarterTrack(asTrackId('older-course'), 1)
    expect(isTrackTag('drifting')).toBe(false)
    expect(decodeTrack({ ...track, tags: ['drifting', 'technical'] }, 2)?.tags).toEqual(['drifting', 'technical'])
    expect(normalizeTrackTags(['drifting', 'drifting'])).toBeUndefined()
  })

  it('accepts unique known tags up to the three-tag limit', () => {
    expect(normalizeTrackTags(['technical', 'jumps', 'off-road']))
      .toEqual(['technical', 'jumps', 'off-road'])
    expect(normalizeTrackTags([])).toEqual([])
    expect(normalizeTrackTags(['technical', 'technical'])).toBeUndefined()
    expect(normalizeTrackTags(['technical', 'jumps', 'off-road', 'bridges'])).toBeUndefined()
    expect(normalizeTrackTags(['technical', 'unknown'])).toBeUndefined()
    expect(normalizeTrackTags('technical')).toBeUndefined()
  })

  it('classifies ghost durations at exact boundaries in seconds', () => {
    expect(classifyGhostDuration(59.99)).toBe('short')
    expect(classifyGhostDuration(60)).toBe('medium')
    expect(classifyGhostDuration(180)).toBe('medium')
    expect(classifyGhostDuration(180.01)).toBe('long')
    expect(classifyGhostDuration(undefined)).toBe('unknown')
    expect(classifyGhostDuration(Number.NaN)).toBe('unknown')
    expect(classifyGhostDuration(0)).toBe('unknown')
  })

  it('strictly validates five-character uppercase discovery codes', () => {
    expect(isTrackShortCode('A1B2C')).toBe(true)
    expect(isTrackShortCode('a1B2C')).toBe(false)
    expect(isTrackShortCode('A1B2')).toBe(false)
    expect(isTrackShortCode('A1B2C3')).toBe(false)
  })

  it('roundtrips tags and shortcode while preserving legacy tracks without either', () => {
    const track = createStarterTrack(asTrackId('discovery-roundtrip'), 1)
    const tagged = decodeTrack({ ...track, tags: ['technical', 'bridges'], shortCode: 'A1B2C' }, 2)
    expect(tagged?.tags).toEqual(['technical', 'bridges'])
    expect(tagged?.shortCode).toBe('A1B2C')
    expect(decodeTrack(JSON.parse(JSON.stringify(tagged)), 3)?.tags).toEqual(['technical', 'bridges'])
    expect(decodeTrack(track, 2)?.tags).toBeUndefined()
    expect(decodeTrack(track, 2)?.shortCode).toBeUndefined()
  })

  it('rejects malformed present discovery metadata instead of silently dropping it', () => {
    const track = createStarterTrack(asTrackId('invalid-discovery'), 1)
    expect(decodeTrack({ ...track, tags: ['technical', 'technical'] }, 2)).toBeUndefined()
    expect(decodeTrack({ ...track, tags: ['technical', 'jumps', 'off-road', 'bridges'] }, 2)).toBeUndefined()
    expect(decodeTrack({ ...track, tags: ['not-a-tag'] }, 2)).toBeUndefined()
    expect(decodeTrack({ ...track, shortCode: 'a1B2C' }, 2)).toBeUndefined()
  })
})
