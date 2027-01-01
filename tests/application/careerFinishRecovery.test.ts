import { expect, it, vi } from 'vitest'
import { CareerFinishRecovery, readCareerFinishRejection } from '@/application/progression/careerFinishRecovery'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import type { CloudProgressPort } from '@/application/progression/cloudProgressWire'

it('distinguishes temporary storage contention from a rejected Drift ticket', async () => {
  const conflict = (error: string) => readCareerFinishRejection(Response.json({ error }, { status: 409 }))
  expect(await conflict('Inventory changed; retry.')).toBeUndefined()
  expect(await conflict('No matching Drift run authorization.')).toBeInstanceOf(Error)
  expect(await conflict('Verified Drift finish facts changed.')).toBeInstanceOf(Error)
})

const finish = { raceId: '00000000-0000-4000-8000-000000000000', elapsedMs: 20_000,
  playerTime: 20, competitiveWin: true, recoveryFree: true, ghostBeaten: false }
const receipt = { raceId: finish.raceId, xp: 50, newStars: 0, totalXp: 50 }

function fixture() {
  let owner = 'a'
  let epoch = 1
  let online = true
  const data = new Map<string, string>()
  const storage = { get: (key: string) => data.get(key) ?? null,
    set: (key: string, value: string) => { data.set(key, value); return true },
    remove: (key: string) => { data.delete(key); return true } }
  const send = vi.fn<NonNullable<CloudProgressPort['finishCareerRace']>>()
  const cloud = { snapshot: () => ({ userId: owner }), accountEpoch: () => epoch,
    finishCareerRace: send } as unknown as CloudProgressPort
  const notify = vi.fn()
  const create = () => new CareerFinishRecovery(storage, cloud, () => online, notify)
  return { data, storage, send, notify, create, switchTo: (value: string) => { owner = value; epoch++ },
    online: (value: boolean) => { online = value } }
}

it('persists the complete online finish before sending and recovers it after restart', async () => {
  const f = fixture()
  const first = f.create()
  expect(first.save('a', finish)).toBe(true)
  expect(f.send).not.toHaveBeenCalled()
  first.destroy()
  const restarted = f.create()
  f.send.mockResolvedValue(receipt)
  restarted.retry()
  await vi.waitFor(() => expect(f.notify).toHaveBeenCalledWith('a', receipt))
  expect(f.send).toHaveBeenCalledWith(finish)
  expect(restarted.blocked('a')).toBe(false)
  restarted.destroy()
})

it('keeps an ambiguous lost response and never sends a different account’s pending finish', async () => {
  const f = fixture()
  const recovery = f.create()
  expect(recovery.save('a', finish)).toBe(true)
  f.send.mockRejectedValueOnce(new CloudHttpError('network'))
  recovery.retry()
  await vi.waitFor(() => expect(f.notify).toHaveBeenCalledWith('a'))
  f.switchTo('b')
  recovery.retry()
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(recovery.blocked('a')).toBe(true)
  f.switchTo('a')
  f.send.mockResolvedValueOnce(receipt)
  recovery.retry()
  await vi.waitFor(() => expect(f.notify).toHaveBeenCalledWith('a', receipt))
  recovery.destroy()
})

it('retains update-required and unknown conflicts, but releases a definitive expired ticket', async () => {
  const f = fixture()
  const recovery = f.create()
  recovery.save('a', finish)
  f.send.mockRejectedValueOnce(new CloudHttpError('server', 503))
  recovery.retry()
  await vi.waitFor(() => expect(f.notify).toHaveBeenCalledWith('a'))
  expect(recovery.blocked('a')).toBe(true)
  f.notify.mockClear()
  f.send.mockRejectedValueOnce(new CloudHttpError('http', 426))
  recovery.retry()
  await vi.waitFor(() => expect(f.notify).toHaveBeenCalledWith('a'))
  expect(recovery.blocked('a')).toBe(true)
  const cause = await readCareerFinishRejection(Response.json({ error: 'XP race authorization expired.' }, { status: 409 }))
  f.send.mockRejectedValueOnce(new CloudHttpError('conflict', 409, null, { cause }))
  recovery.retry()
  await vi.waitFor(() => expect(f.notify).toHaveBeenCalledWith('a', undefined, true))
  expect(recovery.blocked('a')).toBe(false)
  recovery.destroy()
})

it('keeps pending data on storage acknowledgement failure and on account switch during a response', async () => {
  const f = fixture()
  const recovery = f.create()
  recovery.save('a', finish)
  let resolve!: (value: typeof receipt) => void
  f.send.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  recovery.retry()
  f.switchTo('b')
  resolve(receipt)
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
  expect(recovery.blocked('a')).toBe(true)
  f.switchTo('a')
  vi.spyOn(f.storage, 'remove').mockReturnValue(false)
  f.send.mockResolvedValueOnce(receipt)
  await vi.waitFor(() => { recovery.retry(); expect(f.send).toHaveBeenCalledTimes(2) })
  await vi.waitFor(() => expect(f.notify).toHaveBeenCalledWith('a'))
  expect(recovery.blocked('a')).toBe(true)
  recovery.destroy()
})

it('does not send when the pending finish cannot be saved and fails closed on corrupt storage', () => {
  const f = fixture()
  const recovery = f.create()
  vi.spyOn(f.storage, 'set').mockReturnValue(false)
  expect(recovery.save('a', finish)).toBe(false)
  expect(f.send).not.toHaveBeenCalled()
  f.data.set('trackforge-career-pending-v1:a', '{bad')
  expect(recovery.blocked('a')).toBe(true)
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  recovery.retry()
  expect(f.send).not.toHaveBeenCalled()
  warning.mockRestore()
  recovery.destroy()
})

it('blocks a new authorization when the pending record cannot be read', () => {
  const f = fixture()
  const storage = { ...f.storage, getChecked: () => ({ ok: false as const }) }
  const cloud = { snapshot: () => ({ userId: 'a' }), finishCareerRace: f.send } as unknown as CloudProgressPort
  const recovery = new CareerFinishRecovery(storage, cloud, () => true, f.notify)
  expect(recovery.blocked('a')).toBe(true)
  expect(recovery.save('a', finish)).toBe(false)
  recovery.retry()
  expect(f.send).not.toHaveBeenCalled()
  recovery.destroy()
})

it('isolates rehearsal finishes from live pending storage across scope switches', async () => {
  const f = fixture()
  let runId: string | undefined
  let epoch = 1
  const cloud = { snapshot: () => ({ userId: 'a' }), accountEpoch: () => epoch,
    rehearsalKey: () => runId, finishCareerRace: f.send } as unknown as CloudProgressPort
  const recovery = new CareerFinishRecovery(f.storage, cloud, () => true, f.notify)
  expect(recovery.save('a', finish)).toBe(true)
  const live = [...f.data]
  runId = 'run-a'; epoch++
  expect(recovery.blocked('a')).toBe(false)
  expect(recovery.save('a', finish)).toBe(true)
  expect([...f.data]).toEqual(live)
  let resolve!: (value: typeof receipt) => void
  f.send.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  recovery.retry()
  runId = undefined; epoch++
  resolve(receipt)
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce())
  expect([...f.data]).toEqual(live)
  expect(recovery.blocked('a')).toBe(true)
  expect(f.notify).not.toHaveBeenCalledWith('a', receipt)
  recovery.destroy()
})

it('rejects a rehearsal finish captured before expiry instead of saving it to live storage', () => {
  const f = fixture()
  let epoch = 1
  let runId: string | undefined = 'run-a'
  const cloud = { snapshot: () => ({ userId: 'a' }), accountEpoch: () => epoch,
    rehearsalKey: () => runId, finishCareerRace: f.send } as unknown as CloudProgressPort
  const recovery = new CareerFinishRecovery(f.storage, cloud, () => true, f.notify)
  const capturedEpoch = epoch
  runId = undefined
  epoch++
  expect(recovery.save('a', finish, capturedEpoch)).toBe(false)
  expect(f.data.size).toBe(0)
  recovery.destroy()
})
