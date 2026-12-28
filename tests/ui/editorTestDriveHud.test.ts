// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { createRaceHudHeader } from '@/ui/screens/raceHudHeader'
import { createPauseModal } from '@/ui/modals/pauseModal'

const snapshot: RaceSessionSnapshot = {
  track: null, state: null, standings: [], result: null,
  setup: { car: 'blue', difficulty: 'normal', laps: 1, mode: 'time-trial', editorTestDrive: true },
  telemetry: { phase: 'running', elapsed: 4.25, countdown: 0, position: 1, vehicleCount: 1, lap: 0,
    totalLaps: 1, routeKind: 'point-to-point', routeProgress: .25 },
}

it('offers one touch back to the editor without sacrificing pause, time or route progress', () => {
  const pause = vi.fn()
  const edit = vi.fn()
  const hud = createRaceHudHeader({ snapshot: () => snapshot }, pause, edit)
  hud.renderRaceTiming(snapshot)
  hud.renderRacePosition(snapshot)
  expect(hud.element.textContent).toContain('TEST DRIVE')
  expect(hud.element.textContent).toContain('25%')
  expect(hud.element.textContent).toContain('00:04.250')
  const control = hud.element.querySelector<HTMLButtonElement>('[data-action="test-drive-edit"]')
  expect(control?.getAttribute('aria-label')).toBe('Back to editor')
  const press = new Event('pointerdown')
  Object.defineProperty(press, 'pointerType', { value: 'touch' })
  control?.dispatchEvent(press)
  expect(edit).not.toHaveBeenCalled()
  control?.click()
  expect(edit).toHaveBeenCalledOnce()
  expect(pause).not.toHaveBeenCalled()
  hud.element.querySelector<HTMLButtonElement>('[data-action="pause"]')?.click()
  expect(pause).toHaveBeenCalledOnce()
})

it('exposes only resume, restart and return to draft while paused', () => {
  const abandon = vi.fn()
  const pause = createPauseModal({ resume: vi.fn(), restart: vi.fn(), abandon,
    garage: vi.fn(), options: vi.fn(), editorTestDrive: true })
  expect([...pause.querySelectorAll('.menu-buttons button')].map(control => control.textContent))
    .toEqual(['RESUME', 'RESTART TEST DRIVE', 'BACK TO EDITOR'])
  pause.querySelector<HTMLButtonElement>('[data-action="abandon-race"]')?.click()
  expect(abandon).toHaveBeenCalledOnce()
})
