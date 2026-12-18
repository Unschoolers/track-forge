// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createRacerEditor } from '@/ui/admin/contentStudio/racerEditor'
import type { RacerClient } from '@/ui/admin/contentStudio/racerClient'
import type { RacerDefinition } from '@/domain/contentStudio/racers'

const ref = { id: 'card', revision: 'a'.repeat(64) }
const definition: RacerDefinition = { id: 'racer', label: 'Racer', avatar: { car: 'yellow', rarity: 'Common' }, cards: { Common: ref } }
const asset = { content: { id: 'card', kind: 'racer-card' as const, label: 'Card', rarity: 'Common' as const, car: 'yellow' as const, artwork: { type: 'bundled' as const } }, revision: ref.revision, state: 'draft' as const, updatedAt: 1 }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
function setup() {
  const client = { listAssets: vi.fn().mockResolvedValue([]), readAsset: vi.fn().mockResolvedValue(asset), saveAsset: vi.fn(), saveRacer: vi.fn(async (value: RacerDefinition) => ({ definition: value, revision: ref.revision, state: 'draft', updatedAt: 1 })), publishRacer: vi.fn().mockResolvedValue({}) } as unknown as RacerClient
  const onBack = vi.fn(); const root = createRacerEditor({ client, definition, portrait: 'avatar.png', onBack }); document.body.append(root)
  return { root, client, onBack }
}
const click = (root: HTMLElement, action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
it('previews optional rarity using Common and shows the production card face up', async () => {
  const { root, client } = setup(); click(root, 'rarity-legendary'); await tick()
  expect(client.readAsset).toHaveBeenLastCalledWith(ref)
  expect(root.textContent).toContain('Legendary uses Common artwork')
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-revealed')).toBe('true')
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary')
  expect(root.querySelector('.racer-card-preview .collection-card-scene .racer-reveal-title')?.textContent).toBe('Weekly Cup')
  expect(root.querySelector('.racer-card-preview .collection-card-scene .racer-card-rank')?.textContent).toBe('World #1')
  expect(root.querySelector('.racer-card-preview .collection-card-scene .racer-reveal-foil')).not.toBeNull()
  root.dispose(); root.remove()
})
it('guards unsaved edits and saves before publishing', async () => {
  const { root, client, onBack } = setup(); const name = root.querySelector<HTMLInputElement>('[aria-label="Racer name"]')
  if (!name) throw new Error("Missing racer name")
  name.value = 'New name'; name.dispatchEvent(new Event('input')); expect(root.dirty()).toBe(true)
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false); click(root, 'racer-back'); expect(onBack).not.toHaveBeenCalled()
  click(root, 'racer-publish'); await tick()
  expect(client.saveRacer).toHaveBeenCalledWith({ ...definition, label: 'New name' })
  expect(client.publishRacer).toHaveBeenCalledWith({ id: 'racer', revision: ref.revision }); expect(root.dirty()).toBe(false)
  root.dispose(); root.remove(); vi.restoreAllMocks()
})

it('blocks saving stale artwork after a failed replacement until the owner explicitly keeps it', async () => {
  const { root, client } = setup()
  const upload = root.querySelector<HTMLInputElement>('input[type=file]')
  if (!upload) throw new Error('Missing upload')
  Object.defineProperty(upload, 'files', { configurable: true, value: [new File(['bad'], 'bad.txt', { type: 'text/plain' })] })
  upload.dispatchEvent(new Event('change'))
  await tick()
  expect(root.querySelector<HTMLButtonElement>('[data-action=racer-save]')?.disabled).toBe(true)
  click(root, 'racer-publish')
  expect(client.saveRacer).not.toHaveBeenCalled()
  expect(root.dirty()).toBe(true)
  click(root, 'racer-dismiss')
  expect(root.dirty()).toBe(false)
  click(root, 'racer-publish')
  await tick()
  expect(client.saveRacer).toHaveBeenCalledWith(definition)
  root.dispose()
  root.remove()
})
