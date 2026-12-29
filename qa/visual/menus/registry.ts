import { coreMenus } from './core'
import { catalogMenus } from './catalog'
import { progressionMenus } from './progression'
import { socialMenus } from './social'

export const menus = new Map<string, () => HTMLElement>(Object.entries({
  ...coreMenus, ...catalogMenus, ...progressionMenus, ...socialMenus,
}))
