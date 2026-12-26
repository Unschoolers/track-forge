import type { AppSnapshot } from '@/application/appState'
import { preparationCar, preparationGhost, syncPreparationGhost, type PreparationActions } from './racePreparation'
import type { Track } from '@/domain/model'
import { DIFFICULTY_SPECS } from '@/domain/config'
import { weatherDefinition } from '@/domain/race/weather'
import { friendChallengeSetup } from '@/application/race/friendChallengeSetup'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createModalFrame } from './modalFrame'

interface Actions extends PreparationActions {
  readonly close: () => void
  readonly start: () => void
  readonly options: () => void
}
function updatePreview(body: HTMLElement, preview?: HTMLElement): void {
  // Cached solo previews must not carry mastery objectives into a locked challenge.
  preview?.querySelector('.map-mastery')?.remove()
  const previous = body.querySelector('.race-flyover-panel')
  if (previous === preview) return
  previous?.remove()
  if (preview) body.prepend(preview)
}
export function createFriendChallengeModal(state: AppSnapshot, track: Track, actions: Actions, preview?: HTMLElement, existing?: HTMLElement): HTMLElement {
  if (existing?.classList.contains('friend-challenge-modal')) {
    const body = existing.querySelector<HTMLElement>('.race-preparation-body')
    if (body) updatePreview(body, preview)
    syncPreparationGhost(existing, state)
    return existing
  }
  const locked = friendChallengeSetup(track)
  if (!locked || !track.creatorChallenge) throw new Error('Friend challenge setup unavailable.')
  const frame = createModalFrame('Friend challenge', track.name, actions.close, 'race-setup-modal race-preparation-modal friend-challenge-modal')
  frame.body.classList.add('race-preparation-body')
  updatePreview(frame.body, preview)
  const summary = createUiSurface('section', 'setup-section setup-settings-group')
  summary.append(element('h3', 'setup-label', 'Locked race settings'),
    element('p', 'modal-subtitle', `Time to beat: ${formatRaceTime(track.creatorChallenge.time)}`),
    element('p', 'modal-subtitle', `${locked.laps}${locked.laps === 1 ? ' lap' : ' laps'} · ${weatherDefinition(locked.weather).label} · ${locked.lighting === 'day' ? 'Day' : 'Night'} · ${DIFFICULTY_SPECS[locked.difficulty].name}`),
    element('p', 'modal-subtitle', 'Garage tuning allowed'))
  frame.body.append(preparationCar(state, locked.car, actions.garage).element, summary)
  if (actions.showGhost) frame.body.append(preparationGhost(state, actions.showGhost))
  frame.header.append(button('Options', 'setup-options', actions.options, 'button'))
  frame.footer.append(button('Start Challenge', 'setup-start', actions.start, 'button button-primary'))
  return frame.overlay
}
