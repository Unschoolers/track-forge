import { PAINT_COLORS, PAINT_RARITIES, paintOwner, paintRarity, type PaintReward } from '@/domain/progression/carPaint'
import { rewardDismiss } from './rewardDismiss'
import { createUiSurface, element } from '@/ui/dom'
import { emitMenuSound } from '@/ui/menuSound'
import { createSprayCanIcon } from './sprayCanIcon'
import { createRewardParticles } from './rewardParticles'
import '@/styles/paint-reward-reveal.css'

type Options = { readonly source?: string; readonly instant?: boolean }
type Entry = PaintReward & { readonly car: ReturnType<typeof paintOwner>; readonly rarity: NonNullable<ReturnType<typeof paintRarity>> }

const FAN_ANGLES: readonly (readonly number[])[] = [
  [], [0], [48, 0], [-48, 48, 0], [-56, 55, -20, 0],
  [-59, 59, -30, 30, 0], [-62, 62, -37, 37, -15, 0], [-65, 65, -44, 44, -22, 22, 0],
]

function grouped(rewards: readonly PaintReward[]): Entry[] {
  const counts = new Map<PaintReward['color'], number>()
  for (const { color, count } of rewards) {
    if (Number.isSafeInteger(count) && count > 0) counts.set(color, (counts.get(color) ?? 0) + count)
  }
  return [...counts].flatMap(([color, count]) => {
    const car = paintOwner(color)
    const rarity = paintRarity(car, color)
    return rarity ? [{ color, count, car, rarity }] : []
  }).sort((a, b) => PAINT_RARITIES.indexOf(b.rarity) - PAINT_RARITIES.indexOf(a.rarity))
}

function fan(entries: readonly Entry[]): HTMLElement {
  const stage = element('div', 'paint-reward-stage')
  stage.setAttribute('aria-hidden', 'true')
  // Place the most rare can in front. The remaining colors fan out behind it.
  const visible = entries.slice(0, 7)
  const angles = FAN_ANGLES[visible.length] ?? []
  const ordered = [...visible.slice(1).reverse(), ...visible.slice(0, 1)]
  for (const entry of ordered) {
    const index = visible.indexOf(entry)
    const can = createSprayCanIcon(entry.color)
    const holder = element('div', 'paint-reward-can')
    holder.dataset.front = String(index === 0)
    holder.style.setProperty('--fan-angle', `${angles[ordered.indexOf(entry)] ?? 0}deg`)
    holder.style.setProperty('--fan-size', index === 0 ? '100%' : index < 3 ? '88%' : '79%')
    holder.style.setProperty('--can-delay', `${(ordered.length - 1 - index) * 35}ms`)
    holder.append(can)
    stage.append(holder)
  }
  return stage
}

function entryLabel(entry: Entry, front: boolean): HTMLElement {
  const item = createUiSurface('article', 'paint-reward-card', 'artwork')
  item.dataset.paintColor = entry.color
  item.dataset.paintRarity = entry.rarity
  item.dataset.front = String(front)
  item.style.setProperty('--reward-swatch', PAINT_COLORS[entry.color].swatch)
  const car = `${entry.car.charAt(0).toUpperCase()}${entry.car.slice(1)} car`
  item.append(element('span', 'paint-reward-name', PAINT_COLORS[entry.color].label),
    element('strong', 'paint-reward-quantity', `×${entry.count}`),
    element('span', front ? 'paint-reward-car' : 'visually-hidden', car))
  return item
}

/** Play once after the caller mounts the reveal. Detached previews remain silent. */
function onMount(root: HTMLElement, sound: Parameters<typeof emitMenuSound>[1] | undefined, dismiss: HTMLButtonElement): void {
  queueMicrotask(() => {
    if (!root.isConnected) return
    if (sound) emitMenuSound(root, sound)
    dismiss.focus({ preventScroll: true })
  })
}

function rewardSound(front: Entry | undefined, options: Options): Parameters<typeof emitMenuSound>[1] | undefined {
  if (!front) return undefined
  if (options.instant) return 'paint-batch'
  if (front.rarity === 'Super rare' || options.source?.toLowerCase().includes('weekly')) return 'paint-jackpot'
  return 'paint-pop'
}

export function createPaintRewardReveal(rewards: readonly PaintReward[], close: () => void, options: Options = {}): HTMLElement {
  const entries = grouped(rewards)
  const front = entries[0]
  const total = entries.reduce((sum, entry) => sum + entry.count, 0)
  const root = createUiSurface('section', 'paint-reward-reveal', 'artwork')
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', 'Paint rewards received')
  root.dataset.instant = String(Boolean(options.instant))
  root.dataset.single = String(total === 1)
  if (front) root.style.setProperty('--reward-swatch', PAINT_COLORS[front.color].swatch)

  const content = element('div', 'paint-reward-content')
  const header = element('header', 'paint-reward-header')
  header.append(element('p', 'paint-reward-source', options.source ?? 'Paint reward'),
    element('h3', 'paint-reward-title', `+${total} paint ${total === 1 ? 'can' : 'cans'}`))
  const status = element('p', 'paint-reward-total')
  status.textContent = `+${total} ${total === 1 ? 'can' : 'cans'} added to your collection`
  status.setAttribute('role', 'status')
  const stage = fan(entries)
  if (front) stage.prepend(createRewardParticles(PAINT_COLORS[front.color].swatch, 'paint'))
  const details = element('div', 'paint-reward-details')
  if (front) {
    details.append(element('p', 'paint-reward-rarity', front.rarity), entryLabel(front, true))
    const others = element('div', 'paint-reward-others')
    for (const entry of entries.slice(1)) others.append(entryLabel(entry, false))
    if (entries.length > 1) details.append(others)
  }
  const dismiss = rewardDismiss('dismiss-paint-reward', () => undefined)
  root.addEventListener('click', () => {
    emitMenuSound(root, 'back')
    close()
  }, { once: true })
  content.append(header, stage, details, status, dismiss)
  root.append(content)
  onMount(root, rewardSound(front, options), dismiss)
  return root
}
