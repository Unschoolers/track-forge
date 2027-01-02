// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { expect, it, vi } from 'vitest'
import { publicationPreview } from '@/ui/admin/cupPublicationPreview'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'

const id = 'a'.repeat(64)
const response = { draftId: id, configuration: { schemaVersion: 1, revision: 'b'.repeat(64),
  source: 'published', snapshot: weeklyCup(WEEKLY_CUP_START) },
  target: { status: 'locked' }, practiceRequired: true, publicationAvailable: false }

const certification = { physicsVersion: 'c'.repeat(64), complete: true,
  rounds: response.configuration.snapshot.trackIds.map(() => ({ timeMicros: 1_000_000, verificationMs: 50, ticks: 60, proofBytes: 100 })) }

it('explains why a locked Cup cannot change and never exposes a publish button', () => {
  const panel = publicationPreview(response, id)
  expect(panel.textContent).toContain('Results locked')
  expect(panel.textContent).toContain('Not certified')
  expect(panel.querySelector('button')).toBeNull()
})

it('rejects a preview for a different draft or an unsupported capability', () => {
  expect(() => publicationPreview(response, 'different')).toThrow('Invalid publication preview')
  expect(() => publicationPreview({ ...response, publicationAvailable: true }, id)).toThrow('Invalid publication preview')
})

it('publishes only the confirmed ready draft and exact current policy', async () => {
  const releasePolicy = { github: '4031.1', play: '1250600' }
  const publish = vi.fn()
  const confirmation = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  try {
    const panel = publicationPreview({ ...response, target: { status: 'future' }, publicationAvailable: true,
      practiceRecorded: true, certification, releasePolicy }, id, publish)
    const action = panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-publish"]')
    expect(action).not.toBeNull()
    action?.click()
    await Promise.resolve()
    expect(publish).not.toHaveBeenCalled()
    action?.click()
    await Promise.resolve()
    expect(publish).toHaveBeenCalledWith({ action: 'publish', id, confirmed: id, revision: response.configuration.revision,
      expectedRevision: null, releasePolicy, releaseVerified: true })
  } finally { confirmation.mockRestore() }
})

it('publishes a GitHub-only draft with explicit unreleased Play confirmation', async () => {
  const releasePolicy = { github: '4040.1', play: null }
  const publish = vi.fn()
  const confirmation = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    const panel = publicationPreview({ ...response, target: { status: 'future' }, publicationAvailable: true,
      practiceRecorded: true, certification, releasePolicy }, id, publish)
    expect(panel.textContent).toContain('GitHub APK / EXE 4040.1')
    expect(panel.textContent).toContain('Google Play not released')
    panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-publish"]')?.click()
    await Promise.resolve()
    expect(confirmation).toHaveBeenCalledWith(expect.stringContaining('Google Play not released'), expect.any(String))
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ releasePolicy, releaseVerified: true }))
  } finally { confirmation.mockRestore() }
})

it('shows exact verified timings and prevents legacy practice from publishing', () => {
  const releasePolicy = { github: '4040.1', play: null }
  const pending = publicationPreview({ ...response, target: { status: 'future' }, practiceRecorded: true, releasePolicy,
    certification: { ...certification, complete: false, rounds: [null, ...certification.rounds.slice(1)] } }, id, vi.fn())
  expect(pending.textContent).toContain('Not certified')
  expect(pending.textContent).toContain('not server-certified')
  expect(pending.querySelector('[data-action="admin-cup-publish"]')).toBeNull()
  const ready = publicationPreview({ ...response, certification, practiceRecorded: false, target: { status: 'future' }, releasePolicy, publicationAvailable: true }, id, vi.fn())
  expect(ready.textContent).toContain('Verifier response 50 ms')
  expect(ready.querySelector('[data-action="admin-cup-publish"]')).not.toBeNull()
})

it('explains storage incompatibility and does not offer publication', () => {
  const blocked = { ...response, target: { status: 'future' }, certification, storageReady: false,
    releasePolicy: { github: '4040.1', play: null } }
  const panel = publicationPreview(blocked, id, vi.fn())
  expect(panel.textContent).toContain('Publication blocked: verified Cup publication is retired in legacy storage')
  expect(panel.querySelector('[data-action="admin-cup-publish"]')).toBeNull()
  expect(() => publicationPreview({ ...blocked, publicationAvailable: true }, id)).toThrow('Invalid publication preview.')
})

it('shows and confirms the exact custom racer and rejects a mismatched preview', () => {
  const racer = { id: 'nova', label: 'Nova', revision: 'd'.repeat(64), avatar: { car: 'blue' as const, rarity: 'Common' as const } }
  const ready = { ...response, racerReward: racer, target: { status: 'future' }, publicationAvailable: true,
    certification, releasePolicy: { github: '4031.1', play: '1250600' } }
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    const panel = publicationPreview(ready, id, vi.fn(), racer)
    expect(panel.textContent).toContain('Racer reward: Nova')
    panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-publish"]')?.click()
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Racer reward: Nova'), expect.any(String))
    expect(() => publicationPreview({ ...ready, racerReward: undefined }, id, vi.fn(), racer)).toThrow('could not be verified')
  } finally { confirm.mockRestore() }
})
