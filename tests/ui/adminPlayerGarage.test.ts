// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { playerGarage } from '@/ui/admin/playerGarage'

describe('admin player garage', () => {
  it('renders named inventory counts and keeps legacy inventory-only players image-free', () => {
    const view = playerGarage({ inventory: { balance: 12, items: [{ color: 'blue', label: 'Blue', quantity: 12 }] }, ownedOutfits: ['car'] })
    expect(view.textContent).toContain('Total · 12 cans')
    expect(view.textContent).toContain('Blue · 12')
    expect(view.querySelector('img')).toBeNull()
  })

  it('shows only progressed cars with owned and equipped finishes and their shared vehicle artwork', () => {
    const view = playerGarage({
      inventory: { balance: 4, items: [{ color: 'cyan', label: 'Lime', quantity: 4 }] },
      paintGarage: {
        blue: { owned: ['cyan', 'violet'], equipped: 'cyan' },
        red: { owned: [], equipped: 'factory' },
      },
    })
    expect(view.querySelectorAll('[data-car]')).toHaveLength(2)
    expect(view.querySelector('img')?.getAttribute('src')).toBe(vehicleBitmapUrl('blue'))
    expect(view.textContent).toContain('Equipped · Lime')
    expect(view.textContent).toContain('Violet · Owned')
    expect(view.textContent).toContain('Lime · Owned · 4 cans')
    expect(view.textContent).toContain('Equipped · Factory finish')
  })

  it('shows the owned Vintage skin as distinct from a paint finish', () => {
    const view = playerGarage({ vintageSkin: 'equipped' })
    expect(view.textContent).toContain('Vintage 1920')
    expect(view.textContent).toContain('Equipped')
    expect(view.querySelector('[data-skin-id="yellow:vintage"] img')?.getAttribute('src')).toBe(vehicleBitmapUrl('yellow', true))
  })
})
