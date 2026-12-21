import { beforeEach, expect, it, vi } from 'vitest'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { cupPlayerName, ensureRegisteredPlayerName, registeredPlayerName, reservePlayerName, resolveChallengeRecipient } from '../../src/auth/playerNames.js'
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
type Row = { id: string; userId: string; _etag?: string }
type Operation = { operationType: 'Create' | 'Replace' | 'Delete'; id?: string; resourceBody?: Row; ifMatch?: string }
const rows = new Map<string, Row>()
let version = 0
beforeEach(() => {
  rows.clear()
  version = 0
  vi.mocked(cosmosContainer).mockReturnValue({
    item: (id: string, pk: string) => ({ read: async () => ({ resource: rows.get(`${pk}:${id}`) }) }),
    items: { batch: async (operations: Operation[], pk: string) => {
      const next = new Map(rows)
      const status = (code: number) => ({ result: operations.map(() => ({ statusCode: code })) })
      for (const operation of operations) {
        const key = `${pk}:${operation.id ?? operation.resourceBody?.id}`
        const prior = next.get(key)
        if (operation.operationType === 'Create' && prior) return status(409)
        if (operation.operationType === 'Replace' && prior?._etag !== operation.ifMatch) return status(412)
        if (operation.operationType === 'Delete') {
          if (!prior) return status(404)
          next.delete(key)
        } else if (operation.resourceBody) next.set(key, { ...operation.resourceBody, _etag: String(++version) })
      }
      rows.clear()
      for (const [key, value] of next) rows.set(key, value)
      return status(200)
    } },
  } as unknown as ReturnType<typeof cosmosContainer>)
})
it('atomically permits only one concurrent owner of a case-insensitive name', async () => {
  const results = await Promise.allSettled([
    reservePlayerName(config, '111', 'Racer QC'),
    reservePlayerName(config, '222', 'racer qc'),
  ])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
  expect(rows.size).toBe(2)
})
it('keeps the original reservation on conflict, releases on rename and allows casing changes', async () => {
  await reservePlayerName(config, '111', 'Racer One')
  await reservePlayerName(config, '222', 'Racer Two')
  await expect(reservePlayerName(config, '111', 'racer two')).rejects.toMatchObject({ status: 409 })
  expect(await registeredPlayerName(config, '111')).toBe('Racer One')
  expect(await reservePlayerName(config, '111', 'RACER ONE')).toBe('RACER ONE')
  await reservePlayerName(config, '111', 'Racer Three')
  expect(await reservePlayerName(config, '222', 'racer one')).toBe('racer one')
  expect(rows.size).toBe(4)
})
it('uses the registered account name when publishing and reserves an unclaimed valid legacy name only once', async () => {
  expect(await cupPlayerName(config, '111', 'Racer One')).toBe('Racer One')
  expect(await cupPlayerName(config, '111', 'Another Name')).toBe('Racer One')
  await expect(cupPlayerName(config, '222', 'RACER ONE')).rejects.toMatchObject({ status: 409 })
  await expect(reservePlayerName(config, '222', 'Track Forge')).rejects.toMatchObject({ status: 400 })
})

it('reserves the new game name without replacing existing accounts', async () => {
  await reservePlayerName(config, '111', 'Racer One')
  await expect(reservePlayerName(config, '111', ' WheELigans ')).rejects.toMatchObject({ status: 400 })
  await expect(ensureRegisteredPlayerName(config, '222', 'Wheeligans')).rejects.toMatchObject({ status: 400 })
  expect(await registeredPlayerName(config, '111')).toBe('Racer One')
  expect(await registeredPlayerName(config, '222')).toBeNull()
})

it('resolves exact normalized recipient names and releases old names after renaming', async () => {
  await reservePlayerName(config, '111', 'Racer One')
  expect(await resolveChallengeRecipient(config, 'racer one')).toBe('111')
  expect(await resolveChallengeRecipient(config, 'Racer')).toBeNull()
  await reservePlayerName(config, '111', 'Racer Two')
  expect(await resolveChallengeRecipient(config, 'Racer One')).toBeNull()
  expect(await resolveChallengeRecipient(config, 'RACER TWO')).toBe('111')
})

it('automatically registers a local name once without overwriting a registered name', async () => {
  expect(await ensureRegisteredPlayerName(config, '111', 'Fwenk')).toBe('Fwenk')
  expect(await resolveChallengeRecipient(config, 'fwenk')).toBe('111')
  expect(await ensureRegisteredPlayerName(config, '111', 'Different Device')).toBe('Fwenk')
  expect(await resolveChallengeRecipient(config, 'Different Device')).toBeNull()
  await expect(ensureRegisteredPlayerName(config, '222', 'FWENK')).rejects.toMatchObject({ status: 409 })
  expect(await registeredPlayerName(config, '222')).toBeNull()
  expect(await resolveChallengeRecipient(config, 'Fwenk')).toBe('111')
})
