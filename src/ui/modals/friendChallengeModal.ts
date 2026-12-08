import type { Track } from '@/domain/model'
import { CAR_SPECS, DIFFICULTY_SPECS } from '@/domain/config'
import { weatherDefinition } from '@/domain/race/weather'
import { friendChallengeSetup } from '@/application/race/friendChallengeSetup'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createModalFrame } from './modalFrame'

interface Actions {
  readonly close: () => void
  readonly start: () => void
  readonly options: () => void
  readonly garage?: () => void
}
function updatePreview(body: HTMLElement, preview?: HTMLElement): void {
  const previous = body.querySelector('.race-flyover-panel')
  if (previous === preview) return
  previous?.remove()
  if (preview) body.prepend(preview)
}
export function createFriendChallengeModal(track: Track, actions: Actions, preview?: HTMLElement, existing?: HTMLElement): HTMLElement {
  if (existing?.classList.contains('friend-challenge-modal')) {
    const body = existing.querySelector<HTMLElement>('.race-preparation-body')
    if (body) updatePreview(body, preview)
    return existing
  }
  const locked = friendChallengeSetup(track)
  if (!locked || !track.creatorChallenge) throw new Error('Friend challenge setup unavailable.')
  const frame = createModalFrame('Friend challenge', track.name, actions.close, 'race-setup-modal race-preparation-modal friend-challenge-modal')
  frame.body.classList.add('race-preparation-body')
  updatePreview(frame.body, preview)
  const summary = createUiSurface('section', 'setup-section setup-settings-group')
  summary.append(element('h3', 'setup-label', 'Locked race settings'),
    element('p', 'modal-subtitle', 'Time to beat: ' + formatRaceTime(track.creatorChallenge.time)),
    element('p', 'modal-subtitle', CAR_SPECS[locked.car].name + ' · ' + locked.laps + (locked.laps === 1 ? ' lap' : ' laps')),
    element('p', 'modal-subtitle', weatherDefinition(locked.weather).label + ' · ' + (locked.lighting === 'day' ? 'Day' : 'Night') + ' · ' + DIFFICULTY_SPECS[locked.difficulty].name),
    element('p', 'modal-subtitle', 'Ghost Race · Garage tuning is allowed.'))
  if (!track.creatorChallenge.conditions) summary.append(element('p', 'modal-subtitle', 'Older replay: original conditions unavailable; standard conditions applied.'))
  frame.body.append(summary)
  if (actions.garage) frame.body.append(button('Garage', 'setup-garage', actions.garage, 'button'))
  frame.header.append(button('Options', 'setup-options', actions.options, 'button'))
  frame.footer.append(button('Start Challenge', 'setup-start', actions.start, 'button button-primary'))
  return frame.overlay
}
