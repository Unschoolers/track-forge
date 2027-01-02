import { trackActionIcon } from '../components/trackActionButton'
import { createUiSurface, element } from '../dom'
import { paintIcon } from './paintPanel'

function role(icon: SVGSVGElement, name: string, instruction: string) {
  const row = element('div')
  const title = element('h3', undefined, name)
  title.prepend(icon)
  row.append(title, element('p', undefined, instruction))
  return row
}

function roles() {
  const group = element('div', 'hide-roles')
  group.append(
    role(paintIcon(), 'Hiders', 'Paint your car to blend in. Honk to lure seekers closer. If one hider survives, you all win.'),
    role(trackActionIcon('search'), 'Seekers', 'Tap a hider’s car or stay on top of it for one second. Caught hiders join the hunt.'),
  )
  return group
}

const points = [
  ['Park near a seeker', '1–2 per second'],
  ['Catch a hider', '15'],
  ['Stay hidden until time runs out', '20'],
]

/** The host sees the two roles immediately. Drivers can review both in the lobby. */
export function hideGuide(view: 'host' | 'lobby') {
  const guide = createUiSurface('section', 'hide-guide', 'dense')
  const rules = element('details')
  rules.append(element('summary', undefined, view === 'host' ? 'How to score' : 'How to play'))
  if (view === 'host') guide.append(roles())
  else rules.append(roles())
  const list = element('dl')
  for (const [action, score] of points) list.append(element('dt', undefined, action), element('dd', undefined, score))
  rules.append(element('h3', undefined, 'Points'), list)
  guide.append(rules)
  return guide
}
