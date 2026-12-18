// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createStudioVehiclePreview } from '@/ui/admin/contentStudio/vehiclePreview'

vi.mock('@/presentation/vehicleBitmapArt', () => ({
  loadVehicleBitmapArt: () => new Promise(() => {}),
  SEASONAL_VEHICLE_ART: {}, vehicleBitmapBounds: () => ({ x: -20, y: -10, width: 40, height: 20 }),
}))

describe('studio vehicle preview', () => {
  it('starts paused and offers labelled preview controls', () => {
    const view = createStudioVehiclePreview({ id: 'blue:test', kind: 'vehicle-skin', label: 'Test', rarity: 'Common', car: 'blue', artwork: { type: 'bundled' } })
    document.body.append(view)
    expect(view.querySelector('[data-action=studio-track-day]')?.textContent).toBe('Day')
    expect(view.querySelector('[data-action=studio-track-night]')?.textContent).toBe('Night')
    expect(view.querySelector('[data-action=studio-track-day]')?.getAttribute('aria-label')).toBe('On track · Day')
    expect(view.querySelector('[data-action=studio-track-night]')?.getAttribute('aria-label')).toBe('On track · Night')
    expect(view.textContent).toContain('Garage')
    expect(view.querySelector('input[type=range]')).not.toBeNull()
    const garage = view.querySelector<HTMLButtonElement>('[data-action="studio-garage"]')
    const night = view.querySelector<HTMLButtonElement>('[data-action="studio-track-night"]')
    const brake = view.querySelector<HTMLButtonElement>('[data-action="studio-brake"]')
    expect(garage?.getAttribute('aria-pressed')).toBe('true')
    night?.click()
    expect(night?.getAttribute('aria-pressed')).toBe('true')
    expect(garage?.getAttribute('aria-pressed')).toBe('false')
    brake?.click()
    expect(brake?.getAttribute('aria-pressed')).toBe('true')
    view.remove()
  })
})
