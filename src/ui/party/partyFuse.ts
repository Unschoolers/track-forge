import type { PartyRound } from '@/application/party/partyRound'
import type { FeedbackPort } from '@/application/ports/feedback'
import { outlineIcon } from '../components/outlineIcon'
import { createUiSurface, element } from '../dom'
import { setAttributeIfChanged, setHiddenIfChanged, setTextIfChanged } from '../screens/raceHudDom'

const BOMB = [
  'M13 6l2-2 4 4-2 2a8 8 0 1 1-4-4Z',
  'M17 6c2-2 0-4 3-4M5 14a5 5 0 0 1 3-4M21 5l1 1M17 2l-1-1',
]
const TICKS_PER_SECOND = 10
const FINAL = { first: 3, middle: 2, last: 1 } as const

/** The host owns the fuse. Passing it changes the warning, never the countdown. */
export function createPartyFuse(hud: HTMLElement, feedback: FeedbackPort) {
  const panel = createUiSurface('div', 'hud-card party-fuse', 'live')
  const value = element('strong', 'party-fuse-value')
  const readout = element('span', 'party-fuse-readout')
  readout.append(value, element('span', 'party-fuse-unit', 's'))
  const label = element('span', 'party-fuse-label', 'FUSE')
  const bar = element('span', 'party-fuse-track')
  const wick = element('span', 'party-fuse-wick')
  bar.append(wick)
  panel.setAttribute('role', 'timer')
  panel.append(outlineIcon(BOMB, '2', 'party-bomb'), label, readout, bar)
  hud.append(panel)
  let lastBlast = -1, lastTick = -1, previous = 0, duration = 1
  return (round: PartyRound) => {
    const { blast, fuse, phase, carrier } = round.state
    setHiddenIfChanged(panel, phase !== 'fuse')
    if (panel.hidden) return
    panel.toggleAttribute('data-carrier', carrier === round.local)
    if (blast !== lastBlast) {
      lastBlast = blast
      duration = fuse
      previous = -1
      lastTick = -1
    }
    const tick = Math.ceil(fuse * TICKS_PER_SECOND)
    if (tick !== lastTick) {
      lastTick = tick
      wick.style.transform = `scaleX(${Math.min(1, fuse / duration)})`
    }
    const seconds = Math.ceil(fuse)
    if (seconds === previous) return
    previous = seconds
    const critical = seconds === FINAL.first || seconds === FINAL.middle || seconds === FINAL.last
    panel.toggleAttribute('data-critical', critical)
    setAttributeIfChanged(panel, 'data-count', String(seconds))
    setTextIfChanged(value, String(seconds))
    if (critical) feedback.handle({ type: 'countdown', cue: seconds })
  }
}
