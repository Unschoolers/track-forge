import { attachLightingArtwork } from '@/ui/components/lightingToggle'
import { glassOptics } from '@/ui/menu/glassMaterial'
import { attachOpticalButtonPress, type OpticalSpringFactory } from '@/ui/menu/opticalButtonPress'

/** Static artwork is a screen capability, not a per-button allowlist.
 * All standard actions share one policy; the track library also opts its
 * visible selectable tiles in. Explicit shared groups use one lens; live canvases stay excluded. */
const standardActions = 'button.tf-menu-action, button.button, button.modal-close, button[data-menu-action-intent]:not([data-ui-surface="artwork"], .setup-choice, .track-mini-button, .car-choice, .lighting-toggle)'
const explicitGlassGroups = '[data-ui-surface="glass"]'
const liveContent = '[data-ui-surface="live"], .race-flyover-panel'
const menuSurfaces = [
  { screen: '.title-screen', backdrop: '#title-artwork', groups: '.title-screen__circuit' },
  { screen: '.home-screen', backdrop: '.home-artwork', groups: '' },
  { screen: '.track-library-modal', backdrop: '.track-library-modal', groups: '.track-library-toolbar' },
  { screen: '.race-setup-modal', backdrop: '.race-setup-modal', groups: '' },
  { screen: '.garage-modal', backdrop: '.garage-modal', groups: '.garage-car-tabs, .garage-mode-tabs, .garage-stat-panel, .garage-paint-panel, .garage-reaction-slots, .garage-reaction-collection' },
  { screen: '.options-modal', backdrop: '.options-modal', groups: '.options-tab-list' },
  { screen: '.results-modal', backdrop: '.results-modal', groups: '' },
  { screen: '.cup-modal', backdrop: '.cup-modal', groups: '.cup-board-choices, .cup-difficulty' },
  { screen: '.friends-modal', backdrop: '.friends-modal', groups: '' },
  { screen: '.inbox-modal', backdrop: '.inbox-modal', groups: '' },
  { screen: '.career-modal', backdrop: '.career-modal .modal-card', groups: '.career-tabs' },
  { screen: '.quests-modal', backdrop: '.quests-modal', groups: '.quest-tabs' },
  { screen: '.nearby-static-modal', backdrop: '.nearby-static-modal', groups: '' },
  { screen: '.editor-menu-modal', backdrop: '.editor-menu-modal .modal-card', groups: '.editor-menu-select-surface' },
  { screen: '.track-share-modal', backdrop: '.track-share-modal .modal-card', groups: '' },
  { screen: '.app-exit-modal', backdrop: '.app-exit-modal .modal-card', groups: '' },
] as const

type MenuConfig = { backdrop: string; groups: string }

function menuConfiguration(screen: HTMLElement): MenuConfig | undefined {
  const known = menuSurfaces.find(item => screen.matches(item.screen))
  if (known) return known
  if (screen.matches('.modal-overlay[data-ui-material="glass"]')) {
    return { backdrop: '.modal-overlay[data-ui-material="glass"] > .modal-card', groups: '' }
  }
  if (screen.matches('.tf-menu[data-ui-material="glass"]')) {
    return { backdrop: '.tf-menu[data-ui-material="glass"] > .tf-menu-media', groups: '' }
  }
  return undefined
}

function actionSelectorFor(screen: HTMLElement): string {
  if (screen.matches('.title-screen')) return 'button.title-screen__start'
  if (screen.matches('.race-setup-modal')) return `${standardActions}, .race-preparation-sections .setup-choice:not(.lighting-toggle)`
  if (screen.matches('.cup-modal')) return `${standardActions}, button.cup-destination, button.cup-featured`
  if (screen.matches('.editor-menu-modal, .track-share-modal')) return `${standardActions}, button.track-icon-action`
  return standardActions
}

function observeGlassVisibility(screen: HTMLElement, sync: () => void) {
  const observed = new Set<HTMLElement>()
  const intersecting = new Set<HTMLElement>()
  // The viewport observer also clips against overflow ancestors. Offscreen
  // groups and library tiles retain their paint, not an expensive SVG filter.
  const visibilityObserver = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(entries => {
        for (const entry of entries) {
          const surface = entry.target as HTMLElement
          if (!observed.has(surface)) continue
          if (entry.isIntersecting) intersecting.add(surface)
          else intersecting.delete(surface)
        }
        sync()
      })
    : undefined

  const inScrollContainer = (surface: HTMLElement) => {
    for (let parent = surface.parentElement; parent; parent = parent.parentElement) {
      const style = window.getComputedStyle(parent)
      if (/(?:auto|scroll|overlay)/.test([style.overflow, style.overflowX, style.overflowY].join(' '))) return true
      if (parent === screen) break
    }
    return false
  }

  const observeSurfaces = (targets: ReadonlySet<HTMLElement>): void => {
    for (const surface of observed) {
      if (targets.has(surface)) continue
      visibilityObserver?.unobserve(surface)
      observed.delete(surface)
      intersecting.delete(surface)
    }
    if (visibilityObserver) for (const surface of targets) {
      if (observed.has(surface)) continue
      observed.add(surface)
      visibilityObserver.observe(surface)
    }
  }

  return { visibilityObserver, intersecting, inScrollContainer, observeSurfaces, dispose() {
    visibilityObserver?.disconnect()
    observed.clear()
    intersecting.clear()
  } }
}

function opticalSurfaces(screen: HTMLElement, visibility: ReturnType<typeof observeGlassVisibility>,
  { library, actionsSelector, groupSelector }: { library: boolean; actionsSelector: string; groupSelector: string }) {
  const { visibilityObserver, intersecting, inScrollContainer, observeSurfaces } = visibility
  const visible = (surface: HTMLElement) => !surface.closest('[hidden], details:not([open]), .avatar-placement-chrome') && !surface.closest(liveContent)
  const hasContent = (surface: HTMLElement) => [...surface.childNodes].some(node =>
    node instanceof Element ? !node.matches('lg-panel') : Boolean(node.textContent?.trim()))
  const candidates = [...screen.querySelectorAll<HTMLElement>(groupSelector)].filter(surface =>
    visible(surface) && !surface.closest(actionsSelector) &&
     !(library && surface.closest('.track-card')) && (!surface.matches(explicitGlassGroups) || hasContent(surface)))
  // The outer semantic group owns the lens. Nested surfaces remain foreground paint.
  const groups = candidates.filter(surface => !candidates.some(other => other !== surface && other.contains(surface)))
  const actions = [...screen.querySelectorAll<HTMLElement>(actionsSelector)]
    .filter(action => visible(action) && !action.closest('.track-card, .cup-track-row, .inbox-challenge-open') &&
      !groups.some(group => group.contains(action)))
  const cards = library && visibilityObserver ? [...screen.querySelectorAll<HTMLElement>('.track-card')].filter(visible) : []
  const cardSet = new Set(cards)
  const scrollGroups = new Set(groups.filter(inScrollContainer))
  const targets = new Set([...cards, ...scrollGroups])
  observeSurfaces(targets)
  const opticalGroups = groups.filter(group => !scrollGroups.has(group) || intersecting.has(group))
  const opticalCards = cards.filter(card => intersecting.has(card) && !groups.some(group => group.contains(card))).slice(0, 8)
  const surfaces = new Set([...opticalGroups, ...actions, ...opticalCards])
  return { surfaces, groups, cardSet }
}

function createLens(surface: HTMLElement, group: boolean, card: boolean, backdrop: string, high: boolean): HTMLElement {
  const panel = document.createElement('lg-panel')
  panel.setAttribute('aria-hidden', 'true')
  // A results sheet is opaque. Its controls must sample the visible sheet, not the car behind it.
  panel.setAttribute('backdrop', surface.closest('.result-sheet') ? '.result-sheet:not([hidden])' : backdrop)
  panel.setAttribute('radius', surface.matches('.modal-close, .options-release-notes-button, .track-icon-action, .tf-menu-icon-action, .quest-reward, .title-screen__start') ? 'capsule' : '18')
  const kind = surface.matches('.title-screen__start') ? 'artwork' : group ? 'group' : 'action'
  const optics = glassOptics(kind, high)
  for (const [name, value] of Object.entries(optics)) {
    panel.setAttribute(name === 'specularWidth' ? 'specular-width' : name, String(value))
  }
  surface.dataset.liquidGlass = ''
  surface.dataset.liquidGlassKind = card ? 'card' : group ? 'group' : 'action'
  return panel
}

type MountedLens = { panel: HTMLElement; disposePress: () => void }

function removeLens(surface: HTMLElement, lens: MountedLens): void {
  lens.disposePress()
  lens.panel.remove()
  delete surface.dataset.liquidGlass
  delete surface.dataset.liquidGlassKind
}

function updateGlassPanels(panels: Map<HTMLElement, MountedLens>, selection: ReturnType<typeof opticalSurfaces>,
  backdrop: string, high: boolean, springFactory: OpticalSpringFactory | undefined): void {
  const { surfaces, groups, cardSet } = selection
  for (const [surface, lens] of panels) {
    if (surfaces.has(surface) && lens.panel.parentElement === surface) continue
    removeLens(surface, lens)
    panels.delete(surface)
  }

  for (const surface of surfaces) {
    if (panels.has(surface)) continue
    const group = groups.includes(surface)
    const card = cardSet.has(surface)
    const panel = createLens(surface, group, card, backdrop, high)
    surface.prepend(panel)
    const disposePress = springFactory && !group && !card
      ? attachOpticalButtonPress(surface, panel, springFactory)
      : () => undefined
    panels.set(surface, { panel, disposePress })
  }
}

function observeMenuControls(screen: HTMLElement, selector: string, panels: Map<HTMLElement, MountedLens>, sync: () => void) {
  const containsControl = (node: Node) => node instanceof Element &&
    (node.matches(selector) || node.querySelector(selector) !== null)
  const observer = new MutationObserver(records => {
    if (records.some(record => record.type === 'attributes'
      ? containsControl(record.target)
      : (record.target instanceof Element && record.target.matches(explicitGlassGroups) &&
          [...record.addedNodes, ...record.removedNodes].some(node => !(node instanceof Element && node.matches('lg-panel')))) ||
        [...record.addedNodes, ...record.removedNodes].some(containsControl) ||
        [...record.removedNodes].some(node => node instanceof Element &&
          [...panels.keys()].some(surface => node === surface || node.contains(surface))))) sync()
  })
  observer.observe(screen, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open'] })

  return observer
}

/** One upstream lens per independent action or semantic group, never nested. */
export function attachMenuGlass(
  root: HTMLElement,
  screen: HTMLElement | undefined,
  load: () => Promise<{ createSpring: OpticalSpringFactory }> = () => import('../../vendor/liquidglass/components.js'),
): () => void {
  const config = screen && menuConfiguration(screen)
  if (!screen || !config) return () => undefined
  // Paint and optical material share this capability marker, even on Low or
  // when a browser cannot render SVG lenses.
  screen.dataset.menuMaterial = 'static'
  const groupSelector = [config.groups, explicitGlassGroups].filter(Boolean).join(', ')
  const actionsSelector = actionSelectorFor(screen)
  if (root.dataset.graphicsQuality === 'low' ||
      typeof ResizeObserver === 'undefined' || !window.CSS?.supports?.('filter', 'url(#liquidglass)')) return () => undefined

  const preference = window.matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)')
  const panels = new Map<HTMLElement, MountedLens>()
  let disposed = false
  let loading = false
  let glass: { createSpring: OpticalSpringFactory } | undefined
  let lightingCleanup: (() => void) | undefined
  const library = screen.matches('.track-library-modal')
  // Result navigation shares the static lens and touch reflection without
  // regenerating displacement maps on every frame of the press spring.
  const springPress = !screen.matches('.results-modal')
  const visibility = observeGlassVisibility(screen, () => sync())
  const clear = () => {
    lightingCleanup?.()
    lightingCleanup = undefined
    for (const [surface, lens] of panels) removeLens(surface, lens)
    panels.clear()
  }

  const sync = () => {
    if (disposed || !glass || preference.matches || !root.contains(screen)) return
    const lighting = screen.querySelector<HTMLButtonElement>('.lighting-toggle')
    if (lighting && !lightingCleanup) {
      lightingCleanup = attachLightingArtwork(lighting, root.dataset.graphicsQuality === 'high')
    }
    const { surfaces, groups, cardSet } = opticalSurfaces(screen, visibility, { library, actionsSelector, groupSelector })
    updateGlassPanels(panels, { surfaces, groups, cardSet }, config.backdrop, root.dataset.graphicsQuality === 'high', springPress ? glass.createSpring : undefined)
  }

  const mount = () => {
    if (disposed || preference.matches || loading) return
    if (glass) { sync(); return }
    loading = true
    void load().then(module => {
      glass = module
      sync()
    }).catch((error: unknown) => {
      clear()
      console.error('LiquidGlass.dev menu material failed to initialize', error)
    }).finally(() => { loading = false })
  }

  // Updates, release notes and disclosed diagnostics can change in place. Observe
  // only structural/visibility changes involving actual controls, not lens internals.
  const selector = [actionsSelector, groupSelector, library ? '.track-card' : ''].filter(Boolean).join(', ')
  const observer = observeMenuControls(screen, selector, panels, sync)
  const onPreference = () => { if (preference.matches) clear(); else mount() }
  preference.addEventListener('change', onPreference)
  mount()
  return () => {
    disposed = true
    observer.disconnect()
    visibility.dispose()
    preference.removeEventListener('change', onPreference)
    clear()
  }
}
