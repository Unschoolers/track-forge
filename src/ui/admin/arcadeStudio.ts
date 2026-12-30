import { ARCADE_KINDS, type ArcadeCard, type ArcadeDraft, type ArcadeKind, type ArcadeStudio } from '@/domain/playground/arcade'
import { decodeArcadeLevel, decodeArcadeStudio } from '@/domain/playground/arcadeWire'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { arcadePreview } from '@/ui/playground/arcadePreview'
import { GAMES } from '@/ui/playground/catalog'
import './arcadeStudio.css'

type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>
type Change = { kind: ArcadeKind; live: ArcadeCard | undefined; draft?: ArcadeDraft }

function confirmChange(target: HTMLElement, change: Change, apply: () => void, cancel: () => void) {
  const { live, draft, kind } = change
  const description = draft
    ? `Publish “${draft.name}”${live ? ` in place of “${live.name}”` : ''}? This starts a fresh leaderboard.`
    : `Remove “${live?.name}” from Arcade? Players will no longer see ${GAMES[kind].name}.`
  const confirm = createMenuAction(draft ? 'Confirm publication' : 'Confirm unpublish', 'arcade-confirm', apply, 'primary')
  target.replaceChildren(element('p', 'arcade-studio-confirm', description), createMenuAction('Cancel', 'arcade-cancel', cancel), confirm)
  confirm.focus()
}

function draftSelector(kind: ArcadeKind, drafts: readonly ArcadeDraft[], choose: (item: ArcadeDraft | undefined) => void) {
  const field = element('label', 'admin-announcement-field')
  const picker = element('select', 'admin-announcement-input')
  picker.dataset.action = 'arcade-draft'
  const options = drafts.filter(item => item.kind === kind).sort((a, b) => b.createdAt - a.createdAt)
  picker.append(new Option(options.length ? 'Choose a course…' : 'No drafts yet', ''))
  picker.disabled = !options.length
  for (const item of options) {
    const date = new Date(item.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
    picker.append(new Option(`${item.name} · ${date}`, item.revision))
  }
  picker.addEventListener('change', () => choose(options.find(item => item.revision === picker.value)))
  field.append(element('span', 'admin-muted', 'Private courses'), picker)
  return field
}

function slotPanel(kind: ArcadeKind, catalog: ArcadeStudio, preview: (item: ArcadeDraft) => Promise<HTMLElement>, publish: (change: Change) => void) {
  const row = createUiSurface('article', 'arcade-studio-slot', 'dense')
  row.dataset.kind = kind
  const live = catalog.live.find(item => item.kind === kind)
  const heading = element('div', 'admin-section-heading')
  heading.append(element('h2', '', GAMES[kind].name), element('strong', live ? 'arcade-studio-live' : 'admin-muted', live ? 'Live' : 'Hidden'))
  const view = element('div', 'arcade-studio-preview')
  const buttons = element('div', 'admin-actions')
  let selected: ArcadeDraft | undefined
  const remove = createMenuAction('Unpublish', 'arcade-unpublish', () => ask({ kind, live }))
  const replace = createMenuAction(live ? 'Replace course' : 'Publish', 'arcade-publish', () => {
    if (selected) ask({ kind, live, draft: selected })
  }, 'primary')
  function reset() {
    buttons.replaceChildren(...(live ? [remove] : []), ...(selected ? [replace] : []))
  }
  function ask(change: Change) {
    confirmChange(buttons, change, () => publish(change), reset)
  }
  async function choose(item: ArcadeDraft | undefined) {
    selected = item
    replace.disabled = true
    reset()
    view.replaceChildren()
    if (!item) return
    view.textContent = 'Loading preview…'
    try {
      const result = await preview(item)
      if (selected !== item) return
      view.replaceChildren(result)
      replace.disabled = false
    } catch (error) {
      if (selected === item) view.textContent = error instanceof Error ? error.message : 'Course unavailable.'
    }
  }
  const picker = draftSelector(kind, catalog.drafts, draft => void choose(draft))
  row.append(heading, element('p', 'arcade-studio-current', live?.name ?? 'No course published'), picker, view, buttons)
  reset()
  return row
}

function publicationRequest(change: Change) {
  return {
    action: change.draft ? 'publish' : 'unpublish', kind: change.kind, expectedRevision: change.live?.revision ?? null,
    ...(change.draft ? { draft: change.draft.revision } : {}),
  }
}

function publicationMessage(change: Change | undefined) {
  return change ? `${GAMES[change.kind].name} ${change.draft ? 'published' : 'unpublished'}.` : ''
}

export function createArcadeStudio(request: Request) {
  const root = createUiSurface('section', 'arcade-studio', 'dense')
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  const slots = element('div', 'arcade-studio-slots')
  const geometry = new TrackGeometryService()
  let pending = false
  let version = 0
  root.append(element('p', '', 'Choose a game under New Track → Point to point and save it in the editor. Publish one course per game here. Reopen published tracks in the editor under More filters → Published.'), status, slots)

  async function preview(item: ArcadeDraft) {
    const value = await request(undefined, `arcade?draft=${encodeURIComponent(item.revision)}`)
    return arcadePreview(item.name, decodeArcadeLevel(value, item), geometry)
  }

  async function sync(change?: Change) {
    if (pending) return
    pending = true
    const ticket = ++version
    slots.inert = true
    status.textContent = change ? 'Updating Arcade…' : 'Loading courses…'
    const body = change ? publicationRequest(change) : undefined
    try {
      const catalog = decodeArcadeStudio(await request(body, 'arcade'))
      if (ticket !== version) return
      slots.replaceChildren(...ARCADE_KINDS.map(kind => slotPanel(kind, catalog, preview, next => void sync(next))))
      status.textContent = publicationMessage(change)
    } catch (error) {
      if (ticket === version) status.textContent = error instanceof Error ? error.message : 'Arcade Studio unavailable.'
    } finally {
      if (ticket === version) {
        pending = false
        slots.inert = false
      }
    }
  }

  return {
    element: root,
    refresh: () => sync(),
    suspend() { version++; pending = false; slots.replaceChildren(); geometry.clear() },
  }
}
