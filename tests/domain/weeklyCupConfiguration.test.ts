import { expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { VERIFIED_CUP_SCORING, TUNED_CUP_SCORING, cupAllowsTuning, isVerifiedCup, cupDisplayTitle, cupExtraReward, cupSnapshotRevisionPayload, decodeCupSnapshot, decodeWeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'

const cup = weeklyCup(WEEKLY_CUP_START + 7)

it('accepts a valid remote lineup even when the bundled calendar differs', () => {
  const remote = { ...cup, trackIds: ['official-one', 'official-two', 'official-three'] }
  const value = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: remote }
  expect(decodeWeeklyCupConfiguration(JSON.parse(JSON.stringify(value)))).toEqual(value)
})

it('rejects inconsistent times, tracks, rewards, and unsupported protocol versions', () => {
  for (const patch of [{ endsAt: cup.endsAt + 1 }, { trackIds: ['official-one', 'official-one', 'official-two'] },
    { car: 'blue' }, { reward: 'blue:world-cup-racer' }, { extraReward: { skinId: 'yellow:vintage', topRank: 4 } },
    { special: '' }, { title: ' ' }])
    expect(decodeCupSnapshot({ ...cup, ...patch })).toBeUndefined()
  expect(decodeWeeklyCupConfiguration({ schemaVersion: 2, revision: 'a'.repeat(64), source: 'published', snapshot: cup })).toBeUndefined()
  expect(decodeWeeklyCupConfiguration({ schemaVersion: 1, revision: 'invalid', source: 'published', snapshot: cup })).toBeUndefined()
})

it('binds the canonical revision payload to the exact settings and round order', () => {
  const payload = cupSnapshotRevisionPayload(cup)
  expect(cupSnapshotRevisionPayload({ ...cup })).toBe(payload)
  expect(cupSnapshotRevisionPayload({ ...cup, trackIds: [...cup.trackIds].reverse() })).not.toBe(payload)
  expect(cupSnapshotRevisionPayload({ ...cup, title: 'Another Cup' })).not.toBe(payload)
  expect(cupSnapshotRevisionPayload({ ...cup, extraReward: undefined })).not.toBe(payload)
})

it('decodes effective time independently of the immutable revision payload', () => {
  const value = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: cup }
  const effectiveWindow = { startsAt: cup.startsAt - 1000, endsAt: cup.endsAt }
  expect(decodeWeeklyCupConfiguration({ ...value, effectiveWindow })?.effectiveWindow).toEqual(effectiveWindow)
  expect(decodeWeeklyCupConfiguration({ ...value, effectiveWindow: { ...effectiveWindow, endsAt: cup.endsAt + 1 } })).toBeUndefined()
  expect(decodeWeeklyCupConfiguration({ ...value, effectiveWindow: { ...effectiveWindow, startsAt: cup.startsAt + 1 } })).toBeUndefined()
})

it('keeps a corrected display title outside the immutable revision and rejects invalid overrides', () => {
  const value = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: cup }
  const renamed = decodeWeeklyCupConfiguration({ ...value, displayTitle: 'Green Monster' })
  if (!renamed) throw new Error('Expected valid title correction.')
  expect(cupDisplayTitle(renamed)).toBe('Green Monster')
  expect(renamed.snapshot).toEqual(cup)
  expect(cupSnapshotRevisionPayload(renamed.snapshot)).toBe(cupSnapshotRevisionPayload(cup))
  expect(renamed.revision).toBe(value.revision)
  for (const displayTitle of ['', '   ', ' Too much space ', 'a'.repeat(81), 'a\nb', 123, null])
    expect(decodeWeeklyCupConfiguration({ ...value, displayTitle })).toBeUndefined()
})

it('keeps historical revision bytes and binds the exact configured round settings to new revisions', () => {
  const legacy = JSON.stringify([1, cup.week, cup.trackIds, cup.car, cup.special, cup.title,
    cup.extraReward ? [cup.extraReward.skinId, cup.extraReward.topRank] : null, cup.reward, cup.podiumReward, cup.startsAt, cup.endsAt])
  expect(cupSnapshotRevisionPayload(cup)).toBe(legacy)
  const settings = [{ laps: 5, lighting: 'night', weather: 'snowstorm' }] as const
  const configured = { ...cup, trackIds: ['official-one'], roundSettings: settings }
  expect(decodeCupSnapshot(configured)).toEqual(configured)
  expect(cupSnapshotRevisionPayload(configured)).not.toBe(cupSnapshotRevisionPayload({ ...configured,
    roundSettings: [{ ...settings[0], weather: 'clear' }] }))
  expect(decodeCupSnapshot({ ...configured, roundSettings: [] })).toBeUndefined()
  expect(decodeCupSnapshot({ ...configured, roundSettings: [{ ...settings[0], laps: 11 }] })).toBeUndefined()
  expect(decodeCupSnapshot({ ...configured, trackIds: Array.from({ length: 13 }, (_, index) => `official-${index}`) })).toBeUndefined()
})


it('binds verified scoring to a distinct immutable revision and rejects unknown contracts', () => {
  const verified = { ...cup, scoring: VERIFIED_CUP_SCORING }
  expect(decodeCupSnapshot(verified)).toEqual(verified)
  expect(cupSnapshotRevisionPayload(verified)).not.toBe(cupSnapshotRevisionPayload(cup))
  const settings = [{ laps: 2, lighting: 'day', weather: 'clear' }] as const
  const configured = { ...verified, trackIds: ['official-one'], roundSettings: settings }
  expect(decodeCupSnapshot(configured)).toEqual(configured)
  expect(cupSnapshotRevisionPayload(configured)).not.toBe(cupSnapshotRevisionPayload({ ...cup, trackIds: configured.trackIds, roundSettings: settings }))
  expect(cupSnapshotRevisionPayload(configured)).not.toBe(cupSnapshotRevisionPayload({ ...configured, roundSettings: [{ ...settings[0], laps: 3 }] }))
  for (const scoring of ['legacy-v1', 'verified-v2', null, true, 1]) {
    expect(decodeCupSnapshot({ ...cup, scoring })).toBeUndefined()
  }
  const configuration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: verified }
  expect(decodeWeeklyCupConfiguration(configuration)).toEqual(configuration)
  expect(decodeWeeklyCupConfiguration({ ...configuration, source: 'bundled' })).toBeUndefined()
})

it('keeps stock verified revisions byte-identical and identifies the distinct tuned contract', () => {
  const stock = { ...cup, scoring: VERIFIED_CUP_SCORING }
  const tuned = { ...cup, scoring: TUNED_CUP_SCORING }
  const legacy = [1, cup.week, cup.trackIds, cup.car, cup.special, cup.title,
    cup.extraReward ? [cup.extraReward.skinId, cup.extraReward.topRank] : null, cup.reward, cup.podiumReward, cup.startsAt, cup.endsAt]
  expect(cupSnapshotRevisionPayload(stock)).toBe(JSON.stringify([...legacy, ['scoring', 'verified-v1', null]]))
  expect(cupSnapshotRevisionPayload(tuned)).toBe(JSON.stringify([...legacy, ['scoring', 'verified-tuned-v1', null]]))
  expect(decodeCupSnapshot(tuned)).toEqual(tuned)
  expect(isVerifiedCup(tuned)).toBe(true)
  expect(cupAllowsTuning(tuned)).toBe(true)
  expect(cupAllowsTuning(stock)).toBe(false)
  expect(cupAllowsTuning(cup)).toBe(false)
  const configuration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: tuned }
  expect(decodeWeeklyCupConfiguration(configuration)).toEqual(configuration)
  expect(decodeWeeklyCupConfiguration({ ...configuration, source: 'bundled' })).toBeUndefined()
})

it('adds, replaces and removes a scheduled skin reward without changing the immutable revision', () => {
  const snapshot = { ...cup, scoring: VERIFIED_CUP_SCORING }
  const value = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot }
  const replacement = { skinId: 'yellow:vintage', topRank: 1 }
  const payload = cupSnapshotRevisionPayload(snapshot)
  const cases = [
    { override: undefined, expected: snapshot.extraReward },
    { override: replacement, expected: replacement },
    { override: null, expected: undefined },
  ]
  for (const entry of cases) {
    const decoded = decodeWeeklyCupConfiguration({ ...value, rewardOverride: entry.override })
    if (!decoded) throw new Error('Expected valid reward override.')
    expect(cupExtraReward(decoded)).toEqual(entry.expected)
    expect(cupSnapshotRevisionPayload(decoded.snapshot)).toBe(payload)
    expect(decoded.revision).toBe(value.revision)
    expect(decoded.rewardOverride).toEqual(entry.override)
  }
  const noReward = { ...snapshot, extraReward: undefined }
  const added = decodeWeeklyCupConfiguration({ ...value, snapshot: noReward, rewardOverride: replacement })
  if (!added) throw new Error('Expected valid additional prize.')
  expect(cupExtraReward(added)).toEqual(replacement)
  expect(cupSnapshotRevisionPayload(added.snapshot)).toBe(cupSnapshotRevisionPayload(noReward))
})

it('rejects bundled or invalid scheduled reward overrides', () => {
  const value = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: cup }
  for (const rewardOverride of [true, [], {}, { skinId: 'green:monster-truck', topRank: 3 },
    { skinId: 'yellow:vintage', topRank: 4 }, { skinId: 'yellow:missing', topRank: 1 }])
    expect(decodeWeeklyCupConfiguration({ ...value, rewardOverride })).toBeUndefined()
  expect(decodeWeeklyCupConfiguration({ ...value, source: 'bundled', rewardOverride: null })).toBeUndefined()
  expect(decodeWeeklyCupConfiguration({ ...value, source: 'bundled',
    rewardOverride: { skinId: 'yellow:vintage', topRank: 3 } })).toBeUndefined()
})

it('decodes published racer previews without changing the competition revision', () => {
  const racerReward = { id: 'precision-driver', label: 'Precision Driver', revision: 'b'.repeat(64),
    avatar: { car: 'red', rarity: 'Common' } }
  const config = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: cup, racerReward }
  const decoded = decodeWeeklyCupConfiguration(config)
  expect(decoded).toEqual(config)
  expect(cupSnapshotRevisionPayload(decoded?.snapshot ?? cup)).toBe(cupSnapshotRevisionPayload(cup))
  expect(decodeWeeklyCupConfiguration({ ...config, source: 'bundled' })).toBeUndefined()
  for (const invalid of [null, {}, { ...racerReward, revision: 'invalid' }, { ...racerReward, extra: true }])
    expect(decodeWeeklyCupConfiguration({ ...config, racerReward: invalid })).toBeUndefined()
})

it.each([VERIFIED_CUP_SCORING, TUNED_CUP_SCORING])('binds exact timing to a distinct %s revision', scoring => {
  const previous = { ...cup, scoring }
  const precise = { ...previous, timing: 'microseconds' as const }
  expect(decodeCupSnapshot(precise)).toEqual(precise)
  expect(cupSnapshotRevisionPayload(precise)).not.toBe(cupSnapshotRevisionPayload(previous))
  expect(decodeCupSnapshot({ ...precise, timing: 'milliseconds' })).toBeUndefined()
  expect(decodeCupSnapshot({ ...cup, timing: 'microseconds' })).toBeUndefined()
  expect(decodeCupSnapshot({ ...precise, calibration: {} })).toBeUndefined()
})
