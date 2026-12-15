// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createTrackShareModal } from '@/ui/modals/trackShareModal'

function setup(selectedId?: string, ownGhost = true) {
  const track = createStarterTrack(asTrackId('social'), 1)
  const ghost = { car: 'blue' as const, time: 36.115, laps: 1 as const, frames: [] }
  const list = vi.fn(async () => [{ id: 'f', name: 'Fwenk', state: 'accepted' as const }])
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
