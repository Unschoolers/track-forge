import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHomeDialogue } from '@/application/homeDialogue'
import { RACER_REPLY_DELAY_MS } from '@/application/racerReply'
import type { PlayerDialogueMemory } from '@/domain/dialogue/playerMemory'
import type { KeyValueStore } from '@/application/ports/storage'
import { BUNDLED_RACERS } from '@/domain/dialogue/identity'
import type { DialogueMemory } from '@/domain/dialogue/memory'
import { BrowserDialogueRepository } from '@/infrastructure/storage/dialogueRepository'

const racer = 'blue-racer'
const profile = { voice: 'cool' as const, topic: 'racing' as const }

function memory(id: number, story = 'late-apex'): DialogueMemory {
	return {
		id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
		at: id,
		story,
		tone: 'optimistic',
		voice: 'cool',
	}
}

function memoryStore(): KeyValueStore {
	const values = new Map<string, string>()
	return {
		get: (key) => values.get(key) ?? null,
		set: (key, value) => {
			values.set(key, value)
			return true
		},
		remove: (key) => values.delete(key),
	}
}

function deferred<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

function setup(storage = memoryStore()) {
	let owner: string | undefined = 'owner-a'
	let online = true
	let summary: PlayerDialogueMemory | undefined
	let generatedId = 0
	let now = 100
	let respond: (
		_id: string,
		_entries: readonly DialogueMemory[],
	) => Promise<readonly DialogueMemory[]> = async (_id, entries) => entries
	const store = new BrowserDialogueRepository(storage)
	const readProfile = vi.fn(async () => profile)
	const sync = vi.fn((id: string, entries: readonly DialogueMemory[]) =>
		respond(id, entries),
	)
	const uuid = vi.fn(
		() => `00000000-0000-4000-8000-${String(++generatedId).padStart(12, '0')}`,
	)
	const dialogue = createHomeDialogue({
		owner: () => owner,
		online: () => online,
		readProfile,
		readMemory: () => summary,
		sync,
		store,
		draw: () => 0,
		uuid,
		now: () => now,
	})
	return {
		dialogue,
		store,
		readProfile,
		sync,
		uuid,
    setMemory: (next: PlayerDialogueMemory) => { summary = next },
		setOwner: (next: string | undefined) => {
			owner = next
		},
		setOnline: (next: boolean) => {
			online = next
		},
		setNow: (next: number) => {
			now = next
		},
		respondWith: (next: typeof respond) => {
			respond = next
		},
	}
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => vi.useRealTimers())

describe('home dialogue', () => {
  it('reads the same live account facts across racers and refreshes every new exchange', async () => {
    const app = setup()
    app.setMemory({ markdown: '## Past\n- Weekly Cup rank 1 of 18.', fact: { kind: 'cup', rank: 1, entrants: 18, week: 1 } })
    const first = await app.dialogue.open(racer)
    expect(first?.exchange.opening).toContain('P1 of 18')
    const other = await app.dialogue.open('red-racer')
    expect(other?.exchange.opening).toContain('P1 of 18')
    app.setMemory({ markdown: '## Now\n- Career level 4.', fact: { kind: 'career', level: 4 } })
    app.dialogue.leave()
    const next = await app.dialogue.open('green-racer')
    expect(next?.exchange.opening.toLowerCase()).toContain('level 4')
    next?.expand()
    next?.answer('optimistic')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(next?.ending).toBe(next?.exchange.choices.find(item => item.tone === 'optimistic')?.reaction)
  })

  it('shows the writing beat before revealing the authored reaction and recording the selected tone once', async () => {
    const app = setup()
    app.respondWith(async (_id, entries) => entries)
    const chat = await app.dialogue.open(racer)
    const selected = chat?.exchange.choices.find(item => item.tone === 'sarcastic')
    expect(selected?.reaction).toBeTruthy()
    chat?.expand()
    chat?.answer('sarcastic')
    expect(chat?.step.kind).toBe('writing')
    expect(chat?.ending).toBeUndefined()
    expect(app.store.load('owner-a', racer)).toEqual([])
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS - 1)
    expect(chat?.step.kind).toBe('writing')
    expect(app.uuid).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(chat?.step.kind).toBe('end')
    expect(chat?.ending).toBe(selected?.reaction)
    expect(app.store.load('owner-a', racer)).toMatchObject([{ tone: 'sarcastic' }])
    await expect(app.dialogue.open('red-racer')).resolves.toBeUndefined()
  })

  it('lets the player retry a failed save and persists the choice before revealing the reaction', async () => {
    const storage = memoryStore()
    vi.spyOn(storage, 'set').mockReturnValueOnce(false)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const app = setup(storage)
    app.setOnline(false)
    const chat = await app.dialogue.open(racer)
    if (!chat) throw new Error('Expected a dialogue exchange.')
    const savedAtReveal = vi.fn(() => new BrowserDialogueRepository(storage).load('owner-a', racer))
    chat.observe(() => { if (chat.ending) savedAtReveal() }, new AbortController().signal)

    chat.expand()
    chat.answer('angry')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(chat.step.kind).toBe('reply')
    expect(chat.saveError).toBe(true)
    expect(chat.ending).toBeUndefined()
    expect(app.store.load('owner-a', racer)).toEqual([])
    expect(app.store.pending('owner-a', racer)).toEqual([])
    expect(savedAtReveal).not.toHaveBeenCalled()

    chat.answer('sarcastic')
    expect(chat.saveError).toBe(false)
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    const saved = { ...memory(1, chat.exchange.story), at: 100, tone: 'sarcastic' }
    expect(savedAtReveal.mock.results[0]?.value).toEqual([saved])
    expect(app.store.pending('owner-a', racer)).toEqual([saved])
    expect(app.uuid).toHaveBeenCalledOnce()
    await expect(app.dialogue.open('red-racer')).resolves.toBeUndefined()
    warning.mockRestore()
  })

  it('rejects a new answer for an exchange whose account has changed', async () => {
    const app = setup()
    const chat = await app.dialogue.open(racer)
    chat?.expand()
    app.setOwner('owner-b')
    chat?.answer('optimistic')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(chat?.ending).toBeUndefined()
    expect(app.store.load('owner-a', racer)).toEqual([])
    expect(app.store.load('owner-b', racer)).toEqual([])
  })

  it('discards an unfinished reply when the account changes during the writing beat', async () => {
    const app = setup()
    const chat = await app.dialogue.open(racer)
    chat?.expand()
    chat?.answer('optimistic')
    expect(chat?.step.kind).toBe('writing')
    app.setOwner('owner-b')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(chat?.ending).toBeUndefined()
    expect(app.uuid).not.toHaveBeenCalled()
    expect(app.store.load('owner-a', racer)).toEqual([])
    expect(app.store.load('owner-b', racer)).toEqual([])
  })

	it('reuses one exchange across Home re-renders for the boot', async () => {
		const app = setup()
		const first = await app.dialogue.open(racer)
		const rerendered = await app.dialogue.open(racer)

		expect(rerendered).toBe(first)
		expect(app.readProfile).toHaveBeenCalledOnce()
		expect(app.sync).toHaveBeenCalledOnce()
		expect(first?.ending).toBeUndefined()
	})

	it('records only the first answer when a response is submitted twice', async () => {
		const app = setup()
		const chat = await app.dialogue.open(racer)
		const upload = deferred<readonly DialogueMemory[]>()
		app.respondWith(() => upload.promise)
		if (!chat) throw new Error('Expected a dialogue exchange.')
		const expected = { ...memory(1, chat.exchange.story), at: 100 }
		const reaction = chat.exchange.choices.find(
			(choice) => choice.tone === 'optimistic',
		)?.reaction

		chat.expand()
		chat.answer('optimistic')
		chat.answer('angry')
		expect(app.uuid).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
		expect(chat.step.kind).toBe('end')
		expect(chat.ending).toBe(reaction)
		expect(app.uuid).toHaveBeenCalledOnce()
		expect(app.store.load('owner-a', racer)).toEqual([expected])
		upload.resolve([expected])
	})

	it('dismisses without writing a reply', async () => {
		const app = setup()
		const chat = await app.dialogue.open(racer)
		chat?.dismiss()

		expect(app.store.load('owner-a', racer)).toEqual([])
		expect(app.uuid).not.toHaveBeenCalled()
		await expect(app.dialogue.open(racer)).resolves.toBeUndefined()
	})

	it('dismisses an unfinished reply without creating a history entry or waiting for a response', async () => {
		const app = setup()
		const chat = await app.dialogue.open(racer)
		chat?.expand()
		chat?.answer('optimistic')
		expect(chat?.step.kind).toBe('writing')
		chat?.dismiss()
		await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
		expect(chat?.ending).toBeUndefined()
		expect(app.store.load('owner-a', racer)).toEqual([])
		expect(app.uuid).not.toHaveBeenCalled()
		await expect(app.dialogue.open(racer)).resolves.toBeUndefined()
	})

	it('ignores an in-flight cloud restore after the account switches', async () => {
		const app = setup()
		const restore = deferred<readonly DialogueMemory[]>()
		app.respondWith(() => restore.promise)
		const opening = app.dialogue.open(racer)
		app.setOwner('owner-b')
		restore.resolve([memory(2)])

		await expect(opening).resolves.toBeUndefined()
		expect(app.store.load('owner-a', racer)).toEqual([])
		expect(app.store.load('owner-b', racer)).toEqual([])
	})

	it('uses restored cloud history to avoid repeating its latest story', async () => {
		const app = setup()
		app.respondWith(async () => [memory(3)])
		const chat = await app.dialogue.open(racer)

		expect(app.store.load('owner-a', racer)).toEqual([memory(3)])
		expect(chat?.exchange.story).not.toBe('late-apex')
	})

	it('opens after 850 ms while a pending upload continues and reconciles later', async () => {
		const app = setup()
		app.setNow(200)
		app.store.append('owner-a', racer, memory(4))
		const upload = deferred<readonly DialogueMemory[]>()
		app.respondWith((_id, entries) => {
			expect(entries).toEqual([memory(4)])
			return upload.promise
		})
		const opening = app.dialogue.open(racer)
		await vi.advanceTimersByTimeAsync(850)
		const chat = await opening

		expect(chat).toBeDefined()
		expect(app.store.pending('owner-a', racer)).toEqual([memory(4)])
		upload.resolve([memory(4)])
		await app.dialogue.flush()
		expect(app.store.pending('owner-a', racer)).toEqual([])
	})

	it('keeps one reply UUID while offline and retries it after reconnecting', async () => {
		const app = setup()
		app.setOnline(false)
		app.setNow(500)
		const chat = await app.dialogue.open(racer)
		const story = chat?.exchange.story

		chat?.expand()
		chat?.answer('sarcastic')
		await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
		expect(chat?.step.kind).toBe('end')
		expect(app.sync).not.toHaveBeenCalled()
		const pending = app.store.pending('owner-a', racer)
		expect(pending).toHaveLength(1)
		expect(pending[0]).toMatchObject({
			id: '00000000-0000-4000-8000-000000000001',
			at: 500,
			story,
			tone: 'sarcastic',
		})

		app.setOnline(true)
		await app.dialogue.flush()
		expect(app.sync).toHaveBeenCalledOnce()
		expect(app.sync.mock.calls[0]?.[1]).toEqual(pending)
		expect(app.uuid).toHaveBeenCalledOnce()
		expect(app.store.pending('owner-a', racer)).toEqual([])
	})

  it.each([
    { method: 'GET', previouslySynced: true },
    { method: 'POST', previouslySynced: false },
  ])('preserves a completed abandoned-race answer after restart and stale $method history', async ({ previouslySynced }) => {
    const storage = memoryStore()
    const initial = setup(storage)
    const race: PlayerDialogueMemory = {
      markdown: '## Past\n- Left the race at Overlook.',
      fact: { kind: 'race', track: 'Overlook', outcome: 'abandoned', at: 90 },
    }
    initial.setMemory(race)
    initial.setOnline(previouslySynced)
    const prior = await initial.dialogue.open(racer)
    expect(prior?.exchange.story).toBe('player-race-abandoned')
    prior?.expand()
    prior?.answer('optimistic')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(prior?.step.kind).toBe('end')
    initial.dialogue.leave()
    const saved = { ...memory(1, 'player-race-abandoned'), at: 100 }

    const restarted = setup(storage)
    restarted.respondWith(async () => [])
    restarted.setMemory(race)
    const sameRace = await restarted.dialogue.open(racer)
    expect(restarted.sync).toHaveBeenCalledExactlyOnceWith(racer, previouslySynced ? [] : [saved])
    expect(sameRace?.exchange.story).not.toBe('player-race-abandoned')
    expect(new BrowserDialogueRepository(storage).pending('owner-a', racer)).toEqual([saved])

    restarted.respondWith(async (_id, entries) => entries)
    await restarted.dialogue.flush()
    expect(restarted.sync).toHaveBeenLastCalledWith(racer, [saved])
    expect(restarted.store.pending('owner-a', racer)).toEqual([])

    restarted.dialogue.leave()
    restarted.setMemory({ ...race, fact: { kind: 'race', track: 'Overlook', outcome: 'abandoned', at: 110 } })
    const nextRace = await restarted.dialogue.open(racer)
    expect(nextRace?.exchange.story).toBe('player-race-abandoned')
  })
})

it('rejects a stale answer and dismissal after leaving Home and reopening the same racer', async () => {
  const app = setup()
  const old = await app.dialogue.open(racer)
  old?.expand()
  app.dialogue.leave()
  // leave() stops the old chat asynchronously. The session identity must reject a
  // stale action even before that cleanup runs, and after another chat opens.
  old?.answer('angry')
  const next = await app.dialogue.open(racer)
  expect(next).toBeDefined()
  expect(next).not.toBe(old)
  old?.answer('angry')
  old?.dismiss()
  await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
  expect(old?.ending).toBeUndefined()
  expect(app.store.load('owner-a', racer)).toEqual([])
  next?.expand()
  next?.answer('sarcastic')
  await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
  expect(next?.step.kind).toBe('end')
  expect(app.uuid).toHaveBeenCalledOnce()
  expect(app.store.load('owner-a', racer)).toMatchObject([{ tone: 'sarcastic' }])
})

it('cancels the writing beat on leaving Home without consuming its replacement exchange', async () => {
  const app = setup()
  const old = await app.dialogue.open(racer)
  old?.expand()
  old?.answer('angry')
  expect(old?.step.kind).toBe('writing')
  app.dialogue.leave()
  const next = await app.dialogue.open(racer)
  await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
  expect(old?.ending).toBeUndefined()
  expect(app.uuid).not.toHaveBeenCalled()
  expect(app.store.load('owner-a', racer)).toEqual([])
  next?.expand()
  next?.answer('sarcastic')
  await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
  expect(next?.step.kind).toBe('end')
  expect(app.store.load('owner-a', racer)).toMatchObject([{ tone: 'sarcastic' }])
})

describe('curated racer replies', () => {
  it.each([
    {
      tone: 'optimistic',
      choice: 'The crew gets the credit.',
      reply: "Put your crew's names on the pit board for our next rematch!",
    },
    {
      tone: 'pessimistic',
      choice: 'I got lucky at the right time.',
      reply: "Luck didn't work the pedals for you to earn P1 of 18.",
    },
  ] as const)('uses the specific Cup winner reply for $tone without persisting prose', async ({ tone, choice, reply }) => {
    const app = setup()
    app.setMemory({
      markdown: '## Past\n- Weekly Cup rank 1 of 18.',
      fact: { kind: 'cup', rank: 1, entrants: 18, week: 20801 },
    })
    const chat = await app.dialogue.open(BUNDLED_RACERS.blue)
    expect(chat?.exchange.story).toBe('player-cup-first')
    expect(chat?.exchange.opening).toContain('P1 of 18')
    expect(chat?.exchange.choices.find(item => item.tone === tone)?.text).toBe(choice)
    chat?.expand()
    chat?.answer(tone)
    expect(chat?.step.kind).toBe('writing')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(chat?.ending).toBe(reply)
    expect(app.store.load('owner-a', BUNDLED_RACERS.blue)).toEqual([
      { ...memory(1, 'player-cup-first'), tone, at: 100 },
    ])
  })

  it('does not use the winner reply if the actual placement changes', async () => {
    const app = setup()
    app.setMemory({
      markdown: '## Past\n- Weekly Cup rank 2 of 18.',
      fact: { kind: 'cup', rank: 2, entrants: 18, week: 20801 },
    })
    const chat = await app.dialogue.open(BUNDLED_RACERS.blue)
    expect(chat?.exchange.opening).toContain('P2 of 18')
    expect(chat?.exchange.story).toBe('player-cup-place')
    chat?.expand()
    chat?.answer('pessimistic')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(chat?.ending).toBe('Check the sectors that cost you time before the next Cup.')
    expect(chat?.ending).not.toContain('P1')
  })

  it('uses a curated signature-story reply even without any player facts', async () => {
    const app = setup()
    const chat = await app.dialogue.open(BUNDLED_RACERS.blue)
    expect(chat?.exchange.story).toBe('blue-counts-in-fours')
    chat?.expand()
    chat?.answer('optimistic')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(chat?.ending).toBe('Save beat four for unwinding the wheel as you leave the bend!')
  })

  it('preserves the actual recalled-choice reply instead of using a signature story bank line', async () => {
    const app = setup()
    const history = [
      memory(11, 'blue-counts-in-fours'),
      memory(12),
      memory(13),
      memory(14),
    ]
    app.respondWith(async (_id, entries) => [...history, ...entries])
    const chat = await app.dialogue.open(BUNDLED_RACERS.blue)
    expect(chat?.exchange.story).toBe('blue-counts-in-fours')
    expect(chat?.exchange.recalled).toBe('optimistic')
    chat?.expand()
    chat?.answer('optimistic')
    await vi.advanceTimersByTimeAsync(RACER_REPLY_DELAY_MS)
    expect(chat?.ending).toBe('That’s the answer I hoped for.')
    expect(app.store.load('owner-a', BUNDLED_RACERS.blue).at(-1)).toMatchObject({
      story: 'blue-counts-in-fours',
      recalled: 'optimistic',
      tone: 'optimistic',
    })
  })
})
