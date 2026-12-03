// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { NearbyRace, type NearbyTransport } from '@/application/multiplayer/nearbyRace'
import { createNearbyRaceModal } from '@/ui/modals/nearbyRaceModal'

it('offers a diagnostic download after Nearby hosting fails and allows retrying a failed save', async () => {
  const transport: NearbyTransport = {
    subscribe: () => () => undefined,
    host: async () => { throw new Error('Could not host a nearby room.') },
    scan: vi.fn(),
    connect: vi.fn(),
    respond: vi.fn(),
    lock: vi.fn(),
    send: vi.fn(),
    stop: vi.fn(),
  }
  const nearby = new NearbyRace(transport, () => true)
  const track = { name: 'Diagnostic circuit' } as Parameters<NearbyRace['host']>[0]['track']
  nearby.host({ track, laps: 1, lighting: 'day', car: 'blue' })
  await vi.waitFor(() => expect(nearby.snapshot().error).toBe('Could not host a nearby room.'))
  // Even a malformed test/legacy circuit must not make the failure report crash.
  expect((await nearby.diagnostics()).race).toMatchObject({ track: { pointCount: null, trackShapeValid: false } })

  const download = vi.fn<() => Promise<boolean>>()
    .mockRejectedValueOnce(new Error('Storage unavailable'))
    .mockResolvedValueOnce(true)
  const view = createNearbyRaceModal(nearby, {
    close: vi.fn(), chooseTrack: vi.fn(), configureCup: vi.fn(), scan: vi.fn(), scanTracks: vi.fn(), saveTrack: vi.fn(), declineTrack: vi.fn(), connectByIp: vi.fn(),
    downloadDiagnostics: download,
  })
  const button = view.querySelector<HTMLButtonElement>('[data-action="nearby-download-diagnostics"]')
  expect(button?.textContent).toBe('DOWNLOAD DIAGNOSTICS')
  button?.click()
  expect(button?.disabled).toBe(true)
  await vi.waitFor(() => expect(view.textContent).toContain('Could not save the diagnostic report'))
  expect(button?.disabled).toBe(false)
  button?.click()
  await vi.waitFor(() => expect(view.textContent).toContain('Diagnostic report saved.'))
  expect(download).toHaveBeenCalledTimes(2)
  nearby.destroy()
})

it('keeps the entry menu free of diagnostics, car and topper details', () => {
  const transport: NearbyTransport = {
    subscribe: () => () => undefined,
    host: vi.fn(), scan: vi.fn(), connect: vi.fn(), respond: vi.fn(),
    lock: vi.fn(), send: vi.fn(), stop: vi.fn(),
  }
  const nearby = new NearbyRace(transport, () => true)
  const actions = {
    close: vi.fn(), chooseTrack: vi.fn(), configureCup: vi.fn(), scan: vi.fn(), scanTracks: vi.fn(), saveTrack: vi.fn(), declineTrack: vi.fn(), connectByIp: vi.fn(),
    downloadDiagnostics: vi.fn(async () => true),
  }
  const modal = createNearbyRaceModal(nearby, actions)
  for (const action of ['nearby-choose-track', 'nearby-host-cup', 'nearby-scan', 'nearby-receive-track', 'nearby-back']) {
    expect(modal.querySelector(`button.button[data-action="${action}"]`)).not.toBeNull()
  }
  expect(modal.querySelector('[data-action="nearby-download-diagnostics"]')).toBeNull()
  expect(modal.textContent).not.toContain('Diagnostics')
  expect(modal.textContent).not.toContain('Your topper')
  expect(modal.textContent).not.toContain('Options → Profile')
  expect(modal.querySelector('.car-picker')).toBeNull()
  expect(modal.querySelector('.car-stats')).toBeNull()
  expect(modal.querySelector('[data-action="nearby-customize-topper"]')).toBeNull()
  expect(modal.querySelector('[data-action^="nearby-topper-icon-"]')).toBeNull()
  expect(modal.querySelector('[data-action^="nearby-topper-color-"]')).toBeNull()
  nearby.destroy()
})

