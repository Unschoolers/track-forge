import type { AppCommand, AppOverlay, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { FORGE_PASS, forgeSpinSourceId, forgeLevel, forgeSpinCount, isForgeActive, type ForgeSpin } from '@/domain/progression/forgePass'
import { periodIds } from '@/domain/progression/quests'
import { confirmWheelReceipt } from '@/domain/progression/forgePassReceipt'
import { createForgePassModal, type ForgePassProps } from '@/ui/modals/forgePassModal'
import { createPromotionModal, shouldShowPromotion, winterPromotion } from '@/ui/modals/promotion'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'
import { canShowRehearsalControls, isExpectedRehearsalTransition, type RehearsalAccount, type RehearsalAction } from './rehearsalTransition'

type CampaignOverlay = Extract<AppOverlay, { type: 'promotion' | 'forge-pass' }>

const campaigns = [{
  promotion: winterPromotion,
  eligible: (state: AppSnapshot, cloud: CloudProgressPort) =>
    Boolean(cloud.spinForgeWheel) && forgeLevel(state.quests?.forgePass) !== FORGE_PASS.levels,
  action: { type: 'open-forge-pass' } satisfies AppCommand,
}]

export function activeSeasonRehearsal(cloud: CloudProgressPort | undefined, now: number): boolean {
  const run = cloud?.snapshot()?.rehearsal
  return Boolean(run && now < run.expiresAt)
}

export function showForgeShortcut(state: AppSnapshot, cloud: CloudProgressPort | undefined): boolean {
  if (!state.quests || !cloud?.spinForgeWheel) return false
  const pass = state.quests.forgePass
  const now = Date.now()
  const account = cloud.snapshot()
  const rehearsal = account?.accountKind === 'registered' && account.rehearsalAvailable &&
    Boolean(cloud.startSeasonRehearsal) && now < FORGE_PASS.startsAt
  return isForgeActive(now) || Boolean(rehearsal) || activeSeasonRehearsal(cloud, now) || Boolean(pass && forgeSpinCount(pass))
}

/** Let mandatory updates, account prompts and pending awards take priority over optional promotions. */
export function offerHomePromotion(state: AppSnapshot, controller: UiControllerPort, cloud: CloudProgressPort | undefined, available: () => boolean) {
  if (state.mode !== 'home' || state.overlay.type !== 'none' || !state.quests || state.quests.readOnly || !cloud) return
  const account = cloud.snapshot()
  if (account?.accountKind !== 'registered') return
  const owner = account.userId
  const match = campaigns.find(item => item.eligible(state, cloud) && shouldShowPromotion(item.promotion, owner, Date.now()))
  if (!match) return
  queueMicrotask(() => {
    if (!available() || controller.snapshot() !== state || cloud.snapshot()?.userId !== owner) return
    controller.dispatch({ type: 'open-promotion', campaign: match.promotion.id, owner })
  })
}

export function reuseCampaign(previous: AppSnapshot | undefined, state: AppSnapshot, root: HTMLElement): boolean {
  return (state.overlay.type === 'forge-pass' || state.overlay.type === 'promotion') &&
    previous?.overlay === state.overlay && Boolean(root.querySelector('.forge-pass, .promotion-modal'))
}

async function spinWheel(cloud: CloudProgressPort, owner: string, request: ForgeSpin | readonly ForgeSpin[]) {
  const epoch = cloud.accountEpoch?.()
  if (cloud.snapshot()?.userId !== owner) throw new Error('Sign in to spin the wheel.')
  const account = await ('day' in request ? cloud.spinForgeWheel?.(request) : cloud.spinForgeWheelBatch?.(request))
  if (!account) throw new Error('Paint wheel unavailable.')
  if (account.userId !== owner || cloud.snapshot()?.userId !== owner || epoch !== cloud.accountEpoch?.()) {
    throw new Error('Account changed. Reopen the pass.')
  }
  return account
}

function rehearsalControls(cloud: CloudProgressPort, controller: UiControllerPort,
  overlay: Extract<CampaignOverlay, { type: 'forge-pass' }>, now: number): ForgePassProps['rehearsal'] {
  const account = cloud.snapshot()
  if (!account || !canShowRehearsalControls(account, now)) return undefined
  const active = activeSeasonRehearsal(cloud, now)
  const initialEpoch = cloud.accountEpoch?.()
  const runId = account.rehearsal?.runId
  const run = async (kind: RehearsalAction, action: () => Promise<RehearsalAccount>) => {
    const current = cloud.snapshot()
    if (initialEpoch === undefined || cloud.accountEpoch?.() !== initialEpoch ||
        current?.userId !== overlay.owner || current.rehearsal?.runId !== runId ||
        controller.snapshot().overlay !== overlay)
      throw new Error('Account changed. Reopen the pass.')
    const result = await action()
    const before = { owner: overlay.owner, epoch: initialEpoch, runId }
    const after = { result, current: cloud.snapshot(), epoch: cloud.accountEpoch?.() }
    if (!isExpectedRehearsalTransition(kind, before, after) || controller.snapshot().overlay !== overlay)
      throw new Error('Account changed. Reopen the pass.')
    controller.dispatch({ type: 'close-overlay' })
    if (kind !== 'close') controller.dispatch({ type: 'open-forge-pass' })
  }
  const start = cloud.startSeasonRehearsal?.bind(cloud)
  const advance = cloud.advanceSeasonRehearsal?.bind(cloud)
  const close = cloud.closeSeasonRehearsal?.bind(cloud)
  if (!active) return start ? { active: false, start: () => run('start', start) } : undefined
  return {
    active: true, expiresAt: account.rehearsal?.expiresAt,
    ...(advance ? { advance: () => run('advance', advance) } : {}),
    ...(close ? { close: () => run('close', close) } : {}),
  }
}

export function renderCampaign(overlay: CampaignOverlay, controller: UiControllerPort, runtime: Pick<UiRuntime, 'cloudProgress' | 'feedback' | 'readCardFraming'>, close: () => void) {
  const now = Date.now()
  const cloud = runtime.cloudProgress
  const account = cloud?.snapshot()
  if (!cloud || account?.userId !== overlay.owner || !account.progress) return undefined
  if (overlay.type === 'promotion') {
    const campaign = campaigns.find(item => item.promotion.id === overlay.campaign)
    if (!campaign) throw new Error('Unknown Home promotion.')
    return createPromotionModal(campaign.promotion, overlay.owner, now, close, () => controller.dispatch(campaign.action))
  }
  const { forgePass, ledger, featuredPaintCar } = account.progress
  function request(spins: ForgeSpin | readonly ForgeSpin[]) {
    if (!cloud || cloud.snapshot()?.progress?.featuredPaintCar !== featuredPaintCar || periodIds(now).weekly !== periodIds(Date.now()).weekly) {
      throw new Error('Wheel odds have changed. Refresh your account and reopen the pass.')
    }
    return spinWheel(cloud, overlay.owner, spins)
  }
  return createForgePassModal({
    now, close, readCardFraming: runtime.readCardFraming, daily: ledger.daily, progress: forgePass, featured: featuredPaintCar ?? null,
    rehearsal: rehearsalControls(cloud, controller, overlay, now),
    spin: async spin => {
      const result = await request(spin)
      return confirmWheelReceipt(spin, result.progress?.forgePass, result.transaction)
    },
    spinTen: cloud.spinForgeWheelBatch && (async spins => {
      // The wire decoder validates the ten ledger receipts before accepting the snapshot.
      const result = await request(spins)
      const colors = new Map(result.progress?.forgePass?.spins.map(slot => [forgeSpinSourceId(slot), slot.color]))
      return spins.map(slot => {
        const color = colors.get(forgeSpinSourceId(slot))
        if (!color) throw new Error('Missing wheel result. Reopen the pass.')
        return color
      })
    }),
    feedback: emphasis => runtime.feedback.handle({ type: 'ui', emphasis }),
    quests: () => controller.dispatch({ type: 'open-quests' }),
  })
}
