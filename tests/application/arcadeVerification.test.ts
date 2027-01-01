import { describe, expect, it, vi } from 'vitest'
import { arcadeVerificationPending, verifyArcadeScore } from '@/application/playground/arcadeVerification'
import type { AppOverlay } from '@/application/appState'
import type { ArcadeClient } from '@/application/playground/arcadeClient'
import type { ArcadeBoard, ArcadeCard } from '@/domain/playground/arcade'

const card: ArcadeCard = { kind: 'coin-rush', name: 'Gold rush', revision: 'revision1' }
const board: ArcadeBoard = { revision: card.revision, entries: [] }
function arcadeSelection(): Extract<AppOverlay, { type: 'arcade' }> {
  return { type: 'arcade', card, proof: { controls: [] } }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}

function client(submit: ArcadeClient['submit'] = vi.fn(async () => board), ranked = true) {
  return { ranked: vi.fn(() => ranked), submit: vi.fn(submit) }
}

describe('Arcade score verification lifecycle', () => {
  it('shares one pending submission and reports the overlay as pending until it settles', async () => {
    const request = deferred<ArcadeBoard>()
    const api = client(() => request.promise)
    const selection = arcadeSelection()
    const first = verifyArcadeScore(selection, api)

    expect(arcadeVerificationPending(selection)).toBe(true)
    expect(verifyArcadeScore(selection, api)).toBe(first)
    expect(api.submit).toHaveBeenCalledExactlyOnceWith(card, selection.proof)

    request.resolve(board)
    await first
    await Promise.resolve()
    expect(arcadeVerificationPending(selection)).toBe(false)
    expect(verifyArcadeScore(selection, api)).toBe(first)
    expect(api.submit).toHaveBeenCalledTimes(1)
  })

  it('allows an explicit retry after failure and clears the close guard', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(86_400_000 - 1)
    const failed = deferred<ArcadeBoard>()
    const api = client(vi.fn().mockReturnValueOnce(failed.promise).mockResolvedValueOnce(board))
    const selection = arcadeSelection()
    const first = verifyArcadeScore(selection, api)

    expect(arcadeVerificationPending(selection)).toBe(true)
    failed.reject(new Error('offline'))
    await expect(first).rejects.toThrow('offline')
    await Promise.resolve()
    expect(arcadeVerificationPending(selection)).toBe(false)

    clock.mockReturnValue(86_400_000)
    const retry = verifyArcadeScore(selection, api, true)
    clock.mockRestore()
    expect(api.submit).toHaveBeenLastCalledWith(card, selection.proof, 0)
    expect(retry).toBeDefined()
    await expect(retry).resolves.toEqual(board)
    expect(api.submit).toHaveBeenCalledTimes(2)
    expect(arcadeVerificationPending(selection)).toBe(false)
  })

  it('does not start verification for an unranked account or a selection without proof', () => {
    const guest = client(vi.fn(async () => board), false)
    const selection = arcadeSelection()
    const noProof: Extract<AppOverlay, { type: 'arcade' }> = { type: 'arcade', card }

    expect(verifyArcadeScore(selection, guest)).toBeUndefined()
    expect(verifyArcadeScore(noProof, client())).toBeUndefined()
    expect(arcadeVerificationPending(selection)).toBe(false)
  })
})
