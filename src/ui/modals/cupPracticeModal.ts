import { decodeCupPracticeDrafts, type CupPracticeDraft } from '@/application/race/cupPracticeTransport'
import { createRaceIcon } from '@/ui/components/raceIcon'
import type { AppSnapshot } from '@/application/appState'
import type { RaceResult } from '@/application/race/raceSession'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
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

type PracticePresentation = NonNullable<AppSnapshot['cupPractice']>
function practiceTime(practice: PracticePresentation, result: RaceResult): string {
  if (practice.verifiedTimeMicros !== undefined) return formatRaceTime(practice.verifiedTimeMicros / 1_000_000)
  if (result.playerTime === null) return 'Round not completed'
  const time = formatRaceTime(result.playerTime)
  return practice.certifying ? `Provisional · ${time}` : time
}

function practiceStatus(practice: PracticePresentation, notice: AppSnapshot['notice']): string {
  if (notice !== null && notice !== undefined) return notice
  if (practice.status === 'complete') return practice.certifying ? 'Server verified.' : 'Practice receipt saved.'
  if (practice.status === 'saving') return practice.certifying ? 'Verifying race…' : 'Saving practice receipt…'
  return ''
}

function practiceNextLabel(practice: PracticePresentation): string {
  if (practice.certifying) return practice.competitive ? 'Verify / retry proof' : practice.proofState ? 'Retry verification' : 'Verify round'
  return practice.round === (practice.totalRounds ?? 3) ? 'Save practice receipt' : 'Next round'
}

function practiceSubtitle(practice: PracticePresentation): string {
  const label = practice.competitive ? 'VERIFIED CUP' : practice.certifying ? 'PRIVATE CERTIFICATION' : 'PRIVATE PRACTICE'
  return `${label} · Round ${practice.round} of ${practice.totalRounds ?? 3}`
}

function appendProofNotice(body: HTMLElement, practice: PracticePresentation): void {
  if (practice.certifying && !practice.competitive && practice.proofState === 'unconfirmed')
    body.append(element('p', 'cup-format-note', 'Proof acceptance not confirmed. Keep this screen open and retry before exiting.'))
}

function practiceExitLabel(practice: PracticePresentation, done: boolean): string {
  if (done) return 'Done'
  if (practice.competitive) return 'Back to Cup'
  return practice.proofState === 'accepted' && practice.status === 'ready' ? 'Save and exit' : 'Exit practice'
}

function appendRunRetries(body: HTMLElement, left: number): void {
  body.append(element('p', 'cup-format-note', `${left} ${left === 1 ? 'retry' : 'retries'} left this run`))
}

export function createCupPracticeResults(state: AppSnapshot, result: RaceResult, actions: { retry: () => void; next: () => void; exit: () => void }): HTMLElement {
  const practice = state.cupPractice
  if (!practice) throw new Error('Missing practice presentation.')
  const frame = createModalFrame(practice.title, practiceSubtitle(practice), undefined, 'results-modal')
  frame.body.append(element('p', 'cup-format-note', result.trackName),
    element('h3', '', practiceTime(practice, result)),
    element('p', 'cup-format-note', practice.competitive ? 'Only server-verified results count toward your Cup best and rewards.' : 'No ranked result, XP, record or reward saved.'))
  const nextCertifiedRound = practice.certifying && practice.status === 'complete' && practice.round < (practice.totalRounds ?? 1)
  const done = practice.status === 'complete' && !nextCertifiedRound
  if (practice.competitive && !done) appendRunRetries(frame.body, practice.remainingRestarts ?? 0)
  appendProofNotice(frame.body, practice)
  const status = element('p', '', practiceStatus(practice, state.notice))
  status.setAttribute('role', 'status')
  frame.body.append(status)
  const finish = done && practice.certifying ? actions.next : actions.exit
  frame.footer.append(button(practiceExitLabel(practice, done), 'exit-cup-practice', finish, 'tf-menu-action'))
  if (practice.status === 'retry' || (!practice.certifying && practice.status === 'ready')) {
    const retry = button('Retry round', 'retry-cup-practice', actions.retry, 'tf-menu-action')
    retry.disabled = Boolean(practice.competitive && !practice.remainingRestarts)
    frame.footer.append(retry)
  }
  if (practice.status === 'ready') frame.footer.append(button(practiceNextLabel(practice),
    'next-cup-practice', actions.next, 'tf-menu-action tf-menu-action--primary'))
  if (nextCertifiedRound) frame.footer.append(button('Next round', 'next-cup-practice', actions.next, 'tf-menu-action tf-menu-action--primary'))
  return frame.overlay
}
