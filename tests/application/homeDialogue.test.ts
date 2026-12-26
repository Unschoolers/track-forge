import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHomeDialogue } from '@/application/homeDialogue'
import type { ReplyWriter } from '@/application/racerReply'
import type { KeyValueStore } from '@/application/ports/storage'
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

const writer: ReplyWriter = async () => 'I’ll meet you at the next corner!'
function setup(write: ReplyWriter = writer) {
	let owner: string | undefined = 'owner-a'
	let online = true
	let generatedId = 0
	let now = 100
	let respond: (
		_id: string,
		_entries: readonly DialogueMemory[],
	) => Promise<readonly DialogueMemory[]> = async () => []
	const store = new BrowserDialogueRepository(memoryStore())
	const readProfile = vi.fn(async () => profile)
	const sync = vi.fn((id: string, entries: readonly DialogueMemory[]) =>
		respond(id, entries),
	)
	const uuid = vi.fn(
		() => `00000000-0000-4000-8000-${String(++generatedId).padStart(12, '0')}`,
	)
	const dialogue = createHomeDialogue({
    model: { cached: async () => write, install: async () => write },
		owner: () => owner,
		online: () => online,
		readProfile,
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

afterEach(() => vi.useRealTimers())

describe('home dialogue', () => {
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
		const write = vi.fn(writer)
		const app = setup(write)
		const upload = deferred<readonly DialogueMemory[]>()
		app.respondWith(() => upload.promise)
		const chat = await app.dialogue.open(racer)
		if (!chat) throw new Error('Expected a dialogue exchange.')
		const expected = { ...memory(1, chat.exchange.story), at: 100 }
		const firstText = chat.exchange.choices.find(
			(choice) => choice.tone === 'optimistic',
		)?.text

		chat.expand()
		chat.answer('optimistic')
		chat.answer('angry')
		await vi.waitFor(() => expect(chat.step.kind).toBe('end'))

		expect(chat.ending).toBe('I’ll meet you at the next corner!')
		expect(write.mock.calls[0]?.[0]).toEqual({
			racer,
			exchange: { voice: chat.exchange.voice, opening: chat.exchange.opening },
			choice: { tone: 'optimistic', text: firstText },
		})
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
		vi.useFakeTimers()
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
		await vi.waitFor(() => expect(chat?.step.kind).toBe('end'))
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
})

it('releases inference on leaving Home and ignores a late result', async () => {
  const reply = deferred<string>()
  const write = vi.fn<ReplyWriter>(() => reply.promise)
  const app = setup(write)
  const chat = await app.dialogue.open(racer)
  chat?.expand()
  chat?.answer('angry')
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
  app.dialogue.leave()
  await Promise.resolve()
  expect(write.mock.calls[0]?.[1].aborted).toBe(true)
  reply.resolve('Too late.')
  await reply.promise
  expect(app.uuid).not.toHaveBeenCalled()
  expect(chat?.ending).toBeUndefined()
})
