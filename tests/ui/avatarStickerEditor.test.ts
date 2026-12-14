// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { attachAvatarPlacement } from '@/ui/components/avatarStickerEditor'
import { createAvatarSticker } from '@/ui/components/avatarSticker'
import { DEFAULT_AVATAR_PLACEMENT } from '@/application/avatarPlacement'

function action(root: HTMLElement, name: string): HTMLButtonElement {
  const node = root.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  if (!node) throw new Error(`Missing action: ${name}`)
  return node
}

function pointer(target: Element, type: string, pointerId: number, x: number, y: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  target.dispatchEvent(event)
}

function fixture(title = false, hidden = false) {
  const screen = document.createElement('section')
  const stage = title ? screen : document.createElement('div')
  if (!title) {
    stage.setAttribute('aria-hidden', 'true')
    screen.append(stage)
  }
  const chrome = document.createElement('main')
  chrome.inert = false
  screen.append(chrome)
  const value = { ...DEFAULT_AVATAR_PLACEMENT, hidden }
  const image = createAvatarSticker('racer.webp', 'racer', value)
  stage.append(image)
  const save = vi.fn(() => true)
  chrome.append(attachAvatarPlacement(screen, stage, image, { value, save, chrome: [chrome] }))
  Object.defineProperty(stage, 'setPointerCapture', { value: vi.fn() })
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 400))
  Object.defineProperty(image, 'offsetWidth', { get: () => 160 * Number(image.style.getPropertyValue('--avatar-scale')) })
  Object.defineProperty(image, 'offsetHeight', { get: () => 260 * Number(image.style.getPropertyValue('--avatar-scale')) })
  return { screen, stage, chrome, image, save, click: (name: string) => action(screen, name).click() }
}

describe('direct avatar placement', () => {
  it('moves the actual screen artwork and persists only when Done is pressed', () => {
    const { screen, stage, chrome, image, save, click } = fixture()
    pointer(image, 'pointerdown', 1, 120, 200)
    pointer(stage, 'pointermove', 1, 90, 170)
    expect(image.style.getPropertyValue('--avatar-x')).toBe('95%')
    click('place-racer')
    expect(chrome.inert).toBe(true)
    expect(stage.hasAttribute('aria-hidden')).toBe(false)
    expect(screen.querySelectorAll('img')).toHaveLength(1)
    pointer(image, 'pointerdown', 2, 120, 200)
    pointer(stage, 'pointermove', 2, 90, 170)
    pointer(stage, 'pointerup', 2, 90, 170)
    expect(parseFloat(image.style.getPropertyValue('--avatar-x'))).toBeLessThan(95)
    expect(save).not.toHaveBeenCalled()

    pointer(image, 'pointerdown', 3, 50, 100)
    pointer(stage, 'pointerdown', 4, 100, 100)
    pointer(stage, 'pointermove', 4, 110, 100)
    expect(Number(image.style.getPropertyValue('--avatar-scale'))).toBeCloseTo(.84)
    pointer(stage, 'pointerup', 4, 110, 100)
    pointer(stage, 'pointerup', 3, 50, 100)
    expect(save).not.toHaveBeenCalled()
    click('avatar-done')
    expect(save).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ scale: expect.closeTo(.84), hidden: false }))
    expect(chrome.inert).toBe(false)
    expect(stage.getAttribute('aria-hidden')).toBe('true')
    expect(screen.classList.contains('avatar-placement-active')).toBe(false)
    expect(screen.querySelector<HTMLElement>('.avatar-placement-toolbar')?.hidden).toBe(true)
  })

  it('rolls back a cancelled pointer or entire editing session and supports hiding on the title screen', () => {
    const { stage, image, save, click } = fixture(true)
    click('place-racer')
    pointer(image, 'pointerdown', 1, 100, 100)
    pointer(stage, 'pointermove', 1, 80, 100)
    expect(image.style.getPropertyValue('--avatar-x')).not.toBe('95%')
    pointer(stage, 'pointercancel', 1, 80, 100)
    expect(image.style.getPropertyValue('--avatar-x')).toBe('95%')
    click('avatar-smaller')
    click('avatar-visibility')
    expect(image.hidden).toBe(true)
    click('avatar-cancel')
    expect(image.hidden).toBe(false)
    expect(image.style.getPropertyValue('--avatar-scale')).toBe('0.7')
    expect(save).not.toHaveBeenCalled()
    click('place-racer')
    click('avatar-visibility')
    click('avatar-done')
    expect(save).toHaveBeenCalledWith({ ...DEFAULT_AVATAR_PLACEMENT, hidden: true })
    click('place-racer')
    click('avatar-reset')
    click('avatar-done')
    expect(save).toHaveBeenLastCalledWith(DEFAULT_AVATAR_PLACEMENT)
  })

  it('supports keyboard placement, unchanged Done, and retry after a rejected save', () => {
    const { screen, image, save, click } = fixture(true)
    click('place-racer')
    click('avatar-done')
    expect(save).not.toHaveBeenCalled()
    click('place-racer')
    image.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    expect(parseFloat(image.style.getPropertyValue('--avatar-x'))).toBeCloseTo(92.5)
    save.mockReturnValueOnce(false)
    click('avatar-done')
    expect(screen.classList.contains('avatar-placement-active')).toBe(true)
    expect(screen.querySelector('[role="status"]')?.textContent).toContain('could not be saved')
    click('avatar-done')
    expect(save).toHaveBeenCalledTimes(2)
    expect(screen.classList.contains('avatar-placement-active')).toBe(false)
  })

  it('preserves existing hidden placement without creating a second image', () => {
    const { screen, image, save, click } = fixture(false, true)
    expect(image.hidden).toBe(true)
    click('place-racer')
    expect(action(screen, 'avatar-visibility').textContent).toBe('Show')
    click('avatar-visibility')
    click('avatar-done')
    expect(save).toHaveBeenCalledWith(DEFAULT_AVATAR_PLACEMENT)
    expect(image.getAttribute('src')).toBe('racer.webp')
    expect(image.draggable).toBe(false)
    expect(image.hidden).toBe(false)
    expect(screen.querySelectorAll('img')).toHaveLength(1)
  })
})
