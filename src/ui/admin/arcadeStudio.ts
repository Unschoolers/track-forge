import { adminStatus } from './adminComponents'
import { ARCADE_KINDS, type ArcadeCard, type ArcadeDraft, type ArcadeKind, type ArcadeStudio, type ArcadeStudioChange } from '@/domain/playground/arcade'
import { decodeArcadeLevel, decodeArcadeStudio } from '@/domain/playground/arcadeWire'
import { dailyArcadeGame, FEATURED_RULES } from '@/domain/progression/featuredQuests'
import { periodIds } from '@/domain/progression/quests'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createUiSurface, element, statusText } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { arcadePreview } from '@/ui/playground/arcadePreview'
import { GAMES } from '@/ui/playground/catalog'
import { arcadeUtcTime, createArcadeSchedule, type ArcadeScheduleProposal } from './arcadeStudioSchedule'
import './arcadeStudio.css'

type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>
type Proposal = ArcadeScheduleProposal | { action: 'publish'; draft: ArcadeDraft } | { action: 'unpublish' }

const actionLabels: Record<Proposal['action'], { confirm: string; completed: string }> = {
  publish: { confirm: 'Confirm publication', completed: 'published' },
  unpublish: { confirm: 'Confirm unpublish', completed: 'unpublished' },
  schedule: { confirm: 'Confirm schedule', completed: 'scheduled' },
  cancel: { confirm: 'Confirm cancellation', completed: 'rotation cancelled' },
}

function unpublishWarning(kind: ArcadeKind) {
  const game = GAMES[kind].name
  const today = dailyArcadeGame(periodIds(Date.now()).daily)
  const daily = today === kind ? `Today's Daily Arcade requires ${game}.` : `Daily Arcade requires ${game} on its rotation day.`
  const { label, weekly } = FEATURED_RULES.arcade
  return `${daily} The weekly ${label} needs medals from all ${weekly.target} games. Players who need this medal must wait for a live course.`
}

function confirmationText(proposal: Proposal, kind: ArcadeKind, current: ArcadeCard | undefined, nextStartsAt: number | undefined) {
  const leaderboard = 'This starts a fresh leaderboard. Previous scores stay with their edition.'
  const underway = 'Runs underway can finish locally. Their original leaderboard stops accepting scores when the course changes.'
  switch (proposal.action) {
    case 'publish': {
      const previous = current ? ` in place of “${current.name}”` : ''
      return `Publish “${proposal.draft.name}”${previous}? ${leaderboard}${current ? ` ${underway}` : ''}`
    }
    case 'unpublish': {
      const future = nextStartsAt === undefined ? '' : ` The next scheduled course goes live on ${arcadeUtcTime(nextStartsAt)}.`
      return `Remove “${current?.name}” from Arcade? ${underway} ${unpublishWarning(kind)}${future}`
    }
    case 'schedule': {
      const oldCourse = proposal.prior ? ` in place of “${proposal.prior.name}”` : ' while this game is hidden'
      const time = arcadeUtcTime(proposal.startsAt)
      return `Publish “${proposal.draft.name}”${oldCourse} on ${time}? ${leaderboard}${proposal.prior ? ` ${underway}` : ''}`
    }
    case 'cancel': return `Cancel “${proposal.target.name}” on ${arcadeUtcTime(proposal.target.startsAt)}?`
  }
}

function publicationRequest(kind: ArcadeKind, live: ArcadeCard | undefined, catalog: ArcadeStudio, proposal: Proposal): ArcadeStudioChange {
  const guard = { kind, expectedRevision: live?.revision ?? null, expectedCatalogRevision: catalog.catalogRevision }
  const { action } = proposal
  switch (action) {
    case 'publish': return { ...guard, action, draft: proposal.draft.revision }
    case 'unpublish': return { ...guard, action }
    case 'schedule': return { ...guard, action, draft: proposal.draft.revision, startsAt: proposal.startsAt }
    case 'cancel': return { ...guard, action, revision: proposal.target.revision }
  }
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
  return { field, picker, options }
}

type SlotActions = {
  selections: Map<ArcadeKind, string>
  preview: (item: ArcadeDraft) => Promise<HTMLElement>
  publish: (change: ArcadeStudioChange) => void
}

function slotPanel(kind: ArcadeKind, catalog: ArcadeStudio, actions: SlotActions) {
  const row = createUiSurface('article', 'arcade-studio-slot', 'dense')
  row.dataset.kind = kind
  const live = catalog.live.find(item => item.kind === kind)
  const upcoming = catalog.scheduled.filter(item => item.kind === kind).sort((a, b) => a.startsAt - b.startsAt)
  const heading = element('div', 'admin-section-heading')
  heading.append(element('h2', '', GAMES[kind].name), adminStatus(live ? 'Live' : 'Hidden', live ? 'healthy' : 'neutral'))
  const view = element('div', 'arcade-studio-preview')
  const buttons = element('div', 'admin-actions')
  const confirmation = element('div', 'admin-actions')
  let selected: ArcadeDraft | undefined
  let previewRevision = 0
  const schedule = createArcadeSchedule(upcoming, live, ask)
  const remove = createMenuAction('Unpublish', 'arcade-unpublish', () => ask({ action: 'unpublish' }, remove))
  const replace = createMenuAction(live ? 'Replace course' : 'Publish', 'arcade-publish', () => {
    if (selected) ask({ action: 'publish', draft: selected }, replace)
  }, 'primary')

  function clearConfirmation() {
    buttons.inert = false
    schedule.element.inert = false
    confirmation.replaceChildren()
  }

  function ask(proposal: Proposal, trigger: HTMLElement) {
    buttons.inert = true
    schedule.element.inert = true
    const cancel = createMenuAction('Cancel', 'arcade-cancel', () => { clearConfirmation(); trigger.focus() })
    const confirm = createMenuAction(actionLabels[proposal.action].confirm, 'arcade-confirm',
      () => actions.publish(publicationRequest(kind, live, catalog, proposal)), 'primary')
    const description = confirmationText(proposal, kind, live, upcoming[0]?.startsAt)
    confirmation.replaceChildren(element('p', 'arcade-studio-confirm', description), cancel, confirm)
    cancel.focus()
  }

  async function choose(item: ArcadeDraft | undefined) {
    const revision = ++previewRevision
    selected = item
    replace.disabled = true
    replace.hidden = !item
    clearConfirmation()
    schedule.select(undefined)
    if (item) actions.selections.set(kind, item.revision)
    else actions.selections.delete(kind)
    view.textContent = item ? 'Loading preview…' : ''
    if (!item) return
    try {
      const result = await actions.preview(item)
      if (revision !== previewRevision) return
      view.replaceChildren(result)
      replace.disabled = false
      schedule.select(item)
    } catch (error) {
      if (revision === previewRevision) view.textContent = error instanceof Error ? error.message : 'Course unavailable.'
    }
  }

  const { field, picker, options } = draftSelector(kind, catalog.drafts, draft => void choose(draft))
  const previous = options.find(item => item.revision === actions.selections.get(kind))
  if (previous) picker.value = previous.revision
  if (live) buttons.append(remove)
  buttons.append(replace)
  row.append(heading, element('p', live ? 'arcade-studio-current' : 'admin-muted', live?.name ?? 'No course published'))
  const next = upcoming[0]
  if (next) row.append(element('p', 'arcade-studio-next', `Next · ${next.name} · ${new Date(next.startsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`))
  row.append(field, view, schedule.element, buttons, confirmation)
  void choose(previous)
  return { element: row, clearConfirmation }
}

export function createArcadeStudio(request: Request) {
  const root = createUiSurface('section', 'arcade-studio', 'dense')
  const status = statusText('admin-muted')
  const slots = element('div', 'arcade-studio-slots')
  const geometry = new TrackGeometryService()
  const selections = new Map<ArcadeKind, string>()
  let panels: ReturnType<typeof slotPanel>[] = []
  let pending = false
  let version = 0
  const help = element('details', 'arcade-studio-help')
  help.append(element('summary', '', 'How to add or edit a course'),
    element('p', 'admin-muted', 'In the editor, choose New Track → Point to point, select a game and save. Reopen a live course under More filters → Published.'))
  root.append(status, slots, help)

  async function preview(item: ArcadeDraft) {
    const value = await request(undefined, `arcade?draft=${encodeURIComponent(item.revision)}`)
    return arcadePreview(item.name, decodeArcadeLevel(value, item), geometry)
  }

  function render(catalog: ArcadeStudio) {
    panels = ARCADE_KINDS.map(kind => slotPanel(kind, catalog, { selections, preview, publish: change => void sync(change) }))
    slots.replaceChildren(...panels.map(panel => panel.element))
  }

  async function sync(change?: ArcadeStudioChange) {
    if (pending) return
    pending = true
    const ticket = ++version
    for (const panel of panels) panel.clearConfirmation()
    slots.inert = true
    status.textContent = change ? 'Updating Arcade…' : 'Loading courses…'
    try {
      const catalog = decodeArcadeStudio(await request(change, 'arcade'))
      if (ticket !== version) return
      render(catalog)
      status.textContent = change ? `${GAMES[change.kind].name} ${actionLabels[change.action].completed}.` : ''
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
    suspend() { version++; pending = false; panels = []; slots.replaceChildren(); geometry.clear() },
  }
}
