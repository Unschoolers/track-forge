import { createRaceReaction } from './raceReaction'
import { REACTION_VISIBLE_MS, type NearbyReactions, type ReceivedReaction } from '@/application/multiplayer/nearbyReactions'
import { type RaceReaction } from '@/domain/progression/trackChallenge'
import { DEFAULT_REACTION_LOADOUT } from '@/domain/progression/reactionLoadout'
import { button, createUiSurface, element } from '@/ui/dom'

/** The host uses one stable slot; guests have one independent position per racer. */
export function createNearbyReactionView(
  reactions: NearbyReactions,
  host: boolean,
  label: (slot: number) => string,
  equipped: () => readonly RaceReaction[] = () => DEFAULT_REACTION_LOADOUT,
) {
  const root = createUiSurface('section', 'nearby-reactions', 'dense')
  const dock = createUiSurface('div', 'nearby-reaction-dock')
  dock.setAttribute('role', 'group')
  dock.setAttribute('aria-label', 'Send a race reaction')
  const stage = createUiSurface('div', 'nearby-reaction-stage', 'artwork')
  stage.dataset.layout = host ? 'host' : 'guest'
  stage.setAttribute('aria-live', 'polite')
  stage.setAttribute('aria-relevant', 'additions')
  const controls: HTMLButtonElement[] = []
  const pending = new Map<number, ReceivedReaction>()
  const visible = new Map<number, { node: HTMLElement; timer: ReturnType<typeof setTimeout> }>()
  let cooldown: ReturnType<typeof setTimeout> | undefined

  function refresh(): void {
    clearTimeout(cooldown)
    const enabled = reactions.canSend()
    for (const control of controls) control.disabled = !enabled
    const remaining = reactions.cooldownRemaining()
    if (remaining > 0) cooldown = setTimeout(refresh, Math.ceil(remaining))
  }

  for (const id of equipped()) {
    const control = button('', 'nearby-reaction-' + id, () => {
      if (!equipped().includes(id) || !reactions.send(id)) return
      refresh()
    })
    control.append(createRaceReaction(id, true))
    control.setAttribute('aria-label', 'Send ' + id + ' reaction')
    dock.append(control)
    controls.push(control)
  }

  function show(event: ReceivedReaction): void {
    const key = host ? 0 : event.slot
    const old = visible.get(key)
    if (old) { clearTimeout(old.timer); old.node.remove() }
    const node = element('div', 'nearby-reaction-pop')
    node.dataset.slot = String(event.slot)
    const icon = createRaceReaction(event.reaction)
    icon.classList.add('nearby-reaction-emoji')
    node.append(icon,
      element('span', 'nearby-reaction-name', label(event.slot)))
    stage.append(node)
    const timer = setTimeout(() => {
      node.remove()
      visible.delete(key)
      if (host) advance()
    }, REACTION_VISIBLE_MS)
    visible.set(key, { node, timer })
  }

  function advance(): void {
    if (visible.size) return
    const next = pending.values().next().value
    if (!next) return
    pending.delete(next.slot)
    show(next)
  }

  function receive(event: ReceivedReaction): void {
    if (host) {
      pending.set(event.slot, event)
      advance()
    } else show(event)
  }

  function clear(): void {
    clearTimeout(cooldown)
    pending.clear()
    for (const { node, timer } of visible.values()) { clearTimeout(timer); node.remove() }
    visible.clear()
  }

  const unsubscribe = reactions.subscribe(receive)
  for (const event of reactions.recent()) receive(event)
  root.append(dock)
  refresh()
  return { element: root, stage, refresh, clear, cleanup: () => { unsubscribe(); clear() } }
}
