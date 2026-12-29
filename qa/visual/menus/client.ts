import '@/styles/app.css'
import { loadVehicleBitmapArt } from '@/presentation/vehicleBitmapArt'
import { titleArtworkByCar } from '@/ui/components/titlePresentation'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { attachGlassTouch } from '@/ui/menu/glassTouch'
import { disposeMenu, noop, previewTime } from './fixtures'
import { menus } from './registry'
import { coreMenus } from './core'
import { showGallery } from './gallery'

const raceOverlays = new Set([
  'pause', 'results', 'race-details', 'race-analysis', 'training-results', 'sector-practice', 'sector-result', 'nearby-pause', 'nearby-leave', 'nearby-results', 'nearby-standings',
  'cup-round-result', 'cup-practice-result', 'cup-results',
])

function preview(root: HTMLElement) {
  let dispose = noop
  const render = () => {
    const name = location.hash.slice(1) || 'home'
    const create = menus.get(name)
    if (!create) throw new Error(`Unknown menu: ${name}`)
    dispose()
    const screen = create()
    const layered = screen.matches('.modal-overlay:not([data-required-update])') &&
      !screen.querySelector('[data-navigation-screen]') && !name.startsWith('editor-') && !raceOverlays.has(name)
    root.replaceChildren(...(layered ? [coreMenus.home()] : []), screen)
    const glass = attachMenuGlass(root, screen)
    dispose = () => {
      glass()
      disposeMenu(screen)
    }
    root.dataset.preview = name
  }
  window.addEventListener('hashchange', render)
  window.addEventListener('pagehide', () => dispose(), { once: true })
  render()
}

async function start() {
  const root = document.getElementById('ui-root')
  if (!root) throw new Error('Missing UI host')
  attachGlassTouch(root)
  root.style.setProperty('--session-artwork-image', `url("${titleArtworkByCar.blue}")`)
  if (!new URLSearchParams(location.search).has('single')) {
    showGallery(root, [...menus.keys()])
    return
  }
  // Freeze event eligibility only inside this fixture document. Animation frames keep real time.
  Date.now = () => previewTime
  // These controls call platform APIs directly rather than a fixture port.
  const platformActions = '[data-action^="friend-copy-"], [data-action="open-play-update"], [data-action="cloud-export-diagnostics"]'
  root.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest(platformActions)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)
  await loadVehicleBitmapArt()
  root.dataset.menus = [...menus.keys()].join(',')
  preview(root)
}

void start()
