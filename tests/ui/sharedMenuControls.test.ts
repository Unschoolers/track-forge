// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { holdUpdateUntilSaved } from '@/application/updates/updatePersistenceGate'
import { MasteryResultPresenter } from '@/ui/components/masteryStars'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { appendUpdateOptions } from '@/ui/modals/optionsUpdates'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { createTagPicker } from '@/ui/components/trackTags'
import { createTrackLibraryControls } from '@/ui/modals/trackLibraryFilters'
import { createMarketSearch } from '@/ui/modals/trackMarketFilters'
import { requireFixture } from '../fixtures/requireFixture'
import { createAppSnapshot } from '../fixtures/visualAppSnapshot'

afterEach(() => document.body.replaceChildren())

function press(input: HTMLInputElement, key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  input.dispatchEvent(event)
  return event
}

it('restores a Library query, resets paging on input and consumes Escape before the dialog', () => {
  const changed = vi.fn()
  const { toolbar, search, searchToggle, view } = createTrackLibraryControls(createAppSnapshot(null),
    { filter: 'all', scrollTop: 0, searchQuery: 'Forest', page: 3 }, { drift: true, environments: new Set() }, changed)
  document.body.append(searchToggle, toolbar)
  const parentKey = vi.fn()
  toolbar.addEventListener('keydown', parentKey)
  expect(search.hidden).toBe(false)
  expect(search.value).toBe('Forest')
  expect(searchToggle.getAttribute('aria-controls')).toBe(search.id)
  expect(view.page).toBe(3)
  search.value = 'Forest fun'
  search.dispatchEvent(new Event('input'))
  expect(view.page).toBe(0)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(press(search, 'Escape').defaultPrevented).toBe(true)
  expect(parentKey).not.toHaveBeenCalled()
  expect(search.value).toBe('')
  expect(search.hidden).toBe(true)
  expect(document.activeElement).toBe(searchToggle)
  expect(searchToggle.getAttribute('aria-expanded')).toBe('false')
  expect(changed).toHaveBeenCalledTimes(2)
  searchToggle.click()
  expect(document.activeElement).toBe(search)
  expect(searchToggle.getAttribute('aria-label')).toBe('Close search')
})

it('waits for Discover submission, respects busy state and clears the remote query on close', () => {
  const submit = vi.fn()
  let busy = true
  const { row, toggle, update } = createMarketSearch(submit, () => busy)
  document.body.append(toggle, row)
  const input = requireFixture(row.querySelector('input'))
  toggle.click()
  expect(row.hidden).toBe(true)
  busy = false
  toggle.click()
  expect(document.activeElement).toBe(input)
  input.value = ' #abc12 '
  input.dispatchEvent(new Event('input'))
  expect(submit).not.toHaveBeenCalled()
  expect(press(input, 'Enter').defaultPrevented).toBe(true)
  expect(submit.mock.calls).toEqual([['ABC12']])
  update(true)
  press(input, 'Escape')
  expect(row.hidden).toBe(false)
  expect(input.disabled).toBe(true)
  expect(requireFixture(row.querySelector('button')).disabled).toBe(true)
  update(false)
  expect(press(input, 'Escape').defaultPrevented).toBe(true)
  expect(row.hidden).toBe(true)
  expect(toggle.title).toBe('Search tracks')
  expect(document.activeElement).toBe(toggle)
  expect(submit.mock.calls).toEqual([['ABC12'], ['']])
})

it('keeps a full first-save tag selection editable while disabling only unselected tags', () => {
  const tags = createTagPicker(new Set(['technical', 'jumps', 'bridges', 'drifting']), 'first-save-tag', 'Tags')
  const active = requireFixture(tags.querySelector<HTMLButtonElement>('[data-action="first-save-tag-jumps"]'))
  const spare = requireFixture(tags.querySelector<HTMLButtonElement>('[data-action="first-save-tag-high-speed"]'))
  expect(tags.querySelector('[aria-live]')?.textContent).toBe('TAGS · 3/3 · OPTIONAL')
  expect(spare.disabled).toBe(true)
  expect(active.getAttribute('aria-pressed')).toBe('true')
  active.click()
  expect(active.classList.contains('active')).toBe(false)
  expect(spare.disabled).toBe(false)
  spare.click()
  expect(spare.classList.contains('active')).toBe(true)
  expect(spare.getAttribute('aria-pressed')).toBe('true')
  expect(active.disabled).toBe(true)
})

it('announces why Google Play must wait while a race result is saving', () => {
  const frame = createModalFrame('Update required', '', undefined)
  appendUpdateOptions(frame, { requiredUpdate: true, availableUpdate: { version: '2.1', store: 'play', url: '' } })
  const status = requireFixture(frame.body.querySelector('[role="status"]'))
  expect(status.textContent).toContain('Google Play')
  const release = holdUpdateUntilSaved()
  try {
    requireFixture(frame.body.querySelector<HTMLButtonElement>('[data-action="open-play-update"]')).click()
    expect(status.textContent).toContain('Saving your race result')
  } finally { release() }
})

it('announces a pending Cup session and blocks both restart and resume', () => {
  const modal = createPauseModal({ resume: vi.fn(), restart: vi.fn(), options: vi.fn(), abandon: vi.fn(),
    cupRestart: { remaining: 2, busy: true } })
  expect(modal.querySelector('[role="status"]')?.textContent).toContain('Requesting a new Cup session')
  for (const action of ['resume-race', 'restart-race']) {
    expect(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.disabled).toBe(true)
  }
})

it('announces an unavailable career receipt without a reward reveal', () => {
  const frame = createModalFrame('Results', '', undefined)
  const cue = vi.fn()
  new MasteryResultPresenter().append(frame.overlay, { kind: 'unavailable', message: 'No receipt' }, undefined, cue)
  expect(frame.body.querySelector('[role="status"]')?.textContent).toBe('No receipt')
  expect(frame.body.querySelector('.mastery-result')).toBeNull()
  expect(cue).not.toHaveBeenCalled()
})
