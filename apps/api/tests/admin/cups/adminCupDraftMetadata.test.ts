import { beforeEach, expect, it, vi } from 'vitest'
import { copyCupDraftMetadata, editCupDraftMetadata } from '../../../src/admin/cups/adminCupDraftMetadata.js'
import { cupDraftRevision, readCupDraft, saveCupDraft, draftSummary, type CupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { draftCertificationSources, snapshotFromDraft } from '../../../src/admin/cups/adminCupPublicationPreview.js'
import { readDraftRoundCertificate } from '../../../src/admin/cups/adminCupCertification.js'
import { readPracticeCertificate, type PracticeCertificateIdentity } from '../../../src/cups/cupPracticeCertificate.js'
import { cupSnapshotRevision } from '../../../src/cups/historicalCupManifest.js'
import { readPartitionedCupGate } from '../../../src/cups/cupPartitionSchedule.js'
import { createCupRepository } from '../../../src/cups/cupPartitionRepository.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'
import { digest } from '../../../src/tracks/trackBackup.js'
import { VERIFIED_CUP_SCORING } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { MIXED_CUP_SCORING } from '../../../../../src/domain/race/mixedCup.js'

vi.mock('../../../src/admin/cups/adminCupDrafts.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/admin/cups/adminCupDrafts.js')>(),
  readCupDraft: vi.fn(), saveCupDraft: vi.fn(),
}))
vi.mock('../../../src/cups/cupPracticeCertificate.js', () => ({ readPracticeCertificate: vi.fn() }))
vi.mock('../../../src/cups/cupPartitionRepository.js', () => ({ createCupRepository: vi.fn() }))
vi.mock('../../../src/cups/cupPartitionSchedule.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/cups/cupPartitionSchedule.js')>(),
  readPartitionedCupGate: vi.fn(),
}))
const config = {} as ApiConfig
const now = Date.UTC(2026, 11, 17)
const tracks = ['one', 'two', 'three'].map(content => ({ content, name: content, revision: digest(content) }))
const definition: CupDraft['definition'] = { kind: 'special', date: '2026-12-28', car: 'red', title: 'Red Fury',
  id: 'red-fury', scoring: VERIFIED_CUP_SCORING, trackIds: tracks.map(track => `official-event-${track.revision}`),
  roundSettings: tracks.map(() => ({ laps: 1, lighting: 'day', weather: 'clear' })) }
const draft: CupDraft = { id: cupDraftRevision(definition, tracks), userId: 'admin-cup-drafts-v1',
  kind: 'admin-cup-draft', state: 'draft', definition, tracks, createdAt: now, ttl: -1 }

beforeEach(() => { vi.resetAllMocks() })

it('keeps exact certified identities through successive title/date edits and rejects changed rules', () => {
  const renamed = copyCupDraftMetadata(draft, 'Red Sprint', '2027-01-04', now)
  const next = copyCupDraftMetadata(renamed, 'Red Rally', '2027-01-11', now)
  expect(next.tracks).toEqual(draft.tracks)
  expect(draftCertificationSources(next)).toEqual([renamed, draft].map(source => ({
    draftId: source.id, revision: cupSnapshotRevision(snapshotFromDraft(source)),
  })))
  const changed = { ...next.definition, car: 'blue' as const }
  expect(() => draftCertificationSources({ ...next, id: cupDraftRevision(changed, next.tracks), definition: changed }))
    .toThrow('Frozen draft content changed.')
})

it('reuses only matching genuine certificates with the current physics and course digest', async () => {
  const next = copyCupDraftMetadata(draft, 'Red Sprint', '2027-01-04', now)
  const identity: PracticeCertificateIdentity = { userId: '111', draftId: next.id, revision: cupSnapshotRevision(snapshotFromDraft(next)),
    physicsVersion: digest('physics'), roundIndex: 1, courseDigest: digest('frozen') }
  const original = { ...identity, draftId: draft.id, revision: cupSnapshotRevision(snapshotFromDraft(draft)) }
  const certificate = { ...original, timeMicros: 100000, proofHash: digest('proof'), verificationMs: 100, ticks: 60, proofBytes: 100 }
  vi.mocked(readPracticeCertificate).mockResolvedValueOnce(null).mockResolvedValueOnce(certificate)
  await expect(readDraftRoundCertificate(config, next, identity)).resolves.toEqual(certificate)
  expect(readPracticeCertificate).toHaveBeenNthCalledWith(1, config, identity)
  expect(readPracticeCertificate).toHaveBeenNthCalledWith(2, config, original)
  vi.mocked(readPracticeCertificate).mockResolvedValue(null)
  await expect(readDraftRoundCertificate(config, next, { ...identity, physicsVersion: digest('new physics') })).resolves.toBeNull()
})

it('rechecks the frozen Drift points in direct and metadata-source certificates', async () => {
  const calibration = { raceMicros: 20_000_000, driftPoints: 700, driftSeconds: 45 }
  const tracks = draft.tracks.slice(0, 2)
  const definition = { ...draft.definition, scoring: MIXED_CUP_SCORING, calibration,
    trackIds: draft.definition.trackIds.slice(0, 2), roundSettings: draft.definition.roundSettings?.slice(0, 2) }
  const original = { ...draft, definition, tracks, id: cupDraftRevision(definition, tracks) }
  const renamed = copyCupDraftMetadata(original, 'Race and Drift', '2027-01-04', now)
  const identity: PracticeCertificateIdentity = { userId: '111', draftId: renamed.id, revision: cupSnapshotRevision(snapshotFromDraft(renamed)),
    physicsVersion: digest('physics'), roundIndex: 1, courseDigest: digest('frozen drift') }
  const evidence = { timeMicros: 15_000_000, proofHash: digest('proof'), verificationMs: 100, ticks: 900, proofBytes: 100 }
  const source = { ...identity, draftId: original.id, revision: cupSnapshotRevision(snapshotFromDraft(original)) }
  vi.mocked(readPracticeCertificate).mockResolvedValueOnce({ ...identity, ...evidence })
    .mockResolvedValueOnce({ ...source, ...evidence, driftPoints: 699 })
  await expect(readDraftRoundCertificate(config, renamed, identity)).resolves.toBeNull()
  vi.mocked(readPracticeCertificate).mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...source, ...evidence, driftPoints: 700 })
  await expect(readDraftRoundCertificate(config, renamed, identity)).resolves.toMatchObject({ draftId: original.id, driftPoints: 700 })
})

it('blocks metadata edits of the active effective Cup even when its nominal date is still in the future', async () => {
  vi.mocked(readCupDraft).mockResolvedValue(draft)
  await expect(editCupDraftMetadata(config, { id: draft.id, confirmed: draft.id, title: 'Changed', date: '2027-01-04' },
    () => Date.UTC(2026, 11, 22))).rejects.toMatchObject({ status: 409 })
  expect(saveCupDraft).not.toHaveBeenCalled()
  expect(createCupRepository).toHaveBeenCalled()
  expect(readPartitionedCupGate).toHaveBeenCalled()
})

it('saves a private copy without writing certificates or selecting a competition', async () => {
  const next = copyCupDraftMetadata(draft, 'Red Sprint', '2027-01-04', now)
  vi.mocked(readCupDraft).mockResolvedValueOnce(draft).mockResolvedValueOnce(next)
  vi.mocked(saveCupDraft).mockResolvedValue(draftSummary(next))
  await expect(editCupDraftMetadata(config, { id: draft.id, confirmed: draft.id, title: next.definition.title, date: next.definition.date },
    () => now)).resolves.toMatchObject({ id: next.id, definition: next.definition })
  expect(saveCupDraft).toHaveBeenCalledWith(config, next, next.id)
  expect(readPracticeCertificate).not.toHaveBeenCalled()
})
