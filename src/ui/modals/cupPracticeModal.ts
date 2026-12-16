import type { AppSnapshot } from '@/application/appState'
import type { RaceResult } from '@/application/race/raceSession'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createModalFrame } from './modalFrame'

export function createCupPracticeEntry(state: AppSnapshot, start: (id: string, certify?: true) => void): HTMLElement {
  const panel = createUiSurface('section', 'cup-progress-card', 'dense')
  const label = element('label', '', 'Private draft ID')
  const input = element('input', 'admin-announcement-input')
  input.maxLength = 64
  input.autocomplete = 'off'
  input.spellcheck = false
  input.placeholder = 'Paste draft ID from Cup Studio'
  label.append(input)
  const launch = button('Start private practice', 'start-cup-practice', () => start(input.value.trim()), 'tf-menu-action')
  const certify = button('Certify Cup', 'certify-cup-round', () => start(input.value.trim(), true), 'tf-menu-action tf-menu-action--primary')
  launch.disabled = certify.disabled = true
  input.disabled = state.cupPractice?.status === 'loading'
  input.addEventListener('input', () => { launch.disabled = certify.disabled = !/^[a-f0-9]{64}$/.test(input.value.trim()) })
  panel.append(element('h3', '', 'Admin · Cup practice'),
    element('p', 'cup-format-note', 'Test all frozen rounds. No records, XP or rewards.'),
    label, certify, launch)
  if (input.disabled) panel.append(element('p', 'cup-format-note', 'Loading private courses…'))
  if (state.notice) panel.append(element('p', 'cup-format-note', state.notice))
  return panel
}

type PracticePresentation = NonNullable<AppSnapshot['cupPractice']>
function practiceTime(practice: PracticePresentation, result: RaceResult): string {
  if (practice.verifiedTimeMicros !== undefined) return formatRaceTime(practice.verifiedTimeMicros / 1_000_000)
  return result.playerTime === null ? 'Round not completed' : formatRaceTime(result.playerTime)
}

function practiceStatus(practice: PracticePresentation, notice: AppSnapshot['notice']): string {
  if (notice !== null && notice !== undefined) return notice
  if (practice.status === 'complete') return practice.certifying ? 'Server verified.' : 'Practice receipt saved.'
  if (practice.status === 'saving') return practice.certifying ? 'Verifying race…' : 'Saving practice receipt…'
  return ''
}

function practiceNextLabel(practice: PracticePresentation): string {
  if (practice.certifying) return 'Verify / retry proof'
  return practice.round === (practice.totalRounds ?? 3) ? 'Save practice receipt' : 'Next round'
}

export function createCupPracticeResults(state: AppSnapshot, result: RaceResult, actions: { retry: () => void; next: () => void; exit: () => void }): HTMLElement {
  const practice = state.cupPractice
  if (!practice) throw new Error('Missing practice presentation.')
  const frame = createModalFrame(practice.title, practice.certifying ? `PRIVATE CERTIFICATION · Round ${practice.round} of ${practice.totalRounds ?? 3}` : `PRIVATE PRACTICE · Round ${practice.round} of ${practice.totalRounds ?? 3}`, undefined, 'results-modal')
  frame.body.append(element('p', 'cup-format-note', result.trackName),
    element('h3', '', practiceTime(practice, result)),
    element('p', 'cup-format-note', 'No ranked result, XP, record or reward saved.'))
  const status = element('p', '', practiceStatus(practice, state.notice))
  status.setAttribute('role', 'status')
  frame.body.append(status)
  const nextCertifiedRound = practice.certifying && practice.status === 'complete' && practice.round < (practice.totalRounds ?? 1)
  const done = practice.status === 'complete' && !nextCertifiedRound
  const finish = done && practice.certifying ? actions.next : actions.exit
  frame.footer.append(button(done ? 'Done' : 'Exit practice', 'exit-cup-practice', finish, 'tf-menu-action'))
  if (practice.status === 'retry' || (!practice.certifying && practice.status === 'ready'))
    frame.footer.append(button('Retry round', 'retry-cup-practice', actions.retry, 'tf-menu-action'))
  if (practice.status === 'ready') frame.footer.append(button(practiceNextLabel(practice),
    'next-cup-practice', actions.next, 'tf-menu-action tf-menu-action--primary'))
  if (nextCertifiedRound) frame.footer.append(button('Next round', 'next-cup-practice', actions.next, 'tf-menu-action tf-menu-action--primary'))
  return frame.overlay
}
