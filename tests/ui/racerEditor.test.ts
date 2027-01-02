// @vitest-environment jsdom
import { bindStudioOwner, clearStudioDevice } from '@/ui/admin/studioRecovery'
import { adminDialogs } from '@/ui/admin/adminDialog'
import { expect, it, vi } from 'vitest'
import { createRacerEditor } from '@/ui/admin/contentStudio/racerEditor'
import type { RacerClient } from '@/ui/admin/contentStudio/racerClient'
import type { RacerDefinition } from '@/domain/contentStudio/racers'

const ref = { id: 'card', revision: 'a'.repeat(64) }
const definition: RacerDefinition = { id: 'racer', label: 'Racer', avatar: { car: 'yellow', rarity: 'Common' }, cards: { Common: ref } }
const asset = { content: { id: 'card', kind: 'racer-card' as const, label: 'Card', rarity: 'Common' as const, car: 'yellow' as const, artwork: { type: 'bundled' as const } }, revision: ref.revision, state: 'draft' as const, updatedAt: 1 }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
function setup() {
  const client = { listAssets: vi.fn().mockResolvedValue([]), readAsset: vi.fn().mockResolvedValue(asset), saveAsset: vi.fn(), saveRacer: vi.fn(async (value: RacerDefinition) => ({ definition: value, revision: ref.revision, state: 'draft', updatedAt: 1 })), publishRacer: vi.fn().mockResolvedValue({ definition, revision: ref.revision, state: 'published', updatedAt: 2 }) } as unknown as RacerClient
  const onBack = vi.fn(); const root = createRacerEditor({ client, definition, portrait: 'avatar.png', onBack }); document.body.append(root)
  return { root, client, onBack }
}
const click = (root: HTMLElement, action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
it('previews optional rarity using Common and shows the production card face up', async () => {
  const { root, client } = setup(); click(root, 'rarity-legendary'); await tick()
  expect(root.textContent).toContain('Racer ID racer')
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
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false); click(root, 'racer-back'); expect(onBack).not.toHaveBeenCalled()
  click(root, 'racer-publish'); expect(client.saveRacer).not.toHaveBeenCalled()
  click(root, 'racer-save'); await tick()
  click(root, 'racer-publish'); expect(client.publishRacer).not.toHaveBeenCalled()
  click(root, 'racer-confirm-publish'); await tick()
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
  click(root, 'racer-save')
  await tick()
  expect(client.saveRacer).toHaveBeenCalledWith(definition)
  root.dispose()
  root.remove()
})

it('edits a rarity avatar and resets it to the Common portrait', async () => {
  const avatarRef = { id: 'avatar:rare', revision: 'b'.repeat(64) }
  const avatarSummary = { ...avatarRef, label: 'Rare avatar', rarity: 'Rare', kind: 'avatar', car: 'yellow', state: 'draft', updatedAt: 1 }
  const avatarRecord = { ...asset, content: { ...asset.content, id: avatarRef.id, kind: 'avatar', artwork: { type: 'upload', dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 } } }
  const client = { listAssets: vi.fn(async (kind: string) => kind === 'avatar' ? [avatarSummary] : []), readAsset: vi.fn(async (value: typeof ref) => value.id === avatarRef.id ? avatarRecord : asset), saveAsset: vi.fn(), saveRacer: vi.fn(async (value: RacerDefinition) => ({ definition: value, revision: ref.revision, state: 'draft', updatedAt: 1 })), publishRacer: vi.fn() } as unknown as RacerClient
  const root = createRacerEditor({ client, definition, portrait: 'avatar.png', onBack: vi.fn() }); document.body.append(root); await tick()
  click(root, 'rarity-rare')
  expect(root.textContent).toContain('Rare avatar uses Common')
  const picker = root.querySelector<HTMLSelectElement>('[aria-label="Choose existing avatar"]')
  if (!picker) throw new Error('Missing avatar picker')
  picker.value = `${avatarRef.id}@${avatarRef.revision}`; picker.dispatchEvent(new Event('change')); await tick()
  expect(root.querySelector<HTMLImageElement>('.racer-editor__portrait')?.src).toBe('data:image/png;base64,AAAA')
  click(root, 'racer-save'); await tick()
  expect(client.saveRacer).toHaveBeenCalledWith({ ...definition, avatarVariants: { Rare: avatarRef } })
  click(root, 'avatar-reset'); await tick()
  expect(root.textContent).toContain('Rare avatar uses Common')
  expect(root.querySelector<HTMLImageElement>('.racer-editor__portrait')?.src).not.toBe('data:image/png;base64,AAAA')
  root.dispose(); root.remove()
})

it('retains Common bundled card artwork when previewing Legendary effects', async () => {
  const client = { listAssets: vi.fn().mockResolvedValue([]), readAsset: vi.fn(), saveAsset: vi.fn(), saveRacer: vi.fn(), publishRacer: vi.fn() } as unknown as RacerClient
  const root = createRacerEditor({ client, definition: { ...definition, cards: { Common: { car: 'yellow', rarity: 'Common' } } }, portrait: 'avatar.png', onBack: vi.fn() }); document.body.append(root)
  await tick(); const original = root.querySelector<HTMLImageElement>('.racer-reveal-front img')?.src
  click(root, 'rarity-legendary'); await tick()
  expect(root.querySelector<HTMLImageElement>('.racer-reveal-front img')?.src).toBe(original)
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary')
  expect(client.readAsset).not.toHaveBeenCalled()
  root.dispose(); root.remove()
})

it('saves independent background and placement overrides through the racer draft', async ({ onTestFinished }) => {
  const stock: RacerDefinition = { ...definition, cards: { Common: { car: 'yellow', rarity: 'Common' } } }
  const client = {
    listAssets: vi.fn().mockResolvedValue([]),
    saveRacer: vi.fn(async (value: RacerDefinition) => ({ definition: value, revision: ref.revision, state: 'draft', updatedAt: 1 })),
  } as unknown as RacerClient
  const root = createRacerEditor({ client, definition: stock, portrait: 'avatar.png', onBack: vi.fn() })
  const app = document.createElement('div')
  app.id = 'app'
  document.body.append(app)
  app.append(root)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  onTestFinished(() => {
    root.dispose()
    app.remove()
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  })
  await tick()
  click(root, 'racer-scene'); await tick()
  const picker = app.querySelector<HTMLSelectElement>('[aria-label="Card background"]')
  if (!picker) throw new Error('Missing background picker')
  picker.value = 'hearth'; picker.dispatchEvent(new Event('change'))
  click(app, 'frame-in'); click(app, 'frame-publish'); await tick()
  click(app, 'frame-cancel')
  click(root, 'rarity-legendary'); await tick()
  click(root, 'racer-scene'); await tick()
  const override = app.querySelector<HTMLSelectElement>('[aria-label="Card background"]')
  if (!override) throw new Error('Missing rarity background picker')
  override.value = 'circuit'; override.dispatchEvent(new Event('change'))
  click(app, 'frame-publish'); await tick(); click(app, 'frame-cancel')
  click(root, 'racer-save'); await tick()
  expect(client.saveRacer).toHaveBeenCalledWith({
    ...stock, scenes: {
      Common: { background: 'hearth', framing: { x: 0, y: 0, scale: 1.05 } },
      Legendary: { background: 'circuit' },
    },
  })
  expect(app.querySelector('dialog')).toBeNull()
})

it('can replace the Common avatar with a bundled portrait', async () => {
  const { root, client } = setup(); await tick()
  const picker = root.querySelector<HTMLSelectElement>('[aria-label="Choose existing avatar"]')
  if (!picker) throw new Error('Missing avatar picker')
  picker.value = 'car:blue:Legendary'; picker.dispatchEvent(new Event('change'))
  click(root, 'racer-save'); await tick()
  expect(client.saveRacer).toHaveBeenCalledWith({ ...definition, avatar: { car: 'blue', rarity: 'Legendary' } })
  expect(Array.from(picker.options).some(option => option.value.startsWith('starter:'))).toBe(true)
  root.dispose(); root.remove()
})

it('confirms draft deletion, reports failure, and returns after success', async () => {
  const current = { definition, revision: ref.revision, state: 'draft' as const, updatedAt: 1 }
  const client = { listAssets: vi.fn().mockResolvedValue([]), readAsset: vi.fn().mockResolvedValue(asset), deleteRacer: vi.fn().mockRejectedValueOnce(new Error('Delete failed')).mockResolvedValueOnce(undefined) } as unknown as RacerClient
  const onBack = vi.fn(); const root = createRacerEditor({ client, definition, record: current, portrait: 'avatar.png', onBack })
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValue(true)
  click(root, 'racer-delete'); expect(client.deleteRacer).not.toHaveBeenCalled()
  click(root, 'racer-delete'); await tick(); expect(root.textContent).toContain('Delete failed'); expect(onBack).not.toHaveBeenCalled()
  click(root, 'racer-delete'); await tick(); expect(client.deleteRacer).toHaveBeenCalledWith({ id: definition.id, revision: ref.revision }); expect(onBack).toHaveBeenCalledOnce()
  root.dispose(); confirm.mockRestore()
  const published = createRacerEditor({ client, definition, record: { ...current, state: 'published' }, portrait: 'avatar.png', onBack })
  expect(published.querySelector<HTMLButtonElement>('[data-action=racer-delete]')?.hidden).toBe(true); published.dispose()
})

it('publishes only a confirmed saved revision and invalidates confirmation on edits', async () => {
  const current = { definition, revision: ref.revision, state: 'draft' as const, updatedAt: 1 }
  const client = { listAssets: vi.fn().mockResolvedValue([]), readAsset: vi.fn().mockResolvedValue(asset), publishRacer: vi.fn().mockResolvedValue({ ...current, state: 'published' }) } as unknown as RacerClient
  const root = createRacerEditor({ client, definition, record: current, portrait: 'avatar.png', onBack: vi.fn() })
  click(root, 'racer-publish'); expect(client.publishRacer).not.toHaveBeenCalled()
  click(root, 'racer-cancel-publish'); expect(client.publishRacer).not.toHaveBeenCalled()
  click(root, 'racer-publish')
  const name = root.querySelector<HTMLInputElement>('[aria-label="Racer name"]')
  if (!name) throw new Error('Missing racer name')
  name.value = 'Edited'; name.dispatchEvent(new Event('input'))
  expect(root.querySelector<HTMLButtonElement>('[data-action=racer-publish]')?.disabled).toBe(true)
  expect(root.querySelector<HTMLElement>('.studio-confirm')?.hidden).toBe(true)
  click(root, 'racer-confirm-publish'); await tick(); expect(client.publishRacer).not.toHaveBeenCalled()
  root.dispose()
})

it('offers an unpublished racer after reauthentication without restoring it to another owner or publishing', async ({ onTestFinished }) => {
  onTestFinished(() => { clearStudioDevice() })
  const scope = 'a'.repeat(64)
  bindStudioOwner(scope)
  const first = setup()
  const name = first.root.querySelector<HTMLInputElement>('[aria-label="Racer name"]')
  if (!name) throw new Error('Missing racer name')
  name.value = 'Unpublished'
  name.dispatchEvent(new Event('input'))
  first.root.dispose()
  bindStudioOwner()
  bindStudioOwner('b'.repeat(64))
  expect(setup().root.querySelector('[data-action="admin-restore-copy"]')).toBeNull()
  bindStudioOwner(scope)
  const second = setup()
  click(second.root, 'admin-restore-copy')
  await tick()
  expect(second.root.querySelector<HTMLInputElement>('[aria-label="Racer name"]')?.value).toBe('Unpublished')
  expect(second.client.saveRacer).not.toHaveBeenCalled()
  expect(second.client.publishRacer).not.toHaveBeenCalled()
  clearStudioDevice()
  bindStudioOwner(scope)
  expect(setup().root.querySelector('[data-action="admin-restore-copy"]')).toBeNull()
})
