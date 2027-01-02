import { adminDialogs, reviewButton } from './adminDialog'
import { matchesPracticeCalibration, MAX_DRIFT_POINTS } from '@/domain/race/mixedCup'
import { decodeRacerRef, type RacerRef } from '@/domain/contentStudio/racers'
import { cupSkinLabel } from './contentStudio/cupSkinChoices'
import { cupExtraReward, decodeWeeklyCupConfiguration, isVerifiedCup } from '@/domain/race/weeklyCupConfiguration'
import { decodeCupPublicationPolicy, type CupPublicationPolicy } from '@/domain/race/cupPublicationPolicy'
import { MAX_REPLAY_BYTES, MAX_REPLAY_TICKS } from '@/domain/race/replayContract'
import { formatRaceMicros } from '@/ui/format'
import { element, createUiSurface } from '@/ui/dom'

const targetLabels = {
  future: 'Future week · available to schedule after release checks',
  replaceable: 'Unlocked manifest · eligible for replacement after release checks',
  'legacy-active': 'Active legacy Cup · replacement blocked',
  locked: 'Results locked · replacement blocked',
  completed: 'Completed Cup · replacement blocked',
} as const

type Publish = (body: Record<string, unknown>) => void

export function releasePolicyLabel(policy: CupPublicationPolicy): string {
  return `GitHub APK / EXE ${policy.github}${policy.play === null ? ' · Google Play not released' : ` · Google Play ${policy.play}`}`
}

export function confirmCupRelease(policy: CupPublicationPolicy, operation: string): Promise<boolean> {
  return adminDialogs.confirm(operation + '\n\nConfirm all released clients support server-driven Cups: ' + releasePolicyLabel(policy) +
    '.\nConfirm historical migration verification and compatible-device testing are complete.\nThis changes the live schedule.', 'Update schedule')
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function decodeTarget(value: unknown) {
  if (!record(value) || typeof value.status !== 'string' || !Object.hasOwn(targetLabels, value.status))
    throw new Error('Invalid publication preview.')
  const status = value.status as keyof typeof targetLabels
  const expectedRevision = status === 'future' ? null : value.expectedRevision
  if (status === 'replaceable' && (typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision)))
    throw new Error('Invalid publication preview.')
  return { status, expectedRevision, eligible: status === 'future' || status === 'replaceable' }
}

interface RoundCertificate {
  readonly driftPoints?: number
  readonly timeMicros: number
  readonly verificationMs: number
  readonly ticks: number
  readonly proofBytes: number
}
function boundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum
}
function decodeRoundCertificate(value: unknown): RoundCertificate | null {
  if (value === null) return null
  if (!record(value) || !boundedInteger(value.timeMicros, 1, 300_000_000) ||
      !boundedInteger(value.verificationMs, 0, Number.MAX_SAFE_INTEGER) ||
      !boundedInteger(value.ticks, 1, MAX_REPLAY_TICKS) || !boundedInteger(value.proofBytes, 1, MAX_REPLAY_BYTES))
    throw new Error('Invalid round certificate.')
  if (value.driftPoints !== undefined && !boundedInteger(value.driftPoints, 1, MAX_DRIFT_POINTS)) throw new Error('Invalid Drift points.')
  return { ...(value.driftPoints !== undefined ? { driftPoints: value.driftPoints } : {}), timeMicros: value.timeMicros, verificationMs: value.verificationMs, ticks: value.ticks, proofBytes: value.proofBytes }
}
function decodeCertification(value: unknown, count: number) {
  if (value === undefined) return { complete: false, rounds: Array<RoundCertificate | null>(count).fill(null) }
  if (!record(value) || !Array.isArray(value.rounds) || value.rounds.length !== count ||
      typeof value.physicsVersion !== 'string' || !/^[a-f0-9]{64}$/.test(value.physicsVersion))
    throw new Error('Invalid Cup certification.')
  const rounds = (value.rounds as unknown[]).map(decodeRoundCertificate)
  const complete = rounds.length > 0 && rounds.every(Boolean)
  if (value.complete !== complete) throw new Error('Inconsistent Cup certification.')
  return { complete, rounds, physicsVersion: value.physicsVersion }
}
function appendCertification(panel: HTMLElement, certification: ReturnType<typeof decodeCertification>): void {
  const count = certification.rounds.filter(Boolean).length
  panel.append(element('h3', '', `Server certification · ${count}/${certification.rounds.length}`))
  for (const [index, round] of certification.rounds.entries()) {
    const title = `Round ${index + 1}`
    if (!round) {
      panel.append(element('p', 'admin-muted', `${title} · Not certified`))
      continue
    }
    panel.append(element('p', '', `${title} · Verified · ${round.driftPoints ? `${round.driftPoints} drift pts` : formatRaceMicros(round.timeMicros)}`),
      element('p', 'admin-muted', `Verifier response ${round.verificationMs} ms · ${round.ticks}/${MAX_REPLAY_TICKS} ticks · ${Math.ceil(round.proofBytes / 1024)} KiB proof`))
  }
  if (certification.physicsVersion) panel.append(element('p', 'admin-muted', `Physics ${certification.physicsVersion.slice(0, 12)}`))
}

function decodeStorage(value: Record<string, unknown>) {
  // Verified practice supersedes the optional, client-reported legacy receipt.
  // A legacy receipt is neither necessary nor sufficient to authorize publication.
  if (value.storageReady !== undefined && typeof value.storageReady !== 'boolean') throw new Error('Invalid storage readiness.')
  const storageReady = value.storageReady !== false
  const storageBlocker = typeof value.storageBlocker === 'string' ? value.storageBlocker : undefined
  return { storageReady, storageBlocker }
}

export function decodeCupPublicationPreview(value: unknown, draftId: string) {
  if (!record(value) || value.draftId !== draftId || value.practiceRequired !== true || typeof value.publicationAvailable !== 'boolean')
    throw new Error('Invalid publication preview.')
  const configuration = decodeWeeklyCupConfiguration(value.configuration)
  if (configuration?.source !== 'published') throw new Error('Invalid Cup configuration.')
  const target = decodeTarget(value.target)
  const policy = decodeCupPublicationPolicy(value.releasePolicy)
  const practice = value.practiceRecorded === true
  const certification = decodeCertification(value.certification, configuration.snapshot.trackIds.length)
  if (certification.rounds.some((round, index) => round && !matchesPracticeCalibration(configuration.snapshot.calibration, index, round)))
    throw new Error('The certificates do not match the calibration targets.')
  const { storageReady, storageBlocker } = decodeStorage(value)
  if (value.publicationAvailable && ![policy, certification.complete, target.eligible, storageReady].every(Boolean))
    throw new Error('Invalid publication preview.')
  const racerReward = value.racerReward === undefined ? undefined : decodeRacerRef(value.racerReward)
  return { racerReward, configuration, ...target, policy, practice, certification, storageReady, storageBlocker, available: value.publicationAvailable }
}

export function publicationPreview(value: unknown, draftId: string, publish?: Publish, expectedRacer?: RacerRef | null): HTMLElement {
  const { racerReward, configuration, status, expectedRevision, policy, practice, certification, storageReady, storageBlocker, available } = decodeCupPublicationPreview(value, draftId)
  if (expectedRacer !== undefined && JSON.stringify(racerReward ?? null) !== JSON.stringify(expectedRacer ? decodeRacerRef(expectedRacer) : null)) throw new Error('Publication racer reward could not be verified.')
  const panel = createUiSurface('section', 'admin-cup-review', 'dense')
  panel.append(element('h3', '', 'Publication preflight'),
    element('p', 'admin-muted', isVerifiedCup(configuration.snapshot) ? 'Scoring: server-verified control tapes' : 'Scoring: legacy client result'),
    element('p', '', targetLabels[status]),
    element('p', '', racerReward ? `Racer reward: ${racerReward.label} · ${racerReward.revision.slice(0, 12)}` : 'Racer reward: featured vehicle racer'),
    element('p', 'admin-muted', `Validated configuration revision: ${configuration.revision.slice(0, 12)}`),
    element('p', 'admin-muted', practice ? 'Legacy practice recorded (not server-certified).' : 'Legacy practice not recorded.'))
  const reward = cupExtraReward(configuration)
  if (reward) panel.append(element('p', '', `Top ${reward.topRank} · ${cupSkinLabel(reward.skinId)}`))
  appendCertification(panel, certification)
  panel.append(element('p', 'admin-muted', policy ? `Enforced release policy: ${releasePolicyLabel(policy)}` :
    'Publishing is not available until compatible minimum versions are enforced for released clients.'))
  if (!storageReady) panel.append(element('p', 'admin-muted', `Publication blocked: ${storageBlocker ?? 'verified Cup publication is retired in legacy storage.'} Private certification is still available.`))
  if (available && policy && publish) {
    const label = status === 'replaceable' ? 'Replace Cup' : 'Publish scheduled Cup'
    panel.append(reviewButton(label, 'admin-cup-publish', async () => {
      if (await confirmCupRelease(policy, `${label}: ${configuration.snapshot.title}? Racer reward: ${racerReward?.label ?? "featured vehicle racer"}.`))
        publish({ action: 'publish', id: draftId, confirmed: draftId, revision: configuration.revision, expectedRevision,
          releasePolicy: policy, releaseVerified: true })
    }, 'tf-menu-action tf-menu-action--primary'))
  }
  return panel
}

