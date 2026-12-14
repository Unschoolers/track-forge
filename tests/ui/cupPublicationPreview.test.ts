// @vitest-environment jsdom
import { expect, it } from 'vitest'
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
