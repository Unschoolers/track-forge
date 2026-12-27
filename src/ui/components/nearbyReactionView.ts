import { createRaceReaction } from './raceReaction'
import { REACTION_VISIBLE_MS, type NearbyReactions, type ReceivedReaction } from '@/application/multiplayer/nearbyReactions'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { DEFAULT_REACTION_LOADOUT } from '@/domain/progression/reactionLoadout'
import { button, createUiSurface, element } from '@/ui/dom'

interface ReactionSlot {
  readonly stage: HTMLElement
  pending: ReceivedReaction | undefined
  timer: ReturnType<typeof setTimeout> | undefined
  active: HTMLElement | undefined
}

function createReactionSlot(slot: number): ReactionSlot {
  const stage = createUiSurface('div', 'nearby-reaction-stage', 'artwork')
  stage.dataset.slot = String(slot)
  stage.setAttribute('aria-live', 'polite')
  stage.setAttribute('aria-relevant', 'additions')
  return { stage, pending: undefined, timer: undefined, active: undefined }
}

function createReactionActivity() {
  const notice = element('p', 'nearby-reaction-activity')
  notice.setAttribute('role', 'status')
  let latest: HTMLElement | undefined
  return {
    notice,
    show(node: HTMLElement, label: string, reaction: RaceReaction) {
      latest = node
      notice.replaceChildren(createRaceReaction(reaction, true), element('span', 'nearby-reaction-label', label),
        element('span', 'visually-hidden', ` reacted: ${reaction}`))
    },
    clear(node?: HTMLElement) {
      if (node && node !== latest) return
      latest = undefined
      notice.replaceChildren()
    },
  }
}

function createReactionPop(event: ReceivedReaction, label: string): HTMLElement {
  const pop = element('div', 'nearby-reaction-pop')
  pop.dataset.slot = String(event.slot)
  pop.setAttribute('aria-label', `${label}: ${event.reaction}`)
  const icon = createRaceReaction(event.reaction)
  icon.classList.add('nearby-reaction-emoji')
  pop.append(icon)
  return pop
}

/** One independent, bounded playback queue per racer, for hosts and guests alike. */
export function createNearbyReactionView(
  reactions: NearbyReactions,
  label: (slot: number) => string,
  equipped: () => readonly RaceReaction[] = () => DEFAULT_REACTION_LOADOUT,
) {
  const root = createUiSurface('section', 'nearby-reactions', 'dense')
  const dock = createUiSurface('div', 'nearby-reaction-dock')
  dock.setAttribute('role', 'group')
  dock.setAttribute('aria-label', 'Send a race reaction')
  const controls: HTMLButtonElement[] = []
  const slots = new Map<number, ReactionSlot>()
  const activity = createReactionActivity()
  let cooldown: ReturnType<typeof setTimeout> | undefined

  function refresh(): void {
    clearTimeout(cooldown)
    const enabled = reactions.canSend()
    for (const control of controls) control.disabled = !enabled
    const remaining = reactions.cooldownRemaining()
    if (remaining > 0) cooldown = setTimeout(refresh, Math.ceil(remaining))
  }

  for (const id of equipped()) {
    const control = button('', `nearby-reaction-${id}`, () => {
      if (!equipped().includes(id) || !reactions.send(id)) return
      refresh()
    })
    const icon = createRaceReaction(id, true)
    icon.classList.add('nearby-reaction-static')
    control.append(icon)
    control.setAttribute('aria-label', `Send ${id} reaction`)
    dock.append(control)
    controls.push(control)
  }

  function slotFor(slot: number): ReactionSlot {
    const existing = slots.get(slot)
    if (existing) return existing
    const created = createReactionSlot(slot)
    slots.set(slot, created)
    return created
  }

  function advance(slot: ReactionSlot): void {
    const event = slot.pending
    if (slot.active || !event) return
    slot.pending = undefined
    const racerName = label(event.slot)
    const node = createReactionPop(event, racerName)
    slot.stage.append(node)
    slot.active = node
    activity.show(node, racerName, event.reaction)
    slot.timer = setTimeout(() => {
      node.remove()
      slot.active = undefined
      slot.timer = undefined
      activity.clear(node)
      advance(slot)
    }, REACTION_VISIBLE_MS)
  }

  function receive(event: ReceivedReaction): void {
    const slot = slotFor(event.slot)
    slot.pending = event
    advance(slot)
  }

  function clear(): void {
    clearTimeout(cooldown)
    activity.clear()
    for (const slot of slots.values()) {
      clearTimeout(slot.timer)
      slot.active?.remove()
      slot.timer = undefined
      slot.active = undefined
      slot.pending = undefined
    }
  }

  const unsubscribe = reactions.subscribe(receive)
  for (const event of reactions.recent()) receive(event)
  root.append(dock)
  refresh()
  return { element: root, activity: activity.notice, stageFor: (slot: number) => slotFor(slot).stage, refresh, clear,
    cleanup: () => { unsubscribe(); clear(); slots.clear() } }
}
