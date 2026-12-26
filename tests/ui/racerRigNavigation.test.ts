// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { createStudioLibrary } from '@/ui/admin/contentStudio/studioLibrary'
import { studioSections } from '@/ui/admin/contentStudio/racerLibrary'

const rig = vi.hoisted(() => ({ refresh: vi.fn(), suspend: vi.fn(), dirty: vi.fn(() => false), dispose: vi.fn() }))
const create = vi.hoisted(() => vi.fn())
vi.mock('@/ui/admin/contentStudio/racerRigEditor', () => ({
  createRacerRigEditor: () => {
    create()
    return Object.assign(document.createElement('section'), rig, { id: 'test-rig-editor' })
  },
}))

it('opens the rig editor through the compact picker and desktop action, preserving drafts and suspending previews', async () => {
  const request = vi.fn(async () => ({ items: [] }))
  const library = createStudioLibrary({ request, onOpen: vi.fn(), onNew: vi.fn(), onImport: vi.fn() })
  const root = studioSections(createRacerClient(request), library, vi.fn())
  await root.refresh()
  const picker = root.querySelector<HTMLSelectElement>('[aria-label="Content category"]')
  if (!picker) throw new Error('Missing category picker')
  expect(create).not.toHaveBeenCalled()
  picker.value = 'racer-rigs'
  picker.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1))
  expect(rig.refresh).toHaveBeenCalledTimes(1)
  expect(library.hidden).toBe(true)
  expect(root.querySelector('[data-action=studio-racer-rigs]')?.getAttribute('aria-pressed')).toBe('true')
  const panel = root.querySelector<HTMLElement>('#test-rig-editor')
  expect(panel?.hidden).toBe(false)
  rig.dirty.mockReturnValue(true)
  expect(root.dirty()).toBe(true)
  root.querySelector<HTMLButtonElement>('[data-action=studio-racers]')?.click()
  expect(panel?.hidden).toBe(true)
  expect(rig.suspend).toHaveBeenCalledTimes(1)
  expect(root.dirty()).toBe(true)
  root.querySelector<HTMLButtonElement>('[data-action=studio-racer-rigs]')?.click()
  expect(panel?.hidden).toBe(false)
  expect(create).toHaveBeenCalledTimes(1)
  expect(rig.refresh).toHaveBeenCalledTimes(2)
  root.suspend()
  expect(rig.suspend).toHaveBeenCalledTimes(2)
  root.dispose()
  expect(rig.dispose).toHaveBeenCalledTimes(1)
})
