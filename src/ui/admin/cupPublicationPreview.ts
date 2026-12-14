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

function releasePolicyLabel(policy: CupPublicationPolicy): string {
  return 'GitHub APK / EXE ' + policy.github + (policy.play === null ? ' · Google Play not released' : ' · Google Play ' + policy.play)
}

export function confirmCupRelease(policy: CupPublicationPolicy, operation: string): boolean {
  return window.confirm(operation + '\n\nConfirm all released clients support server-driven Cups: ' + releasePolicyLabel(policy) +
    '.\nConfirm historical migration verification and compatible-device testing are complete.\nThis changes the live schedule.')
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

function decodePreview(value: unknown, draftId: string) {
  if (!record(value) || value.draftId !== draftId || value.practiceRequired !== true || typeof value.publicationAvailable !== 'boolean')
    throw new Error('Invalid publication preview.')
  const configuration = decodeWeeklyCupConfiguration(value.configuration)
  if (configuration?.source !== 'published') throw new Error('Invalid Cup configuration.')
  const target = decodeTarget(value.target)
  const policy = decodeCupPublicationPolicy(value.releasePolicy)
  const practice = value.practiceRecorded === true
  if (value.publicationAvailable && (!policy || !practice || !target.eligible))
    throw new Error('Invalid publication preview.')
  return { configuration, ...target, policy, practice, available: value.publicationAvailable }
}

export function publicationPreview(value: unknown, draftId: string, publish?: Publish): HTMLElement {
  const { configuration, status, expectedRevision, policy, practice, available } = decodePreview(value, draftId)
  const panel = createUiSurface('section', 'admin-cup-review', 'dense')
  panel.append(element('h3', '', 'Publication preflight'),
    element('p', '', targetLabels[status]),
    element('p', 'admin-muted', 'Validated configuration revision: ' + configuration.revision.slice(0, 12)),
    element('p', 'admin-muted', practice ? 'Exact-revision practice recorded.' : 'Exact-revision practice completion required.'))
  panel.append(element('p', 'admin-muted', policy ? 'Enforced release policy: ' + releasePolicyLabel(policy) :
    'Publishing is not available until compatible minimum versions are enforced for released clients.'))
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
