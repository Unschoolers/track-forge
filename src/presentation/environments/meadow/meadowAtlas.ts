import { createArtCanvas } from '../meadowBitmapArt'
import type { ZoneItem } from '../zoneItem'
import { type Drawing, meadowKey, meadowPanels, type Panel } from './meadowPanels'
import { paintTimber } from './meadowDetails'

export { hasMeadowLayer } from './meadowBase'
interface Frame { u: number; v: number; w: number; h: number }
interface Box { x: number; y: number; width: number; height: number }
interface Paint extends Panel { frames: Frame[] }
interface Skin { sun: Frame; shadow: Frame; blocks: readonly Box[] }
export interface MeadowPlan { panels: Paint[]; walls?: Skin }
interface Slot { art: Drawing; frame: Frame; pose: number; width: number; height: number }
const LIMIT = 2048
const PAD = 2
const HALF = .5
const STEP = 128

function facade(barn: boolean, night: boolean, shade: boolean): Drawing {
  return {
    key: `wall:${Number(barn)}:${Number(shade)}`, w: 64, h: 16, density: 2, x: 0, y: 0, lift: 0,
    paint: ctx => paintTimber(ctx, barn, night, shade),
  }
}

function collect(items: readonly ZoneItem[], night: boolean) {
  const plans = new Map<string, MeadowPlan>()
  const frames = new Map<string, Frame[]>()
  const slots: Slot[] = []
  function register(art: Drawing) {
    const known = frames.get(art.key)
    if (known) return known
    const width = Math.ceil(art.w * art.density), height = Math.ceil(art.h * art.density)
    const poses = Array.from({ length: art.poses ?? 1 }, (_, pose) => {
      const frame = { u: 0, v: 0, w: 0, h: 0 }
      slots.push({ art, pose, frame, width, height })
      return frame
    })
    frames.set(art.key, poses)
    return poses
  }
  function wall(barn: boolean, shade: boolean) {
    const frame = register(facade(barn, night, shade))[0]
    if (!frame) throw new Error('Missing timber finish')
    return frame
  }
  for (const item of items) {
    const key = meadowKey(item)
    if (plans.has(key)) continue
    const { panels, blocks } = meadowPanels(item, night)
    const plan: MeadowPlan = { panels: panels.map(art => ({
      x: art.x, y: art.y, w: art.w, h: art.h, lift: art.lift, ...(art.motion && { motion: art.motion }), frames: register(art),
    })) }
    if (blocks) {
      const barn = item.feature === 'farmstead'
      plan.walls = { blocks, sun: wall(barn, false), shadow: wall(barn, true) }
    }
    plans.set(key, plan)
  }
  return { slots, plans }
}

function shelves(slots: Slot[], limit: number) {
  let x = PAD, y = PAD, width = 0, bottom = 0
  const cells = []
  for (const slot of slots) {
    if (x + slot.width + PAD > limit) {
      x = PAD
      y = bottom + PAD
    }
    cells.push({ ...slot, x, y })
    x += slot.width + PAD + PAD
    bottom = Math.max(bottom, y + slot.height + PAD)
    width = Math.max(width, x - PAD)
  }
  return { width, height: bottom, cells }
}

function packed(slots: Slot[]) {
  slots.sort((a, b) => b.height - a.height)
  let best = shelves(slots, LIMIT)
  for (let limit = STEP; limit < LIMIT; limit += STEP) {
    const page = shelves(slots, limit)
    if (page.height > LIMIT || page.width > limit) continue
    if (best.height > LIMIT || page.width * page.height < best.width * best.height) best = page
  }
  if (best.height > LIMIT || best.width > LIMIT) throw new Error('Meadow atlas exceeds the race texture budget')
  return best
}

/** Pack just the visible varieties. Camera heading, time and orchard rotation
 * never multiply the number of painted frames. No canvas reads or mip rebuilds. */
export function planMeadowAtlas(items: readonly ZoneItem[], night: boolean) {
  const { slots, plans } = collect(items, night)
  return { plans, page: packed(slots) }
}

export function* meadowAtlas(items: readonly ZoneItem[], night: boolean) {
  const { plans, page } = planMeadowAtlas(items, night)
  const { canvas, context } = createArtCanvas(page.width, page.height)
  for (const { x, y, art, width, height, frame, pose } of page.cells) {
    const sx = width / art.w, sy = height / art.h
    context.save()
    context.beginPath()
    context.rect(x, y, width, height)
    context.clip()
    context.setTransform(sx, 0, 0, sy, x + width * HALF - art.x * sx, y + height * HALF - art.y * sy)
    art.paint(context, pose)
    context.restore()
    frame.u = x / page.width
    frame.v = y / page.height
    frame.w = width / page.width
    frame.h = height / page.height
    yield
  }
  return {
    canvas,
    plan(item: ZoneItem) {
      const plan = plans.get(meadowKey(item))
      if (!plan) throw new Error('Unregistered Meadow appearance')
      return plan
    },
  }
}
