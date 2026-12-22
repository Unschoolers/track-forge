import type { AppCommand, AppOverlay, AppSnapshot } from '@/application/appState'
import { isShopTrialAppearance } from '@/domain/progression/shopAppearance'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'
import { createPlayerBuilds } from '@/domain/race/playerStatAllocation'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'
import type { RaceSetup } from './raceSessionTypes'
import { SHOP_TRIAL_TRACK } from './shopTrialTrack'

interface TrialProfile {
  readonly owner: string | undefined
  readonly epoch: number | undefined
}

export interface ShopTrialContext {
  readonly profile: TrialProfile
  readonly garage: Extract<AppOverlay, { type: 'garage' }>
  readonly previousTrack: AppSnapshot['currentTrack']
}

interface TrialRequest {
  readonly state: AppSnapshot
  readonly command: Extract<AppCommand, { type: 'test-drive-shop' }>
  readonly profile: TrialProfile
  readonly geometry: TrackGeometryService
  readonly busy: boolean
}

type TrialResult =
  | { readonly kind: 'ready'; readonly context: ShopTrialContext; readonly setup: RaceSetup }
  | { readonly kind: 'blocked'; readonly notice: string }

export function shopTrialAvailable(state: AppSnapshot): boolean {
  const { overlay } = state
  return state.mode === 'home' && overlay.type === 'garage' &&
    (overlay.returnTo === 'home' || overlay.returnTo === 'race-setup') &&
    !overlay.weeklyCup && overlay.raceSetupReturn?.type !== 'inbox' && !state.currentTrack?.inboxChallengeOrigin &&
    !state.cup && !state.cupPractice && !state.rankedRun && !state.shopTrial
}

export function startShopTrial({ state, command, profile, geometry, busy }: TrialRequest): TrialResult {
  const { overlay } = state
  if (overlay.type !== 'garage' || !shopTrialAvailable(state) || busy)
    return { kind: 'blocked', notice: 'Finish or leave the current activity before starting a test drive.' }
  if (command.accountEpoch !== profile.epoch)
    return { kind: 'blocked', notice: 'Your profile changed. Choose a new Shop preview.' }
  const appearance = { ...command.appearance }
  const { car } = appearance
  if (!isShopTrialAppearance(appearance, state.quests?.ledger.paintGarage, equippedVehicleSkin(state.quests, car)))
    return { kind: 'blocked', notice: 'This appearance is unavailable for a test drive.' }
  const { path } = geometry.get(SHOP_TRIAL_TRACK)
  if (!validateTrack(SHOP_TRIAL_TRACK, path.totalLength, path).ready)
    return { kind: 'blocked', notice: 'The Garage Test Circuit is unavailable.' }

  const draft = command.draft ? createPlayerBuilds(command.draft) : overlay.draft
  const tuning = playerTuningForBuild(car, (draft ?? state.preferences.playerBuilds)?.[car])
  return {
    kind: 'ready',
    context: { profile, previousTrack: state.currentTrack,
      garage: { ...overlay, ...(draft ? { draft } : {}), car, restoreShop: appearance } },
    setup: { car, laps: 1, difficulty: 'normal', mode: 'time-trial', shopTrial: appearance,
      lighting: state.raceLighting ?? SHOP_TRIAL_TRACK.lighting,
      ...(tuning ? { playerTuning: tuning } : {}) },
  }
}
