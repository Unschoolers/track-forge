import { PLAYER_TUNING_REVISION } from '@/domain/race/playerTuningContract'
import { describe, expect, it } from 'vitest'
import { createArcadeClient } from '@/application/playground/arcadeClient'
import { playgroundAuthor } from '@/application/playground/access'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import type { ArcadeCard } from '@/domain/playground/arcade'
import { decodeArcadeBoard, decodeArcadeCatalog, decodeArcadeLevel } from '@/domain/playground/arcadeWire'
import { starterLevel } from '@/domain/playground/levels'

const card: ArcadeCard = { kind: 'coin-rush', revision: 'revision1', name: 'Gold rush' }
const level = starterLevel('coin-rush', 'desert')
const driver: CloudAccount = { accountKind: 'registered', userId: 'driver', progress: null }
const saved = { id: 'device-private-id', name: card.name, level, createdAt: 1 }
function connection(account: CloudAccount) {
  let epoch = 1
  const routes: string[] = []
  const posted: unknown[] = []
  let response: unknown
  const client = createArcadeClient({
    epoch: () => epoch, owner: () => account.userId,
    request: async (path, init, decode) => {
      routes.push(path)
      if (typeof init.body === 'string') posted.push(JSON.parse(init.body))
      return decode(Response.json(response), account.userId)
    },
  }, () => account)
  return { client, routes, posted, answer: (value: unknown) => { response = value }, rotate: () => { epoch++ } }
}

describe('Arcade account boundary', () => {
  it('keeps draft storage identifiers private and stages a frozen course through the owner account', async () => {
    const { answer, client, posted } = connection({ ...driver, ownerPremium: true })
    answer({ ...card, createdAt: 2 })
    await client.stage(saved)
    expect(posted).toEqual([{ action: 'stage', name: card.name, level }])
    const practiceOnly: CloudAccount = { ...driver, cupPracticeAllowed: true }
    expect(playgroundAuthor(practiceOnly)).toBeUndefined()
  })

  it('sends the local draft identity and generation when staging an edited save', async () => {
    const { answer, client, posted } = connection({ ...driver, ownerPremium: true })
    answer({ ...card, createdAt: 2 })
    const edited = { ...saved, draftKey: 'f5f62be1-014c-4f45-83c7-d9c971b26bbc', generation: 3 }
    await client.stage(edited)
    await client.stage(edited)
    const request = {
      action: 'stage', name: card.name, level,
      draftKey: 'f5f62be1-014c-4f45-83c7-d9c971b26bbc', generation: 3,
    }
    expect(posted).toEqual([request, request])
  })

  it('reads validated published draft generations only for the owner', async () => {
    const { answer, client, routes } = connection({ ...driver, ownerPremium: true })
    const published = [{ draftKey: 'f5f62be1-014c-4f45-83c7-d9c971b26bbc', generation: 3 }]
    answer({ published })
    expect(await client.publishedDrafts()).toEqual(published)
    expect(routes).toEqual(['arcade?drafts=published'])
    answer({ published: [{ draftKey: 'bad', generation: 3 }] })
    await expect(client.publishedDrafts()).rejects.toThrow('Invalid published Arcade draft')
    const member = connection(driver)
    await expect(member.client.publishedDrafts()).rejects.toThrow('Administrator access required')
    expect(member.routes).toEqual([])
  })

  it('exposes no upload operation for ordinary members or guests and cannot post across a changed account', async () => {
    const player = connection(driver)
    await expect(player.client.stage(saved)).rejects.toThrow()
    player.rotate()
    await expect(player.client.submit(card, {})).rejects.toThrow()
    const guest = connection({ ...driver, accountKind: 'guest', ownerPremium: true })
    await expect(guest.client.stage(saved)).rejects.toThrow()
    await expect(guest.client.submit(card, {})).rejects.toThrow()
    expect([...guest.routes, ...player.routes]).toEqual([])
  })

  it('fetches one revision and uploads only recorded controls for verification', async () => {
    const { answer, client, posted, routes } = connection(driver)
    answer({ live: [card] })
    expect(await client.catalog()).toEqual([card])
    answer({ ...card, level })
    expect((await client.course(card)).rules).toEqual(level.rules)
    answer({ revision: card.revision, entries: [] })
    await client.board(card)
    const proof = { version: 1, controls: [[3, 0, 1, 0, 0]] }
    await client.submit(card, proof)
    expect(routes).toEqual(['arcade', 'arcade?kind=coin-rush&revision=revision1', 'arcade?kind=coin-rush&revision=revision1&board=1', 'arcade'])
    expect(posted).toEqual([{ action: 'submit', revision: card.revision, kind: card.kind, proof }])
  })

  it('decodes live cards and the schedule expiry without changing the legacy catalog reader', async () => {
    const { answer, client, routes } = connection(driver)
    answer({ live: [card], refreshAfterMs: 3000, scheduled: [{ ...card, name: 'Hidden draft' }] })
    await expect(client.discovery()).resolves.toEqual({ live: [card], refreshAfterMs: 3000 })
    await expect(client.catalog()).resolves.toEqual([card])
    expect(routes).toEqual(['arcade', 'arcade'])
    answer({ live: [], refreshAfterMs: -1 })
    await expect(client.discovery()).resolves.toEqual({ live: [] })
  })

  it('loads the selected course and board from one account-bound GET', async () => {
    const { answer, client, posted, routes, rotate } = connection(driver)
    const board = { revision: card.revision, entries: [] }
    answer({ course: { ...card, level }, board })
    await expect(client.opening(card)).resolves.toMatchObject({ level: { rules: level.rules }, board })
    rotate()
    await expect(client.opening(card)).rejects.toThrow('Account changed.')
    expect(routes).toEqual(['arcade?kind=coin-rush&revision=revision1&board=with-course'])
    expect(posted).toEqual([])
  })

  it('keeps a valid course when the combined board is unavailable or malformed', async () => {
    const { answer, client } = connection(driver)
    for (const board of [null, { revision: 'old', entries: [] }]) {
      answer({ course: { ...card, level }, board })
      await expect(client.opening(card)).resolves.toMatchObject({ level: { rules: level.rules }, board: null })
    }
    answer({ course: { ...card, revision: 'old', level }, board: null })
    await expect(client.opening(card)).rejects.toThrow('The course has changed.')
  })

  it('accepts verified builds on a shared board and rejects missing or overspent builds', () => {
    const result = { count: 3, timeMs: 2450, distance: 0 }
    const allocation = { speed: 6, acceleration: 5, handling: 5, braking: 4, offroad: 5 }
    const best = { ...result, car: 'red', playerTuning: { revision: PLAYER_TUNING_REVISION, allocation } }
    const board = { revision: card.revision, entries: [{ ...best, name: 'Alex', mine: true }], best }
    expect(decodeArcadeBoard(board, card.revision)).toEqual(board)
    for (const invalid of [result, { ...best, car: 'purple' }, { ...best, playerTuning: { ...best.playerTuning, allocation: { ...allocation, braking: 9 } } }]) {
      expect(() => decodeArcadeBoard({ ...board, best: invalid }, card.revision)).toThrow()
    }
  })

  it('rejects duplicate publication slots, mismatched courses and malformed or obsolete boards', () => {
    expect(() => decodeArcadeCatalog({ live: [card, card] })).toThrow()
    expect(() => decodeArcadeLevel({ ...card, level: starterLevel('time-bomb', 'grass') }, card)).toThrow()
    expect(() => decodeArcadeLevel({ ...card, level, revision: 'old' }, card)).toThrow()
    expect(() => decodeArcadeBoard({ entries: [], revision: 'old' }, card.revision)).toThrow()
    expect(() => decodeArcadeBoard({ entries: [{ count: -1 }], revision: card.revision }, card.revision)).toThrow()
  })
})
