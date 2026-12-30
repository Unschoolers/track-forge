import type { PlaygroundLevel, PlaygroundRules } from '@/domain/playground/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createUiSurface, element } from '@/ui/dom'
import { dot, levelMap } from './map'
import './playground.css'

function goal(rules: PlaygroundRules): string {
  switch (rules.kind) {
    case 'time-bomb': return `Start with ${rules.seconds}s. Each gate adds ${rules.bonus}s. Finish before the fuse runs out.`
    case 'coin-rush': return `Collect up to ${rules.coins.length} coins in 60s. Fastest to the last coin wins a tie.`
    case 'precision-jump': return 'Land on the target. Your first jump counts. Closest to the center wins.'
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
