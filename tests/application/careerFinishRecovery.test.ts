import { expect, it, vi } from 'vitest'
import { CareerFinishRecovery, PendingFinishRecovery, readCareerFinishRejection } from '@/application/progression/careerFinishRecovery'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import type { CloudProgressPort } from '@/application/progression/cloudProgressWire'
import { decodePendingDrift, hasNewerDriftProof, type SoloDriftClient } from '@/application/progression/soloDriftTransport'
import type { KeyValueStore } from '@/application/ports/storage'

it('distinguishes temporary storage contention from a rejected Drift ticket', async () => {
  const conflict = (error: string) => readCareerFinishRejection(Response.json({ error }, { status: 409 }))
  expect(await conflict('Inventory changed; retry.')).toBeUndefined()
  expect(await conflict('No matching Drift run authorization.')).toBeInstanceOf(Error)
  expect(await conflict('Verified Drift finish facts changed.')).toBeInstanceOf(Error)
})

const finish = { raceId: '00000000-0000-4000-8000-000000000000', elapsedMs: 20_000,
  playerTime: 20, competitiveWin: true, recoveryFree: true, ghostBeaten: false }
const receipt = { raceId: finish.raceId, xp: 50, newStars: 0, totalXp: 50 }
const careerPending = 'trackforge-career-pending-v1:a'
const careerRecovery = 'trackforge-career-pending-v1:recovery:a:1'
const driftMode = 'trackforge-solo-drift-pending-v1'
const driftPending = `${driftMode}:a`
const driftRecovery = `${driftMode}:recovery:a:1`
const malformed = '{ "version": 1, "finish": {} }  '
const valid = JSON.stringify({ version: 1, finish })

function fixture() {
  let owner = 'a'
  let epoch = 1
  let online = true
  let runId: string | undefined
  const data = new Map<string, string>()
  const storage = { get: (key: string) => data.get(key) ?? null,
    getChecked: (key: string): ReturnType<NonNullable<KeyValueStore['getChecked']>> => ({ ok: true, value: data.get(key) ?? null }),
    set: (key: string, value: string) => { data.set(key, value); return true },
    remove: (key: string) => { data.delete(key); return true } }
  const send = vi.fn<NonNullable<CloudProgressPort['finishCareerRace']>>()
  const sendDrift = vi.fn<SoloDriftClient['finish']>()
  const cloud = { snapshot: () => ({ userId: owner, progress: null }), accountEpoch: () => epoch,
    rehearsalKey: () => runId, finishCareerRace: send }
  const notify = vi.fn()
  const create = () => new CareerFinishRecovery(storage, cloud, () => online, notify)
  const drift = () => new PendingFinishRecovery(storage, cloud, () => online, notify, {
    key: driftMode, decode: decodePendingDrift, hasNewerVersion: hasNewerDriftProof, send: sendDrift, definitive: () => false,
  })
  return { data, storage, send, sendDrift, notify, create, drift, cloud, switchTo: (value: string) => { owner = value; epoch++ },
    online: (value: boolean) => { online = value }, rehearse: (value: string | undefined) => { runId = value; epoch++ } }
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
  f.data.set(careerPending, '{bad')
  expect(recovery.blocked('a')).toBe(true)
  recovery.retry()
  expect(f.send).not.toHaveBeenCalled()
  expect(f.data.get(careerPending)).toBe('{bad')
  recovery.destroy()
})

it('blocks a new authorization when the pending record cannot be read', () => {
  const f = fixture()
  const storage = { ...f.storage, getChecked: () => ({ ok: false as const }) }
  const recovery = new CareerFinishRecovery(storage, f.cloud, () => true, f.notify)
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
  const cloud = { ...f.cloud, accountEpoch: () => epoch, rehearsalKey: () => runId }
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
  const cloud = { ...f.cloud, accountEpoch: () => epoch, rehearsalKey: () => runId }
  const recovery = new CareerFinishRecovery(f.storage, cloud, () => true, f.notify)
  const capturedEpoch = epoch
  runId = undefined
  epoch++
  expect(recovery.save('a', finish, capturedEpoch)).toBe(false)
  expect(f.data.size).toBe(0)
  recovery.destroy()
})

it.each([malformed, '{bad JSON\n', ''])('backs up the exact corrupt Career bytes %j before allowing the next valid send', async raw => {
  const f = fixture()
  const recovery = f.create()
  const otherAccount = 'trackforge-career-pending-v1:b'
  f.data.set(careerPending, raw)
  f.data.set(otherAccount, valid)
  f.data.set(driftPending, malformed)
  expect(recovery.save('a', finish)).toBe(false)
  recovery.retry()
  expect(f.data.get(careerRecovery)).toBe(raw)
  expect(recovery.blocked('a')).toBe(false)
  expect(f.data.get(otherAccount)).toBe(valid)
  expect(f.data.get(driftPending)).toBe(malformed)
  expect(f.send).not.toHaveBeenCalled()
  expect(f.notify).not.toHaveBeenCalled()

  expect(recovery.save('a', finish)).toBe(true)
  f.send.mockResolvedValueOnce(receipt)
  recovery.retry()
  await recovery.inFlight()
  expect(f.send).toHaveBeenCalledExactlyOnceWith(finish)
  expect(f.notify).toHaveBeenCalledExactlyOnceWith('a', receipt)
  expect(f.data.get(careerRecovery)).toBe(raw)
  expect(recovery.blocked('a')).toBe(false)
  recovery.destroy()
})

it('backs up malformed Drift separately and leaves a newer Drift proof or pending envelope in place', () => {
  const f = fixture()
  const drift = f.drift()
  const career = f.create()
  const newerCareer = JSON.stringify({ version: 2, finish: {} })
  const newerDrift = JSON.stringify({ version: 1, finish: { proof: { version: 2 } } })
  f.data.set(careerPending, newerCareer)
  f.data.set(driftPending, newerDrift)
  career.retry()
  drift.retry()
  expect([...f.data]).toEqual([[careerPending, newerCareer], [driftPending, newerDrift]])
  expect(career.blocked('a')).toBe(true)
  expect(drift.blocked('a')).toBe(true)
  f.data.set(driftPending, malformed)
  drift.retry()
  expect(f.data.get(driftRecovery)).toBe(malformed)
  expect(f.data.get(careerPending)).toBe(newerCareer)
  expect(drift.blocked('a')).toBe(false)
  expect(f.sendDrift).not.toHaveBeenCalled()
  expect(f.send).not.toHaveBeenCalled()
  drift.destroy()
  career.destroy()
})

it('keeps distinct backups and reuses the exact backup after a failed pending removal', () => {
  const f = fixture()
  const recovery = f.create()
  const remove = vi.spyOn(f.storage, 'remove').mockReturnValueOnce(false)
  const write = vi.spyOn(f.storage, 'set')
  f.data.set(careerPending, malformed)
  f.data.set(careerRecovery, 'earlier corrupt record')
  recovery.retry()
  const nextBackup = 'trackforge-career-pending-v1:recovery:a:2'
  expect(recovery.blocked('a')).toBe(true)
  expect(f.data.get(careerRecovery)).toBe('earlier corrupt record')
  expect(f.data.get(nextBackup)).toBe(malformed)
  recovery.retry()
  expect(recovery.blocked('a')).toBe(false)
  expect(write).toHaveBeenCalledExactlyOnceWith(nextBackup, malformed)
  expect(remove).toHaveBeenCalledTimes(2)
  recovery.destroy()
})

it.each(['backup read', 'backup write', 'backup acknowledgement', 'backup verification', 'pending verification'] as const)('leaves malformed pending data when %s fails', failure => {
  const f = fixture()
  const recovery = f.create()
  f.data.set(careerPending, malformed)
  const read = f.storage.getChecked
  vi.spyOn(f.storage, 'getChecked').mockImplementation(key => {
    if (key === careerRecovery && failure === 'backup read') return { ok: false }
    if (failure === 'backup verification' && key === careerRecovery && f.data.has(key)) return { ok: false }
    if (failure === 'pending verification' && key === careerPending && f.data.has(careerRecovery)) return { ok: false }
    return read(key)
  })
  const write = vi.spyOn(f.storage, 'set')
  if (failure === 'backup write') write.mockReturnValue(false)
  if (failure === 'backup acknowledgement') write.mockReturnValue(true)
  const remove = vi.spyOn(f.storage, 'remove')
  recovery.retry()
  expect(f.data.get(careerPending)).toBe(malformed)
  expect(recovery.blocked('a')).toBe(true)
  expect(remove).not.toHaveBeenCalled()
  expect(write).toHaveBeenCalledTimes(failure === 'backup read' ? 0 : 1)
  expect(f.send).not.toHaveBeenCalled()
  recovery.destroy()
})

it('preserves a backup written after the first checked slot read', () => {
  const f = fixture()
  const recovery = f.create()
  f.data.set(careerPending, malformed)
  const read = f.storage.getChecked
  vi.spyOn(f.storage, 'getChecked').mockImplementation(key => {
    const saved = read(key)
    if (key === careerRecovery) f.data.set(key, 'newer backup')
    return saved
  })
  recovery.retry()
  expect(recovery.blocked('a')).toBe(true)
  expect(f.data.get(careerRecovery)).toBe('newer backup')
  expect(f.data.get(careerPending)).toBe(malformed)
  expect(f.send).not.toHaveBeenCalled()
  recovery.destroy()
})

it.each(['owner', 'epoch', 'rehearsal', 'pending bytes'] as const)('rechecks %s after writing the recovery backup', changed => {
  const f = fixture()
  const recovery = f.create()
  f.data.set(careerPending, malformed)
  const write = f.storage.set
  vi.spyOn(f.storage, 'set').mockImplementation((key, value) => {
    const saved = write(key, value)
    if (changed === 'owner') f.switchTo('b')
    else if (changed === 'epoch') f.switchTo('a')
    else if (changed === 'rehearsal') f.rehearse('run-a')
    else f.data.set(careerPending, valid)
    return saved
  })
  const remove = vi.spyOn(f.storage, 'remove')
  recovery.retry()
  expect(f.data.get(careerRecovery)).toBe(malformed)
  expect(f.data.get(careerPending)).toBe(changed === 'pending bytes' ? valid : malformed)
  expect(remove).not.toHaveBeenCalled()
  expect(f.send).not.toHaveBeenCalled()
  recovery.destroy()
})

it('leaves malformed rehearsal data in memory without touching live storage', () => {
  const f = fixture()
  const recovery = f.create()
  f.data.set(careerPending, malformed)
  f.rehearse('run-a')
  expect(recovery.save('a', { ...finish, elapsedMs: 0 })).toBe(true)
  recovery.retry()
  expect(recovery.blocked('a')).toBe(true)
  expect([...f.data]).toEqual([[careerPending, malformed]])
  expect(f.send).not.toHaveBeenCalled()
  recovery.destroy()
})

it('keeps a valid finish saved by another tab while waiting for the recovery lock', async () => {
  const f = fixture()
  f.data.set(careerPending, malformed)
  const withExclusiveAccess = vi.fn(async (key: string, action: () => void) => {
    await Promise.resolve()
    f.data.set(key, valid)
    action()
  })
  const recovery = new CareerFinishRecovery({ ...f.storage, withExclusiveAccess }, f.cloud, () => true, f.notify)
  recovery.retry()
  recovery.retry()
  await recovery.inFlight()
  expect(withExclusiveAccess).toHaveBeenCalledExactlyOnceWith(careerPending, expect.any(Function))
  expect([...f.data]).toEqual([[careerPending, valid]])
  expect(f.send).not.toHaveBeenCalled()
  recovery.destroy()
})
