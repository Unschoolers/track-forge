import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createMenuLayout } from '@/ui/menu/menuLayout'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import devices from './devices.json'
import './gallery.css'

function deviceFrame(name: string, width: number, height: number) {
  const tile = element('section', 'preview-device')
  const stage = element('div', 'preview-stage')
  const frame = element('iframe')
  const label = `${name.replace('-', ' ')} · ${width} × ${height}`
  frame.title = label
  frame.width = String(width)
  frame.height = String(height)
  stage.style.aspectRatio = `${width}/${height}`
  stage.append(frame)
  tile.append(element('h2', undefined, label), stage)
  new ResizeObserver(() => {
    frame.style.transform = `scale(${stage.clientWidth / width})`
  }).observe(stage)
  return { tile, frame }
}

export function showGallery(root: HTMLElement, names: string[]) {
  const layout = createMenuLayout('static')
  layout.root.classList.add('preview-gallery')
  const select = element('select', 'editor-menu-select')
  select.setAttribute('aria-label', 'Menu screen')
  for (const name of names) select.add(new Option(name.replaceAll('-', ' '), name))
  const frames = Object.entries(devices).map(([name, size]) => deviceFrame(name, size.width, size.height))
  const position = element('span')
  const single = element('a', 'tf-menu-action tf-menu-action--secondary', 'Actual size')
  const move = (delta: number) => {
    location.hash = names[(select.selectedIndex + names.length + delta) % names.length] ?? 'home'
  }
  const sync = () => {
    const name = location.hash.slice(1) || 'home'
    if (!names.includes(name)) throw new Error(`Unknown menu: ${name}`)
    select.value = name
    position.textContent = `${select.selectedIndex + 1} / ${names.length}`
    single.href = `?single#${name}`
    for (const { frame } of frames) frame.src = single.href
  }
  select.onchange = () => { location.hash = select.value }
  layout.header.append(element('h1', undefined, 'Menus'), position,
    createMenuAction('Previous', 'previous', () => move(-1)), select,
    createMenuAction('Next', 'next', () => move(1), 'primary'), single)
  layout.content.append(...frames.map(item => item.tile))
  root.append(layout.root)
  attachMenuGlass(root, layout.root)
  window.addEventListener('hashchange', sync)
  sync()
}
