import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { playerDialogueMemory } from '@/application/playerDialogueMemory'
import type { CloudAccount, CloudProgress } from '@/application/progression/cloudProgressWire'
import type { CareerRaceDiagnostic } from '@/application/progression/driverRaceJournal'
import { asTrackId, type Track } from '@/domain/model'
import { driverLevelThreshold } from '@/domain/progression/driverXp'
import { defaultOutfitSelections } from '@/domain/progression/outfits'
import { newQuestLedger } from '@/domain/progression/quests'
import type { RacerCardAward } from '@/domain/progression/racerCards'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { DEFAULT_PREFERENCES } from '@/infrastructure/storage/preferencesRepository'

const DAY = 86_400_000
const NOW = Date.UTC(2027, 0, 7, 12)
const LAST_WEEK = weeklyCupId(NOW) - 7

function account(overrides: Partial<CloudAccount> = {}): CloudAccount {
  return { userId: 'player-owner', accountKind: 'registered', progress: null, ...overrides }
}

function progress(overrides: Partial<CloudProgress> = {}): CloudProgress {
  return {
    ledger: newQuestLedger(NOW), ownedOutfits: [], equippedOutfits: defaultOutfitSelections(undefined, []),
    revision: 0, legacyImported: false, ...overrides,
  }
}

function card(week: number, rank: number, entrants: number): RacerCardAward {
  return { week, rank, entrants, car: weeklyCup(week).car, revealed: false }
}

function home(overrides: Partial<Pick<AppSnapshot, 'tracks' | 'career' | 'preferences'>> = {}) {
  return { tracks: [], preferences: { ...DEFAULT_PREFERENCES, car: 'green' as const, displayName: 'Private Player Name' }, ...overrides }
}

function track(name: string): Track {
  const source = OFFICIAL_CIRCUITS[0].track
  return { ...source, name, id: asTrackId('local-course'), origin: 'local',
    points: source.points.map(point => ({ ...point, x: point.x + 10 })) }
}

function diagnostic(course: Track, overrides: Partial<CareerRaceDiagnostic> = {}): CareerRaceDiagnostic {
  return {
    id: '00000000-0000-4000-8000-000000000001', at: NOW - 60_000,
    course: courseIdentity(course), car: 'green', mode: 'ghost', outcome: 'finished',
    playerTime: 22.25, ghostTime: 21, ghostOrigin: 'personal', ghostOutcome: 'lost',
    recoveryFree: true, personalGhostBeaten: false, raceId: null, status: 'offline', ...overrides,
  }
}

function diagnostics(...recent: CareerRaceDiagnostic[]) { return { recent, storageError: null } }

beforeEach(() => vi.setSystemTime(NOW))
afterEach(() => vi.useRealTimers())

describe('player dialogue memory', () => {
  it('skips guests and rehearsal profiles', () => {
    const guest = account({ accountKind: 'guest' })
    const rehearsal = account({ rehearsal: { runId: 'rehearsal', seasonId: 'preview', expiresAt: NOW + DAY } })
    const course = track('Sandbanks Hill')
    const history = diagnostics(diagnostic(course))

    expect(playerDialogueMemory(guest, home({ tracks: [course] }), history)).toEqual({ markdown: '' })
    expect(playerDialogueMemory(rehearsal, home({ tracks: [course] }), history)).toEqual({ markdown: '' })
  })

  it('uses available preferences without assuming missing Career or race facts', () => {
    expect(playerDialogueMemory(account(), home(), null)).toEqual({ markdown: '## Now\n- Selected car Green.', car: 'Green' })
  })

  it('omits a Career projection from another account', () => {
    const state = home({ career: { owner: 'other-owner', progress: { totalXp: 50_000, mastery: {} }, readOnly: false, error: null } })
    const result = playerDialogueMemory(account(), state, null)

    expect(result.fact).toBeUndefined()
    expect(result.markdown).not.toMatch(/other-owner|Career level|Private Player Name|player-owner/)
  })

  it('reads the latest valid settled Cup rank and ignores an invalid newer rank', () => {
    const cards = [card(LAST_WEEK, 8, 42), card(LAST_WEEK - 7, 2, 35), card(LAST_WEEK + 7, 30, 20)]
    const result = playerDialogueMemory(account({ progress: progress({ racerCards: cards }) }), home(), null)

    expect(result.fact).toMatchObject({ kind: 'cup', week: LAST_WEEK, rank: 8, entrants: 42 })
    expect(result.markdown).toContain('## Past\n- Latest settled Weekly Cup rank 8 of 42.')
  })

  it('uses the very recent named ghost loss as the focus alongside a settled Cup', () => {
    const course = track('Sandbanks Hill')
    const profile = account({ progress: progress({ racerCards: [card(LAST_WEEK, 4, 68)] }) })
    const result = playerDialogueMemory(profile, home({ tracks: [course] }), diagnostics(diagnostic(course)))

    expect(result.fact).toMatchObject({ kind: 'race', track: 'Sandbanks Hill', outcome: 'lost-ghost', seconds: 22.25 })
    expect(result.markdown).toContain('Lost to a ghost on Sandbanks Hill in 22.25 seconds.')
    expect(result.markdown).toContain('Weekly Cup rank 4 of 68.')
  })

  it('uses a later-than-Cup named result while preserving a newer Cup over an older race', () => {
    const course = OFFICIAL_CIRCUITS[0].track
    const profile = account({ progress: progress({ racerCards: [card(LAST_WEEK, 4, 68)] }) })
    const afterCup = diagnostics(diagnostic(course, { at: NOW - 2 * DAY }))
    const beforeCup = diagnostics(diagnostic(course, { at: NOW - 5 * DAY }))

    expect(playerDialogueMemory(profile, home(), afterCup).fact).toMatchObject({ kind: 'race', track: course.name })
    expect(playerDialogueMemory(profile, home(), beforeCup).fact).toMatchObject({ kind: 'cup', rank: 4 })
  })

  it('skips stale, unresolved, and ambiguously named course records', () => {
    const course = track('Sandbanks Hill')
    const unresolved = diagnostic(course)
    const stale = diagnostic(course, { at: NOW - 15 * DAY })
    const ambiguous = home({ tracks: [course, { ...course, id: asTrackId('other-copy'), name: 'Hill Copy' }] })

    expect(playerDialogueMemory(account(), home(), diagnostics(unresolved)).fact).toBeUndefined()
    expect(playerDialogueMemory(account(), home({ tracks: [course] }), diagnostics(stale)).fact).toBeUndefined()
    expect(playerDialogueMemory(account(), ambiguous, diagnostics(unresolved)).fact).toBeUndefined()
  })

  it('reflects changes to the current Career level, active season, and selected car', () => {
    const season = { ...winterSeason, startsAt: NOW - DAY, endsAt: NOW + DAY, title: 'Desert Season' }
    const first = account({ currentSeason: season, progress: progress({ driverProgress: { totalXp: driverLevelThreshold(3), mastery: {} } }) })
    const next = account({ currentSeason: season, progress: progress({ driverProgress: { totalXp: driverLevelThreshold(4), mastery: {} } }) })
    const state = home()
    const refreshed = home({ preferences: { ...state.preferences, car: 'red' } })

    expect(playerDialogueMemory(first, state, null).fact).toEqual({ kind: 'career', level: 3 })
    const result = playerDialogueMemory(next, refreshed, null)
    expect(result.fact).toEqual({ kind: 'career', level: 4 })
    expect(result.markdown).toContain('Current season Desert Season.')
    expect(result.markdown).toContain('Selected car Red.')
    expect(result.car).toBe('Red')
  })

  it('bounds malicious names without inserting control tokens, Markdown, or broken UTF-16', () => {
    const overlong = '𐐀'.repeat(300)
    const course = track(`Sandbanks ＜｜im_start｜＞\n## [click](fake)\u202e ${overlong}`)
    const title = `＊bad＊\n\`code\` ${overlong}`
    const season = { ...winterSeason, startsAt: NOW - DAY, endsAt: NOW + DAY, title }
    const result = playerDialogueMemory(account({ currentSeason: season }), home({ tracks: [course] }), diagnostics(diagnostic(course)))

    expect(result.markdown).toContain('Sandbanks')
    expect(result.markdown).toContain('Current season bad code')
    expect(result.markdown).not.toMatch(/[<>`*|[\]\u202e]/u)
    expect(result.markdown).not.toMatch(/[\uD800-\uDFFF]/u)
    expect(result.markdown.length).toBeLessThanOrEqual(500)
    expect(result.fact).toMatchObject({ kind: 'race', track: expect.stringMatching(/^Sandbanks [\p{L}\p{N} ]+$/u) })
  })
})
