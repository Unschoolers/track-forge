import { PLAYGROUND_SECONDS, totalFuse, type PlaygroundLevel, type PlaygroundRules } from '@/domain/playground/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createUiSurface, element } from '@/ui/dom'
import { dot, levelMap } from './map'
import './playground.css'

function goal(rules: PlaygroundRules): string {
  switch (rules.kind) {
    case 'time-bomb': return rules.gateSeconds
      ? `Start with ${rules.seconds}s. Checkpoints add time up to ${totalFuse(rules, rules.gateSeconds.length)}s total.`
      : `Start with ${rules.seconds}s. Each gate adds ${rules.bonus}s. Finish before the fuse runs out.`
    case 'coin-rush': return `Collect as many coins as you can in ${rules.seconds ?? PLAYGROUND_SECONDS}s. Earliest last pickup breaks ties.`
    case 'precision-jump': return `Jump within ${rules.seconds ?? PLAYGROUND_SECONDS}s. Your first landing counts. Closest to the center wins.`
  }
}

export function arcadePreview(name: string, level: PlaygroundLevel, geometry: TrackGeometryService) {
  const { track, rules } = level
  const { path, start } = geometry.get(track)
  const preview = createUiSurface('section', 'arcade-preview', 'dense')
  const map = createUiSurface('div', 'play-stage arcade-map', 'artwork')
  const { svg, unit } = levelMap(path, rules, track)
  svg.setAttribute('aria-label', `${name} course and objectives`)
  svg.append(dot(start.position, unit, 'start'))
  map.append(svg)
  preview.append(element('h3', 'arcade-name', name), map, element('p', 'play-help', goal(rules)))
  return preview
}
