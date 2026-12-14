// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { publicationPreview } from '@/ui/admin/cupPublicationPreview'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'

const id = 'a'.repeat(64)
const response = { draftId: id, configuration: { schemaVersion: 1, revision: 'b'.repeat(64),
  source: 'published', snapshot: weeklyCup(WEEKLY_CUP_START) },
  target: { status: 'locked' }, practiceRequired: true, publicationAvailable: false }

it('explains why a locked Cup cannot change and never exposes a publish button', () => {
  const panel = publicationPreview(response, id)
  expect(panel.textContent).toContain('Results locked')
  expect(panel.textContent).toContain('Exact-revision practice completion required')
  expect(panel.querySelector('button')).toBeNull()
})

it('rejects a preview for a different draft or an unsupported capability', () => {
  expect(() => publicationPreview(response, 'different')).toThrow('Invalid publication preview')
  expect(() => publicationPreview({ ...response, publicationAvailable: true }, id)).toThrow('Invalid publication preview')
})

it('publishes only the confirmed ready draft and exact current policy', () => {
  const releasePolicy = { github: '4031.1', play: '1250600' }
  const publish = vi.fn()
  const confirmation = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  try {
    const panel = publicationPreview({ ...response, target: { status: 'future' }, publicationAvailable: true,
      practiceRecorded: true, releasePolicy }, id, publish)
    const action = panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-publish"]')
    expect(action).not.toBeNull()
    action?.click()
    expect(publish).not.toHaveBeenCalled()
    action?.click()
    expect(publish).toHaveBeenCalledWith({ action: 'publish', id, confirmed: id, revision: response.configuration.revision,
      expectedRevision: null, releasePolicy, releaseVerified: true })
  } finally { confirmation.mockRestore() }
})

it('publishes a GitHub-only draft with explicit unreleased Play confirmation', () => {
  const releasePolicy = { github: '4040.1', play: null }
  const publish = vi.fn()
  const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    const panel = publicationPreview({ ...response, target: { status: 'future' }, publicationAvailable: true,
      practiceRecorded: true, releasePolicy }, id, publish)
    expect(panel.textContent).toContain('GitHub APK / EXE 4040.1')
    expect(panel.textContent).toContain('Google Play not released')
    panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-publish"]')?.click()
    expect(confirmation).toHaveBeenCalledWith(expect.stringContaining('Google Play not released'))
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ releasePolicy, releaseVerified: true }))
  } finally { confirmation.mockRestore() }
})
