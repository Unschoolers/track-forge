import type { CupEditCommitted } from '../../cups/cupManifestRecord.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import type { CupDraft } from './adminCupDrafts.js'
import { readCupDraft } from './adminCupDrafts.js'
import { previewCupPublication } from './adminCupPublicationPreview.js'
import { readDraftCertification } from './adminCupCertification.js'
import { readCupPracticeReceipt } from './adminCupPracticeReceipt.js'
import { publishCupDraft, cancelScheduledCup } from './adminCupPublication.js'
import { checkDedicatedCupStorage } from '../../cups/cupStorageReadiness.js'
import { usesCupPartition } from '../../cups/cupStorageLocation.js'
import { renamePublishedCup } from '../../cups/weeklyCupManifestStore.js'
import { cupAllowsTuning, isVerifiedCup, cupDisplayTitle, type CupSnapshot } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupDriftUsesCustomConditions, LINEUP_CUP_SCORING, MIXED_CUP_SCORING } from '../../../../../src/domain/race/mixedCup.js'
import { cupDriftConditionsReleasePolicy, cupLineupReleasePolicy, cupMixedReleasePolicy, cupPublicationReleasePolicy, requireCupPublicationRelease, cupRoundRulesReleasePolicy, cupTunedReleasePolicy, cupVerifiedReleasePolicy } from '../../cups/cupPublicationRelease.js'

function publicationRelease(snapshot: CupSnapshot) {
  if (cupDriftUsesCustomConditions(snapshot.calibration, snapshot.roundSettings)) return cupDriftConditionsReleasePolicy()
  if (snapshot.scoring === LINEUP_CUP_SCORING) return cupLineupReleasePolicy()
  if (snapshot.scoring === MIXED_CUP_SCORING) return cupMixedReleasePolicy()
  if (cupAllowsTuning(snapshot)) return cupTunedReleasePolicy()
  if (isVerifiedCup(snapshot)) return cupVerifiedReleasePolicy()
  return snapshot.roundSettings ? cupRoundRulesReleasePolicy() : cupPublicationReleasePolicy()
}

export async function adminPublicationReadiness(config: ApiConfig, draft: CupDraft, now: number) {
  const preview = await previewCupPublication(config, draft, now)
  const receipt = await readCupPracticeReceipt(config, draft)
  const verified = isVerifiedCup(preview.configuration.snapshot)
  const releasePolicy = publicationRelease(preview.configuration.snapshot)
  const practiceRecorded = receipt?.revision === preview.configuration.revision && receipt.draftId === draft.id &&
    preview.rounds.every((round, index) => round.contentDigest === receipt.courseDigests[index])
  const certification = await readDraftCertification(config, draft, { revision: preview.configuration.revision, rounds: preview.rounds })
  const eligible = preview.target.status === 'future' || preview.target.status === 'replaceable'
  const dedicated = usesCupPartition(preview.configuration.snapshot.week)
  const storageReady = dedicated ? await checkDedicatedCupStorage(config) : !verified
  return { ...preview, releasePolicy, practiceRecorded, certification, storageReady,
    ...(dedicated && !storageReady ? { storageBlocker: 'Dedicated Cup storage must use /cupId.' } : {}),
    publicationAvailable: Boolean(releasePolicy && certification.complete && eligible && storageReady) }
}

export async function mutateCupPublication(config: ApiConfig, body: Record<string, unknown>, committed?: CupEditCommitted) {
  if (body.action === 'rename-published') {
    const manifest = await renamePublishedCup(config, body, undefined, committed)
    return { revision: manifest.revision, week: manifest.snapshot.week, title: cupDisplayTitle(manifest) }
  }
  requireCupPublicationRelease(body)
  const manifest = body.action === 'cancel-scheduled' ? await cancelScheduledCup(config, body) :
    await publishCupDraft(config, await readCupDraft(config, body.id), body)
  return { revision: manifest.revision, week: manifest.snapshot.week, title: manifest.snapshot.title }
}
