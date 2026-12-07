// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createAvatarStickerEditor } from '@/ui/components/avatarStickerEditor'
import { createAvatarSticker } from '@/ui/components/avatarSticker'
import { DEFAULT_AVATAR_PLACEMENT } from '@/application/avatarPlacement'

function requireElement<T extends Element>(root: HTMLElement, selector: string): T {
  const node = root.querySelector<T>(selector)
  if (!node) throw new Error(`Missing editor element: ${selector}`)
  return node
}

function pointer(target: Element, type: string, pointerId: number, x: number, y: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  target.dispatchEvent(event)
}

describe('avatar sticker editor', () => {
  it('drags and pinches with one commit per gesture, and rolls back cancelled movement', () => {
    const save = vi.fn()
    const editor = createAvatarStickerEditor('racer.webp', undefined, save)
    const stage = requireElement<HTMLElement>(editor, '.avatar-sticker-stage')
    const image = requireElement<HTMLImageElement>(editor, 'img')
    Object.defineProperty(stage, 'setPointerCapture', { value: vi.fn() })
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 400))
    Object.defineProperty(image, 'offsetWidth', { get: () => 160 * Number(image.style.getPropertyValue('--avatar-scale')) })
    Object.defineProperty(image, 'offsetHeight', { get: () => 260 * Number(image.style.getPropertyValue('--avatar-scale')) })
    pointer(image, 'pointerdown', 1, 120, 200)
    pointer(stage, 'pointermove', 1, 90, 170)
    expect(save).not.toHaveBeenCalled()
    expect(parseFloat(image.style.getPropertyValue('--avatar-x'))).toBeLessThan(95)
    pointer(stage, 'pointerup', 1, 90, 170)
    expect(save).toHaveBeenCalledOnce()

    pointer(image, 'pointerdown', 2, 50, 100)
    pointer(stage, 'pointerdown', 3, 100, 100)
    pointer(stage, 'pointermove', 3, 110, 100)
    expect(Number(image.style.getPropertyValue('--avatar-scale'))).toBeCloseTo(.84)
    pointer(stage, 'pointerup', 3, 110, 100)
    expect(save).toHaveBeenCalledOnce()
    pointer(stage, 'pointerup', 2, 50, 100)
    expect(save).toHaveBeenCalledTimes(2)
    const savedX = image.style.getPropertyValue('--avatar-x')
    pointer(image, 'pointerdown', 4, 100, 100)
    pointer(stage, 'pointermove', 4, 80, 100)
    expect(image.style.getPropertyValue('--avatar-x')).not.toBe(savedX)
    pointer(stage, 'pointercancel', 4, 80, 100)
    expect(image.style.getPropertyValue('--avatar-x')).toBe(savedX)
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('previews slider changes and persists only the completed edit on the chosen screen', () => {
    const save = vi.fn()
    const editor = createAvatarStickerEditor('racer.webp', undefined, save)
    const size = requireElement<HTMLInputElement>(editor, '[data-action="avatar-scale"]')
    const image = requireElement<HTMLImageElement>(editor, 'img')
    size.value = '.4'
    size.dispatchEvent(new Event('input'))
    expect(image.style.getPropertyValue('--avatar-scale')).toBe('0.4')
    expect(save).not.toHaveBeenCalled()
    size.dispatchEvent(new Event('change'))
    expect(save).toHaveBeenLastCalledWith({ home: { ...DEFAULT_AVATAR_PLACEMENT, scale: .4 }, start: DEFAULT_AVATAR_PLACEMENT })
    requireElement<HTMLButtonElement>(editor, '[data-action="avatar-screen-start"]').click()
    expect(image.style.getPropertyValue('--avatar-scale')).toBe('0.7')
    requireElement<HTMLButtonElement>(editor, '[data-action="avatar-visibility"]').click()
    expect(image.hidden).toBe(true)
    expect(save).toHaveBeenLastCalledWith({ home: { ...DEFAULT_AVATAR_PLACEMENT, scale: .4 }, start: { ...DEFAULT_AVATAR_PLACEMENT, hidden: true } })
    requireElement<HTMLButtonElement>(editor, '[data-action="avatar-reset"]').click()
    expect(image.hidden).toBe(false)
    expect(save).toHaveBeenLastCalledWith({ home: { ...DEFAULT_AVATAR_PLACEMENT, scale: .4 }, start: DEFAULT_AVATAR_PLACEMENT })
  })

  it('uses the same rendering for normal menu artwork without changing its identity', () => {
    const image = createAvatarSticker('racer.webp', 'home-racer-avatar', { x: .2, y: .3, scale: .5, hidden: true })
    expect(image.getAttribute('src')).toBe('racer.webp')
    expect(image.alt).toBe('')
    expect(image.draggable).toBe(false)
    expect(image.hidden).toBe(true)
    expect(image.style.getPropertyValue('--avatar-x')).toBe('20%')
  })
})
