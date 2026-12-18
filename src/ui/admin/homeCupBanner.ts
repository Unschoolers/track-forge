import { loadRoutes, type PreviewRequest } from './homeCoursePreviews'
import type { AdminCupCalendar, AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { cupDisplayTitle, cupExtraReward } from '@/domain/race/weeklyCupConfiguration'
import { VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { racerArtwork } from '@/presentation/racerArtwork'
import { button, createUiSurface, element } from '@/ui/dom'
import { cupArtwork } from './cupArtwork'
import { adminDate, adminTime } from './adminTime'
import { adminIcon } from './adminIcons'
import './homeCupBanner.css'

const statusLabels: Record<AdminCupCalendarSlot['admission'], string> = {
  legacy: 'Active · bundled', automatic: 'Automatic forecast', unpublished: 'Unpublished forecast',
  open: 'Scheduled', locked: 'Results locked', closed: 'Closed',
}

function weekLabel(slot: AdminCupCalendarSlot, index: number) {
  if (index === 0) return 'Current Cup'
  if (index === 1) return 'Next Cup'
  const date = slot.configuration.effectiveWindow ?? slot.configuration.snapshot
  return adminDate(date.startsAt)
}

function navigation(change: (step: number) => void) {
  const controls = createUiSurface('div', 'admin-banner-navigation')
  const previous = button('Previous week', 'admin-banner-previous', () => change(-1), 'tf-menu-action')
  const next = button('Next week', 'admin-banner-next', () => change(1), 'tf-menu-action')
  previous.replaceChildren(adminIcon('next'))
  next.replaceChildren(adminIcon('next'))
  previous.setAttribute('aria-label', 'Previous week')
  next.setAttribute('aria-label', 'Next week')
  const position = element('span', 'admin-banner-position')
  position.setAttribute('role', 'status')
  controls.append(previous, position, next)
  return { controls, previous, next, position }
}

function rewardPreview(slot: AdminCupCalendarSlot) {
  const car = slot.configuration.snapshot.car
  const row = element('div', 'admin-banner-reward')
  const image = element('img')
  image.alt = ''
  image.src = racerArtwork(car, 'Legendary')
  image.loading = 'lazy'
  const reward = cupExtraReward(slot.configuration)
  const label = reward ? `Legendary cards · Top 3 · ${VEHICLE_SKINS[reward.skinId].label} · Top ${reward.topRank}` : 'Legendary cards · Top 3'
  row.append(image, element('span', '', label))
  return row
}

function routeDetails(slot: AdminCupCalendarSlot, request?: PreviewRequest) {
  const details = element('details', 'admin-banner-details')
  const routes = element('ol', 'admin-banner-routes', 'Loading course previews…')
  let loaded = false
  details.append(element('summary', '', 'Tracks & rewards'), routes, rewardPreview(slot))
  details.addEventListener('toggle', () => {
    if (!details.open || loaded) return
    loaded = true
    void loadRoutes(routes, slot.configuration, request).catch(error => {
      routes.replaceChildren(element('li', 'admin-muted', error instanceof Error ? error.message : 'Course previews unavailable.'))
      loaded = false
    })
  })
  return details
}

export function createHomeCupBanner(calendar: AdminCupCalendar, open: (week: number) => void, preferredWeek?: number, request?: PreviewRequest): HTMLElement {
  const root = createUiSurface('section', 'admin-home-cup-banner', 'dense')
  root.setAttribute('aria-label', 'Cup calendar')
  const initial = calendar.slots.findIndex(slot => slot.configuration.snapshot.week === preferredWeek)
  let selected = Math.max(0, initial)
  const content = element('div', 'admin-banner-content')
  const nav = navigation(change)
  root.append(content, nav.controls)

  function change(step: number) {
    const index = selected + step
    if (index < 0 || index >= calendar.slots.length) return
    selected = index
    render()
  }

  function render() {
    const slot = calendar.slots[selected]
    if (!slot) return
    const { configuration, admission } = slot
    const { snapshot } = configuration
    const window = configuration.effectiveWindow ?? snapshot
    root.dataset.week = String(snapshot.week)
    const copy = element('div', 'admin-banner-copy')
    copy.append(element('p', 'admin-kicker', weekLabel(slot, selected)),
      element('h2', '', cupDisplayTitle(configuration)),
      element('p', 'admin-car', `${snapshot.car.charAt(0).toUpperCase()}${snapshot.car.slice(1)} · Featured car`),
      button('Cup Studio', 'admin-banner-studio', () => open(snapshot.week), 'tf-menu-action tf-menu-action--primary'))
    const art = cupArtwork(snapshot.car, copy)
    const info = element('div', 'admin-banner-info')
    const active = !selected && admission !== 'closed' && admission !== 'unpublished'
    const timing = adminTime(active || admission === 'closed' ? window.endsAt : window.startsAt)
    const verb = admission === 'closed' ? 'Ended' : active ? 'Ends' : 'Starts'
    timing.querySelector('summary')?.prepend(`${verb} `)
    const state = active && admission === 'open' ? 'Active' : statusLabels[admission]
    copy.querySelector('.admin-kicker')?.append(` · ${state}`)
    info.append(timing, routeDetails(slot, request))
    content.replaceChildren(art, info)
    nav.previous.disabled = selected === 0
    nav.next.disabled = selected === calendar.slots.length - 1
    nav.position.style.setProperty('--week-position', `${selected * 100 / (calendar.slots.length - 1)}%`)
    nav.position.textContent = `Week ${selected + 1} of ${calendar.slots.length}`
  }

  let touch: { x: number; y: number } | undefined
  content.addEventListener('touchstart', event => {
    const point = event.touches[0]
    touch = point ? { x: point.clientX, y: point.clientY } : undefined
  }, { passive: true })
  content.addEventListener('touchend', event => {
    const point = event.changedTouches[0]
    if (touch && point) {
      const dx = point.clientX - touch.x
      const dy = point.clientY - touch.y
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) change(dx < 0 ? 1 : -1)
    }
    touch = undefined
  }, { passive: true })
  content.addEventListener('touchcancel', () => { touch = undefined }, { passive: true })
  render()
  return root
}
