import { describe, expect, it, vi } from 'vitest'
import { AppNavigation } from '@/application/appNavigation'
import type { AppOverlay, AppSnapshot } from '@/application/appState'
import { verifyArcadeScore } from '@/application/playground/arcadeVerification'
import { GarageFlow } from '@/application/race/garageFlow'
import { DEFAULT_TERRAIN_BRUSH_RADIUS } from '@/domain/config'
import { createEditorState } from '@/domain/editor/editorState'
import type { ArcadeBoard, ArcadeCard } from '@/domain/playground/arcade'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'

const card: ArcadeCard = { kind: 'coin-rush', name: 'Gold Rush', revision: 'revision1' }

function setup(overlay: AppOverlay, mode: AppSnapshot['mode'] = 'home') {
  let state: AppSnapshot = {
    mode, overlay, paused: false, currentTrack: null, tracks: [], scoresByTrack: {}, notice: null,
    editor: createEditorState(),
    editorUi: { tool: 'draw', surface: 'street', structure: 'overpass', terrainBrush: { mode: 'raise', radius: DEFAULT_TERRAIN_BRUSH_RADIUS },
      grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null },
    preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
  }
  const refreshCloudGameplay = vi.fn()
  const dependencies = {
    snapshot: () => state,
    update: (next: AppSnapshot) => { state = next },
    preferencesStore: { load: () => state.preferences, save: vi.fn(() => true) },
    nearby: undefined,
    cloud: { refreshCloudGameplay, clearError: vi.fn(), cloudOwner: () => undefined,
      economyAvailable: () => false, runCloudMutation: vi.fn(), busy: false },
  }
  const garage = new GarageFlow({ ...dependencies, nearbyActive: () => false, rememberRace: vi.fn(),
    raceSession: { start: vi.fn(), restart: vi.fn(), abandon: vi.fn(), stop: vi.fn(), resetPlayer: vi.fn(), setPaused: vi.fn(),
      advance: vi.fn(), snapshot: vi.fn(), subscribe: vi.fn(), destroy: vi.fn() } })
  const navigation = new AppNavigation({ ...dependencies, library: { select: vi.fn() },
    trackFlow: { openEditor: vi.fn(), selectTrackForRace: vi.fn(), librarySnapshot: vi.fn() },
    editor: { cancelExit: vi.fn() }, nearbyFlow: { activeRace: false, closeNearbyOverlay: () => false },
    race: { resolveLastRace: vi.fn() }, cupFlow: { previousTrack: null }, identity: { setPlayerName: vi.fn() },
    hasPersonalSync: false, dispatch: vi.fn() })
  return { garage, navigation, snapshot: dependencies.snapshot, refreshCloudGameplay }
}

describe('Arcade Garage navigation', () => {
  it.each([['Race', {}], ['Paint', { restoreTab: 'paint' }]] as const)('opens Garage on %s and returns to Arcade', (_, tab) => {
    const selection: AppOverlay = { type: 'arcade', card }
    const { garage, navigation, snapshot, refreshCloudGameplay } = setup(selection)
    const preferences = snapshot().preferences

    garage.dispatch({ type: 'open-garage', returnTo: 'arcade', car: 'green', ...tab })
    const opened = snapshot().overlay
    expect(opened).toEqual({ type: 'garage', returnTo: 'arcade', car: 'green', arcadeReturn: selection, ...tab })
    expect(refreshCloudGameplay).toHaveBeenCalledOnce()

    garage.dispatch({ type: 'open-shop', car: 'green', draft: DEFAULT_PLAYER_BUILDS })
    expect(snapshot().overlay).toBe(opened)
    navigation.dispatch({ type: 'close-overlay' })
    expect(snapshot().overlay).toBe(selection)
    expect(snapshot().preferences).toBe(preferences)
  })

  it('requires Arcade to be open on Home', () => {
    const inRace = setup({ type: 'arcade', card }, 'race')
    const onHome = setup({ type: 'none' })

    for (const { garage, snapshot, refreshCloudGameplay } of [inRace, onHome]) {
      const before = snapshot()
      garage.dispatch({ type: 'open-garage', returnTo: 'arcade', car: 'green' })
      expect(snapshot()).toBe(before)
      expect(refreshCloudGameplay).not.toHaveBeenCalled()
    }
  })

  it('waits for verification and preserves the completed run on return', async () => {
    const selection: AppOverlay = { type: 'arcade', card, proof: { controls: [] },
      result: { count: 1, remaining: 25, collected: new Set([1]), outcome: 'complete' } }
    const { garage, navigation, snapshot, refreshCloudGameplay } = setup(selection)
    const board: ArcadeBoard = { revision: card.revision, entries: [] }
    const client = { ranked: () => true, submit: vi.fn(async () => board) }
    const verification = verifyArcadeScore(selection, client)

    garage.dispatch({ type: 'open-garage', returnTo: 'arcade', car: 'green' })
    expect(snapshot().overlay).toBe(selection)
    expect(refreshCloudGameplay).not.toHaveBeenCalled()

    await expect(verification).resolves.toBe(board)
    garage.dispatch({ type: 'open-garage', returnTo: 'arcade', car: 'green' })
    expect(snapshot().overlay.type).toBe('garage')
    navigation.dispatch({ type: 'close-overlay' })

    const returned = snapshot().overlay
    expect(returned).toBe(selection)
    if (returned.type !== 'arcade') throw new Error('Expected Arcade after closing Garage')
    expect(verifyArcadeScore(returned, client)).toBe(verification)
    expect(client.submit).toHaveBeenCalledOnce()
  })
})
