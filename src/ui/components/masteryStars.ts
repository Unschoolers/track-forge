import type { AppSnapshot } from '@/application/appState'
import { courseIdentity } from '@/application/race/raceRecords'
import { emptyTrackMastery, masteryObjectiveStates, masteryStars, type TrackMastery } from '@/domain/progression/driverXp'
import { driftMasteryStars, soloDriftStars, type DriftMastery } from '@/domain/progression/driftMastery'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { CAR_SPECS } from '@/domain/config'
import type { Track } from '@/domain/model'
import { button, createUiSurface, element } from '@/ui/dom'

export function trackMastery(career: AppSnapshot['career'], track: Track | null): TrackMastery | undefined {
  if (!career || !track || track.inboxChallengeOrigin) return undefined
  return career.progress.mastery[courseIdentity(track)] ?? emptyTrackMastery()
}

export function masteryObjectives(mastery: TrackMastery) {
  const states = masteryObjectiveStates(mastery)
  return [
    { label: 'Win a race', short: 'Win', earned: states.win },
    { label: 'Win on Hard', short: 'Hard', earned: states.hard },
    { label: 'Finish without recovery', short: 'Clean', earned: states.clean },
    { label: 'Beat your personal ghost', short: 'Ghost', earned: states.ghost },
    { label: `Win with all four cars (${mastery.winningCars.length}/4)`, short: `${mastery.winningCars.length}/4 cars`, earned: states.allCars },
  ]
}

function star(earned: boolean, label?: string, fresh = false): HTMLElement {
  const slot = element('span', 'mastery-star-slot')
  slot.dataset.earned = String(earned)
  if (fresh) slot.dataset.new = 'true'
  const glyph = element('span', 'mastery-star-glyph', '★')
  glyph.setAttribute('aria-hidden', 'true')
  slot.append(glyph)
  if (label) {
    slot.title = label
    slot.append(element('span', 'mastery-star-label', label))
  }
  return slot
}

export function createMasteryStrip(count: number): HTMLElement {
  const strip = element('span', 'mastery-star-strip mastery-star-compact')
  strip.setAttribute('role', 'img')
  strip.setAttribute('aria-label', `${count} of five mastery stars`)
  for (let i = 0; i < 5; i++) strip.append(star(i < count))
  return strip
}

export function createMapMastery(mastery: TrackMastery, readOnly: boolean): HTMLElement {
  return createObjectiveMapMastery(masteryObjectives(mastery), readOnly ? 'Online account required to earn stars' : undefined)
}

function driftGoal(mastery: DriftMastery | undefined, car: CarId) {
  const best = mastery?.soloBests?.[car]
  if (best && !mastery?.improved) return `Beat ${best.toLocaleString('en-US')} pts with ${CAR_SPECS[car].name}`
  const next = best ? CAR_IDS.find(id => !mastery?.soloBests?.[id]) : car
  return next ? `Finish with points in ${CAR_SPECS[next].name}` : 'All Solo goals complete'
}

/** Cup rank and Solo goals share a high-water mark. Only verified Solo cars get a tile badge. */
export function createDriftMapMastery(mastery: DriftMastery | undefined, readOnly: boolean, car: CarId): HTMLElement {
  const total = driftMasteryStars(mastery)
  const solo = soloDriftStars(mastery)
  const panel = element('div', 'map-mastery')
  const heading = total === 5 ? 'TRACK MASTERED' : `TRACK MASTERY · ${total}/5`
  const goal = driftGoal(mastery, car)
  const next = total > solo ? `Solo ${solo}/5 · ${goal}` : goal
  const hint = readOnly ? 'Online account required to earn stars' : next
  panel.append(element('strong', 'mastery-map-heading', heading), createMasteryStrip(total),
    element('p', 'mastery-next-goal', hint))
  return panel
}

function createObjectiveMapMastery(objectives: ReturnType<typeof masteryObjectives>, message?: string): HTMLElement {
  const panel = element('div', 'map-mastery')
  const count = objectives.filter(objective => objective.earned).length
  panel.append(element('strong', 'mastery-map-heading', count === 5 ? 'TRACK MASTERED' : `TRACK MASTERY · ${count}/5`))
  const strip = element('div', 'mastery-star-strip')
  for (const objective of objectives) {
    const slot = star(objective.earned, objective.short)
    slot.title = objective.label
    slot.setAttribute('role', 'img')
    slot.setAttribute('aria-label', `${objective.label}: ${objective.earned ? 'earned' : 'not earned'}`)
    strip.append(slot)
  }
  const next = objectives.find(objective => !objective.earned)
  panel.append(strip, element('p', 'mastery-next-goal', message ?? (next ? `Next challenge: ${next.label}` : 'All five objectives complete')))
  return panel
}

/** The receipt is authoritative; never predict unlocks from a local result. */
export class MasteryResultPresenter {
  private reveal: { raceId: string; startedAt: number; played: Set<number>; complete: boolean } | undefined

  append(modal: HTMLElement, career: AppSnapshot['careerRun'], mastery: TrackMastery | undefined, cue: () => void): void {
    if (!career) return
    const body = modal.querySelector('.modal-body')
    if (!body) return
    if (career.kind !== 'confirmed') {
      const status = element('p', 'career-result-xp', career.kind === 'pending' ? 'Confirming Career XP…' : career.message)
      status.setAttribute('role', 'status')
      body.prepend(status)
      return
    }
    const { receipt } = career
    const panel = createUiSurface('section', 'mastery-result', 'dense')
    const count = receipt.newStars
    const title = masteryTitle(count, Boolean(mastery))
    const heading = element('strong', 'mastery-result-heading', title)
    heading.setAttribute('role', 'status')
    panel.append(heading)
    if (count) this.appendUnlocks(panel, receipt.raceId, count, cue)
    if (mastery) {
      const total = masteryStars(mastery)
      panel.append(createMasteryStrip(total))
      const next = masteryObjectives(mastery).find(objective => !objective.earned)
      panel.append(element('p', 'mastery-next-goal', next ? `${total}/5 mastered · Next: ${next.label}` : 'TRACK MASTERY COMPLETE'))
    }
    panel.append(element('p', 'mastery-result-xp', `+${receipt.xp} XP`))
    const hero = body.querySelector('.results-celebration')
    if (hero && hero.parentElement === body) hero.after(panel)
    else body.prepend(panel)
  }

  private appendUnlocks(panel: HTMLElement, raceId: string, count: number, cue: () => void): void {
    const strip = element('div', 'mastery-star-strip mastery-unlock-strip')
    if (this.reveal?.raceId !== raceId) {
      this.reveal = { raceId, startedAt: Date.now(), played: new Set(), complete: false }
    }
    const reveal = this.reveal
    const elapsed = Math.max(0, Date.now() - reveal.startedAt)
    const duration = (count - 1) * 180 + 480
    const animate = !reveal.complete && elapsed < duration && !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    if (!animate) reveal.complete = true
    const skip = button('Skip animation', 'skip-mastery-animation', () => finishMasteryReveal(panel, reveal, skip), 'button mastery-skip')
    if (animate) panel.classList.add('mastery-animating')
    for (let i = 0; i < count; i++) {
      const slot = star(true, undefined, true)
      const delay = i * 180 - elapsed
      if (animate && delay > -480) {
        slot.dataset.animate = 'true'
        slot.style.setProperty('--mastery-delay', `${delay}ms`)
        const glyph = slot.querySelector('.mastery-star-glyph')
        glyph?.addEventListener('animationstart', () => playMasteryCue(panel, reveal, i, cue), { once: true })
        if (i === count - 1) {
          glyph?.addEventListener('animationend', () => finishMasteryReveal(panel, reveal, skip), { once: true })
          glyph?.addEventListener('animationcancel', () => {
            if (panel.isConnected) finishMasteryReveal(panel, reveal, skip)
          }, { once: true })
        }
      }
      strip.append(slot)
    }
    panel.append(strip)
    if (animate) panel.append(skip)
  }
}

function playMasteryCue(
  panel: HTMLElement,
  reveal: { complete: boolean; played: Set<number> },
  index: number,
  cue: () => void,
): void {
  if (!panel.isConnected || reveal.complete || reveal.played.has(index)) return
  reveal.played.add(index)
  cue()
}

function finishMasteryReveal(
  panel: HTMLElement,
  reveal: { complete: boolean; played: Set<number> },
  skip: HTMLButtonElement,
): void {
  reveal.complete = true
  panel.classList.remove('mastery-animating')
  if (document.activeElement === skip) {
    const heading = panel.querySelector<HTMLElement>('.mastery-result-heading')
    if (heading) { heading.tabIndex = -1; heading.focus() }
  }
  skip.remove()
}

function masteryTitle(count: number, mastery: boolean): string {
  if (!count) return mastery ? 'TRACK MASTERY' : 'CAREER XP'
  return `+${count} MASTERY ${count === 1 ? 'STAR' : 'STARS'}`
}
