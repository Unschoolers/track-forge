import { describe, expect, it } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { createEditorState } from '@/domain/editor/editorState'
import { newQuestLedger } from '@/domain/progression/quests'
import { weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { formatCupTimeLeft, homeCupTheme } from '@/ui/screens/homeCupEvent'

const now = Date.UTC(2026, 11, 14, 12)
const week = weeklyCupId(now)
const snapshot = weeklyCup(week)
const configuration = {
  schemaVersion: 1 as const, source: 'published' as const, revision: 'a'.repeat(64),
  snapshot, displayTitle: 'Published event',
  effectiveWindow: { startsAt: now - 60_000, endsAt: now + 3_600_000 },
}
const state: AppSnapshot = {
  mode: 'home', paused: false, overlay: { type: 'none' }, tracks: [], currentTrack: null,
  editor: createEditorState([], []),
  editorUi: { tool: 'draw', surface: 'street', structure: 'overpass', terrainBrush: { mode: 'raise', radius: 48 },
    grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null },
  preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
  scoresByTrack: {}, notice: null,
}

describe('home Cup event', () => {
  it('uses the active published title, car and effective deadline', () => {
    const theme = homeCupTheme({ ...state, weeklyCupMenu: { status: 'ready', week, configuration, courses: [] } }, now)
    expect(theme).toEqual({ car: snapshot.car, subtitle: 'Published event', endsAt: configuration.effectiveWindow.endsAt })
  })

  it('uses the snapshot deadline when no effective window exists', () => {
    const plain = { schemaVersion: 1 as const, source: 'published' as const, revision: 'a'.repeat(64), snapshot }
    expect(homeCupTheme({ ...state, weeklyCupMenu: { status: 'ready', week, configuration: plain, courses: [] } }, now).endsAt)
      .toBe(snapshot.endsAt)
  })

  it('never projects an expired or unconfirmed cloud deadline', () => {
    const quests = { ledger: newQuestLedger(now), error: null, source: 'cloud' as const, featuredPaintCar: 'green' as const }
    const ready = { status: 'ready' as const, week, configuration, courses: [] }
    expect(homeCupTheme({ ...state, quests, weeklyCupMenu: ready }, configuration.effectiveWindow.endsAt))
      .toEqual({ car: 'green', subtitle: 'Weekly prizes' })
    expect(homeCupTheme({ ...state, quests, weeklyCupMenu: { status: 'loading', week } }, now).endsAt).toBeUndefined()
    expect(homeCupTheme({ ...state, quests }, now).endsAt).toBeUndefined()
  })

  it('uses the bundled offline calendar only when no remote menu is pending', () => {
    expect(homeCupTheme(state, now)).toEqual({ car: snapshot.car, subtitle: snapshot.title, endsAt: snapshot.endsAt })
    expect(homeCupTheme({ ...state, weeklyCupMenu: { status: 'unavailable', week } }, now).endsAt).toBeUndefined()
  })
})

describe('Cup time remaining', () => {
  it.each([
    [((2 * 24 + 4) * 60 + 25) * 60_000, '2d 4h left'],
    [(5 * 60 + 23) * 60_000, '5h 23m left'],
    [23 * 60_000, '23m left'],
    [59_999, '<1m left'],
  ])('formats %i milliseconds', (remaining, expected) => {
    expect(formatCupTimeLeft(now + remaining, now)).toBe(expected)
  })

  it('hides expired and invalid deadlines', () => {
    expect(formatCupTimeLeft(now, now)).toBeUndefined()
    expect(formatCupTimeLeft(now - 1, now)).toBeUndefined()
    expect(formatCupTimeLeft(Number.NaN, now)).toBeUndefined()
    expect(formatCupTimeLeft(Infinity, now)).toBeUndefined()
  })
})
