import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { adminPublicationReadiness, mutateCupPublication } from '../../../src/admin/cups/adminCupPublicationActions.js'
import { readCupDraft, type CupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { previewCupPublication } from '../../../src/admin/cups/adminCupPublicationPreview.js'
import { readDraftCertification } from '../../../src/admin/cups/adminCupCertification.js'
import { readCupPracticeReceipt } from '../../../src/admin/cups/adminCupPracticeReceipt.js'
import { publishCupDraft, cancelScheduledCup } from '../../../src/admin/cups/adminCupPublication.js'
import { checkDedicatedCupStorage } from '../../../src/cups/cupStorageReadiness.js'
import { LINEUP_CUP_SCORING } from '../../../../../src/domain/race/mixedCup.js'
import { VERIFIED_CUP_SCORING } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../../src/domain/race/cupLeaderboard.js'

vi.mock('../../../src/admin/cups/adminCupDrafts.js', () => ({ readCupDraft: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupPublicationPreview.js', () => ({ previewCupPublication: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupCertification.js', () => ({ readDraftCertification: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupPracticeReceipt.js', () => ({ readCupPracticeReceipt: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupPublication.js', () => ({ publishCupDraft: vi.fn(), cancelScheduledCup: vi.fn() }))

vi.mock('../../../src/cups/cupStorageReadiness.js', () => ({ checkDedicatedCupStorage: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ renamePublishedCup: vi.fn() }))

const config = {} as ApiConfig
const draft = { id: 'a'.repeat(64) } as CupDraft
const snapshot = weeklyCup(WEEKLY_CUP_START + 14)
const revision = 'b'.repeat(64)
const rounds = snapshot.trackIds.map(trackId => ({ trackId, contentDigest: 'c'.repeat(64) }))
const preview = { draftId: draft.id, configuration: { schemaVersion: 1 as const, source: 'published' as const, revision, snapshot },
  target: { status: 'future' as const }, rounds, practiceRequired: true as const, publicationAvailable: false as const }
const receipt = { draftId: draft.id, revision, courseDigests: rounds.map(round => round.contentDigest),
  roundTimesMs: [1000, 1000, 1000], recordedAt: 1, replayDigest: 'd'.repeat(64) }
const certification = { physicsVersion: 'e'.repeat(64), complete: true, courseDigests: receipt.courseDigests,
  rounds: rounds.map(() => ({ timeMicros: 1_000_000, verificationMs: 100, ticks: 60, proofBytes: 100 })) }
const policy = { github: '4031.1', play: '1250600' }
const confirmation = { releasePolicy: policy, releaseVerified: true }
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', policy.github)
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', policy.play)
  vi.mocked(previewCupPublication).mockResolvedValue(preview)
  vi.mocked(readCupPracticeReceipt).mockResolvedValue(receipt)
  vi.mocked(readDraftCertification).mockResolvedValue(certification)
  vi.mocked(readCupDraft).mockResolvedValue(draft)
})
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('reports ready only with all certificates, an eligible target and enforced floors', async () => {
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ publicationAvailable: true, practiceRecorded: true, releasePolicy: policy })
  vi.mocked(readDraftCertification).mockResolvedValueOnce({ ...certification, complete: false, rounds: [null, ...certification.rounds.slice(1)] })
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ publicationAvailable: false, practiceRecorded: true })
  vi.mocked(readCupPracticeReceipt).mockResolvedValueOnce(null)
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ publicationAvailable: true, practiceRecorded: false })
  vi.mocked(previewCupPublication).mockResolvedValueOnce({ ...preview, target: { status: 'locked', expectedRevision: revision } })
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ publicationAvailable: false, practiceRecorded: true })
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '')
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ publicationAvailable: false, releasePolicy: null })
})

it('checks the release confirmation before loading drafts or allowing cancellation', async () => {
  await expect(mutateCupPublication(config, { action: 'publish', id: draft.id })).rejects.toMatchObject({ status: 409 })
  await expect(mutateCupPublication(config, { action: 'cancel-scheduled', ...confirmation, releasePolicy: { ...policy, play: '1' } })).rejects.toMatchObject({ status: 409 })
  expect(readCupDraft).not.toHaveBeenCalled()
  expect(publishCupDraft).not.toHaveBeenCalled()
  expect(cancelScheduledCup).not.toHaveBeenCalled()
})

it('delegates a confirmed mutation and returns only the selected manifest acknowledgment', async () => {
  vi.mocked(publishCupDraft).mockResolvedValue({ revision, snapshot } as Awaited<ReturnType<typeof publishCupDraft>>)
  const body = { action: 'publish', id: draft.id, ...confirmation }
  expect(await mutateCupPublication(config, body)).toEqual({ revision, week: snapshot.week, title: snapshot.title })
  expect(publishCupDraft).toHaveBeenCalledWith(config, draft, body)
})

it('makes a practiced future draft publishable for GitHub-only distribution', async () => {
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '')
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ publicationAvailable: true, practiceRecorded: true,
    releasePolicy: { github: policy.github, play: null } })
})

it('reports storage incompatibility independently of private certificates', async () => {
  const verified = { ...preview, configuration: { ...preview.configuration, snapshot: { ...snapshot, scoring: VERIFIED_CUP_SCORING } } }
  vi.mocked(previewCupPublication).mockResolvedValue(verified)
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ storageReady: false, publicationAvailable: false, certification })
  expect(checkDedicatedCupStorage).not.toHaveBeenCalled()
})

it('reports the dedicated cutover blocker without demanding historical Strong consistency', async () => {
  const dedicated = { ...snapshot, week: WEEKLY_CUP_START + 28, scoring: VERIFIED_CUP_SCORING }
  vi.mocked(previewCupPublication).mockResolvedValueOnce({ ...preview, configuration: { ...preview.configuration, snapshot: dedicated } })
  vi.mocked(checkDedicatedCupStorage).mockResolvedValueOnce(false)
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ storageReady: false, publicationAvailable: false,
    storageBlocker: 'Dedicated Cup storage must use /cupId.' })
})

it('reports the new Drift conditions release blocker independently of calibration', async () => {
  const lineup = { ...snapshot, week: WEEKLY_CUP_START + 28, scoring: LINEUP_CUP_SCORING,
    calibration: { rounds: [{ kind: 'drift', driftPoints: 500, driftSeconds: 30 }] },
    roundSettings: [{ laps: 1, lighting: 'night', weather: 'thunderstorm' }], trackIds: snapshot.trackIds.slice(0, 1) } as const
  vi.mocked(previewCupPublication).mockResolvedValue({ ...preview, configuration: { ...preview.configuration, snapshot: lineup } })
  vi.mocked(checkDedicatedCupStorage).mockResolvedValue(true)
  for (const prefix of ['ADVANCE', 'CALENDAR', 'ROUND_RULES', 'VERIFIED', 'SHIFTED', 'TUNED', 'MIXED', 'LINEUP']) {
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_GITHUB_BUILD`, policy.github)
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_PLAY_BUILD`, policy.play)
  }
  vi.stubEnv('TRACKFORGE_CUP_DRIFT_CONDITIONS_GITHUB_BUILD', '')
  vi.stubEnv('TRACKFORGE_CUP_DRIFT_CONDITIONS_PLAY_BUILD', '')
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ publicationAvailable: false, releasePolicy: null })
  vi.stubEnv('TRACKFORGE_CUP_DRIFT_CONDITIONS_GITHUB_BUILD', policy.github)
  vi.stubEnv('TRACKFORGE_CUP_DRIFT_CONDITIONS_PLAY_BUILD', policy.play)
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ publicationAvailable: true, releasePolicy: policy })
})

it('enables owner readiness with valid storage metadata and verified release without a rehearsal record', async () => {
  const dedicated = { ...snapshot, week: WEEKLY_CUP_START + 28, scoring: VERIFIED_CUP_SCORING }
  vi.mocked(previewCupPublication).mockResolvedValueOnce({ ...preview, configuration: { ...preview.configuration, snapshot: dedicated } })
  vi.mocked(checkDedicatedCupStorage).mockResolvedValue(true)
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ storageReady: true, publicationAvailable: false, releasePolicy: null })
  for (const contract of ['ADVANCE', 'CALENDAR', 'ROUND_RULES', 'VERIFIED']) {
    vi.stubEnv(`TRACKFORGE_CUP_${contract}_GITHUB_BUILD`, policy.github)
    vi.stubEnv(`TRACKFORGE_CUP_${contract}_PLAY_BUILD`, policy.play)
  }
  vi.mocked(previewCupPublication).mockResolvedValueOnce({ ...preview, configuration: { ...preview.configuration, snapshot: dedicated } })
  expect(await adminPublicationReadiness(config, draft, 0)).toMatchObject({ storageReady: true, publicationAvailable: true, releasePolicy: policy })
})
