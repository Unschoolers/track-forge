// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, expect, it, vi } from 'vitest'
import type { StudioSummary } from '@/domain/contentStudio/catalog'
import { createArtworkManager } from '@/ui/admin/contentStudio/artworkManager'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'

const card: StudioSummary = {
  id: 'racer-card:champion-legendary', revision: 'a'.repeat(64), kind: 'racer-card', car: 'yellow',
  rarity: 'Legendary', label: 'Champion', state: 'published', updatedAt: 10, publishedAt: 10,
}
const key = `upload:${card.id}@${card.revision}`
const rig = { key, revision: 'b'.repeat(64), sourceSha256: 'c'.repeat(64), state: 'published', publishedRevision: 'b'.repeat(64), updatedAt: 15 } as const
const usage: import('@/domain/contentStudio/catalogLifecycle').StudioArtworkUsage = {
  racers: [{ id: 'champion', label: 'Champion', state: 'published', revision: 'd'.repeat(64), cupWeeks: [20100] }],
  rigs: [rig], canTrash: false, racerDrafts: 0, racerPublications: 1, rigDrafts: 0, rigPublications: 1,
}

function setup(items: StudioSummary[], busy = false) {
  const client = createRacerClient(async () => ({ items: [] }))
  vi.spyOn(client, 'listArtwork').mockImplementation(async kind => items.filter(item => item.kind === kind))
  vi.spyOn(client.rigs, 'status').mockResolvedValue([rig])
  vi.spyOn(client.artwork, 'usage').mockResolvedValue(usage)
  const change = vi.spyOn(client.artwork, 'change').mockResolvedValue()
  const open = vi.fn()
  const root = createArtworkManager(client, open, () => busy)
  const click = (action: string) => {
    const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
    if (!button) throw new Error(`Missing ${action}`)
    button.click()
  }
  return { root, client, change, open, click }
}

afterEach(() => vi.restoreAllMocks())

it('groups exact card revisions with their Home rig and explains protected usage', async () => {
  const { root, click, open, change } = setup([card, { ...card, revision: 'e'.repeat(64) }])
  await root.refresh(key)
  expect(root.querySelectorAll('h3')).toHaveLength(1)
  expect(root.querySelectorAll('.art-entry')).toHaveLength(2)
  await vi.waitFor(() => expect(root.textContent).toContain('Archive rig only'))
  expect(root.textContent).toContain('Archive art & rig')
  expect(root.textContent).toContain('Racer ID champion · Version dddddddd')
  expect(root.textContent).toContain('Art ID aaaaaaaa')
  expect(root.textContent).toContain('Cup 2025-01-12')
  expect(root.textContent).not.toContain('Delete art')
  click('art-open-rig')
  expect(open).toHaveBeenCalledWith(key)
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  click('art-archive')
  await vi.waitFor(() => expect(change).toHaveBeenCalledWith(card, 'archive'))
})

it('keeps archived avatars out of active cards and offers restore for the exact version', async () => {
  const avatar: StudioSummary = { ...card, kind: 'avatar', id: 'avatar:champion', lifecycle: 'archived' }
  const { root, click, change } = setup([avatar])
  await root.refresh()
  expect(root.textContent).not.toContain('Avatar · Legendary')
  click('art-archived')
  click('art-details')
  await vi.waitFor(() => expect(root.textContent).toContain('Restore avatar'))
  expect(root.textContent).not.toContain('Open rig editor')
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  click('art-restore')
  await vi.waitFor(() => expect(change).toHaveBeenCalledWith(avatar, 'restore'))
})

it('does not mutate a rig with pending edits', async () => {
  const { root, click, change } = setup([card], true)
  await root.refresh(key)
  await vi.waitFor(() => expect(root.textContent).toContain('Archive art'))
  click('art-archive')
  await vi.waitFor(() => expect(root.textContent).toContain('Save or discard'))
  expect(change).not.toHaveBeenCalled()
})

it('validates rig identity and checks server usage before showing destructive actions', async () => {
  const request = vi.fn().mockResolvedValueOnce({ usage }).mockResolvedValueOnce({ record: { ...rig, key: 'wrong', lifecycle: 'archived' } })
  const client = createRacerClient(request)
  expect(await client.artwork.usage(card)).toMatchObject({ racers: usage.racers, canTrash: false, rigs: [{ key }] })
  expect(request).toHaveBeenCalledWith({ action: 'usage', id: card.id, revision: card.revision }, 'content-studio')
  await expect(client.artwork.change(rig, 'archive')).rejects.toThrow('Unexpected rig artwork identity')
})

it('keeps the card available when only the matching Home rig is in Trash', async () => {
  const { root, click, change, client } = setup([card])
  const trashed = { ...rig, lifecycle: 'trashed' } as const
  vi.spyOn(client.rigs, 'status').mockResolvedValue([trashed])
  await root.refresh()
  expect(root.textContent).toContain('Rig · Trash')
  click('art-trashed')
  click('art-details')
  await vi.waitFor(() => expect(root.textContent).toContain('Restore rig'))
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  const restore = root.querySelector<HTMLButtonElement>('[data-action=art-restore]')
  restore?.click()
  await vi.waitFor(() => expect(change).toHaveBeenCalledWith(trashed, 'restore'))
})

it('only trashes the selected unused revision after confirmation', async () => {
  const { root, click, change, client } = setup([card])
  vi.spyOn(client.artwork, 'usage').mockResolvedValue({ ...usage, racers: [], canTrash: true })
  await root.refresh(key)
  await vi.waitFor(() => expect(root.textContent).toContain('Delete art'))
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  click('art-trash')
  expect(change).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(root.querySelector('.art-details')).toBeTruthy())
  click('art-trash')
  expect(confirm).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(change).toHaveBeenCalledExactlyOnceWith(card, 'trash'))
})
