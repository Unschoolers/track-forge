// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createAvatarStickerEditor } from '@/ui/components/avatarStickerEditor'
import { createAvatarSticker } from '@/ui/components/avatarSticker'
import { DEFAULT_AVATAR_PLACEMENT } from '@/application/avatarPlacement'

describe('avatar sticker editor', () => {
  it('previews slider changes and persists only the completed edit on the chosen screen', () => {
    const save = vi.fn()
    const editor = createAvatarStickerEditor('racer.webp', undefined, save)
    const size = editor.querySelector<HTMLInputElement>('[data-action="avatar-scale"]')!
    const image = editor.querySelector<HTMLImageElement>('img')!
    size.value = '.4'
    size.dispatchEvent(new Event('input'))
    expect(image.style.getPropertyValue('--avatar-scale')).toBe('0.4')
    expect(save).not.toHaveBeenCalled()
    size.dispatchEvent(new Event('change'))
    expect(save).toHaveBeenLastCalledWith({ home: { ...DEFAULT_AVATAR_PLACEMENT, scale: .4 }, start: DEFAULT_AVATAR_PLACEMENT })
    editor.querySelector<HTMLButtonElement>('[data-action="avatar-screen-start"]')!.click()
    expect(image.style.getPropertyValue('--avatar-scale')).toBe('0.7')
    editor.querySelector<HTMLButtonElement>('[data-action="avatar-visibility"]')!.click()
    expect(image.hidden).toBe(true)
    expect(save).toHaveBeenLastCalledWith({ home: { ...DEFAULT_AVATAR_PLACEMENT, scale: .4 }, start: { ...DEFAULT_AVATAR_PLACEMENT, hidden: true } })
    editor.querySelector<HTMLButtonElement>('[data-action="avatar-reset"]')!.click()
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
