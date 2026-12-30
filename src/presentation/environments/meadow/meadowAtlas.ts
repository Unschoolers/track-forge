import { createCutoutSheet, type Frame, paintCutoutSheet } from '../cutoutAtlas'
import type { ZoneItem } from '../zoneItem'
import { type Drawing, meadowKey, meadowPanels, type Panel } from './meadowPanels'
import { paintTimber } from './meadowDetails'

export { hasMeadowLayer } from './meadowBase'
interface Box { x: number; y: number; width: number; height: number }
interface Paint extends Panel { frames: Frame[] }
interface Skin { sun: Frame; shadow: Frame; blocks: readonly Box[] }
export interface MeadowPlan { panels: Paint[]; walls?: Skin }

function facade(barn: boolean, night: boolean, shade: boolean): Drawing {
  return {
    key: `wall:${Number(barn)}:${Number(shade)}`, w: 64, h: 16, density: 2, x: 0, y: 0, lift: 0,
    paint: ctx => paintTimber(ctx, barn, night, shade),
  }
}

/** Pack just the visible varieties. Camera heading, time and orchard rotation
 * never multiply the number of painted frames. No canvas reads or mip rebuilds. */
export function planMeadowAtlas(items: readonly ZoneItem[], night: boolean) {
  const plans = new Map<string, MeadowPlan>()
  const { register, pack } = createCutoutSheet<Drawing>()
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
  return { plans, page: pack() }
}

export function* meadowAtlas(items: readonly ZoneItem[], night: boolean) {
  const { plans, page } = planMeadowAtlas(items, night)
  const canvas = yield* paintCutoutSheet(page)
  return {
    canvas,
    plan(item: ZoneItem) {
      const plan = plans.get(meadowKey(item))
      if (!plan) throw new Error('Unregistered Meadow appearance')
      return plan
    },
  }
}
