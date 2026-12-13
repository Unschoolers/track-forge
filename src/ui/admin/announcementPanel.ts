import { button, createUiSurface, element } from '@/ui/dom'
import { announcementId } from '@/domain/progression/inbox'

interface Announcement {
  id: string; title: string; body: string; sprayCans: number; createdAt: number
  state: 'sending' | 'sent'; audience: number; delivered: number
}
type AdminRequest = (body?: Record<string, unknown>) => Promise<unknown>

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function decodeRow(value: unknown): Announcement {
  if (!value || typeof value !== 'object') throw new Error('Invalid announcement.')
  const row = value as Record<string, unknown>
  if (!announcementId(row.id) || typeof row.title !== 'string' || typeof row.body !== 'string' ||
      !count(row.sprayCans) || row.sprayCans > 100 || !count(row.createdAt) ||
      (row.state !== 'sending' && row.state !== 'sent') || !count(row.audience) || !count(row.delivered) ||
      row.delivered > row.audience) throw new Error('Invalid announcement.')
  return { id: row.id, title: row.title, body: row.body, sprayCans: row.sprayCans,
    createdAt: row.createdAt, state: row.state, audience: row.audience, delivered: row.delivered }
}
function decodeList(value: unknown): { audience: number; items: Announcement[] } {
  if (!value || typeof value !== 'object') throw new Error('Invalid announcement list.')
  const data = value as Record<string, unknown>
  if (!count(data.audience) || !Array.isArray(data.items)) throw new Error('Invalid announcement list.')
  return { audience: data.audience, items: data.items.map(decodeRow) }
}

export function createAnnouncementPanel(request: AdminRequest, current: () => boolean) {
  const panel = element('div', 'admin-list')
  const compose = createUiSurface('section', 'admin-case', 'dense')
  const title = element('input', 'admin-announcement-input')
  title.maxLength = 100
  title.required = true
  const body = element('textarea', 'admin-announcement-input')
  body.maxLength = 1000
  body.rows = 5
  body.required = true
  const cans = element('input', 'admin-announcement-input')
  cans.type = 'number'
  cans.min = '0'
  cans.max = '100'
  cans.step = '1'
  cans.value = '0'
  const audienceLabel = element('p', 'admin-muted', 'Loading eligible players…')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const history = element('div', 'admin-list')
  let audience: number | undefined
  let busy = false
  let draftId: string | undefined
  let editing: Announcement | undefined
  const composerHeading = element('h2', '', 'New announcement')
  const newAnnouncement = button('New announcement', 'admin-announcements-new', () => {
    if (busy || !current()) return
    showComposer()
    title.focus()
  }, 'tf-menu-action tf-menu-action--primary')
  const closeComposer = button('Close composer', 'admin-announcements-close', () => {
    if (busy || draftId) return
    if ((editing || title.value.trim() || body.value.trim() || cans.value !== '0') && !window.confirm('Discard this draft?')) return
    resetComposer()
    hideComposer()
  }, 'tf-menu-action')
  const preview = createUiSurface('section', 'admin-message-preview', 'dense')
  const previewTitle = element('strong')
  const previewBody = element('p', 'admin-announcement-body')
  const previewGift = element('p', 'admin-muted')
  preview.append(element('p', 'admin-kicker', 'PLAYER INBOX PREVIEW'), previewTitle, previewBody, previewGift)
  function validGiftQuantity() {
    const quantity = Number(cans.value)
    return !cans.validity.badInput && Number.isSafeInteger(quantity) && quantity >= Number(cans.min) && quantity <= Number(cans.max)
  }
  function updatePreview() {
    previewTitle.textContent = title.value.trim() || 'Announcement title'
    previewBody.textContent = body.value.trim() || 'Your message appears here.'
    previewGift.textContent = !validGiftQuantity() ? 'Invalid reward: enter 0–100 whole spray cans.' :
      Number(cans.value) > 0 ? cans.value + ' random spray cans · Claim in inbox' : 'No attached reward'
  }
  for (const field of [title, body, cans]) field.addEventListener('input', updatePreview)
  updatePreview()
  const send = button('Send announcement', 'admin-announcements-send', () => { void start() }, 'tf-menu-action tf-menu-action--primary')
  send.disabled = true
  const label = (text: string, field: HTMLInputElement | HTMLTextAreaElement) => {
    const node = element('label', 'admin-announcement-field', text)
    node.append(field)
    return node
  }
  const cancelEdit = button('Cancel edit', 'admin-announcement-cancel-edit', () => { resetComposer(); hideComposer(); setBusy(false) }, 'tf-menu-action')
  cancelEdit.hidden = true
  compose.append(composerHeading,
    label('Title', title), label('Message', body), label('Spray cans per player (optional, max 100)', cans),
    element('p', 'admin-muted', 'Players receive random cans using the normal rarity rules. Gifts must be claimed in their inbox.'),
    preview)
  const composerActions = element('div', 'admin-actions')
  composerActions.append(send, cancelEdit, closeComposer)
  compose.append(composerActions)
  compose.hidden = true
  const historyHeader = element('div', 'admin-section-heading')
  historyHeader.append(element('h2', '', 'Announcements'), newAnnouncement)
  panel.append(historyHeader, audienceLabel, status, compose, history)

  function showComposer() {
    compose.hidden = false
    newAnnouncement.hidden = true
    compose.insertBefore(status, composerActions)
  }
  function hideComposer() {
    panel.insertBefore(status, compose)
    compose.hidden = true
    newAnnouncement.hidden = false
    newAnnouncement.focus()
  }

  function setBusy(value: boolean) {
    busy = value
    send.disabled = value || (!editing && !draftId && (audience === undefined || audience === 0))
    cancelEdit.disabled = value
    newAnnouncement.disabled = value
    closeComposer.disabled = value || Boolean(draftId)
    title.disabled = body.disabled = value || Boolean(draftId)
    cans.disabled = value || Boolean(draftId) || Boolean(editing)
    for (const control of history.querySelectorAll('button')) control.disabled = value
  }
  function showRows(items: Announcement[]) {
    history.replaceChildren()
    if (!items.length) history.append(element('p', 'admin-empty', 'No announcements yet. Create one to reach your players.'))
    for (const item of items) {
      const row = createUiSurface('article', 'admin-case', 'dense')
      row.append(element('h3', '', item.title), element('p', 'admin-announcement-body', item.body),
        element('p', 'admin-muted', new Date(item.createdAt).toLocaleString() + ' · ' + item.audience + ' eligible · lazy delivery'),
        element('p', 'admin-muted', item.sprayCans + ' spray cans per player · ' + item.state))
      const menu = element('details', 'admin-row-actions')
      menu.append(element('summary', '', 'Manage announcement'))
      const controls = element('div', 'admin-actions')
      if (item.state === 'sending') row.append(button('Resume sending', 'admin-announcement-resume', () => { void publish(item) }, 'tf-menu-action tf-menu-action--primary'))
      if (item.state === 'sent') controls.append(button('Edit title / message', 'admin-announcement-edit', () => beginEdit(item), 'tf-menu-action'))
      controls.append(button('Delete for everyone', 'admin-announcement-delete', () => { void retract(item) }, 'tf-menu-action button-danger'))
      menu.append(controls)
      row.append(menu)
      history.append(row)
    }
  }
  async function update() {
    const data = decodeList(await request())
    if (!current()) return
    audience = data.audience
    audienceLabel.textContent = audience + ' eligible players · connected or active in the last 90 days'
    showRows(data.items)
  }
  async function load() {
    if (busy || !current()) return
    setBusy(true)
    try { await update() }
    catch (error) { if (current()) status.textContent = error instanceof Error ? error.message : 'Unable to load announcements.' }
    finally { setBusy(false) }
  }
  async function start() {
    if (editing) { await saveEdit(editing); return }
    if (busy || !current() || audience === undefined || (audience === 0 && !draftId)) return
    const errors = []
    if (!title.value.trim()) errors.push('Enter a title.')
    if (!body.value.trim()) errors.push('Enter a message.')
    if (!validGiftQuantity()) errors.push('Enter 0–100 whole spray cans, or leave blank for no reward.')
    if (errors.length) {
      status.textContent = errors.join(' ')
      return
    }
    const sprayCans = Number(cans.value)
    if (!draftId && !window.confirm('Send to approximately ' + audience + ' players' + (sprayCans ? ' with ' + sprayCans + ' cans each (' + audience * sprayCans + ' total)' : '') + '?')) return
    draftId ??= crypto.randomUUID()
    await publish({ id: draftId, title: title.value.trim(), body: body.value.trim(), sprayCans,
      createdAt: Date.now(), state: 'sending', audience, delivered: 0 })
  }
  async function publish(item: Announcement) {
    if (busy || !current()) return
    setBusy(true)
    try {
      let next = item
      do {
        next = decodeRow(await request({ action: 'send', id: item.id, title: item.title, body: item.body, sprayCans: item.sprayCans }))
        if (!current()) return
        status.textContent = 'Delivering ' + next.delivered + '/' + next.audience + '…'
      } while (next.state === 'sending')
      status.textContent = 'Published for ' + next.audience + ' eligible players.'
      if (draftId === item.id) {
        draftId = undefined
        resetComposer()
        hideComposer()
      }
      await update()
    } catch (error) {
      if (current()) status.textContent = (error instanceof Error ? error.message : 'Send failed.') + ' Refresh or resume the same announcement; do not create a duplicate.'
    } finally { setBusy(false) }
  }
  function resetComposer() {
    editing = undefined
    composerHeading.textContent = 'New announcement'
    send.textContent = 'Send announcement'
    cancelEdit.hidden = true
    title.value = body.value = ''
    cans.value = '0'
    updatePreview()
  }
  function beginEdit(item: Announcement) {
    if (busy || !current()) return
    if (draftId) { status.textContent = 'Finish or delete the pending broadcast before editing.'; return }
    if ((editing || title.value.trim() || body.value.trim()) && !window.confirm('Replace your unsaved draft?')) return
    editing = item
    title.value = item.title
    body.value = item.body
    cans.value = String(item.sprayCans)
    composerHeading.textContent = 'Edit sent announcement'
    send.textContent = 'Save changes'
    cancelEdit.hidden = false
    showComposer()
    updatePreview()
    status.textContent = 'Only the text changes. Recipients and gifts stay unchanged.'
    setBusy(false)
    title.focus()
  }
  async function saveEdit(item: Announcement) {
    if (busy || !current()) return
    if (!title.value.trim() || !body.value.trim()) { status.textContent = 'Enter a title and message.'; return }
    setBusy(true)
    try {
      decodeRow(await request({ action: 'edit', id: item.id, title: title.value.trim(), body: body.value.trim(), previousTitle: item.title, previousBody: item.body }))
      if (!current()) return
      resetComposer()
      hideComposer()
      status.textContent = 'Announcement updated for everyone.'
      await update()
    } catch (error) { if (current()) status.textContent = error instanceof Error ? error.message : 'Edit failed.' }
    finally { setBusy(false) }
  }
  async function retract(item: Announcement) {
    if (busy || !current() || !window.confirm('Delete this announcement for all recipients? Unclaimed gifts disappear. Already claimed cans stay in inventories.')) return
    setBusy(true)
    try {
      await request({ action: 'retract', id: item.id })
      if (!current()) return
      if (draftId === item.id || editing?.id === item.id) {
        draftId = undefined
        resetComposer()
        hideComposer()
      }
      status.textContent = 'Announcement deleted.'
      await update()
    } catch (error) { if (current()) status.textContent = error instanceof Error ? error.message : 'Delete failed.' }
    finally { setBusy(false) }
  }
  return { element: panel, refresh: load }
}
