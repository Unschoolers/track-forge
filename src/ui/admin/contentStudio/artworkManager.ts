import { artIdentity } from './racerIdentity'
import './artworkManager.css'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { artworkInventory, type ArtworkRow } from './artworkInventory'
import { artworkDetails } from './artworkDetails'
import type { RacerClient } from './racerClient'

const tabs = { active: 'Active', archived: 'Archived', trashed: 'Trash' }
type Tab = keyof typeof tabs
function inTab(row: ArtworkRow, tab: Tab) {
  if (row.art?.lifecycle) return row.art.lifecycle === tab
  if (tab === 'active') return !!row.art || !row.rig?.lifecycle
  return row.rig?.lifecycle === tab
}

function animation(row: ArtworkRow) {
  if (row.art?.kind === 'avatar') return 'Profile portrait'
  if (row.unavailable) return 'Rig status unavailable'
  if (row.rig?.lifecycle) return `Rig · ${tabs[row.rig.lifecycle]}`
  const state = row.rig?.publishedRevision ? 'Published' : row.rig ? 'Draft' : 'None'
  return `Home rig · ${state}${row.local ? ' + device draft' : ''}`
}

function entry(row: ArtworkRow, details: () => HTMLElement, expanded: boolean) {
  const tile = createUiSurface('article', 'art-card')
  const line = createMenuAction('', 'art-details', toggle)
  line.classList.add('art-entry')
  const photo = element('img')
  photo.loading = 'lazy'; photo.alt = ''
  if (row.thumbnail) photo.src = row.thumbnail
  const text = element('span')
  text.append(element('strong', '', row.title))
  if (row.art) text.append(element('small', '', `${row.art.lifecycle ? tabs[row.art.lifecycle] : row.art.state} · ${artIdentity(row.art)}`))
  text.append(element('small', '', animation(row)))
  const indicator = element('b', '', '+')
  indicator.setAttribute('aria-hidden', 'true')
  line.append(photo, text, indicator)
  line.setAttribute('aria-expanded', 'false')
  tile.append(line)
  function toggle() {
    const open = line.getAttribute('aria-expanded') !== 'true'
    if (open) tile.append(details())
    else tile.querySelector('.art-details')?.remove()
    indicator.textContent = open ? '−' : '+'
    line.setAttribute('aria-expanded', String(open))
  }
  if (expanded) toggle()
  return tile
}

function groupRows(rows: ArtworkRow[], render: (row: ArtworkRow) => HTMLElement) {
  const groups = new Map<string, HTMLElement>()
  for (const row of rows) {
    let group = groups.get(row.racer)
    if (!group) {
      group = createUiSurface('section', 'art-manager-group', 'dense')
      group.append(element('h3', '', row.racer))
      groups.set(row.racer, group)
    }
    group.append(render(row))
  }
  return [...groups.values()]
}

export function createArtworkManager(client: RacerClient, open: (key: string) => void, dirty: () => boolean) {
  const root = createUiSurface('section', 'art-manager', 'dense')
  const nav = createUiSurface('nav', 'racer-filters', 'dense')
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'; search.placeholder = 'Search racer, rarity or ID'
  search.setAttribute('aria-label', search.placeholder)
  const grid = element('div', 'art-manager')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const retry = createMenuAction('Reload artwork', 'art-reload', () => { void refresh() })
  retry.hidden = true
  let tab: Tab = 'active', rows: ArtworkRow[] = [], generation = 0
  const controls = { client, open, dirty, refresh: () => refresh() }
  function draw(key?: string) {
    const query = search.value.trim().toLowerCase()
    const matches = rows.filter(row => inTab(row, tab) && [row.racer, row.title, row.key].join(' ').toLowerCase().includes(query))
    const render = (row: ArtworkRow) => entry(row, () => artworkDetails(row, controls), key === row.key)
    grid.replaceChildren(...groupRows(matches, render))
    status.textContent = matches.length ? '' : 'No matching artwork.'
    for (const button of nav.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.textContent === tabs[tab]))
    if (key) grid.querySelector('[aria-expanded=true]')?.scrollIntoView?.({ block: 'center' })
  }
  function select(value: Tab) {
    nav.append(createMenuAction(tabs[value], `art-${value}`, () => { tab = value; draw() }))
  }
  async function refresh(key?: string) {
    const token = ++generation
    grid.replaceChildren()
    rows = []
    status.textContent = 'Loading artwork…'
    retry.hidden = true
    try {
      const inventory = await artworkInventory(client)
      if (token !== generation) return
      rows = inventory
      if (key) {
        search.value = ''
        const selected = rows.find(row => row.key === key)
        tab = selected?.art?.lifecycle ?? selected?.rig?.lifecycle ?? 'active'
      }
      draw(key)
    } catch (error) {
      if (token !== generation) return
      retry.hidden = false
      status.textContent = error instanceof Error ? error.message : 'Could not load artwork.'
    }
  }
  select('active'); select('archived'); select('trashed')
  search.addEventListener('input', () => draw())
  root.append(element('p', 'admin-muted', 'Avatars are profile portraits. Cards show static artwork. A rig animates one version of that artwork on Home.'), search, nav, status, retry, grid)
  return Object.assign(root, { refresh, suspend: () => { generation++ } })
}
