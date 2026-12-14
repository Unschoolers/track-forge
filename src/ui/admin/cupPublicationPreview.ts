import { decodeWeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { decodeCupPublicationPolicy, type CupPublicationPolicy } from '@/domain/race/cupPublicationPolicy'
import { button, element, createUiSurface } from '@/ui/dom'

const targetLabels = {
  future: 'Future week · available to schedule after release checks',
  replaceable: 'Unlocked manifest · eligible for replacement after release checks',
  'legacy-active': 'Active legacy Cup · replacement blocked',
  locked: 'Results locked · replacement blocked',
  completed: 'Completed Cup · replacement blocked',
} as const

type Publish = (body: Record<string, unknown>) => void

export function confirmCupRelease(policy: CupPublicationPolicy, operation: string): boolean {
  return window.confirm(operation + '\n\nConfirm both enforced minimum versions contain server-driven Cups: GitHub ' +
    policy.github + ', Play ' + policy.play + '.\nConfirm historical migration verification and compatible-device testing are complete.\nThis changes the live schedule.')
}

function decodePreview(value: unknown, draftId: string) {
  if (!value || typeof value !== 'object' || !('draftId' in value) || value.draftId !== draftId ||
      !('configuration' in value) || !('target' in value) || !value.target || typeof value.target !== 'object' ||
      !('status' in value.target) || typeof value.target.status !== 'string' || !Object.hasOwn(targetLabels, value.target.status) ||
      !('practiceRequired' in value) || value.practiceRequired !== true ||
      !('publicationAvailable' in value) || typeof value.publicationAvailable !== 'boolean') throw new Error('Invalid publication preview.')
  const configuration = decodeWeeklyCupConfiguration(value.configuration)
  if (configuration?.source !== 'published') throw new Error('Invalid Cup configuration.')
  const status = value.target.status as keyof typeof targetLabels
  const expectedRevision = status === 'future' ? null : 'expectedRevision' in value.target ? value.target.expectedRevision : undefined
  const policy = 'releasePolicy' in value ? decodeCupPublicationPolicy(value.releasePolicy) : undefined
  const practice = 'practiceRecorded' in value && value.practiceRecorded === true
  if (value.publicationAvailable && (!policy || !practice || (status !== 'future' && status !== 'replaceable') ||
      (status === 'replaceable' && (typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision)))))
    throw new Error('Invalid publication preview.')
  return { configuration, status, expectedRevision, policy, practice, available: value.publicationAvailable }
}

export function publicationPreview(value: unknown, draftId: string, publish?: Publish): HTMLElement {
  const { configuration, status, expectedRevision, policy, practice, available } = decodePreview(value, draftId)
  const panel = createUiSurface('section', 'admin-cup-review', 'dense')
  panel.append(element('h3', '', 'Publication preflight'),
    element('p', '', targetLabels[status]),
    element('p', 'admin-muted', 'Validated configuration revision: ' + configuration.revision.slice(0, 12)),
    element('p', 'admin-muted', practice ? 'Exact-revision practice recorded.' : 'Exact-revision practice completion required.'))
  panel.append(element('p', 'admin-muted', policy ? 'Enforced minimum versions: GitHub ' + policy.github + ' · Play ' + policy.play :
    'Publishing is not available until both compatible client minimum versions are enforced.'))
  if (available && policy && publish) {
    const label = status === 'replaceable' ? 'Replace Cup' : 'Publish scheduled Cup'
    panel.append(button(label, 'admin-cup-publish', () => {
      if (confirmCupRelease(policy, label + ': ' + configuration.snapshot.title + '?'))
        publish({ action: 'publish', id: draftId, confirmed: draftId, revision: configuration.revision, expectedRevision,
          releasePolicy: policy, releaseVerified: true })
    }, 'tf-menu-action tf-menu-action--primary'))
  }
  return panel
}
