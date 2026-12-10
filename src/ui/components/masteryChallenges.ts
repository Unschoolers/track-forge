import { CAR_IDS, type TrackId } from '@/domain/model'
import type { MasteryChallenge, MasteryOverview } from '@/application/progression/masteryRecommendations'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { appendCarMasteryIndicator } from '@/ui/components/carPicker'
import { createCareerProgressBar } from '@/ui/components/careerShortcut'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createUiSurface, element } from '@/ui/dom'

function chassisProgress(challenge: MasteryChallenge): HTMLElement {
  const strip = element('div', 'career-mastery-cars')
  strip.setAttribute('aria-label', 'Won with ' + challenge.winningCars.length + ' of four cars')
  for (const car of CAR_IDS) {
    const won = challenge.winningCars.includes(car)
    const slot = element('span', 'career-mastery-car')
    slot.dataset.mastered = String(won)
    const image = element('img')
    image.src = vehicleBitmapUrl(car)
    image.alt = car + (won ? ' — won' : ' — win needed')
    slot.append(image)
    if (won) appendCarMasteryIndicator(slot)
    strip.append(slot)
  }
  return strip
}

function challengeRow(challenge: MasteryChallenge, readOnly: boolean, race?: (trackId: TrackId) => void): HTMLElement {
  const row = createUiSurface('article', 'career-mastery-track', 'dense')
  const heading = element('div', 'career-mastery-title')
  const stars = element('span', 'career-mastery-stars', '★'.repeat(challenge.stars) + '☆'.repeat(5 - challenge.stars))
  stars.setAttribute('aria-label', challenge.stars + ' of five mastery stars')
  heading.append(element('h4', undefined, challenge.track.name), stars)
  const action = element('div', 'career-mastery-action')
  const button = createMenuAction(challenge.action, 'race-mastery-challenge', () => race?.(challenge.track.id), 'primary')
  button.disabled = readOnly || !race
  button.setAttribute('aria-label', challenge.action + ' — ' + challenge.track.name)
  action.append(element('span', 'career-mastery-bonus', challenge.bonus ? '+' + challenge.bonus + ' mastery XP' : 'Progress toward mastery'), button)
  row.append(heading, element('p', 'career-mastery-goal', challenge.goal), chassisProgress(challenge), action)
  return row
}

export function createMasteryChallenges(overview: MasteryOverview | undefined, readOnly: boolean, race?: (trackId: TrackId) => void): HTMLElement {
  const section = createUiSurface('section', 'career-mastery', 'dense')
  if (!overview) {
    section.append(element('p', 'career-section-caption', 'Mastery is unavailable.'))
    return section
  }
  const meter = element('div', 'career-mastery-progress')
  meter.append(element('span', 'career-mastery-progress-copy', overview.mastered + ' / ' + overview.total + ' tracks mastered'),
    createCareerProgressBar(overview.mastered, overview.total, 'Tracks mastered'))
  section.append(meter)
  if (overview.recommendations.length === 0) {
    section.append(element('p', 'career-section-caption', overview.total ? 'Every eligible track mastered. Find another course to conquer.' : 'Race a course at least 3,000 units long to begin.'))
    return section
  }
  section.append(element('h3', 'career-mastery-heading', 'Closest to mastery'))
  for (const challenge of overview.recommendations) section.append(challengeRow(challenge, readOnly, race))
  return section
}
