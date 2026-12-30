import type { ProfileAvatar } from '@/domain/progression/profileAvatars'
import { button, createUiSurface, element } from '@/ui/dom'
import { createRaceIcon } from './raceIcon'
import { createRacerPortrait } from './racerPortrait'
import { PODIUM, podiumTone } from './standingRow'

interface PodiumOptions {
  readonly title: string
  readonly action: string
  readonly actionLabel: string
  readonly openLeaderboard: () => void
}

interface PodiumEntry {
  readonly name: string
  readonly rank: number
  readonly avatar?: ProfileAvatar | undefined
  readonly score?: string
}

/** Shared top-three preview; consumers own ranking, score formatting and navigation. */
export function createLeaderboardPodium(options: PodiumOptions) {
  const section = createUiSurface('section', 'cup-hero-podium-section', 'dense')
  const heading = element('h3', 'cup-hero-podium-heading', options.title)
  const podium = createUiSurface('div', 'cup-hero-podium', 'dense')
  podium.setAttribute('aria-live', 'polite')
  showPodiumStatus(podium, 'Loading standings…')
  const header = element('div', 'cup-leaders-header')
  const action = button('', options.action, options.openLeaderboard, 'button tf-menu-icon-action cup-leaders-action')
  action.setAttribute('aria-label', options.actionLabel)
  action.title = options.actionLabel
  action.append(createRaceIcon('leaderboard', 'cup-icon'))
  header.append(heading, action)
  section.append(header, podium)
  return { section, podium, action }
}

export function showPodiumStatus(podium: HTMLElement | undefined, message: string): void {
  podium?.replaceChildren(element('p', 'cup-hero-podium-status', message))
}

function podiumRow(entry: PodiumEntry): HTMLElement {
  const row = createUiSurface('div', 'cup-hero-podium-row', 'dense')
  row.dataset.podium = podiumTone(entry.rank)
  const name = element('span', 'cup-hero-podium-name', entry.name)
  name.title = entry.name
  row.append(element('span', 'cup-hero-podium-rank', `#${entry.rank}`),
    createRacerPortrait(entry.name, entry.avatar), name)
  if (entry.score !== undefined) row.append(element('span', 'cup-hero-podium-score', entry.score))
  return row
}

export function renderLeaderboardPodium(podium: HTMLElement, entries: readonly PodiumEntry[], emptyMessage = 'No published results yet.'): void {
  if (!entries.length) {
    showPodiumStatus(podium, emptyMessage)
    return
  }
  podium.replaceChildren(...entries.slice(0, PODIUM.third).map(podiumRow))
}
