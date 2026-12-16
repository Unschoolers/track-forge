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
  const certify = button('Certify first round', 'certify-cup-round', () => start(input.value.trim(), true), 'tf-menu-action tf-menu-action--primary')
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

export function createCupPracticeResults(state: AppSnapshot, result: RaceResult, actions: { retry: () => void; next: () => void; exit: () => void }): HTMLElement {
  const practice = state.cupPractice
  if (!practice) throw new Error('Missing practice presentation.')
  const frame = createModalFrame(practice.title, practice.certifying ? 'PRIVATE CERTIFICATION · Round 1' : `PRIVATE PRACTICE · Round ${practice.round} of ${practice.totalRounds ?? 3}`, undefined, 'results-modal')
  frame.body.append(element('p', 'cup-format-note', result.trackName),
    element('h3', '', practice.verifiedTimeMicros !== undefined ? formatRaceTime(practice.verifiedTimeMicros / 1_000_000) : result.playerTime === null ? 'Round not completed' : formatRaceTime(result.playerTime)),
    element('p', 'cup-format-note', 'No ranked result, XP, record or reward saved.'))
  const status = element('p', '', state.notice ?? (practice.status === 'complete' ? 'Practice receipt saved.' :
    practice.status === 'saving' ? (practice.certifying ? 'Verifying race…' : 'Saving practice receipt…') : ''))
  status.setAttribute('role', 'status')
  frame.body.append(status)
  frame.footer.append(button(practice.status === 'complete' ? 'Done' : 'Exit practice', 'exit-cup-practice', actions.exit, 'tf-menu-action'))
  if (practice.status === 'retry' || (!practice.certifying && practice.status === 'ready'))
    frame.footer.append(button('Retry round', 'retry-cup-practice', actions.retry, 'tf-menu-action'))
  if (practice.status === 'ready') frame.footer.append(button(practice.certifying ? 'Verify / retry proof' : practice.round === (practice.totalRounds ?? 3) ? 'Save practice receipt' : 'Next round',
    'next-cup-practice', actions.next, 'tf-menu-action tf-menu-action--primary'))
  return frame.overlay
}
