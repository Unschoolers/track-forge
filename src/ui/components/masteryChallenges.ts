import { createMasteryStrip } from '@/ui/components/masteryStars'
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

function challengeRow(challenge: MasteryChallenge, readOnly: boolean, race?: (trackId: TrackId) => void, featured = false): HTMLElement {
  const row = createUiSurface('article', 'career-mastery-track', 'dense')
  if (featured) row.dataset.nextChallenge = 'true'
  const heading = element('div', 'career-mastery-title')
  const stars = createMasteryStrip(challenge.stars)
  stars.classList.add('career-mastery-stars')
  heading.append(element('h4', undefined, challenge.track.name), stars)
  const action = element('div', 'career-mastery-action')
  const button = createMenuAction(challenge.action, 'race-mastery-challenge', () => race?.(challenge.track.id), 'primary')
  button.disabled = readOnly || !race
  button.setAttribute('aria-label', challenge.action + ' — ' + challenge.track.name)
  action.append(element('span', 'career-mastery-bonus', challenge.bonus ? '+' + challenge.bonus + ' mastery XP' : 'Mastery in progress'), button)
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
  const circuit = element('span', 'career-mastery-circuit')
  circuit.setAttribute('aria-hidden', 'true')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 40 24')
  svg.setAttribute('focusable', 'false')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', 'M3 18V6h12v12h10V6h12v12')
  svg.append(path)
  for (const [cx, cy] of [[3, 18], [15, 6], [25, 18], [37, 6]]) {
    const point = document.createElementNS(svg.namespaceURI, 'circle')
    point.setAttribute('cx', String(cx)); point.setAttribute('cy', String(cy)); point.setAttribute('r', '2')
    svg.append(point)
  }
  circuit.append(svg)
  meter.append(circuit, element('span', 'career-mastery-progress-copy', overview.mastered + ' / ' + overview.total + ' tracks mastered'),
    createCareerProgressBar(overview.mastered, overview.total, 'Tracks mastered'))
  section.append(meter)
  if (overview.recommendations.length === 0) {
    section.append(element('p', 'career-section-caption', overview.total ? 'Every eligible track mastered. Find another course to conquer.' : 'Race a course at least 3,000 units long to begin.'))
    return section
  }
  const [next, ...more] = overview.recommendations
  if (!next) return section
  section.append(element('h3', 'career-mastery-heading', 'Next objective'))
  section.append(challengeRow(next, readOnly, race, true))
  if (more.length) {
    const disclosure = element('details', 'career-mastery-more')
    const summary = element('summary', undefined, `More objectives · ${more.length}`)
    disclosure.append(summary, ...more.map(challenge => challengeRow(challenge, readOnly, race)))
    section.append(disclosure)
  }
  return section
}
