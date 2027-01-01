import type { AppSnapshot } from '@/application/appState'
import { courseIdentity } from '@/application/race/raceRecords'
import { emptyTrackMastery, masteryObjectiveStates, masteryStars, type TrackMastery } from '@/domain/progression/driverXp'
import type { DriftSkillGoal } from '@/domain/race/driftSkillGoal'
import { driftMasteryStars, soloDriftObjectives, soloDriftStars, type DriftMastery } from '@/domain/progression/driftMastery'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import type { Track } from '@/domain/model'
import { button, createUiSurface, element } from '@/ui/dom'

const STAR_COUNT = 5
const STAR_STAGGER_MS = 180
const STAR_REVEAL_MS = 480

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
  for (let i = 0; i < STAR_COUNT; i++) strip.append(star(i < count))
  return strip
}

export function createMapMastery(mastery: TrackMastery, readOnly: boolean): HTMLElement {
  return createObjectiveMapMastery(masteryObjectives(mastery), readOnly ? 'Online account required to earn stars' : undefined)
}

function driftCarGoal(mastery: DriftMastery | undefined, selected: CarId) {
  const bests = mastery?.soloBests
  const next = bests?.[selected] ? CAR_IDS.find(car => !bests[car]) : selected
  const count = Object.keys(bests ?? {}).length
  return { label: next ? `Score with the ${vehicleBodyLabel(next).toLowerCase()} · ${count}/4 cars` : 'Scored with all four cars',
    short: `${count}/4` }
}

export function driftObjectives(mastery: DriftMastery | undefined, car: CarId, goal?: DriftSkillGoal) {
  const states = soloDriftObjectives(mastery)
  const best = mastery?.soloBests?.[car]
  const challenge = best ? `Beat ${best.toLocaleString('en-US')} pts with the ${vehicleBodyLabel(car).toLowerCase()}` : 'Beat a verified car best'
  const skill = goal === 'finish' ? { label: 'Drift across the finish line', short: 'Slide' }
    : { label: 'Bank a 2× combo', short: '2×' }
  return [
    { label: `Finish with points in the ${vehicleBodyLabel(car).toLowerCase()}`, short: 'Finish', earned: states.finish },
    { ...skill, earned: states.skill },
    { label: 'Stay inside the cones without recovery', short: 'Clean', earned: states.clean },
    { label: challenge, short: 'PB', earned: states.improved },
    { ...driftCarGoal(mastery, car), earned: states.allCars },
  ]
}

export function driftNextGoal(mastery: DriftMastery | undefined, car: CarId, goal?: DriftSkillGoal): string {
  return nextDriftObjective(mastery, car, driftObjectives(mastery, car, goal))
}

function nextDriftObjective(mastery: DriftMastery | undefined, car: CarId, objectives: ReturnType<typeof driftObjectives>) {
  const missingCar = mastery?.soloBests && !mastery.soloBests[car]
  const next = missingCar ? objectives.at(-1) : objectives.find(objective => !objective.earned)
  if (!next) return 'All five objectives complete'
  const solo = soloDriftStars(mastery)
  const prefix = driftMasteryStars(mastery) > solo ? `Solo ${solo}/5 · ` : ''
  return prefix + next.label
}

/** The heading includes preserved Cup credit. Each individual star is an actual Solo objective. */
export function createDriftMapMastery(mastery: DriftMastery | undefined, readOnly: boolean, car: CarId, goal?: DriftSkillGoal): HTMLElement {
  const objectives = driftObjectives(mastery, car, goal)
  const hint = readOnly ? 'Online account required to earn stars' : nextDriftObjective(mastery, car, objectives)
  return createObjectiveMapMastery(objectives, hint, driftMasteryStars(mastery))
}

function createObjectiveMapMastery(objectives: ReturnType<typeof masteryObjectives>, message?: string, total?: number): HTMLElement {
  const panel = element('div', 'map-mastery')
  const count = total ?? objectives.filter(objective => objective.earned).length
  panel.append(element('strong', 'mastery-map-heading', count === STAR_COUNT ? 'TRACK MASTERED' : `TRACK MASTERY · ${count}/5`))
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

  constructor(private readonly cue?: () => void) {}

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
    const progress = mastery ? { stars: masteryStars(mastery),
      next: masteryObjectives(mastery).find(objective => !objective.earned)?.label } : undefined
    const panel = this.confirmed(career.receipt, progress, cue)
    const hero = body.querySelector('.results-celebration')
    if (hero && hero.parentElement === body) hero.after(panel)
    else body.prepend(panel)
  }

  confirmed(receipt: { raceId: string; newStars: number; xp: number },
    progress: { stars: number; next: string | undefined } | undefined, cue = this.cue): HTMLElement {
    const panel = createUiSurface('section', 'mastery-result', 'dense')
    const count = receipt.newStars
    const title = masteryTitle(count, Boolean(progress))
    const heading = element('strong', 'mastery-result-heading', title)
    heading.setAttribute('role', 'status')
    panel.append(heading)
    if (count) this.appendUnlocks(panel, receipt.raceId, count, cue)
    if (progress) {
      const { stars, next } = progress
      panel.append(createMasteryStrip(stars))
      const goal = next ? `${stars}/5 mastered · Next: ${next}` : stars === STAR_COUNT ? 'TRACK MASTERY COMPLETE' : `${stars}/5 mastered`
      panel.append(element('p', 'mastery-next-goal', goal))
    }
    panel.append(element('p', 'mastery-result-xp', `+${receipt.xp} XP`))
    return panel
  }

  private appendUnlocks(panel: HTMLElement, raceId: string, count: number, cue?: () => void): void {
    const strip = element('div', 'mastery-star-strip mastery-unlock-strip')
    if (this.reveal?.raceId !== raceId) {
      this.reveal = { raceId, startedAt: Date.now(), played: new Set(), complete: false }
    }
    const reveal = this.reveal
    const elapsed = Math.max(0, Date.now() - reveal.startedAt)
    const animate = !reveal.complete && shouldAnimateStars(count, elapsed)
    if (!animate) reveal.complete = true
    const skip = button('Skip animation', 'skip-mastery-animation', () => finishMasteryReveal(panel, reveal, skip), 'button mastery-skip')
    if (animate) panel.classList.add('mastery-animating')
    for (let i = 0; i < count; i++) {
      const slot = star(true, undefined, true)
      const delay = i * STAR_STAGGER_MS - elapsed
      if (animate && delay > -STAR_REVEAL_MS) {
        animateStar(slot, delay, () => playMasteryCue(panel, reveal, i, cue),
          i === count - 1 ? () => finishMasteryReveal(panel, reveal, skip) : undefined)
      }
      strip.append(slot)
    }
    panel.append(strip)
    if (animate) panel.append(skip)
  }
}

function shouldAnimateStars(count: number, elapsed: number): boolean {
  const duration = (count - 1) * STAR_STAGGER_MS + STAR_REVEAL_MS
  return elapsed < duration && !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
}

function animateStar(slot: HTMLElement, delay: number, play: () => void, finish?: () => void): void {
  slot.dataset.animate = 'true'
  slot.style.setProperty('--mastery-delay', `${delay}ms`)
  const glyph = slot.querySelector('.mastery-star-glyph')
  glyph?.addEventListener('animationstart', play, { once: true })
  if (!finish) return
  glyph?.addEventListener('animationend', finish, { once: true })
  glyph?.addEventListener('animationcancel', () => {
    if (slot.isConnected) finish()
  }, { once: true })
}

function playMasteryCue(
  panel: HTMLElement,
  reveal: { complete: boolean; played: Set<number> },
  index: number,
  cue?: () => void,
): void {
  if (!panel.isConnected || reveal.complete || reveal.played.has(index)) return
  reveal.played.add(index)
  cue?.()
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
