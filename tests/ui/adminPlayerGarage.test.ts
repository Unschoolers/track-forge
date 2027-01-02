// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as paintArt from '@/presentation/vehiclePaintArt'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { playerGarage } from '@/ui/admin/playerGarage'

afterEach(() => vi.restoreAllMocks())

describe('admin player garage', () => {
  it('renders named inventory counts and keeps legacy inventory-only players image-free', () => {
    const view = playerGarage({ inventory: { balance: 12, items: [{ color: 'blue', label: 'Blue', quantity: 12 }] }, ownedOutfits: ['car'] })
    expect(view.textContent).toContain('Total · 12 cans')
    expect(view.textContent).toContain('Blue · 12')
    expect(view.querySelector('img')).toBeNull()
  })

  it('shows only progressed cars with owned and equipped paints, default matte, and their shared artwork', () => {
    const view = playerGarage({
      inventory: { balance: 4, items: [{ color: 'cyan', label: 'Lime', quantity: 4 }] },
      paintGarage: {
        blue: { owned: ['cyan', 'violet'], equipped: 'cyan' },
        red: { owned: [], equipped: 'factory' },
      },
    })
    expect(view.querySelectorAll('[data-car]')).toHaveLength(2)
    expect(view.querySelector('img')?.getAttribute('src')).toBe(vehicleBitmapUrl('blue'))
    expect(view.textContent).toContain('Equipped paint · Lime')
    expect(view.textContent).toContain('Violet · Owned')
    expect(view.textContent).toContain('Lime · Owned · 4 cans')
    expect(view.textContent).toContain('Equipped paint · Factory paint')
    expect(view.textContent).toContain('Equipped finish · Matte')
    expect(view.textContent).toContain('No owned paints')
  })

  it('renders Super Rare paint matte and an owned factory finish on its own car', () => {
    const paint = vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockImplementation(() => document.createElement('canvas'))
    const view = playerGarage({
      paintGarage: { yellow: { owned: ['blue'], equipped: 'blue' } },
      shop: { coins: 0, owned: [{ car: 'blue', item: 'metallic' }], equipped: { blue: { finish: 'metallic' } } },
    })
    const pickup = view.querySelector<HTMLImageElement>('[data-car="yellow"] img')
    const racer = view.querySelector<HTMLImageElement>('[data-car="blue"] img')
    expect(pickup).not.toBeNull()
    expect(racer).not.toBeNull()
    pickup?.dispatchEvent(new Event('load'))
    racer?.dispatchEvent(new Event('load'))
    expect(paint).toHaveBeenCalledWith(pickup, { car: 'yellow', paint: 'blue', finish: 'matte' })
    expect(paint).toHaveBeenCalledWith(racer, { car: 'blue', paint: 'factory', finish: 'metallic' })
    const pickupCard = view.querySelector('[data-car="yellow"]')
    const racerCard = view.querySelector('[data-car="blue"]')
    expect(pickupCard?.textContent).toContain('Equipped paint · Blue')
    expect(pickupCard?.textContent).toContain('Equipped finish · Matte')
    expect(racerCard?.textContent).toContain('Equipped paint · Factory paint')
    expect(racerCard?.textContent).toContain('Equipped finish · Metallic')
    expect(racerCard?.textContent).toContain('No owned paints')
  })

  it('shows the owned Vintage skin as distinct from a paint finish', () => {
    const view = playerGarage({ vintageSkin: 'equipped' })
    expect(view.textContent).toContain('Vintage 1920')
    expect(view.textContent).toContain('Equipped')
    expect(view.querySelector('[data-skin-id="yellow:vintage"] img')?.getAttribute('src')).toBe(vehicleBitmapUrl('yellow', true))
  })
})

it('displays a verified Race allocation and explains the missing Drift allocation', async () => {
  const view = playerGarage({}, async () => ({ rows: [{ car: 'blue', at: 1000, source: 'cup',
    tuning: { revision: 'garage-v5', allocation: { speed: 8, acceleration: 4, handling: 4, braking: 4, offroad: 5 } } }] }))
  document.body.append(view)
  const builds = view.querySelector('details')
  if (!builds) throw new Error('Missing recorded builds')
  builds.open = true
  await vi.waitFor(() => expect(view.textContent).toContain('Top speed: 8 of 10 points'))
  expect(view.textContent).toContain('Official Cup')
  expect(view.textContent).toContain('Verified Solo Drift receipts do not include the saved allocation.')
  view.remove()
})
