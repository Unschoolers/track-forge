import { decodeCupPracticeDrafts, type CupPracticeDraft } from '@/application/race/cupPracticeTransport'
import { createRaceIcon } from '@/ui/components/raceIcon'
import type { AppSnapshot } from '@/application/appState'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createCupFinishFrame, createCupFinishHero } from './cupFinishFrame'
import { createOfficialCupResults, cupTimeSeconds, type CupResultActions, type TrackFinish } from './officialCupResults'
import { createModalFrame } from './modalFrame'

export function createCupPracticeEntry(open: () => void): HTMLElement {
  return button('Cup testing · Administrator', 'cup-select-practice', open, 'tf-menu-action')
}

interface PickerActions {
  readonly close: () => void
  readonly list: (signal: AbortSignal) => Promise<unknown>
  readonly start: (id: string, certify?: true) => void
  readonly current: () => boolean
}

function draftControl(draft: CupPracticeDraft, select: (id: string) => void): HTMLButtonElement {
  const control = button('', `cup-practice-draft-${draft.id}`, () => select(draft.id), 'cup-destination')
  const art = element('span', 'cup-destination-art')
  art.append(createRaceIcon('classic', 'cup-icon'))
  const copy = element('span', 'cup-destination-copy')
  copy.append(element('strong', '', draft.title), element('small', '', `${draft.date} UTC · ${draft.car} · ${draft.rounds} rounds`))
  const marker = element('span', 'cup-chevron')
  marker.setAttribute('aria-hidden', 'true')
  control.append(art, copy, marker)
  control.setAttribute('aria-pressed', 'false')
  return control
}

export function createCupPracticePicker(state: AppSnapshot, actions: PickerActions) {
  const frame = createModalFrame('Cup testing', 'Private test environment', actions.close, 'cup-modal')
  frame.overlay.dataset.cupView = 'practice'
  frame.footer.classList.add('cup-practice-actions')
  const abort = new AbortController()
  const list = createUiSurface('div', 'cup-destination-list')
  const status = element('p', 'cup-format-note')
  status.setAttribute('role', 'status')
  let selected: string | undefined
  const launch = button('Start private practice', 'start-cup-practice', () => start(), 'tf-menu-action')
  const certify = button('Certify Cup', 'certify-cup-round', () => start(true), 'tf-menu-action tf-menu-action--primary')
  const retry = button('Retry', 'retry-cup-drafts', () => { void load() }, 'tf-menu-action')
  const active = () => !abort.signal.aborted && actions.current()
  function start(certification?: true) {
    if (!selected || !active() || launch.disabled) return
    launch.disabled = certify.disabled = true
    actions.start(selected, certification)
  }
  function select(id: string) {
    if (!active()) return
    selected = id
    for (const control of list.querySelectorAll<HTMLButtonElement>('button')) {
      const pressed = control.dataset.action === `cup-practice-draft-${id}`
      control.setAttribute('aria-pressed', String(pressed))
      const marker = control.querySelector('.cup-chevron')
      if (marker) marker.textContent = pressed ? '✓' : ''
    }
    launch.disabled = certify.disabled = false
  }
  async function load() {
    retry.hidden = true
    launch.disabled = certify.disabled = true
    selected = undefined
    list.replaceChildren()
    status.textContent = 'Loading private cups…'
    try {
      const drafts = decodeCupPracticeDrafts(await actions.list(abort.signal))
      if (!active()) return
      list.append(...drafts.map(draft => draftControl(draft, select)))
      status.textContent = drafts.length ? 'Select a private cup' : 'No private drafts. Create one in Cup Studio.'
    } catch (error) {
      if (!active()) return
      status.textContent = error instanceof Error ? error.message : 'Private cups unavailable.'
      retry.hidden = false
    }
  }
  frame.body.append(element('p', 'cup-format-note', 'No records, XP or rewards.'), status, list, retry)
  frame.footer.append(launch, certify)
  if (state.notice) frame.body.append(element('p', 'cup-format-note', state.notice))
  launch.disabled = certify.disabled = true
  retry.hidden = true
  if (state.cupPractice?.status === 'loading') status.textContent = 'Loading private courses…'
  else void load()
  return { element: frame.overlay, cleanup: () => abort.abort() }
}

const defaultPracticeRounds = 3
const action = 'tf-menu-action'
const primaryAction = `${action} tf-menu-action--primary`
type PracticePresentation = NonNullable<AppSnapshot['cupPractice']>
function practiceOutcome(practice: PracticePresentation, time: string | null): string {
  if (practice.status === 'loading') return 'Restarting round…'
  if (practice.status === 'saving') return practice.certifying ? 'Verifying race…' : 'Saving practice receipt…'
  return time === null ? 'Round not completed' : 'Round complete'
}

function practiceStatus(practice: PracticePresentation, notice: AppSnapshot['notice']): string {
  if (notice !== null && notice !== undefined) return notice
  if (practice.status === 'complete') return practice.certifying ? 'Server verified.' : 'Practice receipt saved.'
  return ''
}

function practiceNextLabel(practice: PracticePresentation): string {
  if (practice.certifying) return practice.proofState ? 'Retry verification' : 'Verify round'
  return practice.round === (practice.totalRounds ?? defaultPracticeRounds) ? 'Save practice receipt' : 'Next round'
}

function practiceSubtitle(practice: PracticePresentation): string {
  const label = practice.certifying ? 'Private certification' : 'Private practice'
  return `${label} · Round ${practice.round} of ${practice.totalRounds ?? defaultPracticeRounds}`
}

function appendProofNotice(body: HTMLElement, practice: PracticePresentation): void {
  if (practice.certifying && practice.proofState === 'unconfirmed')
    body.append(element('p', '', 'Proof acceptance not confirmed. Keep this screen open and retry.'))
}

export function createCupPracticeResults(state: Pick<AppSnapshot, 'cupPractice' | 'notice'>, result: TrackFinish, actions: CupResultActions): HTMLElement {
  const practice = state.cupPractice
  if (!practice) throw new Error('Missing practice presentation.')
  if (practice.competitive) return createOfficialCupResults(practice, result, actions)
  const frame = createCupFinishFrame(result.trackName, `${practice.title} · ${practiceSubtitle(practice)}`)
  const seconds = cupTimeSeconds(practice, result)
  const time = seconds === null ? null : formatRaceTime(seconds)
  const provisional = time && practice.certifying && practice.verifiedTimeMicros === undefined
  const details = element('div', 'cup-finish-details')
  details.setAttribute('role', 'status')
  appendProofNotice(details, practice)
  const status = practiceStatus(practice, state.notice)
  if (status) details.append(element('p', '', status))
  details.append(element('p', '', 'Unranked. No records, XP or rewards.'))
  frame.body.append(createCupFinishHero(practiceOutcome(practice, time), time, provisional ? 'Provisional' : undefined), details)
  appendPracticeActions(frame.footer, practice, actions)
  return frame.overlay
}

function appendPracticeActions(footer: HTMLElement, practice: PracticePresentation, actions: CupResultActions): void {
  if (practice.status === 'complete') {
    appendCompletedPracticeActions(footer, practice, actions)
    return
  }
  const exit = practice.proofState === 'accepted' && practice.status === 'ready' ? 'Save and exit' : 'Exit practice'
  footer.append(button(exit, 'exit-cup-practice', actions.exit, action))
  if (practice.status === 'retry') footer.append(button('Retry round', 'retry-cup-practice', actions.retry, primaryAction))
  if (practice.status !== 'ready') return
  if (!practice.certifying) footer.append(button('Retry round', 'retry-cup-practice', actions.retry, action))
  footer.append(button(practiceNextLabel(practice), 'next-cup-practice', actions.next, primaryAction))
}

function appendCompletedPracticeActions(footer: HTMLElement, practice: PracticePresentation, actions: CupResultActions): void {
  const nextCertifiedRound = practice.certifying && practice.round < (practice.totalRounds ?? 1)
  if (nextCertifiedRound) {
    footer.append(button('Exit practice', 'exit-cup-practice', actions.exit, action),
      button('Next round', 'next-cup-practice', actions.next, primaryAction))
    return
  }
  footer.append(button('Done', 'exit-cup-practice', practice.certifying ? actions.next : actions.exit, primaryAction))
}
