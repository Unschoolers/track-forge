import { waitForUpdate } from '../fixtures/waitForUpdate'
import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { createUiSurface, button as uiButton } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createMenuDock } from '@/ui/menu/menuLayout'
import { createEditorMenuModal } from '@/ui/modals/editorMenuModal'
import { createAppExitModal } from '@/ui/modals/appExitModal'

const fakeGlass = { createSpring: () => ({ set: vi.fn(), stop: vi.fn() }) }
const loadGlass = async () => fakeGlass

function setup(quality = 'medium') {
  const root = document.createElement('div')
  root.dataset.graphicsQuality = quality
  root.innerHTML = '<section class="home-screen"><button class="tf-menu-action" data-action="race">Race</button></section>'
  document.body.append(root)
  vi.stubGlobal('ResizeObserver', class {})
  vi.stubGlobal('CSS', { supports: () => true })
  const media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  vi.stubGlobal('matchMedia', () => media)
  return { root, screen: requireFixture(root.querySelector<HTMLElement>('.home-screen')), button: requireFixture(root.querySelector('button')), media }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('LiquidGlass.dev menu adapter', () => {
  it('uses the Options-style static material for results actions, never for standings or the medal', async () => {
    const { root } = setup('high')
    const screen = document.createElement('div')
    screen.className = 'results-modal'
    screen.innerHTML = '<section class="modal-card"><section class="results-celebration"></section><ol class="scoreboard"><li class="scoreboard-row player">First</li></ol><button class="button" data-action="open-race-splits">View splits</button><footer><button class="button button-primary">Retry</button><button class="button">Home</button></footer></section>'
    root.append(screen)
    const original = screen.querySelector<HTMLButtonElement>('[data-action="open-race-splits"]')
    if (!original) throw new Error('Missing splits action')
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelectorAll('lg-panel')).toHaveLength(3))
    expect(screen.dataset.menuMaterial).toBe('static')
    expect(screen.querySelector('.scoreboard lg-panel, .results-celebration lg-panel')).toBeNull()
    for (const panel of screen.querySelectorAll('lg-panel')) {
      expect(panel.getAttribute('backdrop')).toBe('.results-modal')
      expect(panel.getAttribute('chroma')).toBe('0.08')
    }
    const summary = screen.firstElementChild
    if (!summary) throw new Error('Missing results card')
    const details = document.createElement('section')
    details.className = 'result-sheet'
    details.innerHTML = '<button class="button button-primary">Back to results</button>'
    screen.replaceChildren(details)
    await waitForUpdate(() => expect(details.querySelector('lg-panel')).not.toBeNull())
    expect(summary.querySelectorAll('lg-panel')).toHaveLength(0)
    expect(details.querySelector('lg-panel')?.getAttribute('backdrop')).toBe('.result-sheet:not([hidden])')
    screen.replaceChildren(summary)
    await waitForUpdate(() => expect(original.querySelector('lg-panel')).not.toBeNull())
    cleanup()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
    root.dataset.graphicsQuality = 'low'
    const load = vi.fn(loadGlass)
    attachMenuGlass(root, screen, load)()
    expect(load).not.toHaveBeenCalled()
  })

  it('keeps results lenses static on press while other menu actions retain the optical spring', async () => {
    const { root, screen } = setup()
    const createSpring = vi.fn(fakeGlass.createSpring)
    const load = async () => ({ createSpring })
    const results = document.createElement('div')
    results.className = 'results-modal'
    results.append(uiButton('Race details', 'race-details', vi.fn()))
    root.append(results)
    const disposeResults = attachMenuGlass(root, results, load)
    await waitForUpdate(() => expect(results.querySelector('button > lg-panel')).not.toBeNull())
    expect(createSpring).not.toHaveBeenCalled()
    const disposeHome = attachMenuGlass(root, screen, load)
    await waitForUpdate(() => expect(createSpring).toHaveBeenCalledOnce())
    disposeHome()
    disposeResults()
  })

  it('uses the selected title image for exactly two startup lenses and keeps the native Start action', async () => {
    const { root } = setup('high')
    const screen = document.createElement('section')
    screen.className = 'title-screen'
    screen.innerHTML = '<img id="title-artwork" alt=""><button class="title-screen__start">Tap to start</button><div class="title-screen__circuit">Last played</div>'
    root.append(screen)
    const start = requireFixture(screen.querySelector('button'))
    const click = vi.fn()
    start.addEventListener('click', click)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelectorAll('lg-panel')).toHaveLength(2))
    expect(start.querySelector('lg-panel')?.getAttribute('radius')).toBe('capsule')
    expect(start.querySelector('lg-panel')?.getAttribute('refraction')).toBe('32')
    expect(screen.querySelector('.title-screen__circuit lg-panel')?.getAttribute('refraction')).toBe('22')
    for (const panel of screen.querySelectorAll('lg-panel')) {
      expect(panel.getAttribute('backdrop')).toBe('#title-artwork')
      expect(panel.getAttribute('chroma')).toBe('0.08')
    }
    start.click()
    expect(click).toHaveBeenCalledOnce()
    cleanup()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
    root.dataset.graphicsQuality = 'low'
    const load = vi.fn(loadGlass)
    attachMenuGlass(root, screen, load)()
    expect(load).not.toHaveBeenCalled()
  })

  it('prepares optics during loading and mounts only revealed title surfaces', async () => {
    const { root } = setup()
    const screen = document.createElement('section')
    screen.className = 'title-screen'
    screen.dataset.graphicsQuality = root.dataset.graphicsQuality ?? 'medium'
    screen.innerHTML = '<button class="title-screen__start" hidden>Tap to start</button><div class="title-screen__circuit" hidden></div>'
    root.append(screen)
    const cleanup = attachMenuGlass(screen, screen, loadGlass)
    const start = requireFixture(screen.querySelector('button'))
    await Promise.resolve()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
    start.hidden = false
    await waitForUpdate(() => expect(start.querySelector('lg-panel')).not.toBeNull())
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(1)
    expect(screen.querySelector('.title-screen__circuit lg-panel')).toBeNull()
    cleanup()
  })

  it('uses real shared lenses for both app exit actions and only exits on confirmation', async () => {
    const { root } = setup()
    const stay = vi.fn()
    const exit = vi.fn(async () => undefined)
    const screen = createAppExitModal(stay, exit)
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelectorAll('button > lg-panel')).toHaveLength(2))
    screen.querySelector<HTMLButtonElement>('[data-action="app-exit-stay"]')?.click()
    expect(stay).toHaveBeenCalledOnce()
    expect(exit).not.toHaveBeenCalled()
    screen.querySelector<HTMLButtonElement>('[data-action="app-exit-confirm"]')?.click()
    expect(exit).toHaveBeenCalledOnce()
    cleanup()
  })

  it('reports native exit failure and permits retry', async () => {
    const exit = vi.fn(async () => { throw new Error('Unavailable') })
    const screen = createAppExitModal(vi.fn(), exit)
    const confirm = screen.querySelector<HTMLButtonElement>('[data-action="app-exit-confirm"]')
    if (!confirm) throw new Error('Missing exit action')
    confirm.click()
    await waitForUpdate(() => expect(screen.querySelector('[role="alert"]')?.textContent).toContain('Unavailable'))
    expect(confirm.disabled).toBe(false)
  })

  it('uses the shared circular lens on a home icon action', async () => {
    const { root, screen } = setup()
    screen.insertAdjacentHTML('beforeend', '<header><button class="tf-menu-action tf-menu-icon-action" data-action="quests" aria-label="Quests"></button></header>')
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelector('[data-action="quests"] > lg-panel')?.getAttribute('radius')).toBe('capsule'))
    expect(screen.querySelector('[data-action="quests"] > lg-panel')?.getAttribute('backdrop')).toBe('.home-artwork')
    cleanup()
  })

  it('keeps collection artwork crisp while applying shared glass to navigation', async () => {
    const { root } = setup('high')
    const frame = createModalFrame('Collection', '', vi.fn(), 'racer-collection-modal', 'screen')
    const inspect = uiButton('View card', 'inspect', vi.fn(), 'racer-gallery-card-trigger')
    inspect.dataset.uiSurface = 'artwork'
    frame.body.append(inspect)
    root.append(frame.overlay)
    const cleanup = attachMenuGlass(root, frame.overlay, loadGlass)
    await waitForUpdate(() => expect(frame.header.querySelector('.modal-close > lg-panel')).not.toBeNull())
    expect(inspect.querySelector('lg-panel')).toBeNull()
    cleanup()
  })

  it('preserves the native button and removes the decorative lens on cleanup', async () => {
    const { root, screen, button, media } = setup()
    const click = vi.fn()
    button.addEventListener('click', click)
    const load = vi.fn(loadGlass)
    const cleanup = attachMenuGlass(root, screen, load)
    await waitForUpdate(() => expect(button.querySelector('lg-panel')).not.toBeNull())
    expect(button.querySelector('lg-panel')?.getAttribute('aria-hidden')).toBe('true')
    expect(button.querySelector('lg-panel')?.getAttribute('refraction')).toBe('26')
    expect(button.querySelector('lg-panel')?.getAttribute('curvature')).toBe('2')
    expect(button.querySelector('lg-panel')?.getAttribute('chroma')).toBe('0')
    expect(button.dataset.liquidGlass).toBe('')
    button.click()
    expect(click).toHaveBeenCalledOnce()
    cleanup()
    expect(button.querySelector('lg-panel')).toBeNull()
    expect(button.dataset.liquidGlass).toBeUndefined()
    expect(media.removeEventListener).toHaveBeenCalledOnce()
  })

  it.each([
    ['track-library-modal', '<div class="track-library-toolbar"><button>Favorites</button></div><article class="track-card"><button class="track-card-favorite">☆</button></article>'],
    ['race-setup-modal', '<div class="race-preparation-sections"><button class="setup-choice">Day</button></div><canvas></canvas>'],
    ['options-modal', '<nav class="options-tab-list"><button class="setup-choice">Audio</button></nav>'],
  ])('mounts only intended foreground optics on %s', async (name, content) => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = name
    screen.innerHTML = `${content}<footer class="modal-footer"><button class="button">Back</button></footer>`
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelectorAll('lg-panel')).toHaveLength(2))
    expect(root.querySelector('.home-screen lg-panel')).toBeNull()
    expect(screen.querySelector('.track-card lg-panel, canvas lg-panel, lg-panel lg-panel')).toBeNull()
    expect(screen.querySelector('.modal-footer > button > lg-panel')).not.toBeNull()
    cleanup()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
  })

  it('lenses only visible track tiles, caps the pool and cleans up filtered tiles', async () => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = 'track-library-modal track-market-modal'
    screen.innerHTML = `<div class="track-list">${Array.from({ length: 12 }, () =>
      '<article class="track-card" data-ui-surface="glass"><div data-ui-surface="dense">Preview</div><button class="track-card-select">Race</button><button class="track-card-favorite">Star</button></article>').join('')}</div>`
    root.append(screen)
    let notify: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => { throw new Error('Observer not initialized') }
    const observe = vi.fn(), unobserve = vi.fn(), disconnect = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notify) { notify = callback }
      observe = observe
      unobserve = unobserve
      disconnect = disconnect
    })
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    const cards = [...screen.querySelectorAll<HTMLElement>('.track-card')]
    await waitForUpdate(() => expect(observe).toHaveBeenCalledTimes(12))
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
    notify(cards.map(target => ({ target, isIntersecting: true })))
    expect(screen.querySelectorAll('.track-card > lg-panel')).toHaveLength(8)
    expect(screen.querySelector('.track-card button lg-panel')).toBeNull()
    expect(cards[0]?.dataset.liquidGlassKind).toBe('card')
    const first = cards[0]
    if (!first) throw new Error('Missing card fixture')
    notify([{ target: first, isIntersecting: false }])
    expect(first.querySelector('lg-panel')).toBeNull()
    expect(screen.querySelectorAll('.track-card > lg-panel')).toHaveLength(8)
    const removed = cards[1]
    if (!removed) throw new Error('Missing card fixture')
    removed.remove()
    await waitForUpdate(() => expect(unobserve).toHaveBeenCalledWith(removed))
    expect(removed.querySelector('lg-panel')).toBeNull()
    cleanup()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
  })

  it('mounts scrollable groups only while intersecting and keeps their controls paint-only', async () => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = 'options-modal'
    const scroller = document.createElement('div')
    scroller.style.overflowY = 'auto'
    const first = createUiSurface('div', 'first-group')
    const second = createUiSurface('div', 'second-group')
    const action = uiButton('Edit', 'edit', vi.fn())
    first.append(action)
    second.append(uiButton('Reset', 'reset', vi.fn()))
    scroller.append(first, second)
    screen.append(scroller)
    root.append(screen)
    let notify: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => { throw new Error('Observer not initialized') }
    const observe = vi.fn(), unobserve = vi.fn(), disconnect = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notify) { notify = callback }
      observe = observe
      unobserve = unobserve
      disconnect = disconnect
    })
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(observe).toHaveBeenCalledTimes(2))
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
    notify([{ target: first, isIntersecting: true }, { target: second, isIntersecting: false }])
    expect(first.querySelector(':scope > lg-panel')).not.toBeNull()
    expect(second.querySelector('lg-panel')).toBeNull()
    expect(action.querySelector('lg-panel')).toBeNull()
    notify([{ target: first, isIntersecting: false }, { target: second, isIntersecting: true }])
    expect(first.dataset.liquidGlass).toBeUndefined()
    expect(second.querySelector(':scope > lg-panel')).not.toBeNull()
    second.remove()
    await waitForUpdate(() => expect(unobserve).toHaveBeenCalledWith(second))
    expect(second.querySelector('lg-panel')).toBeNull()
    cleanup()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('reconciles asynchronous Options actions without remounting existing lenses', async () => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = 'options-modal'
    screen.innerHTML = '<nav class="options-tab-list"><button class="setup-choice">Updates</button></nav><section class="options-tab-panel"><div class="options-update-actions"><button class="button">Check</button><button class="button options-release-notes-button" hidden>Notes</button></div><section class="options-download-panel"></section></section>'
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    const check = requireFixture(screen.querySelector('.options-update-actions .button'))
    const notes = requireFixture(screen.querySelector<HTMLButtonElement>('.options-release-notes-button'))
    const downloadPanel = requireFixture(screen.querySelector('.options-download-panel'))
    await waitForUpdate(() => expect(check.querySelector('lg-panel')).not.toBeNull())
    const originalLens = check.querySelector('lg-panel')
    expect(notes.querySelector('lg-panel')).toBeNull()
    notes.hidden = false
    downloadPanel.innerHTML = '<progress></progress><button class="button button-primary">Install</button><button class="button">Remove</button>'
    await waitForUpdate(() => expect(downloadPanel.querySelectorAll('lg-panel')).toHaveLength(2))
    expect(notes.querySelector('lg-panel')?.getAttribute('radius')).toBe('capsule')
    expect(check.querySelector('lg-panel')).toBe(originalLens)
    const install = requireFixture(downloadPanel.querySelector('.button-primary'))
    downloadPanel.replaceChildren()
    await waitForUpdate(() => expect(install.querySelector('lg-panel')).toBeNull())
    expect(check.querySelector('lg-panel')).toBe(originalLens)
    notes.hidden = true
    await waitForUpdate(() => expect(notes.querySelector('lg-panel')).toBeNull())
    cleanup()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
  })

  it.each(['nearby-static-modal', 'cup-modal', 'race-setup-modal', 'inbox-modal'])(
    'automatically styles body and footer actions on %s without decorating content cards', async className => {
      const { root } = setup()
      const screen = document.createElement('div')
      screen.className = className
      screen.innerHTML = '<div class="modal-body"><button class="button button-primary">Host</button><button class="button">Join</button><article class="track-card"><button class="button">Card</button></article><button class="setup-choice">Connection</button></div><footer class="modal-footer"><button class="button">Back</button></footer>'
      root.append(screen)
      const cleanup = attachMenuGlass(root, screen, loadGlass)
      expect(screen.dataset.menuMaterial).toBe('static')
      await waitForUpdate(() => expect(screen.querySelectorAll('lg-panel')).toHaveLength(3))
      expect(screen.querySelector('.track-card lg-panel, .setup-choice lg-panel')).toBeNull()
      if (className === 'cup-modal' || className === 'nearby-static-modal' || className === 'inbox-modal') {
        expect(screen.querySelector('.modal-footer lg-panel')?.getAttribute('backdrop')).toBe(`.${className}`)
      }
      cleanup()
    },
  )

  it('uses shared lenses for Cup navigation and visible filter groups, not leaderboard content', async () => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = 'cup-modal'
    screen.innerHTML = '<button class="cup-featured">World Cup</button><button class="cup-destination">Standings</button><div class="cup-board-choices"><button class="setup-choice">Weekly</button></div><div class="cup-difficulty" hidden><button class="setup-choice">Hard</button></div><ol class="cup-track-list"><li class="cup-track-row">Result</li></ol>'
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelectorAll('lg-panel')).toHaveLength(3))
    expect(screen.querySelector('.cup-featured > lg-panel')).not.toBeNull()
    expect(screen.querySelector('.cup-destination > lg-panel')).not.toBeNull()
    expect(screen.querySelector('.cup-board-choices > lg-panel')).not.toBeNull()
    expect(screen.querySelector('.setup-choice lg-panel, .cup-track-row lg-panel')).toBeNull()
    const difficulty = requireFixture(screen.querySelector<HTMLElement>('.cup-difficulty'))
    difficulty.hidden = false
    await waitForUpdate(() => expect(difficulty.querySelector('lg-panel')).not.toBeNull())
    cleanup()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
  })

  it('uses one shared lens per Weekly Cup group while leaving rows, artwork and informational content unfiltered', async () => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = 'cup-modal'
    screen.dataset.cupView = 'weekly'
    screen.innerHTML = '<section class="cup-weekly-reward" data-ui-surface="artwork"><img class="cup-racer-preview" alt="Racer"><button class="tf-menu-action">View racer cards</button></section>' +
      '<div class="cup-weekly-facts" data-ui-surface="glass">' + '<div class="cup-weekly-fact">Fact</div>'.repeat(3) + '</div>' +
      '<div class="cup-weekly-lineup-surface" data-ui-surface="glass"><ol class="cup-weekly-lineup">' + '<li class="cup-track-row"><svg class="track-preview"></svg></li>'.repeat(3) + '</ol></div>' +
      '<div class="cup-ghost-choice" data-ui-surface="dense">Leader ghost</div><button class="cup-destination">Standings</button>' +
      '<footer><button class="button button-primary">Start</button></footer>'
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelectorAll('lg-panel')).toHaveLength(5))
    for (const selector of ['.cup-weekly-facts', '.cup-weekly-lineup-surface']) {
      const group = screen.querySelector<HTMLElement>(selector)
      expect(group?.dataset.liquidGlassKind).toBe('group')
      expect(group?.querySelector(':scope > lg-panel')?.getAttribute('backdrop')).toBe('.cup-modal')
    }
    expect(screen.querySelector('.cup-weekly-reward > lg-panel')).toBeNull()
    expect(screen.querySelector('.cup-weekly-reward button > lg-panel')).not.toBeNull()
    expect(screen.querySelector('.cup-weekly-fact lg-panel, .cup-track-row lg-panel, .cup-racer-preview lg-panel, .cup-ghost-choice lg-panel, lg-panel lg-panel')).toBeNull()
    expect([...screen.querySelectorAll('.cup-weekly-lineup > *')].map(child => child.tagName)).toEqual(['LI', 'LI', 'LI'])
    expect(screen.querySelector('.cup-destination > lg-panel')).not.toBeNull()
    expect(screen.querySelector('.button-primary > lg-panel')).not.toBeNull()
    cleanup()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
    root.dataset.graphicsQuality = 'low'
    const load = vi.fn(loadGlass)
    attachMenuGlass(root, screen, load)()
    expect(load).not.toHaveBeenCalled()
    expect(screen.querySelectorAll('[data-liquid-glass]')).toHaveLength(0)
  })

  it('keeps closed diagnostics unmounted until opened and preserves Low paint capability', async () => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = 'nearby-static-modal'
    screen.innerHTML = '<button class="button">Back</button><details><summary>Diagnostics</summary><button class="button">Download</button></details>'
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    const details = requireFixture(screen.querySelector('details'))
    await waitForUpdate(() => expect(screen.querySelector(':scope > button > lg-panel')).not.toBeNull())
    expect(details.querySelector('lg-panel')).toBeNull()
    details.open = true
    await waitForUpdate(() => expect(details.querySelector('lg-panel')).not.toBeNull())
    details.open = false
    await waitForUpdate(() => expect(details.querySelector('lg-panel')).toBeNull())
    cleanup()
    root.dataset.graphicsQuality = 'low'
    const load = vi.fn(loadGlass)
    attachMenuGlass(root, screen, load)()
    expect(screen.dataset.menuMaterial).toBe('static')
    expect(load).not.toHaveBeenCalled()
  })

  it('mounts real quest reward lenses and preserves the Low quality fallback', async () => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = 'quests-modal'
    screen.innerHTML = '<button class="modal-close">Close</button><button class="tf-menu-action quest-reward">Redeem</button><span class="quest-reward">Locked</span>'
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelectorAll('button > lg-panel')).toHaveLength(2))
    expect(screen.querySelector('button.quest-reward > lg-panel')?.getAttribute('backdrop')).toBe('.quests-modal')
    expect(screen.querySelector('span > lg-panel')).toBeNull()
    cleanup()
    root.dataset.graphicsQuality = 'low'
    const load = vi.fn(loadGlass)
    attachMenuGlass(root, screen, load)()
    expect(load).not.toHaveBeenCalled()
  })

  it('does not load optics on an unsupported or live screen', () => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = 'race-hud'
    root.append(screen)
    const load = vi.fn(loadGlass)
    attachMenuGlass(root, screen, load)()
    expect(load).not.toHaveBeenCalled()
  })

  it.each(['pause-modal', 'nearby-race-modal', 'editor-exit-modal'])('never adds lenses to live %s overlays', (className) => {
    const { root } = setup()
    const screen = document.createElement('div')
    screen.className = className
    root.append(screen)
    const load = vi.fn(loadGlass)
    attachMenuGlass(root, screen, load)()
    expect(load).not.toHaveBeenCalled()
  })

  it.each([
    ['editor-menu-modal', '<button class="track-icon-action">Rename</button><button class="track-icon-action">Share</button><button class="button button-primary">Save track</button><button class="button">Save as</button><button class="button">Race track</button><span class="editor-menu-select-surface"><select><option>Grass</option></select></span><span class="editor-menu-select-surface"><select><option>Circuit</option></select></span><button class="button button-danger">Return home</button>', 9],
    ['track-share-modal', '<button class="button button-primary">Nearby</button><button class="button">Export</button><button class="button">Cancel</button>', 4],
  ] as const)('mounts real card-backed lenses throughout %s', async (className, controls, count) => {
    const { root } = setup('high')
    const screen = document.createElement('div')
    screen.className = className
    screen.innerHTML = `<section class="modal-card"><button class="modal-close">Close</button>${controls}</section>`
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(screen.querySelectorAll('lg-panel')).toHaveLength(count))
    for (const panel of screen.querySelectorAll('lg-panel')) {
      expect(panel.getAttribute('backdrop')).toBe(`.${className} .modal-card`)
      expect(panel.getAttribute('chroma')).toBe('0.08')
    }
    expect(screen.querySelector('select lg-panel, lg-panel lg-panel')).toBeNull()
    expect(screen.querySelector('.track-icon-action lg-panel')?.getAttribute('radius')).toBe(className === 'editor-menu-modal' ? 'capsule' : undefined)
    cleanup()
    expect(screen.querySelectorAll('lg-panel')).toHaveLength(0)
  })

  it('mounts both selector lenses in the actual track settings layout', async () => {
    const { root } = setup()
    const noop = vi.fn()
    const menu = createEditorMenuModal('Test track', 'grass', 'circuit', {
      close: noop, share: noop, save: noop, race: noop, saveAs: noop, rename: noop,
      home: noop, setRouteKind: noop, setEnvironment: noop,
    })
    root.append(menu)
    const cleanup = attachMenuGlass(root, menu, loadGlass)
    try {
      await waitForUpdate(() => expect(menu.querySelectorAll('.editor-menu-select-surface > lg-panel')).toHaveLength(2))
      expect(menu.querySelector('.editor-menu-settings > lg-panel')).toBeNull()
    } finally { cleanup() }
  })

  it('does not load optics on low quality or reduced transparency', () => {
    const low = setup('low')
    const load = vi.fn(loadGlass)
    attachMenuGlass(low.root, low.screen, load)()
    const reduced = setup()
    reduced.media.matches = true
    attachMenuGlass(reduced.root, reduced.screen, load)()
    expect(load).not.toHaveBeenCalled()
  })

  it('keeps Home dock actions independently lensed instead of wrapping the dock', async () => {
    const { root, screen, button } = setup()
    const dock = createMenuDock('Race')
    const second = uiButton('Another action', 'another-action', vi.fn(), 'tf-menu-action')
    dock.append(button, second)
    screen.append(dock)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(dock.querySelectorAll('button > lg-panel')).toHaveLength(2))
    expect(dock.querySelector(':scope > lg-panel')).toBeNull()
    cleanup()
  })

  it('never lenses playback controls or groups inside live flyover content', async () => {
    const { root } = setup()
    const screen = createModalFrame('Race setup', '', undefined, 'race-setup-modal').overlay
    const flyover = createUiSurface('div', 'race-flyover-panel', 'live')
    const playback = uiButton('Play', 'toggle-race-flyover', vi.fn(), 'race-flyover-toggle')
    const nested = createUiSurface('div', 'preview-controls')
    nested.append(playback)
    flyover.append(document.createElement('canvas'), nested)
    const start = uiButton('Start', 'start-race', vi.fn(), 'button button-primary')
    screen.append(flyover, start)
    root.append(screen)
    const cleanup = attachMenuGlass(root, screen, loadGlass)
    await waitForUpdate(() => expect(start.querySelector('lg-panel')).not.toBeNull())
    expect(flyover.querySelector('lg-panel')).toBeNull()
    expect(playback.dataset.liquidGlass).toBeUndefined()
    cleanup()
  })

  it('uses static session artwork for Friends without adding lenses to dense rows', async () => {
    const { root } = setup()
    const frame = createModalFrame('Friends', '', vi.fn(), 'friends-modal')
    const tabs = createUiSurface('div', 'friends-tabs')
    tabs.append(uiButton('Friends', 'friends-tab-friends', vi.fn(), 'setup-choice'))
    const row = createUiSurface('article', 'friends-row', 'dense')
    row.textContent = 'Racer'
    frame.body.append(tabs, row)
    root.append(frame.overlay)
    const cleanup = attachMenuGlass(root, frame.overlay, loadGlass)
    await waitForUpdate(() => expect(tabs.querySelector(':scope > lg-panel')).not.toBeNull())
    expect(frame.overlay.querySelectorAll('lg-panel')).toHaveLength(2)
    for (const panel of frame.overlay.querySelectorAll('lg-panel')) {
      expect(panel.getAttribute('backdrop')).toBe('.friends-modal')
    }
    expect(row.querySelector('lg-panel')).toBeNull()
    cleanup()
    expect(frame.overlay.querySelectorAll('lg-panel')).toHaveLength(0)
    root.dataset.graphicsQuality = 'low'
    const load = vi.fn(loadGlass)
    attachMenuGlass(root, frame.overlay, load)()
    expect(load).not.toHaveBeenCalled()
  })

  it('automatically lenses a new shared modal without registering its class', async () => {
    const { root } = setup()
    const frame = createModalFrame('Future dialog', '', vi.fn(), 'future-dialog')
    const group = createUiSurface('section', 'future-panel')
    const inner = createUiSurface('div', 'nested-panel')
    const action = uiButton('Group action', 'group-action', vi.fn())
    inner.append(action)
    group.append(inner)
    const art = createUiSurface('section', 'future-art', 'artwork')
    const customAction = uiButton('New action', 'future-action', vi.fn(), 'future-action')
    frame.body.append(group, art, customAction)
    root.append(frame.overlay)
    const cleanup = attachMenuGlass(root, frame.overlay, loadGlass)
    await waitForUpdate(() => expect(frame.overlay.querySelectorAll('lg-panel')).toHaveLength(3))
    expect(group.querySelector(':scope > lg-panel')?.getAttribute('backdrop')).toBe('.modal-overlay[data-ui-material="glass"] > .modal-card')
    expect(inner.querySelector('lg-panel')).toBeNull()
    expect(art.querySelector('lg-panel')).toBeNull()
    expect(customAction.querySelector('lg-panel')).not.toBeNull()
    const late = createUiSurface('section', 'late-panel')
    frame.body.append(late)
    expect(late.querySelector('lg-panel')).toBeNull()
    late.textContent = 'Loaded content'
    await waitForUpdate(() => expect(late.querySelector('lg-panel')).not.toBeNull())
    late.replaceChildren(document.createTextNode('Updated content'))
    await waitForUpdate(() => expect(late.querySelector('lg-panel')).not.toBeNull())
    late.replaceChildren()
    await waitForUpdate(() => expect(late.dataset.liquidGlass).toBeUndefined())
    cleanup()
    expect(frame.overlay.querySelectorAll('lg-panel')).toHaveLength(0)
  })

  it('keeps new shared dialog surfaces readable without loading optics on Low', () => {
    const { root } = setup('low')
    const frame = createModalFrame('Future dialog', '', undefined)
    const group = createUiSurface('section', 'future-panel')
    frame.body.append(group)
    root.append(frame.overlay)
    const load = vi.fn(loadGlass)
    const cleanup = attachMenuGlass(root, frame.overlay, load)
    expect(frame.overlay.dataset.menuMaterial).toBe('static')
    expect(group.dataset.uiSurface).toBe('glass')
    expect(load).not.toHaveBeenCalled()
    cleanup()
  })

  it('does not mount after navigation disposes a pending module load', async () => {
    const { root, screen, button } = setup()
    let resolve: () => void = () => { throw new Error('Module load did not start') }
    const load = () => new Promise<typeof fakeGlass>(done => { resolve = () => done(fakeGlass) })
    const cleanup = attachMenuGlass(root, screen, load)
    cleanup()
    resolve()
    await Promise.resolve()
    expect(button.querySelector('lg-panel')).toBeNull()
  })
})
