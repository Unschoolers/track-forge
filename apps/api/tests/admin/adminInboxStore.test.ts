import { describe, expect, it, vi, afterEach } from 'vitest'
import { announcementCopy, editAnnouncement, activeAnnouncements, eligibleChallengeAnnouncements, retractAnnouncement, sendAnnouncement, type Announcement } from '../../src/admin/adminInboxStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { activePlayerIds } from '../../src/auth/playerPresence.js'
import { audienceMember, type AudienceChunk } from '../../src/social/announcementAudience.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/auth/playerPresence.js', () => ({ activePlayerIds: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const config = { databaseId: 'trackforge-prod', cosmosEndpoint: 'https://cosmos.example/', googleClientId: 'test' }
const now = 1_800_000_000_000
const id = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'

function setup() {
  let row: Announcement | undefined
  const deliveries = new Map<string, AudienceChunk>()
  const create = vi.fn(async (value: Announcement | AudienceChunk) => {
    if (value.kind === 'admin-announcement') {
      if (row) throw { code: 409 }
      row = { ...value, _etag: '1' }
    } else {
      if (deliveries.has(value.id)) throw { code: 409 }
      deliveries.set(value.id, value)
    }
  })
  const replace = vi.fn(async (value: Announcement) => { row = { ...value, _etag: '2' } })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { create, query: (spec: { query: string; parameters: { name: string; value: unknown }[] }) => ({ fetchAll: async () => {
    const params = Object.fromEntries(spec.parameters.map(p => [p.name, p.value]))
    if (spec.query.includes('announcement-audience')) return { resources: [...deliveries.values()].filter(chunk => chunk.members.includes(String(params['@member'])) && chunk.expiresAt > Number(params['@now'])).map(chunk => chunk.snapshotId) }
    return { resources: row?.state === 'sent' && Array.isArray(params['@snapshots']) && params['@snapshots'].includes(row.snapshotId) && row.expiresAt > Number(params['@now']) ? [row] : [] }
  } }) }, item: () => ({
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
  it('validates live challenge attachments and requires no spray cans', () => {
    const challenge = { objective: 'finish', car: null, target: 3, durationHours: 48, rewardColor: 'blue', rewardCount: 2 }
    expect(announcementCopy('Live event', 'Finish three races.', 0, challenge)).toMatchObject({ challenge })
    expect(() => announcementCopy('Live event', 'Finish three races.', 1, challenge)).toThrow('Live challenges cannot include spray cans')
    expect(() => announcementCopy('Live event', 'Finish three races.', 0, { ...challenge, durationHours: 0 })).toThrow('valid live challenge')
  })
  it('projects only frozen-audience live challenges and stops after claim grace', async () => {
    const store = setup()
    const challenge = { objective: 'finish' as const, car: null, target: 3, durationHours: 48, rewardColor: 'blue' as const, rewardCount: 2 }
    vi.mocked(activePlayerIds).mockResolvedValue(['123'])
    await sendAnnouncement(config, id, { title: 'Live event', body: 'Finish three races.', sprayCans: 0, challenge }, now)
    expect(await eligibleChallengeAnnouncements(config, '123', now + 1)).toEqual([
      { id, title: 'Live event', startsAt: now, challenge },
    ])
    expect(await eligibleChallengeAnnouncements(config, '789', now + 1)).toEqual([])
    expect(await eligibleChallengeAnnouncements(config, '123', now + 48 * 3_600_000 + 48 * 3_600_000 + 1)).toEqual([])
    expect(store.deliveries.size).toBe(1)
  })
  it('edits only the shared content without rewriting recipients or renewing expiry', async () => {
    const store = setup()
    vi.mocked(activePlayerIds).mockResolvedValue(['123', '456'])
    await sendAnnouncement(config, id, { title: 'Hi', body: 'News', sprayCans: 5 }, now)
    const before = [...store.deliveries.entries()]
    const expiresAt = store.row()?.expiresAt
    const edited = await editAnnouncement(config, id, { copy: { title: 'Corrected', body: 'Updated news' }, previous: { title: 'Hi', body: 'News' } }, now + 1000)
    expect(edited).toMatchObject({ title: 'Corrected', body: 'Updated news', sprayCans: 5, audience: 2, delivered: 0 })
    expect([...store.deliveries.entries()]).toEqual(before)
    expect(store.row()?.expiresAt).toBe(expiresAt)
    expect(store.row()?.ttl).toBe(7_775_999)
    await expect(editAnnouncement(config, id, { copy: { title: 'Stale', body: 'Old' }, previous: { title: 'Hi', body: 'News' } }, now + 2000)).rejects.toThrow('Announcement text changed')
    await retractAnnouncement(config, id, now + 3000)
    await expect(editAnnouncement(config, id, { copy: { title: 'Again', body: 'Again' }, previous: { title: 'Corrected', body: 'Updated news' } }, now + 4000)).rejects.toThrow()
  })
  it('freezes the eligible audience without individual delivery writes, even on retry', async () => {
    const store = setup()
    vi.mocked(activePlayerIds).mockResolvedValue(['123', '456'])
    const result = await sendAnnouncement(config, id, { title: 'Hi', body: 'News', sprayCans: 5 }, now)
    expect(result).toMatchObject({ state: 'sent', audience: 2, delivered: 0 })
    expect(store.deliveries.size).toBe(1)
    expect([...store.deliveries.values()][0]?.members).toEqual([audienceMember('123'), audienceMember('456')].sort())
    expect(await activeAnnouncements(config, '123', now + 1)).toHaveLength(1)
    expect(await activeAnnouncements(config, '789', now + 1)).toEqual([])
    vi.mocked(activePlayerIds).mockResolvedValue(['789'])
    expect(await sendAnnouncement(config, id, { title: 'Hi', body: 'News', sprayCans: 5 }, now + 1)).toEqual(result)
    expect(activePlayerIds).toHaveBeenCalledTimes(1)
    expect(await activeAnnouncements(config, '789', now + 1)).toEqual([])
    await retractAnnouncement(config, id, now + 2)
    expect(store.row()).toMatchObject({ state: 'retracted', title: '', body: '' })
    expect(await activeAnnouncements(config, '123', now + 3)).toEqual([])
    await expect(sendAnnouncement(config, id, { title: 'Hi', body: 'News', sprayCans: 5 }, now + 3)).rejects.toThrow()
  })
  it('supports 100,000 recipients in 25 chunks, without creating individual inbox rows', async () => {
    const store = setup()
    vi.mocked(activePlayerIds).mockResolvedValue(Array.from({ length: 100000 }, (_, i) => String(i + 1000)))
    expect(await sendAnnouncement(config, id, { title: 'Hi', body: 'News', sprayCans: 0 }, now)).toMatchObject({ audience: 100000, state: 'sent', delivered: 0 })
    expect(store.deliveries.size).toBe(25)
    expect([...store.deliveries.values()].every(chunk => chunk.members.length === 4000 && chunk.userId === 'admin-announcements-v1')).toBe(true)
  })
})
