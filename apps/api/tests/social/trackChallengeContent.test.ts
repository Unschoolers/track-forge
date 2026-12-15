import { expect, it, vi } from 'vitest'
import { assertWinningChallengeReply, prepareTrackChallenge } from '../../src/social/trackChallengeContent.js'
import { decodeTrackChallengeEvent } from '../../../../src/domain/progression/trackChallenge.js'
import { decodeContent } from '../../src/infrastructure/compressedContent.js'
import type { validatePublication } from '../../src/tracks/publicationValidation.js'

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

function replay(time: number, laps = 4) {
  return { car: 'green', laps, time, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: time, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
  ] }
}
it('requires a winning reply to the same signed course and lap count, including chained replies', () => {
  const root = JSON.stringify({ track: { creatorChallenge: replay(42) } })
  const reply = (time: number, laps = 4, original = root) => JSON.stringify({
    format: 'trackforge-track-reply', original, creatorChallenge: replay(time, laps),
  })
  expect(() => assertWinningChallengeReply(root, reply(41), 42)).not.toThrow()
  expect(() => assertWinningChallengeReply(reply(41), reply(40), 41)).not.toThrow()
  for (const invalid of [reply(42), reply(43), reply(41, 3), reply(41, 4, 'other'), 'invalid']) {
    expect(() => assertWinningChallengeReply(root, invalid, 42)).toThrow()
  }
})
it('only accepts preset reaction IDs', () => {
  const event = { kind: 'track-challenge', sender: 'Julien', senderKey: 'a'.repeat(64),
    trackName: 'Rally', revision: 'b'.repeat(64), targetTime: 42 }
  for (const reaction of ['kiss', 'smile', 'cry', 'angry', 'skull', 'peace', 'cool', 'taunt']) {
    expect(decodeTrackChallengeEvent({ ...event, reaction })).toEqual({ ...event, reaction })
  }
  expect(decodeTrackChallengeEvent({ ...event, reaction: 'custom text' })).toBeNull()
})

it('rejects changed car, difficulty, weather, lighting or missing recorded conditions', () => {
  const conditions = { difficulty: 'hard', lighting: 'night', weather: 'snowstorm' }
  const root = JSON.stringify({ track: { creatorChallenge: { ...replay(42), conditions } } })
  const reply = (override: Record<string, unknown> = {}) => JSON.stringify({
    format: 'trackforge-track-reply', original: root,
    creatorChallenge: { ...replay(41), conditions, ...override },
  })
  expect(() => assertWinningChallengeReply(root, reply(), 42)).not.toThrow()
  for (const change of [{ car: 'red' }, { conditions: undefined },
    { conditions: { ...conditions, lighting: 'day' } },
    { conditions: { ...conditions, weather: 'clear' } },
    { conditions: { ...conditions, difficulty: 'normal' } }]) {
    expect(() => assertWinningChallengeReply(root, reply(change), 42)).toThrow()
  }
})
