import { hasCoinFinish, PLAYGROUND_SECONDS, totalFuse, type PlaygroundLevel, type PlaygroundRules } from '@/domain/playground/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createUiSurface, element } from '@/ui/dom'
import { dot, levelMap } from './map'
import './playground.css'

function objectiveMap(name: string, level: PlaygroundLevel, geometry: TrackGeometryService) {
  const { track, rules } = level
  const { path, start } = geometry.get(track)
  const map = createUiSurface('div', 'play-stage arcade-map', 'artwork')
  const { svg, unit } = levelMap(path, rules, track)
  svg.setAttribute('aria-label', `${name} course and objectives`)
  svg.append(dot(start.position, unit, 'start'))
  map.append(svg)
  return map
}

export function arcadePreview(name: string, level: PlaygroundLevel, geometry: TrackGeometryService) {
  const preview = createUiSurface('section', 'arcade-preview', 'dense')
  const { rules } = level
  const goal = `${clockLabel(rules)} · ${rules.seconds ?? PLAYGROUND_SECONDS}s. ${instructions(level)}`
  preview.append(element('h3', 'arcade-name', name), objectiveMap(name, level, geometry), element('p', 'play-help', goal))
  return preview
}

function clockLabel(rules: PlaygroundRules) {
  return rules.kind === 'time-bomb' ? 'Start' : 'Limit'
}

function instructions(level: PlaygroundLevel) {
  const { rules } = level
  switch (rules.kind) {
    case 'time-bomb': return rules.gateSeconds
      ? `Reach each gate to extend the fuse. Up to ${totalFuse(rules, rules.gateSeconds.length)}s total.`
      : `Each gate adds ${rules.bonus}s. Finish before the fuse runs out.`
    case 'coin-rush': {
      const finish = hasCoinFinish(level) ? ' Cross the line with a coin to finish.' : ''
      return `Collect the most coins.${finish} First to that total wins ties.`
    }
    case 'precision-jump': return 'Closest to center wins. First landing only.'
  }
}

export function arcadeChallenge(name: string, geometry: TrackGeometryService) {
  const preview = createUiSurface('section', 'arcade-challenge', 'artwork')
  const copy = element('div', 'arcade-brief')
  const clock = element('strong', 'arcade-clock')
  const title = element('h3', 'arcade-name', name)
  title.title = name
  const help = element('p', 'play-help', 'Loading course…')
  copy.append(title, clock, help)
  preview.append(copy)
  function show(level: PlaygroundLevel) {
    const { rules } = level
    clock.append(`${rules.seconds ?? PLAYGROUND_SECONDS}s`, element('small', '', clockLabel(rules)))
    help.textContent = instructions(level)
    preview.append(objectiveMap(name, level, geometry))
  }
  return { preview, show, help }
}
