import { rememberCommunityPolicy } from '@/application/progression/communityConsent'
import { createCommunityConsent } from '@/ui/components/communityConsent'
import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import type { CloudProgressPort, PublicTrackListing } from '@/application/progression/cloudProgress'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { TrackValidationResult } from '@/domain/track/trackValidation'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { button, createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame, type ModalFrame } from './modalFrame'
import { accountMessage, statusLine, marketAccountScope, createMarketOperations } from './trackMarketOperations'

export interface TrackPublicationOptions {
  readonly client: CloudProgressPort | undefined
  readonly track: Track
  readonly close: () => void
  readonly ghost: CreatorGhostChallenge | undefined
  readonly driftProof?: import('@/domain/race/driftPublicationProof').DriftPublicationProof | undefined
  readonly validation: TrackValidationResult
  readonly onPublishedCode?: ((shortCode: string) => void | Promise<void>) | undefined
}

export function createTrackPublicationModal(options: TrackPublicationOptions): HTMLElement {
  const { client, track, close } = options
  const frame = createModalFrame('Publish track', track.name, close, 'track-publication-modal')
  const status = statusLine()
  const owner = client?.snapshot()?.userId
  frame.footer.append(createMenuAction('Back', 'publication-back', close))
  if (isSharedTrack(track) || isSeededTrack(track)) {
    status.textContent = 'Only your own tracks can be published.'
    frame.body.append(status)
    return frame.overlay
  }
  if (!owner || !client?.snapshot()?.trackBackupsAllowed || !client.findPublicTrack || !client.publishPublicTrack || !client.unpublishPublicTrack) {
    status.textContent = accountMessage(client)
    frame.body.append(status)
    return frame.overlay
  }
  mountPublication(frame, status, {
    ...options, client, owner,
    findPublicTrack: client.findPublicTrack.bind(client),
    publishPublicTrack: client.publishPublicTrack.bind(client),
    unpublishPublicTrack: client.unpublishPublicTrack.bind(client),
  })
  return frame.overlay
}

type PublicationAccess = TrackPublicationOptions & {
  readonly client: CloudProgressPort
  readonly findPublicTrack: NonNullable<CloudProgressPort['findPublicTrack']>
  readonly publishPublicTrack: NonNullable<CloudProgressPort['publishPublicTrack']>
  readonly unpublishPublicTrack: NonNullable<CloudProgressPort['unpublishPublicTrack']>
  readonly owner: string
}

function publicationRequirement({ track, validation, driftProof, ghost }: TrackPublicationOptions) {
  if (!validation.ready) return validation.message
  if (track.drift) return driftProof ? '' : 'Finish a Drift run on this saved track before publishing.'
  return ghost ? '' : 'Complete a race on this track to save a creator ghost before publishing.'
}

function mountPublication(frame: ModalFrame, status: HTMLParagraphElement, options: PublicationAccess): void {
  const { client, track, close, ghost, driftProof, onPublishedCode, owner } = options
  const { findPublicTrack, publishPublicTrack, unpublishPublicTrack } = options
  const info = createUiSurface('section', 'market-publication-info')
  const state = element('h3', 'market-track-title', 'Publication status')
  const message = track.drift
    ? 'We verify your Drift finish before publishing a read-only copy of this track.'
    : 'Publishing makes a signed read-only copy of this track and its creator ghost available to the community.'
  info.append(state, element('p', 'modal-subtitle', message))
  const requirement = publicationRequirement(options)
  if (requirement) info.append(element('p', 'market-requirement', requirement))
  const consent = createCommunityConsent(client, 'publication-accept-rules', render)
  info.append(consent.element)
  let published: PublicTrackListing | null = null
  let loaded = false
  const { current } = marketAccountScope(frame.overlay, client, owner)
  const { run, isBusy } = createMarketOperations(frame.overlay, status, current, render)
  const load = async () => {
    const item = await findPublicTrack(track.id)
    if (!current()) throw new Error('Account or screen changed.')
    published = item
    if (item?.shortCode) await onPublishedCode?.(item.shortCode)
    loaded = true
    status.textContent = ''
  }
  const refresh = createMenuAction('Retry status', 'publication-refresh', () => run(load))
  const publish = createMenuAction('Publish track', 'publication-publish', () => run(async () => {
    if (!loaded || requirement || !consent.allowsSubmit()) return
    await rememberCommunityPolicy(client)
    if (!current()) throw new Error('Account or screen changed.')
    const content = await serializeSharedTrack(track, ghost)
    if (!current()) throw new Error('Account or screen changed.')
    const listing = driftProof
      ? await publishPublicTrack(track.id, content, COMMUNITY_POLICY_VERSION, driftProof)
      : await publishPublicTrack(track.id, content, COMMUNITY_POLICY_VERSION)
    if (!current()) throw new Error('Account or screen changed.')
    if (listing.shortCode) status.textContent = `Published · #${listing.shortCode}`
    if (listing.shortCode) await onPublishedCode?.(listing.shortCode)
    close()
  }), 'primary')
  const unpublish = button('Unpublish', 'publication-unpublish', () => run(async () => {
    if (!published) return
    await unpublishPublicTrack(published.trackId)
    if (!current()) throw new Error('Account or screen changed.')
    published = null
    status.textContent = 'Unpublished. Downloaded copies remain in other players’ libraries.'
  }), 'button button-danger')
  function render(): void {
    state.textContent = !loaded ? 'Checking publication' : published ? 'Published' : 'Not published'
    publish.textContent = published ? 'Update publication' : 'Publish track'
    const disabled = isBusy() || !loaded || Boolean(requirement)
    consent.refresh(disabled)
    publish.disabled = disabled || !consent.allowsSubmit()
    unpublish.hidden = !published
    unpublish.disabled = isBusy()
    refresh.hidden = loaded
    refresh.disabled = isBusy()
  }
  frame.body.append(info, status, refresh, publish, unpublish)
  render()
  queueMicrotask(() => run(load))
}
