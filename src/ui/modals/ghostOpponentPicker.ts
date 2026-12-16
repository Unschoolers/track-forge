import type { AppSnapshot } from '@/application/appState'
import { CAR_SPECS } from '@/domain/config'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'

function choice(action: string, select: () => void) {
  const control = button('', action, select, 'setup-choice ghost-opponent')
  const label = element('strong')
  const detail = element('span')
  const target = element('span')
  control.append(label, detail, target)
  function update(title: string, car: AppSnapshot['preferences']['car'], laps: number, time: number | null, selected: boolean) {
    label.textContent = title
    detail.textContent = `${CAR_SPECS[car].name} · ${laps} ${laps === 1 ? 'lap' : 'laps'}`
    target.textContent = time === null ? 'No time yet' : formatRaceTime(time)
    control.setAttribute('aria-pressed', String(selected))
  }
  return { control, update }
}

/** Explicit creator intent belongs to this preparation screen, never saved preferences. */
export function ghostOpponentPicker(read: () => AppSnapshot, preferences: (next: AppSnapshot['preferences']) => void) {
  const group = element('div', 'ghost-opponents')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Ghost opponent')
  let chosen: Pick<AppSnapshot['preferences'], 'car'> & { track: AppSnapshot['currentTrack'] } | undefined
  let best: number | null = null
  const personal = choice('ghost-personal', () => {
    chosen = undefined
    const state = read()
    const solo = state.currentTrack?.routeKind === 'point-to-point' ? 'time-trial' : 'normal'
    preferences({ ...state.preferences, raceMode: best === null ? solo : 'ghost' })
  })
  const creator = choice('ghost-creator', () => {
    const { currentTrack, preferences: current } = read()
    if (!currentTrack?.creatorChallenge) return
    chosen = { track: currentTrack, car: current.car }
    preferences({ ...current, raceMode: 'ghost', raceLaps: currentTrack.creatorChallenge.laps })
  })
  group.append(personal.control, creator.control)

  function update(time: number | null) {
    const { currentTrack, preferences: current } = read()
    const challenge = currentTrack?.creatorChallenge
    best = time
    group.hidden = !challenge
    const laps = currentTrack?.routeKind === 'point-to-point' ? 1 : current.raceLaps ?? 2
    if (chosen?.track !== currentTrack || chosen?.car !== current.car || current.raceMode !== 'ghost' ||
        challenge?.laps !== laps) chosen = undefined
    if (!challenge) return false
    personal.update(best === null ? 'Set personal best' : 'Your best', current.car, laps, best,
      !chosen && current.raceMode === 'ghost' && best !== null)
    creator.update('Beat Creator', challenge.car, challenge.laps, challenge.time, Boolean(chosen))
    return Boolean(chosen)
  }
  return { group, update, creatorSelected: () => Boolean(chosen) }
}
