import { expect, it, vi } from 'vitest'
import { prepareTrackChallenge } from './trackChallengeContent.js'
import { decodeTrackChallengeEvent } from '../../../src/domain/progression/trackChallenge.js'
import { decodeContent } from './compressedContent.js'
import type { validatePublication } from './publicationValidation.js'

function validator(overrides: Record<string, unknown> = {}) {
  return vi.fn(async () => ({
    valid: true as const, signatureVerified: true, creatorGhostVerified: true, signedReply: false,
    track: { id: 'track', name: 'Rally', creatorChallenge: { time: 42.125 } },
    name: 'Rally', routeKind: 'circuit', revision: 'a'.repeat(64), publishable: false as const,
    ...overrides,
  })) as unknown as typeof validatePublication
}

it('derives challenge metadata from authenticated identity and validated signed content', async () => {
  const prepared = await prepareTrackChallenge('123', 'Julien', 'signed export', validator())
  expect(prepared.event).toMatchObject({ kind: 'track-challenge', sender: 'Julien', trackName: 'Rally', targetTime: 42.125 })
  expect(prepared.event.senderKey).not.toBe('123')
  expect(decodeContent(prepared.payload, 1000)).toBe('signed export')
  expect(decodeTrackChallengeEvent(prepared.event)).toEqual(prepared.event)
})

it('requires a signed race-ready export with a valid ghost and rejects invalid times', async () => {
  for (const overrides of [{ valid: false }, { signatureVerified: false }, { creatorGhostVerified: false },
    { track: { id: 'track', name: 'Rally', creatorChallenge: { time: -1 } } }]) {
    await expect(prepareTrackChallenge('123', 'Julien', 'signed export', validator(overrides))).rejects.toThrow()
  }
})

it('rejects malformed inbox metadata and strips arbitrary commands and links', () => {
  const valid = { kind: 'track-challenge', sender: 'Julien', senderKey: 'a'.repeat(64), trackName: 'Rally',
    revision: 'b'.repeat(64), targetTime: 42 }
  expect(decodeTrackChallengeEvent({ ...valid, url: 'https://example.com', action: 'grant-reward' })).toEqual(valid)
  for (const fields of [{ sender: 'https://example.com' }, { senderKey: '123' }, { revision: 'bad' },
    { targetTime: Infinity }, { targetTime: 0 }, { trackName: ' '.repeat(10) }]) {
    expect(decodeTrackChallengeEvent({ ...valid, ...fields })).toBeNull()
  }
})
