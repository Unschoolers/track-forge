import type { ApiConfig } from '../../infrastructure/config.js'
import type { CupDraft } from './adminCupDrafts.js'
import { readCupDraft } from './adminCupDrafts.js'
import { previewCupPublication } from './adminCupPublicationPreview.js'
import { readDraftCertification } from './adminCupCertification.js'
import { readCupPracticeReceipt } from './adminCupPracticeReceipt.js'
import { publishCupDraft, cancelScheduledCup } from './adminCupPublication.js'
import { readDedicatedCupCutover } from '../../cups/cupCutoverEvidence.js'
import { usesCupPartition } from '../../cups/cupStorageLocation.js'
import { renamePublishedCup, verifiedCupStorageReady } from '../../cups/weeklyCupManifestStore.js'
import { isVerifiedCup, cupDisplayTitle } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupPublicationReleasePolicy, requireCupPublicationRelease, cupRoundRulesReleasePolicy, cupVerifiedReleasePolicy } from '../../cups/cupPublicationRelease.js'

export async function adminPublicationReadiness(config: ApiConfig, draft: CupDraft, now: number) {
  const preview = await previewCupPublication(config, draft, now)
  const receipt = await readCupPracticeReceipt(config, draft)
  const verified = isVerifiedCup(preview.configuration.snapshot)
  const releasePolicy = verified ? cupVerifiedReleasePolicy() :
    preview.configuration.snapshot.roundSettings ? cupRoundRulesReleasePolicy() : cupPublicationReleasePolicy()
  const practiceRecorded = receipt?.revision === preview.configuration.revision && receipt.draftId === draft.id &&
    preview.rounds.every((round, index) => round.contentDigest === receipt.courseDigests[index])
  const certification = await readDraftCertification(config, draft, { revision: preview.configuration.revision, rounds: preview.rounds })
  const eligible = preview.target.status === 'future' || preview.target.status === 'replaceable'
  const dedicated = usesCupPartition(preview.configuration.snapshot.week)
  const storageReady = dedicated ? !!await readDedicatedCupCutover(config) : !verified || await verifiedCupStorageReady(config, preview.configuration.snapshot.week)
  return { ...preview, releasePolicy, practiceRecorded, certification, storageReady,
    ...(dedicated && !storageReady ? { storageBlocker: 'Dedicated Cup cutover requires live Session validation.' } : {}),
    publicationAvailable: Boolean(releasePolicy && certification.complete && eligible && storageReady) }
}

export async function mutateCupPublication(config: ApiConfig, body: Record<string, unknown>) {
  if (body.action === 'rename-published') {
    const manifest = await renamePublishedCup(config, body)
    return { revision: manifest.revision, week: manifest.snapshot.week, title: cupDisplayTitle(manifest) }
  }
  requireCupPublicationRelease(body)
  const manifest = body.action === 'cancel-scheduled' ? await cancelScheduledCup(config, body) :
    await publishCupDraft(config, await readCupDraft(config, body.id), body)
  return { revision: manifest.revision, week: manifest.snapshot.week, title: manifest.snapshot.title }
}
