import { confirmStatus } from './adminFeedback'
import { adminDate, adminTime } from './adminTime'
import { adminIcon } from './adminIcons'
import { button, createUiSurface, element } from '@/ui/dom'
import { announcementId } from '@/domain/progression/inbox'
import './announcement.css'
import { decodeLiveChallenge, type LiveChallenge } from '@/domain/progression/liveChallenge'
import { createLiveChallengeFields, describeLiveChallenge } from './liveChallengeFields'

interface Announcement {
  id: string; title: string; body: string; sprayCans: number; createdAt: number
  state: 'sending' | 'sent'; audience: number; delivered: number; challenge?: LiveChallenge
}
type AdminRequest = (body?: Record<string, unknown>) => Promise<unknown>
type AnnouncementActions = {
  publish: (item: Announcement) => Promise<void>
  beginEdit: (item: Announcement) => void
  retract: (item: Announcement) => Promise<void>
}
const MAX_ANNOUNCEMENT_SPRAY_CANS = 100

function validGiftQuantity(cans: HTMLInputElement) {
  const quantity = Number(cans.value)
  return !cans.validity.badInput && Number.isSafeInteger(quantity) && quantity >= Number(cans.min) && quantity <= Number(cans.max)
}

function fieldValidationErrors(fieldsToValidate: {
  title: HTMLInputElement
  body: HTMLTextAreaElement
  cans: HTMLInputElement
  liveChallenge: ReturnType<typeof createLiveChallengeFields>
  fieldErrors: Map<HTMLInputElement | HTMLTextAreaElement, HTMLElement>
  validationAttempted: boolean
}): string[] {
  const { title, body, cans, liveChallenge, fieldErrors, validationAttempted } = fieldsToValidate
  const validGift = validGiftQuantity(cans)
  const fields = [
    [title, title.value.trim() ? '' : 'Enter a title.'],
    [body, body.value.trim() ? '' : 'Enter a message.'],
    [cans, validGift ? '' : 'Enter 0–100 whole spray cans, or leave blank for no reward.'],
  ] as const
  for (const [field, message] of fields) {
    const visible = Boolean(message) && (validationAttempted || field === cans)
    const error = fieldErrors.get(field)
    if (error) {
      error.textContent = visible ? message : ''
      error.hidden = !visible
    }
    if (visible) field.setAttribute('aria-invalid', 'true')
    else field.removeAttribute('aria-invalid')
  }
  return [...fields.flatMap(([, message]) => message ? [message] : []), ...liveChallenge.validate(false)]
}

async function sendAnnouncement(item: Announcement, request: AdminRequest, current: () => boolean, progress: (message: string) => void): Promise<Announcement> {
  let next = item
  do {
    next = decodeRow(await request({ action: 'send', id: item.id, title: item.title, body: item.body, sprayCans: item.sprayCans,
      ...(item.challenge ? { challenge: item.challenge } : {}) }))
    if (!current()) return next
    progress(`Delivering ${next.delivered}/${next.audience}…`)
  } while (next.state === 'sending')
  return next
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function decodeRow(value: unknown): Announcement {
  if (!value || typeof value !== 'object') throw new Error('Invalid announcement.')
  const row = value as Record<string, unknown>
  const challenge = row.challenge === undefined ? undefined : decodeLiveChallenge(row.challenge)
  if (row.challenge !== undefined && !challenge) throw new Error('Invalid announcement challenge.')
  if (!announcementId(row.id) || typeof row.title !== 'string' || typeof row.body !== 'string' ||
      !count(row.sprayCans) || row.sprayCans > MAX_ANNOUNCEMENT_SPRAY_CANS || !count(row.createdAt) ||
      (row.state !== 'sending' && row.state !== 'sent') || !count(row.audience) || !count(row.delivered) ||
      row.delivered > row.audience) throw new Error('Invalid announcement.')
  return { id: row.id, title: row.title, body: row.body, sprayCans: row.sprayCans,
    createdAt: row.createdAt, state: row.state, audience: row.audience, delivered: row.delivered,
    ...(challenge ? { challenge } : {}) }
}
function decodeList(value: unknown): { audience: number; items: Announcement[] } {
  if (!value || typeof value !== 'object') throw new Error('Invalid announcement list.')
  const data = value as Record<string, unknown>
  if (!count(data.audience) || !Array.isArray(data.items)) throw new Error('Invalid announcement list.')
  return { audience: data.audience, items: data.items.map(decodeRow) }
}

interface AnnouncementPanelState {
  audience: number | undefined
  busy: boolean
  draftId: string | undefined
  editing: Announcement | undefined
  validationAttempted: boolean
}

type AnnouncementStatus = (message: string, error?: boolean, confirmed?: boolean) => void
type AnnouncementContext = {
  request: AdminRequest
  current: () => boolean
  state: AnnouncementPanelState
  composer: ReturnType<typeof createAnnouncementComposer>
  setStatus: AnnouncementStatus
  showComposer: () => void
  hideComposer: () => void
  setBusy: (value: boolean) => void
  update: () => Promise<void>
}

export function createAnnouncementPanel(request: AdminRequest, current: () => boolean) {
  const panel = element('div', 'admin-list admin-announcements')
  const audienceLabel = element('p', 'admin-muted', 'Loading eligible players…')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const history = createUiSurface('div', 'admin-list admin-announcement-rows')
  const state: AnnouncementPanelState = { audience: undefined, busy: false, draftId: undefined, editing: undefined, validationAttempted: false }
  function setStatus(message: string, error = false, confirmed = false) {
    status.classList.toggle('admin-announcement-error-summary', error)
    if (confirmed) confirmStatus(status, message)
    else status.textContent = message
  }
  const composer = createAnnouncementComposer(state, current, setStatus, {
    show: showComposer, hide: hideComposer, reset: () => resetAnnouncementComposer(context), setBusy,
    start: () => startAnnouncement(context), retract: item => retractAnnouncement(context, item),
  })
  const { compose, composerActions, composerHeading, newAnnouncement } = composer
  const { browse, historyHeading } = createAnnouncementHistory(history, audienceLabel, newAnnouncement)
  panel.append(status, browse, compose)
  function showComposer() {
    compose.hidden = false
    browse.hidden = true
    compose.insertBefore(status, composerActions)
    composerHeading.focus()
  }
  function hideComposer() {
    panel.prepend(status)
    compose.hidden = true
    browse.hidden = false
    historyHeading.focus()
  }

  function setBusy(value: boolean): void {
    state.busy = value
    setAnnouncementBusy(composer, state, history, value)
  }
  async function update(): Promise<void> {
    const data = decodeList(await request())
    if (!current()) return
    state.audience = data.audience
    audienceLabel.textContent = `${state.audience} eligible players · estimated from the last 90 days`
    composer.setPendingDraft(data.items.find(item => item.id === state.draftId))
    renderAnnouncementRows(history, data.items, {
      publish: item => publishAnnouncement(context, item),
      beginEdit: item => beginAnnouncementEdit(context, item),
      retract: item => retractAnnouncement(context, item),
    })
  }
  const context: AnnouncementContext = { request, current, state, composer, setStatus, showComposer, hideComposer, setBusy, update }
  async function load(): Promise<void> {
    if (state.busy || !current()) return
    setBusy(true)
    try { await update() }
    catch (error) { if (current()) setStatus(error instanceof Error ? error.message : 'Unable to load announcements.', true) }
    finally { setBusy(false) }
  }
  return { element: panel, refresh: load }
}

function createAnnouncementFields() {
  const title = element('input', 'admin-announcement-input')
  title.maxLength = 100
  title.required = true
  const body = element('textarea', 'admin-announcement-input')
  body.maxLength = 1000
  body.rows = 4
  body.required = true
  const cans = element('input', 'admin-announcement-input')
  cans.type = 'number'
  cans.min = '0'
  cans.max = String(MAX_ANNOUNCEMENT_SPRAY_CANS)
  cans.step = '1'
  cans.value = '0'
  const fieldErrors = new Map<HTMLInputElement | HTMLTextAreaElement, HTMLElement>()
  const liveChallenge = createLiveChallengeFields()
  const label = (text: string, field: HTMLInputElement | HTMLTextAreaElement) => {
    const node = element('label', 'admin-announcement-field', text)
    const error = element('span', 'admin-announcement-field-error')
    error.id = `admin-announcement-${fieldErrors.size}-error`
    error.hidden = true
    field.setAttribute('aria-describedby', error.id)
    fieldErrors.set(field, error)
    node.append(field, error)
    return node
  }
  const composeFields = element('div', 'admin-announcement-fields')
  composeFields.append(label('Title', title), label('Message', body), label('Spray cans per player (optional, max 100)', cans),
    element('p', 'admin-muted admin-announcement-help', 'Random cans use normal rarity rules. Players claim gifts in their inbox.'))
  composeFields.append(liveChallenge.element)
  return { title, body, cans, liveChallenge, fieldErrors, composeFields }
}

function createAnnouncementPreview(fields: ReturnType<typeof createAnnouncementFields>, state: AnnouncementPanelState, setStatus: AnnouncementStatus) {
  const { title, body, cans, liveChallenge, fieldErrors } = fields
  const preview = createUiSurface('section', 'admin-message-preview admin-announcement-preview', 'dense')
  const previewTitle = element('strong')
  const previewBody = element('p', 'admin-announcement-body')
  const previewGift = element('p', 'admin-muted')
  preview.append(element('p', 'admin-kicker', 'PLAYER INBOX PREVIEW'), previewTitle, previewBody, previewGift)
  function validateFields() {
    return fieldValidationErrors({ title, body, cans, liveChallenge, fieldErrors, validationAttempted: state.validationAttempted })
  }
  function showValidationSummary(errors: string[]) {
    setStatus(errors.length ? `Cannot ${state.editing ? 'save changes' : 'send announcement'}. ${errors.join(' ')}` : '', errors.length > 0)
  }
  function updatePreview() {
    previewTitle.textContent = title.value.trim() || 'Announcement title'
    previewBody.textContent = body.value.trim() || 'Your message appears here.'
    const hasChallenge = liveChallenge.enabled
    previewGift.classList.toggle('admin-announcement-field-error', !validGiftQuantity(cans))
    previewGift.textContent = hasChallenge ? 'Live challenge rewards are guaranteed; random spray cans cannot be combined.' :
      !validGiftQuantity(cans) ? 'Invalid reward: enter 0–100 whole spray cans.' :
        Number(cans.value) > 0 ? `${cans.value} random spray cans · Claim in inbox` : 'No attached reward'
  }
  for (const field of [title, body, cans]) field.addEventListener('input', () => {
    updatePreview()
    const errors = validateFields()
    if (state.validationAttempted) showValidationSummary(errors)
  })
  liveChallenge.element.addEventListener('change', () => {
    if (liveChallenge.enabled) {
      cans.value = '0'
      cans.disabled = true
    } else {
      cans.disabled = false
    }
    updatePreview()
    const errors = validateFields()
    if (state.validationAttempted) showValidationSummary(errors)
  })
  liveChallenge.element.addEventListener('input', () => {
    const errors = validateFields()
    if (state.validationAttempted) showValidationSummary(errors)
  })
  return { preview, updatePreview, validateFields, showValidationSummary }
}

function createAnnouncementComposer(state: AnnouncementPanelState, current: () => boolean, setStatus: AnnouncementStatus, actions: {
  show: () => void; hide: () => void; reset: () => void; setBusy: (busy: boolean) => void; start: () => Promise<void>
  retract: AnnouncementActions['retract']
}) {
  const compose = createUiSurface('section', 'admin-case admin-announcement-compose', 'dense')
  const fields = createAnnouncementFields()
  const { title, body, cans, liveChallenge, composeFields } = fields
  const composerHeading = element('h2', '', 'New announcement')
  composerHeading.tabIndex = -1
  const newAnnouncement = button('New announcement', 'admin-announcements-new', () => {
    if (state.busy || !current()) return
    actions.show()
  }, 'tf-menu-action tf-menu-action--primary')
  const closeComposer = button('Back to history', 'admin-announcements-close', () => {
    if (state.busy || state.draftId) return
    if ((state.editing || title.value.trim() || body.value.trim() || cans.value !== '0' || liveChallenge.enabled) && !window.confirm('Discard this draft?')) return
    actions.reset()
    actions.hide()
  }, 'tf-menu-action')
  const preview = createAnnouncementPreview(fields, state, setStatus)
  const send = button('Send announcement', 'admin-announcements-send', () => { void actions.start() }, 'tf-menu-action tf-menu-action--primary')
  send.disabled = true
  let pendingDraft: Announcement | undefined
  const deletePending = button('Delete for everyone', 'admin-announcement-delete-pending', () => {
    if (pendingDraft) void actions.retract(pendingDraft)
  }, 'tf-menu-action button-danger')
  deletePending.hidden = true
  function setPendingDraft(item?: Announcement) {
    pendingDraft = item
    deletePending.hidden = !item
  }
  const cancelEdit = button('Cancel edit', 'admin-announcement-cancel-edit', () => { actions.reset(); actions.hide(); actions.setBusy(false) }, 'tf-menu-action')
  cancelEdit.hidden = true
  const header = element('div', 'admin-announcement-compose-header')
  header.append(closeComposer, cancelEdit, composerHeading)
  compose.append(header, composeFields, preview.preview)
  preview.updatePreview()
  preview.validateFields()
  const composerActions = element('div', 'admin-actions')
  composerActions.append(send, deletePending)
  compose.append(composerActions)
  compose.hidden = true
  return { ...fields, ...preview, compose, composerHeading, newAnnouncement, closeComposer, send, cancelEdit, composerActions, deletePending, setPendingDraft }
}

function createAnnouncementHistory(history: HTMLElement, audienceLabel: HTMLElement, newAnnouncement: HTMLElement) {
  const browse = element('div', 'admin-announcement-browse')
  const historySection = createUiSurface('section', 'admin-announcement-history', 'dense')
  const historyHeader = element('div', 'admin-announcement-history-title')
  const historyHeading = element('h2', '', 'Announcement history')
  historyHeading.tabIndex = -1
  historyHeader.append(historyHeading, audienceLabel)
  history.append(element('p', 'admin-empty', 'Loading announcements…'))
  historySection.append(historyHeader, history)
  browse.append(newAnnouncement, historySection)
  return { browse, historyHeading }
}

function renderAnnouncementRows(history: HTMLElement, items: Announcement[], actions: AnnouncementActions): void {
  history.replaceChildren()
  if (!items.length) history.append(element('p', 'admin-empty', 'No announcements yet. Create one to reach your players.'))
  for (const item of items) history.append(announcementRow(item, actions))
}

const BODY_PREVIEW_LENGTH = 120

function announcementSummary(item: Announcement) {
  const summary = element('summary', 'admin-announcement-row-summary')
  const copy = element('span', 'admin-announcement-row-copy')
  const status = item.state === 'sending' ? 'Sending' : 'Published'
  const metadata = element('span', 'admin-announcement-state', `${status} · ${item.audience} eligible`)
  const date = new Date(item.createdAt)
  if (Number.isFinite(date.getTime())) metadata.append(` · ${adminDate(item.createdAt)}`)
  const characters = Array.from(item.body.trim().replace(/\s+/gu, ' '))
  const preview = characters.length > BODY_PREVIEW_LENGTH ? `${characters.slice(0, BODY_PREVIEW_LENGTH).join('')}…` : characters.join('')
  copy.append(element('strong', 'admin-announcement-row-title', item.title), metadata,
    element('span', 'admin-announcement-row-excerpt', preview))
  const icon = adminIcon('announcements')
  icon.classList.add('admin-announcement-row-icon')
  const chevron = adminIcon('next')
  chevron.classList.add('admin-announcement-row-chevron')
  summary.append(icon, copy, chevron)
  return summary
}

function announcementRow(item: Announcement, actions: AnnouncementActions) {
  const row = createUiSurface('article', 'admin-announcement-row', 'dense')
  const details = element('details', 'admin-announcement-disclosure')
  details.open = item.state === 'sending'
  const full = element('div', 'admin-announcement-row-content')
  const message = element('p', 'admin-announcement-body admin-announcement-history-body', item.body)
  message.dir = 'auto'
  const gift = item.challenge ? describeLiveChallenge(item.challenge) : item.sprayCans ? `${item.sprayCans} spray cans per player` : 'No gift attached'
  const controls = element('div', 'admin-actions')
  if (item.state === 'sending') controls.append(button('Resume sending', 'admin-announcement-resume', () => { void actions.publish(item) }, 'tf-menu-action tf-menu-action--primary'))
  else controls.append(button('Edit title / message', 'admin-announcement-edit', () => actions.beginEdit(item), 'tf-menu-action'))
  controls.append(button('Delete for everyone', 'admin-announcement-delete', () => { void actions.retract(item) }, 'tf-menu-action button-danger'))
  full.append(message, element('p', 'admin-muted admin-announcement-gift', gift), adminTime(item.createdAt), controls)
  details.append(announcementSummary(item), full)
  row.append(details)
  return row
}

function setAnnouncementBusy(composer: ReturnType<typeof createAnnouncementComposer>, state: AnnouncementPanelState, history: HTMLElement, value: boolean): void {
  const { send, cancelEdit, newAnnouncement, closeComposer, title, body, cans, liveChallenge, deletePending } = composer
  send.disabled = value || (!state.editing && !state.draftId && (state.audience === undefined || state.audience === 0))
  cancelEdit.disabled = value
  deletePending.disabled = value
  newAnnouncement.disabled = value
  const locked = value || Boolean(state.draftId)
  const attachmentLocked = locked || Boolean(state.editing)
  closeComposer.disabled = title.disabled = body.disabled = locked
  cans.disabled = attachmentLocked || liveChallenge.enabled
  liveChallenge.setDisabled(attachmentLocked)
  for (const control of history.querySelectorAll('button')) control.disabled = value
}

async function startAnnouncement(context: AnnouncementContext): Promise<void> {
  const { state, current, composer } = context
  const { title, body, cans, liveChallenge, validateFields, showValidationSummary } = composer
  if (state.editing) { await saveAnnouncementEdit(context, state.editing); return }
  if (state.busy || !current() || state.audience === undefined || (state.audience === 0 && !state.draftId)) return
  state.validationAttempted = true
  const errors = validateFields()
  showValidationSummary(errors)
  if (errors.length) return
  state.validationAttempted = false
  const sprayCans = Number(cans.value)
  const challenge = liveChallenge.getValue()
  if (!state.draftId && !window.confirm(`Send to approximately ${state.audience} players${sprayCans ? ` with ${sprayCans} cans each (${state.audience * sprayCans} total)` : ''}${challenge ? ' with a live challenge' : ''}?`)) return
  state.draftId ??= crypto.randomUUID()
  await publishAnnouncement(context, { id: state.draftId, title: title.value.trim(), body: body.value.trim(), sprayCans,
    createdAt: Date.now(), state: 'sending', audience: state.audience, delivered: 0, ...(challenge ? { challenge } : {}) })
}


async function publishAnnouncement(context: AnnouncementContext, item: Announcement): Promise<void> {
  const { state, current, request, setBusy, setStatus, hideComposer, update } = context
  if (state.busy || !current()) return
  setBusy(true)
  setStatus('Publishing announcement…')
  try {
    const next = await sendAnnouncement(item, request, current, setStatus)
    if (!current()) return
    setStatus(`Published for ${next.audience} eligible players.`, false, true)
    if (state.draftId === item.id) {
      state.draftId = undefined
      resetAnnouncementComposer(context)
      hideComposer()
    }
    await update()
  } catch (error) {
    if (current()) setStatus(`Unable to send. ${error instanceof Error ? error.message : 'Send failed.'} Refresh or resume the same announcement; do not create a duplicate.`, true)
  } finally { setBusy(false) }
}


function resetAnnouncementComposer(context: AnnouncementContext): void {
  const { state, setStatus, composer } = context
  const { composerHeading, send, cancelEdit, closeComposer, title, body, cans, liveChallenge, updatePreview, validateFields } = composer
  state.editing = undefined
  if (state.validationAttempted) setStatus('')
  state.validationAttempted = false
  composer.setPendingDraft()
  composerHeading.textContent = 'New announcement'
  send.textContent = 'Send announcement'
  cancelEdit.hidden = true
  closeComposer.hidden = false
  title.value = body.value = ''
  cans.value = '0'
  liveChallenge.setValue(undefined)
  liveChallenge.setDisabled(false)
  cans.disabled = false
  updatePreview()
  validateFields()
}


function beginAnnouncementEdit(context: AnnouncementContext, item: Announcement): void {
  const { state, current, setStatus, setBusy, showComposer, composer } = context
  const { title, body, cans, liveChallenge, composerHeading, send, cancelEdit, closeComposer, updatePreview, validateFields } = composer
  if (state.busy || !current()) return
  if (state.draftId) { setStatus('Finish or delete the pending broadcast before editing.', true); return }
  if ((state.editing || title.value.trim() || body.value.trim()) && !window.confirm('Replace your unsaved draft?')) return
  state.editing = item
  state.validationAttempted = false
  title.value = item.title
  body.value = item.body
  cans.value = String(item.sprayCans)
  liveChallenge.setValue(item.challenge)
  liveChallenge.setDisabled(true)
  cans.disabled = true
  composerHeading.textContent = 'Edit sent announcement'
  send.textContent = 'Save changes'
  cancelEdit.hidden = false
  closeComposer.hidden = true
  showComposer()
  updatePreview()
  validateFields()
  setStatus('Only the text changes. Recipients, gifts and challenge rules stay unchanged.')
  setBusy(false)
}


async function saveAnnouncementEdit(context: AnnouncementContext, item: Announcement): Promise<void> {
  const { state, current, request, setBusy, setStatus, hideComposer, update, composer } = context
  const { title, body, validateFields, showValidationSummary } = composer
  if (state.busy || !current()) return
  state.validationAttempted = true
  const errors = validateFields()
  showValidationSummary(errors)
  if (errors.length) return
  state.validationAttempted = false
  setBusy(true)
  try {
    decodeRow(await request({ action: 'edit', id: item.id, title: title.value.trim(), body: body.value.trim(), previousTitle: item.title, previousBody: item.body }))
    if (!current()) return
    resetAnnouncementComposer(context)
    hideComposer()
    setStatus('Announcement updated for everyone.', false, true)
    await update()
  } catch (error) { if (current()) setStatus(error instanceof Error ? error.message : 'Edit failed.', true) }
  finally { setBusy(false) }
}


async function retractAnnouncement(context: AnnouncementContext, item: Announcement): Promise<void> {
  const { state, current, request, setBusy, setStatus, hideComposer, update } = context
  if (state.busy || !current() || !window.confirm('Delete this announcement for all recipients? Unclaimed gifts disappear. Already claimed cans stay in inventories.')) return
  setBusy(true)
  try {
    await request({ action: 'retract', id: item.id })
    if (!current()) return
    if (state.draftId === item.id || state.editing?.id === item.id) {
      state.draftId = undefined
      resetAnnouncementComposer(context)
      hideComposer()
    }
    setStatus('Announcement deleted.', false, true)
    await update()
  } catch (error) { if (current()) setStatus(error instanceof Error ? error.message : 'Delete failed.', true) }
  finally { setBusy(false) }
}

