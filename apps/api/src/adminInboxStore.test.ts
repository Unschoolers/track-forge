import { describe, expect, it, vi, afterEach } from 'vitest'
import { announcementCopy, recipientMessage, retractAnnouncement, sendAnnouncement, type Announcement } from './adminInboxStore.js'
import { cosmosContainer } from './cloudCosmos.js'
import { activePlayerIds } from './playerPresence.js'
import { requireAccountNotDeleting } from './accountDeletionStore.js'
import { HttpError } from './http.js'

vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./playerPresence.js', () => ({ activePlayerIds: vi.fn() }))
vi.mock('./accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const config = { databaseId: 'trackforge-prod', cosmosEndpoint: 'https://cosmos.example/', googleClientId: 'test' }
const now = 1_800_000_000_000
const id = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'

function setup() {
  let row: Announcement | undefined
  const deliveries = new Map<string, ReturnType<typeof recipientMessage>>()
  const create = vi.fn(async (value: Announcement | ReturnType<typeof recipientMessage>) => {
    if (value.kind === 'admin-announcement') {
      if (row) throw { code: 409 }
      row = { ...value, _etag: '1' }
    } else {
      if (deliveries.has(value.userId)) throw { code: 409 }
      deliveries.set(value.userId, value)
    }
  })
  const replace = vi.fn(async (value: Announcement) => { row = { ...value, _etag: '2' } })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { create }, item: () => ({
    read: async () => ({ resource: row }), replace,
  }) } as unknown as ReturnType<typeof cosmosContainer>)
  return { deliveries, row: () => row }
}

describe('owner announcements', () => {
  it('validates the attachment quantity and text', () => {
    expect(announcementCopy(' Hello ', ' News ', 5)).toEqual({ title: 'Hello', body: 'News', sprayCans: 5 })
    for (const quantity of [-1, 101, 1.5, '5']) expect(() => announcementCopy('Hi', 'News', quantity)).toThrow()
    expect(() => announcementCopy(' ', 'News', 0)).toThrow()
  })
  it('freezes recipients, delivers once, skips deletion and erases content on retraction', async () => {
    const store = setup()
    vi.mocked(activePlayerIds).mockResolvedValue(['123', '456'])
    vi.mocked(requireAccountNotDeleting).mockImplementation(async (_config, owner) => {
      if (owner === '456') throw new HttpError(410, 'Deleting')
    })
    const result = await sendAnnouncement(config, id, 'Hi', 'News', 5, now)
    expect(result).toMatchObject({ state: 'sent', audience: 2, delivered: 1 })
    expect([...store.deliveries.keys()]).toEqual(['123'])
    expect(store.row()?.recipients).toBeUndefined()
    expect(await sendAnnouncement(config, id, 'Hi', 'News', 5, now + 1)).toEqual(result)
    expect(activePlayerIds).toHaveBeenCalledTimes(1)
    await retractAnnouncement(config, id, now + 2)
    expect(store.row()).toMatchObject({ state: 'retracted', title: '', body: '' })
    await expect(sendAnnouncement(config, id, 'Hi', 'News', 5, now + 3)).rejects.toThrow()
  })
})
