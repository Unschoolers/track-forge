import { TUNED_CUP_SCORING, VERIFIED_CUP_SCORING } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { LINEUP_CUP_SCORING, MIXED_CUP_SCORING } from '../../../../../src/domain/race/mixedCup.js'
import { studioSkinId } from '../../../../../src/domain/progression/vehicleSkinId.js'
import type { StudioRecord } from '../../../../../src/domain/contentStudio/catalog.js'
import { readStudio } from '../../../src/admin/contentStudioStore.js'
import { requirePublishedRacer } from '../../../src/admin/racerStore.js'
import { expect, it, vi } from 'vitest'
import { cupDraftRevision, prepareCupDraft, draftSummary, saveCupDraft, deleteCupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { snapshotFromDraft } from '../../../src/admin/cups/adminCupPublicationPreview.js'
import { cupSnapshotRevision } from '../../../src/cups/historicalCupManifest.js'
import { cosmosContainer } from '../../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'
import type { validatePublication } from '../../../src/tracks/publicationValidation.js'

vi.mock('../../../src/admin/contentStudioStore.js', () => ({ readStudio: vi.fn() }))
vi.mock('../../../src/admin/racerStore.js', () => ({ requirePublishedRacer: vi.fn(async () => ({})) }))
vi.mock('../../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
const now = Date.UTC(2026, 11, 6)
const config = {} as ApiConfig
const input = { title: 'Winter Test', eventId: 'winter-test', date: '2026-12-21', car: 'green', tracks: ['one', 'two', 'three'] }
const validate = vi.fn<typeof validatePublication>(async content => ({
  valid: true, track: { id: content, name: content }, name: content, routeKind: 'circuit',
  signatureVerified: false, signedReply: false, creatorGhostVerified: false, revision: content, publishable: false,
}))
it('freezes the exact ordered files and event settings in the draft revision', async () => {
  const first = await prepareCupDraft(input, now, validate)
  expect(first.state).toBe('draft')
  expect(first.tracks.map(track => track.content)).toEqual(input.tracks)
  expect((await prepareCupDraft(input, now + 1, validate)).id).toBe(first.id)
  expect((await prepareCupDraft({ ...input, tracks: ['two', 'one', 'three'] }, now, validate)).id).not.toBe(first.id)
  expect((await prepareCupDraft({ ...input, title: 'Changed' }, now, validate)).id).not.toBe(first.id)
  expect(draftSummary(first).tracks[0]).not.toHaveProperty('content')
})
it('rejects past dates, occupied weeks, duplicate tracks, unsupported rewards and invalid geometry', async () => {
  for (const patch of [{ date: '2026-12-07' }, { date: '2026-12-22' }, { date: '2026-11-30' },
    { tracks: ['one', 'one', 'three'] }, { extraReward: { skinId: 'yellow:vintage', topRank: 1 } }]) {
    await expect(prepareCupDraft({ ...input, ...patch }, now, validate)).rejects.toMatchObject({ status: 400 })
  }
  const invalid: typeof validatePublication = async () => ({ valid: false, reason: 'Missing checkpoint', revision: '', publishable: false })
  await expect(prepareCupDraft(input, now, invalid)).rejects.toThrow('Missing checkpoint')
})
it('does not write or delete without exact revision confirmation', async () => {
  const draft = await prepareCupDraft(input, now, validate)
  vi.mocked(cosmosContainer).mockClear()
  await expect(saveCupDraft(config, draft, 'wrong')).rejects.toMatchObject({ status: 409 })
  await expect(deleteCupDraft(config, draft.id, 'wrong')).rejects.toMatchObject({ status: 409 })
  expect(cosmosContainer).not.toHaveBeenCalled()
  const create = vi.fn().mockResolvedValue({})
  vi.mocked(cosmosContainer).mockReturnValue({ items: { create } } as unknown as ReturnType<typeof cosmosContainer>)
  await saveCupDraft(config, draft, draft.id)
  expect(create).toHaveBeenCalledWith(draft)
})

it('allows a private replacement only for the current week when server admission was verified', async () => {
  const active = Date.UTC(2026, 11, 8)
  const candidate = { ...input, date: '2026-12-07' }
  await expect(prepareCupDraft(candidate, active, validate)).rejects.toMatchObject({ status: 400 })
  expect(await prepareCupDraft(candidate, active, validate, true)).toMatchObject({ definition: { date: candidate.date }, state: 'draft' })
  await expect(prepareCupDraft({ ...candidate, date: '2026-11-30' }, active, validate, true)).rejects.toMatchObject({ status: 400 })
})

it('freezes arbitrary supported round counts and race settings while rejecting invalid point-to-point laps', async () => {
  const settings = [{ laps: 5, lighting: 'night', weather: 'snowstorm' }, { laps: 2, lighting: 'day', weather: 'thunderstorm' }]
  const draft = await prepareCupDraft({ ...input, tracks: ['one', 'two'], roundSettings: settings }, now, validate)
  expect(draft.definition.trackIds).toHaveLength(2)
  expect(draft.definition.roundSettings).toEqual(settings)
  const changed = await prepareCupDraft({ ...input, tracks: ['one', 'two'], roundSettings: [{ ...settings[0], laps: 4 }, settings[1]] }, now, validate)
  expect(changed.id).not.toBe(draft.id)
  await expect(prepareCupDraft({ ...input, tracks: ['one'], roundSettings: settings }, now, validate)).rejects.toMatchObject({ status: 400 })
  const pointToPoint: typeof validatePublication = async content => {
    const result = await validate(content)
    return result.valid ? { ...result, routeKind: 'point-to-point' } : result
  }
  await expect(prepareCupDraft({ ...input, tracks: ['one', 'two'], roundSettings: settings }, now, pointToPoint)).rejects.toThrow('point-to-point tracks require one lap')
})


it('rejects new Cup rounds above five laps', async () => {
  await expect(prepareCupDraft({ ...input, tracks: ['one'], roundSettings: [{ laps: 6, lighting: 'day', weather: 'clear' }] }, now, validate)).rejects.toThrow('at most five laps')
})

it('freezes only an exact published racer reference in the draft', async () => {
  const racerReward = { id: 'comet', label: 'Comet', revision: 'a'.repeat(64), avatar: { car: 'green', rarity: 'Common' } }
  const draft = await prepareCupDraft({ ...input, racerReward }, now, validate)
  expect(requirePublishedRacer).toHaveBeenCalledWith(racerReward)
  expect(draftSummary(draft).definition.racerReward).toEqual(racerReward)
  expect(draft.id).not.toBe((await prepareCupDraft(input, now, validate)).id)
  await expect(prepareCupDraft({ ...input, racerReward: { ...racerReward, revision: 'bad' } }, now, validate)).rejects.toMatchObject({ status: 400 })
  vi.mocked(requirePublishedRacer).mockRejectedValueOnce(new Error('not published'))
  await expect(prepareCupDraft({ ...input, racerReward }, now, validate)).rejects.toThrow('not published')
})

it('pins a published upload to its exact revision and featured car', async () => {
  const id = 'red:firebird', revision = 'f'.repeat(64)
  const extraReward = { skinId: studioSkinId(id, revision), topRank: 2 }
  const body = { ...input, car: 'red', extraReward }
  const record: StudioRecord = { state: 'published', revision, updatedAt: now, publishedAt: now, content: {
    kind: 'vehicle-skin', car: 'red', id, label: 'Firebird', rarity: 'Legendary',
    artwork: { type: 'upload', dataUrl: 'test', width: 128, height: 64 },
  } }
  vi.mocked(readStudio).mockResolvedValueOnce(record)
  const draft = await prepareCupDraft(body, now, validate)
  expect(readStudio).toHaveBeenCalledWith(id, revision)
  expect(draft.definition.extraReward).toEqual(extraReward)
  await expect(prepareCupDraft({ ...body, car: 'green' }, now, validate)).rejects.toMatchObject({ status: 400 })
  expect(readStudio).toHaveBeenCalledTimes(1)
  vi.mocked(readStudio).mockResolvedValueOnce({ ...record, state: 'draft' })
  await expect(prepareCupDraft(body, now, validate)).rejects.toMatchObject({ status: 404 })
  vi.mocked(readStudio).mockResolvedValueOnce({ ...record, content: { ...record.content, artwork: { type: 'bundled' } } })
  await expect(prepareCupDraft(body, now, validate)).rejects.toMatchObject({ status: 404 })
})

it('freezes tuned scoring in a distinct future draft without modifying stock drafts', async () => {
  const stock = await prepareCupDraft({ ...input, scoring: VERIFIED_CUP_SCORING }, now, validate)
  const tuned = await prepareCupDraft({ ...input, scoring: TUNED_CUP_SCORING }, now, validate)
  expect(tuned.definition.scoring).toBe(TUNED_CUP_SCORING)
  expect(stock.definition.scoring).toBe(VERIFIED_CUP_SCORING)
  expect(snapshotFromDraft(stock).timing).toBe('microseconds')
  expect(snapshotFromDraft(tuned).timing).toBe('microseconds')
  const { timing, ...oldDefinition } = stock.definition
  expect(timing).toBe('microseconds')
  const historical = { ...stock, definition: oldDefinition, id: cupDraftRevision(oldDefinition, stock.tracks) }
  expect(snapshotFromDraft(historical).timing).toBeUndefined()
  expect(historical.id).not.toBe(stock.id)
  expect(tuned.id).not.toBe(stock.id)
  await expect(prepareCupDraft({ ...input, scoring: 'unsupported' }, now, validate)).rejects.toMatchObject({ status: 400 })
})

it('binds calibrations to the exact two-round mixed draft and published revision', async () => {
  const calibration = { raceMicros: 20_000_000, driftPoints: 120, driftSeconds: 35 }
  const roundSettings = [{ laps: 2, lighting: 'night', weather: 'clear' }, { laps: 1, lighting: 'day', weather: 'clear' }]
  const mixed = { ...input, tracks: ['one', 'two'], scoring: MIXED_CUP_SCORING, calibration, roundSettings }
  const draft = await prepareCupDraft(mixed, now, validate)
  const snapshot = snapshotFromDraft(draft)
  expect(snapshot).toMatchObject({ scoring: MIXED_CUP_SCORING, calibration, roundSettings })
  expect(snapshot.timing).toBeUndefined()
  const changed = await prepareCupDraft({ ...mixed, calibration: { ...calibration, driftPoints: 121 } }, now, validate)
  expect(changed.id).not.toBe(draft.id)
  expect(cupSnapshotRevision(snapshotFromDraft(changed))).not.toBe(cupSnapshotRevision(snapshot))
  await expect(prepareCupDraft({ ...mixed, calibration: undefined }, now, validate)).rejects.toMatchObject({ status: 400 })
  await expect(prepareCupDraft({ ...mixed, scoring: VERIFIED_CUP_SCORING }, now, validate)).rejects.toMatchObject({ status: 400 })
  await expect(prepareCupDraft({ ...mixed, roundSettings: [roundSettings[0], { ...roundSettings[1], lighting: 'night' }] }, now, validate))
    .rejects.toMatchObject({ status: 400 })
})

it('rejects a creator Drift track during draft validation before freezing a Cup course', async () => {
  const validateDrift = vi.fn<typeof validatePublication>(async content => ({
    valid: true, track: { id: content, name: content }, name: content, routeKind: 'circuit',
    signatureVerified: true, signedReply: false, creatorGhostVerified: false, revision: content, publishable: false,
    ...(content === 'two' ? { driftLayout: { routeKind: 'circuit', laps: 1, seconds: 35, points: [] } } : {}),
  }))
  await expect(prepareCupDraft(input, now, validateDrift)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Round 2') })
})

it('pins each target and clock to its own round and rejects cross-version drafts', async () => {
  const day = { laps: 1, lighting: 'day', weather: 'clear' }
  const drift = { kind: 'drift', driftPoints: 120, driftSeconds: 35 }
  const race = { kind: 'race', raceMicros: 20_000_000 }
  const rounds = [drift, { ...drift, driftSeconds: 60 }, race]
  const lineup = { ...input, scoring: LINEUP_CUP_SCORING, calibration: { rounds }, roundSettings: [day, day, day] }
  const draft = await prepareCupDraft(lineup, now, validate)
  expect(snapshotFromDraft(draft)).toMatchObject({ scoring: LINEUP_CUP_SCORING, calibration: { rounds } })
  const swapped = await prepareCupDraft({ ...lineup, calibration: { rounds: [rounds[1], drift, race] } }, now, validate)
  expect(cupSnapshotRevision(snapshotFromDraft(swapped))).not.toBe(cupSnapshotRevision(snapshotFromDraft(draft)))
  const roundSettings = [{ ...day, lighting: 'night', weather: 'thunderstorm' }, { ...day, weather: 'snowstorm' }, day]
  const configured = await prepareCupDraft({ ...lineup, roundSettings }, now, validate)
  expect(snapshotFromDraft(configured)).toMatchObject({ roundSettings, calibration: { rounds } })
  expect(configured.id).not.toBe(draft.id)
  expect(cupSnapshotRevision(snapshotFromDraft(configured))).not.toBe(cupSnapshotRevision(snapshotFromDraft(draft)))
  for (const change of [{ scoring: MIXED_CUP_SCORING }, { calibration: { rounds: [race] } },
    { roundSettings: [{ ...day, weather: 'fog' }, day, day] }])
    await expect(prepareCupDraft({ ...lineup, ...change }, now, validate)).rejects.toMatchObject({ status: 400 })
})
