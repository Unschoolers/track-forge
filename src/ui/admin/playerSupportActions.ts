import { button, createUiSurface, element, labelGroup } from '@/ui/dom'
import { createAdminGiftPanel } from './adminGiftPanel'
import { decodeGiftOwnership } from './giftOwnership'
import { createPlayerOrderPanel } from './payments'
import { createRewardProvenancePanel } from './rewardProvenancePanel'
import type { RaceLookup } from './races/raceEvidence'

export type AdminRouteRequest = (route: string, body?: Record<string, unknown>) => Promise<unknown>

export function playerSupportRequest(request: AdminRouteRequest, lookup: RaceLookup & { binding: string }) {
  const read = (action: 'orders' | 'rewards' | 'builds', body?: Record<string, unknown>) =>
    request('players/support', { ...lookup, ...body, action })
  return {
    orders: () => read('orders'),
    builds: () => read('builds'),
    rewards: ({ cursor, ...filters }: Record<string, unknown>) => read('rewards', {
      ...filters, ...(typeof cursor === 'string' ? { page: Number(cursor) } : {}),
    }),
  }
}

interface PlayerSupportOptions {
  player: { name: string; progress: Record<string, unknown>; lookup: RaceLookup; giftToken: string | undefined }
  request: AdminRouteRequest | undefined
  current: () => boolean
  inspectRaces: ((lookup: RaceLookup) => void) | undefined
}

function disclosure(title: string, panels: HTMLElement, group: HTMLElement, create: () => {
  root: HTMLElement; open?: () => void; close?: () => void
}) {
  let view: ReturnType<typeof create> | undefined
  const control = button(title, `admin-player-${title.toLowerCase()}`, () => {
    view ??= mount()
    const open = view.root.hidden
    view.root.hidden = !open
    control.setAttribute('aria-expanded', String(open))
    if (open) view.open?.()
    else view.close?.()
  }, 'tf-menu-action')
  function mount() {
    const panel = create()
    panel.root.hidden = true
    panels.append(panel.root)
    return panel
  }
  control.setAttribute('aria-expanded', 'false')
  group.append(control)
}

function appendSupport(options: PlayerSupportOptions, group: HTMLElement, panels: HTMLElement,
  request: AdminRouteRequest, binding: string) {
  const { player } = options
  const { mode, value } = player.lookup
  const read = playerSupportRequest(request, { mode, value, binding })
  const current = () => options.current() && panels.isConnected
  disclosure('Orders', panels, group, () => createPlayerOrderPanel(read.orders, current))
  disclosure('Rewards', panels, group, () => {
    const root = createRewardProvenancePanel(read.rewards, undefined, current, true)
    return { root, open: () => root.setOpen(true), close: () => root.setOpen(false) }
  })
}

export function playerSupportActions(options: PlayerSupportOptions) {
  const { inspectRaces, player, request } = options
  const { binding } = player.lookup
  const group = labelGroup(createUiSurface('div', 'admin-actions admin-player-support-actions'), 'Player support')
  const panels = element('div', 'admin-list admin-player-support-panels')
  if (inspectRaces) group.append(button('Inspect races', 'admin-player-inspect-races', () => inspectRaces(player.lookup), 'tf-menu-action'))
  if (request && binding) appendSupport(options, group, panels, request, binding)
  const token = player.giftToken
  if (request && token) disclosure('Gifts', panels, group, () => ({ root: createAdminGiftPanel(request,
    { mode: player.lookup.mode, value: player.lookup.value, token }, player.name,
    () => options.current() && panels.isConnected, decodeGiftOwnership(player.progress)) }))
  const builds = request && binding ? playerSupportRequest(request, { ...player.lookup, binding }).builds : undefined
  return { elements: group.childElementCount ? [group, panels] : [], builds }
}
