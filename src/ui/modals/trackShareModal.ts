import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { describeDrift } from './driftSolo'
import { GAME_NAME } from '@/domain/gameBrand'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import { createSocialIcon } from '@/ui/components/socialIcon'
import { createTrackChallengeSender } from '@/ui/components/trackChallengeSender'
import { appendTrackMarker, createTrackPreview } from '@/ui/components/trackSummary'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createModalFrame, setModalTitle } from './modalFrame'

interface ShareOptions {
  track: Track
  geometry: TrackGeometry
  challenge: CreatorGhostChallenge | undefined
  sender: Parameters<typeof createTrackChallengeSender>[2] | undefined
  nearby: (() => void) | undefined
  exportFile(): void
  close(): void
}

export function trackShareMessage(track: Track, creatorChallenge?: CreatorGhostChallenge, time?: number): string {
  if (track.drift) return `Drift "${track.name}" in ${GAME_NAME}. Score as many points as you can in ${track.drift.seconds} seconds.`
  return creatorChallenge
    ? `Race "${track.name}" in ${GAME_NAME}: ${creatorChallenge.laps} ${creatorChallenge.laps === 1 ? 'lap' : 'laps'}, Ghost Race against my ${vehicleBodyLabel(creatorChallenge.car).toLowerCase()} ghost (${formatRaceTime(creatorChallenge.time)}). Import the attached track file to play.`
    : `Race "${track.name}" in ${GAME_NAME}. ${time ? `Beat my ${formatRaceTime(time)}!` : 'Can you win?'} Import the attached track file to play.`
}

function trackRecord({ track, geometry, challenge }: ShareOptions) {
  const panel = createUiSurface('section', 'share-record', 'artwork')
  const preview = createTrackPreview(geometry.path, track.points[0], track.environmentId)
  appendTrackMarker(preview, geometry, geometry.start.position, 'Start', 'start')
  const details = element('div', 'share-record-copy')
  details.append(element('h3', 'share-track-name', track.name))
  const ghost = challenge ?? track.creatorChallenge
  if (track.drift) {
    details.append(element('span', 'share-meta', `Drift · ${describeDrift({ routeKind: track.routeKind ?? 'circuit', ...track.drift })}`))
  } else if (ghost) {
    const meta = element('span', 'share-meta', `${vehicleBodyLabel(ghost.car)} · ${ghost.laps} ${ghost.laps === 1 ? 'lap' : 'laps'}`)
    meta.prepend(createSocialIcon('ghost'))
    details.append(element('strong', 'share-time', formatRaceTime(ghost.time)), meta)
  } else details.append(element('span', 'share-meta', 'No saved ghost'))
  panel.append(preview, details)
  return panel
}

function method(icon: 'challenge' | 'nearby' | 'export', title: string, detail: string, onClick?: () => void) {
  const action = button('', `share-${icon}`, () => onClick?.(), 'button share-method')
  const copy = element('span', 'share-method-copy')
  copy.append(element('strong', '', title), element('span', '', detail))
  const arrow = element('span', 'share-arrow', '›')
  arrow.setAttribute('aria-hidden', 'true')
  action.disabled = !onClick
  action.append(createSocialIcon(icon), copy, arrow)
  return action
}

export function createTrackShareModal(options: ShareOptions) {
  const { sender, challenge, track, close, nearby, exportFile } = options
  const direct = Boolean(sender?.selectedId && challenge)
  let active: ReturnType<typeof createTrackChallengeSender> | undefined
  const lifetime = new AbortController()
  const frame = createModalFrame('Share track', '', back, 'track-share-modal')
  function back() {
    if (!active || direct) return close()
    disposeChallenge()
    showMethods()
    frame.body.querySelector<HTMLButtonElement>('[data-action="share-challenge"]')?.focus()
  }
  const record = trackRecord(options)
  function disposeChallenge() {
    active?.dispose()
    active = undefined
  }
  function showChallenge() {
    if (!sender || !challenge) return
    active = createTrackChallengeSender(track, challenge, sender)
    setModalTitle(frame, 'Challenge')
    frame.body.replaceChildren(active.element, record, active.actions)
    if (!direct) frame.body.querySelector('select')?.focus()
  }
  function showMethods() {
    setModalTitle(frame, 'Share track')
    frame.body.replaceChildren(record)
    if (sender && !track.drift) frame.body.append(method('challenge', 'Challenge a friend',
      challenge ? 'Send your ghost to beat' : 'Finish a race to save your ghost first', challenge ? showChallenge : undefined))
    frame.body.append(method('nearby', 'Nearby', nearby ? 'Share with nearby racers' : 'Unavailable right now', nearby),
      method('export', 'Export track', `Share a ${GAME_NAME} file`, exportFile),
      element('p', 'modal-subtitle share-note', 'Shared tracks are signed and read-only.'))
  }
  if (direct) showChallenge()
  else showMethods()
  window.addEventListener('trackforge:android-back', event => {
    if (!active || direct) return
    event.preventDefault()
    event.stopImmediatePropagation()
    back()
  }, { signal: lifetime.signal, capture: true })
  return { element: frame.overlay, dispose: () => { lifetime.abort(); disposeChallenge() } }
}
