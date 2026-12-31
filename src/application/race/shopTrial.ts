import type { AppCommand, AppOverlay, AppSnapshot } from '@/application/appState'
import { isShopTrialAppearance, shopTrialItem } from '@/domain/progression/shopAppearance'
import { resolveOffer, type ShopConfig } from '@/domain/progression/shopOffers'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'
import { createPlayerBuilds } from '@/domain/race/playerStatAllocation'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'
import type { RaceSetup } from './raceSessionTypes'
import { garageTrialAvailable } from './raceSetup'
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
  readonly config: ShopConfig | undefined
  readonly now: number
}

type TrialResult =
  | { readonly kind: 'ready'; readonly context: ShopTrialContext; readonly setup: RaceSetup }
  | { readonly kind: 'blocked'; readonly notice: string }

export const shopTrialAvailable = garageTrialAvailable

export function startShopTrial({ state, command, profile, geometry, busy, config, now }: TrialRequest): TrialResult {
  const { overlay } = state
  if (overlay.type !== 'garage' || !shopTrialAvailable(state) || busy)
    return { kind: 'blocked', notice: 'Finish or leave the current activity before starting a test drive.' }
  if (command.accountEpoch !== profile.epoch)
    return { kind: 'blocked', notice: 'Your profile changed. Choose a new Shop preview.' }
  const appearance = { ...command.appearance }
  const { car } = appearance
  const item = shopTrialItem(appearance)
  if (!item || !config || !resolveOffer(config, { car, item }, now))
    return { kind: 'blocked', notice: 'This item is currently unavailable for a test drive.' }
  if (!isShopTrialAppearance(appearance, state.quests?.ledger.paintGarage, equippedVehicleSkin(state.quests, car)))
    return { kind: 'blocked', notice: 'This appearance is unavailable for a test drive.' }
  const { path } = geometry.get(SHOP_TRIAL_TRACK)
  if (!validateTrack(SHOP_TRIAL_TRACK, path.totalLength, path).ready)
    return { kind: 'blocked', notice: 'The Garage Test Circuit is unavailable.' }

  return trialSetup(state, overlay, { ...command, appearance }, profile)
}

function trialSetup(state: AppSnapshot, overlay: ShopTrialContext['garage'], command: TrialRequest['command'], profile: TrialProfile): TrialResult {
  const { appearance } = command
  const { car } = appearance
  const draft = command.draft ? createPlayerBuilds(command.draft) : overlay.draft
  const tuning = playerTuningForBuild(car, (draft ?? state.preferences.playerBuilds)?.[car])
  return {
    kind: 'ready',
    context: { profile, previousTrack: state.currentTrack,
      garage: { ...overlay, ...(draft ? { draft } : {}), ...(command.driftDraft ? { driftDraft: command.driftDraft } : {}),
        car, restoreShop: appearance } },
    setup: { car, laps: 1, difficulty: 'normal', mode: 'time-trial', shopTrial: appearance,
      lighting: state.raceLighting ?? SHOP_TRIAL_TRACK.lighting,
      ...(tuning ? { playerTuning: tuning } : {}) },
  }
}
