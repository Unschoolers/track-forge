// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { savedDrift } from '../fixtures/driftEditor'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createTrackShareModal } from '@/ui/modals/trackShareModal'

function setup(selectedId?: string, ownGhost = true) {
  const track = createStarterTrack(asTrackId('social'), 1)
  const ghost = { car: 'blue' as const, time: 36.115, laps: 1 as const, frames: [] }
  const list = vi.fn(async (_signal: AbortSignal) => [{ id: 'f', name: 'Fwenk', state: 'accepted' as const }])
  const close = vi.fn()
  const exportFile = vi.fn()
  const modal = createTrackShareModal({
    track: { ...track, creatorChallenge: ghost }, geometry: new TrackGeometryService().get(track),
    challenge: ownGhost ? ghost : undefined, close, nearby: undefined, exportFile,
    sender: { list, selectedId, send: vi.fn(), current: () => true },
  })
  const find = (action: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  return { modal, find, list, close, exportFile }
}

it('offers file and Nearby sharing with Drift rules and no ghost requirement', () => {
  const track = savedDrift()
  const nearby = vi.fn()
  const exportFile = vi.fn()
  const modal = createTrackShareModal({
    track, geometry: new TrackGeometryService().get(track), challenge: undefined,
    close: vi.fn(), nearby, exportFile, sender: { list: vi.fn(), send: vi.fn(), current: () => true },
  })
  expect(modal.element.textContent).toContain('Drift · 2 laps · 45 s')
  expect(modal.element.textContent).not.toContain('ghost')
  modal.element.querySelector<HTMLButtonElement>('[data-action="share-nearby"]')?.click()
  modal.element.querySelector<HTMLButtonElement>('[data-action="share-export"]')?.click()
  expect(nearby).toHaveBeenCalledOnce()
  expect(exportFile).toHaveBeenCalledOnce()
  modal.dispose()
})

it('loads friends only on demand and returns to the share methods before closing', () => {
  const { modal, find, list, close, exportFile } = setup()
  expect(list).not.toHaveBeenCalled()
  expect(modal.element.querySelector('.share-time')?.textContent).toBe('00:36.115')
  expect(modal.element.querySelector('.race-overview-marker.start')).not.toBeNull()
  expect(find('share-nearby')?.disabled).toBe(true)
  find('share-challenge')?.click()
  expect(list).toHaveBeenCalledOnce()
  expect(modal.element.querySelector('select')).not.toBeNull()
  find('close-dialog')?.click()
  expect(close).not.toHaveBeenCalled()
  find('share-export')?.click()
  expect(exportFile).toHaveBeenCalledOnce()
  modal.dispose()
})

it('opens a direct matchup for a selected friend and skips sharing methods', async () => {
  const { modal, find, close } = setup('f')
  await vi.waitFor(() => expect(modal.element.querySelector('.challenge-matchup')?.textContent).toContain('Fwenk'))
  expect(find('share-export')).toBeNull()
  expect(modal.element.querySelector<HTMLElement>('.challenge-picker')?.hidden).toBe(true)
  find('close-dialog')?.click()
  expect(close).toHaveBeenCalledOnce()
  modal.dispose()
})

it('allows exporting a creator ghost without letting it stand in for the player ghost', () => {
  const { modal, find, list } = setup(undefined, false)
  expect(find('share-challenge')?.disabled).toBe(true)
  expect(find('share-export')?.disabled).toBe(false)
  expect(list).not.toHaveBeenCalled()
  modal.dispose()
})

it('consumes Android Back only for a nested challenge and restores the share controls', () => {
  const { modal, find, list, close } = setup()
  document.body.append(modal.element)
  const outerBack = vi.fn()
  window.addEventListener('trackforge:android-back', outerBack)
  try {
    find('share-challenge')?.click()
    const event = new Event('trackforge:android-back', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(outerBack).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    expect(list.mock.calls[0]?.[0].aborted).toBe(true)
    expect(modal.element.querySelector('select')).toBeNull()
    expect(modal.element.querySelector('.modal-title')?.textContent).toBe('Share track')
    expect(document.activeElement).toBe(find('share-challenge'))

    const next = new Event('trackforge:android-back', { cancelable: true })
    window.dispatchEvent(next)
    expect(next.defaultPrevented).toBe(false)
    expect(outerBack).toHaveBeenCalledOnce()

    find('share-challenge')?.click()
    modal.dispose()
    const disposed = new Event('trackforge:android-back', { cancelable: true })
    window.dispatchEvent(disposed)
    expect(disposed.defaultPrevented).toBe(false)
    expect(outerBack).toHaveBeenCalledTimes(2)
  } finally {
    window.removeEventListener('trackforge:android-back', outerBack)
    modal.dispose()
    modal.element.remove()
  }
})

it('leaves Android Back to application navigation for a direct challenge', () => {
  const { modal, close } = setup('f')
  try {
    const event = new Event('trackforge:android-back', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(close).not.toHaveBeenCalled()
    expect(modal.element.querySelector('.modal-title')?.textContent).toBe('Challenge')
  } finally { modal.dispose() }
})
