import { PLAYGROUND_NAME_LIMIT, type PlaygroundStore, type SavedPlayground } from '@/application/ports/playgroundStore'
import type { PlaygroundLevel } from '@/domain/playground/model'
import { button, element } from '@/ui/dom'
import { editorIcon } from '@/ui/editor/editorIcons'
import { setModalTitle, type ModalFrame } from '@/ui/modals/modalFrame'
import { GAMES } from './catalog'

interface LibraryContext {
  store: PlaygroundStore
  level: PlaygroundLevel
  playable: boolean
  stage?(item: SavedPlayground): Promise<void>
  back(): void
  open(saved: SavedPlayground): void
  removed(id: string): void
}

function levelRow(item: SavedPlayground, open: () => void, remove: () => void, stage?: () => void) {
  const row = element('div', 'play-saved-row')
  const load = button('', 'play-load', open, 'button play-load')
  const created = new Date(item.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
  load.append(element('strong', '', item.name), element('small', '', `${GAMES[item.level.rules.kind].name} · ${created}`))
  const send = stage ? [button('Send to Studio', 'play-send', stage, 'button play-send')] : []
  const ask = button('', 'play-delete', () => {
    const cancel = button('Cancel', 'play-cancel-delete', () => row.replaceChildren(load, ...send, ask))
    const confirm = button('Delete', 'play-confirm-delete', remove, 'button button-danger')
    row.replaceChildren(element('strong', '', `Delete “${item.name}”?`), cancel, confirm)
  }, 'modal-close play-remove')
  ask.setAttribute('aria-label', `Delete ${item.name}`)
  ask.append(editorIcon('clear'))
  row.append(load, ...send, ask)
  return row
}

/** This view is the only operation that reads the separate device library. */
export function showLevelLibrary(frame: ModalFrame, context: LibraryContext): () => void {
  setModalTitle(frame, 'My levels')
  frame.header.querySelector('.play-source')?.remove()
  const list = element('div', 'play-saves')
  const feedback = element('p', 'play-feedback')
  feedback.setAttribute('role', 'status')
  const form = element('form', 'name-form')
  const label = element('label', 'name-label', 'LEVEL NAME')
  const input = element('input', 'name-input')
  label.htmlFor = input.id = 'play-level-name'
  input.placeholder = GAMES[context.level.rules.kind].name
  input.maxLength = PLAYGROUND_NAME_LIMIT
  input.autocomplete = 'off'
  input.disabled = !context.playable
  const back = button('Back', 'play-back', context.back)
  const save = button('Save copy', 'play-save', () => void create(), 'button button-primary')
  let closed = false
  let busy = false
  input.addEventListener('input', update)
  form.addEventListener('submit', event => { event.preventDefault(); void create() })
  form.append(label, input, element('p', 'play-help', context.playable
    ? 'Save the course and objectives on this device. Each save makes a new copy.'
    : 'Finish setting up the game to save it, or open a level below.'))
  frame.body.replaceChildren(form, feedback, list)
  frame.footer.replaceChildren(back, save)
  void refresh()
  return () => { closed = true }

  function update() {
    list.inert = busy
    save.disabled = busy || !context.playable || !input.value.trim()
    back.disabled = busy
  }

  async function request(work: () => Promise<void>, failure: string) {
    if (closed || busy) return
    busy = true
    feedback.textContent = ''
    update()
    try {
      await work()
    } catch (error) {
      console.error(failure, error)
      feedback.textContent = failure
    } finally {
      busy = false
      update()
    }
  }

  function display(items: readonly SavedPlayground[]) {
    if (closed) return
    list.replaceChildren(element('h3', 'results-heading', 'On this device'))
    if (!items.length) list.append(element('p', 'play-help', 'No saved levels yet.'))
    for (const item of items) {
      const stage = context.stage
      const send = stage ? () => void request(async () => {
        await stage(item)
        feedback.textContent = `“${item.name}” sent to Arcade Studio. Publish it there when ready.`
      }, 'Could not send this level. Check your admin account and course settings.') : undefined
      list.append(levelRow(item, () => context.open(item), () => void remove(item, items), send))
    }
  }

  function refresh() {
    return request(async () => display(await context.store.list()), 'Could not read saved levels on this device.')
  }

  function remove(item: SavedPlayground, items: readonly SavedPlayground[]) {
    return request(async () => {
      await context.store.remove(item.id)
      context.removed(item.id)
      display(items.filter(level => level.id !== item.id))
    }, 'Could not delete this level. Try again.')
  }

  async function create() {
    if (save.disabled) return
    await request(async () => {
      const saved = await context.store.create(input.value.trim(), context.level)
      if (!closed) context.open(saved)
    }, 'Could not save this level. Check available device storage and try again.')
  }
}
