import { decodeWeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { element, createUiSurface } from '@/ui/dom'

const targetLabels = {
  future: 'Future week · available to schedule after release checks',
  replaceable: 'Unlocked manifest · eligible for replacement after release checks',
  'legacy-active': 'Active legacy Cup · replacement blocked',
  locked: 'Results locked · replacement blocked',
  completed: 'Completed Cup · replacement blocked',
} as const

export function publicationPreview(value: unknown, draftId: string): HTMLElement {
  if (!value || typeof value !== 'object' || !('draftId' in value) || value.draftId !== draftId ||
      !('configuration' in value) || !('target' in value) || !value.target || typeof value.target !== 'object' ||
      !('status' in value.target) || typeof value.target.status !== 'string' || !Object.hasOwn(targetLabels, value.target.status) ||
      !('practiceRequired' in value) || value.practiceRequired !== true ||
      !('publicationAvailable' in value) || value.publicationAvailable !== false) throw new Error('Invalid publication preview.')
  const configuration = decodeWeeklyCupConfiguration(value.configuration)
  if (!configuration || configuration.source !== 'published') throw new Error('Invalid Cup configuration.')
  const status = value.target.status as keyof typeof targetLabels
  const panel = createUiSurface('section', 'admin-cup-review', 'dense')
  panel.append(element('h3', '', 'Publication preflight'),
    element('p', '', targetLabels[status]),
    element('p', 'admin-muted', 'Validated configuration revision: ' + configuration.revision.slice(0, 12)),
    element('p', 'admin-muted', 'Exact-revision practice completion required.'),
    element('p', 'admin-muted', 'Publishing is not available until rollout checks pass.'))
  return panel
}
