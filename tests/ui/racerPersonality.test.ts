// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUNDLED_RACERS } from '@/domain/dialogue/identity'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { createPersonalityEditor } from '@/ui/admin/contentStudio/racerPersonality'

const racer = BUNDLED_RACERS.blue
const record = (
	revision = 4,
	personality: { voice: string; topic: string } | null = null,
	id = racer,
) => ({ id, revision, personality })
const tick = async () => {
	await Promise.resolve()
	await Promise.resolve()
}
const click = (root: HTMLElement, action: string) =>
	root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
function controls(root: HTMLElement): [HTMLSelectElement, HTMLSelectElement] {
	const selects = root.querySelectorAll<HTMLSelectElement>('select')
	const voice = selects.item(0)
	const topic = selects.item(1)
	if (!voice || !topic) throw new Error('Missing personality controls')
	return [voice, topic]
}

afterEach(() => {
	document.body.replaceChildren()
	vi.restoreAllMocks()
})

function setup(
	request: (body?: Record<string, unknown>, route?: string) => Promise<unknown>,
) {
	const client = createRacerClient(request)
	const editor = createPersonalityEditor(client, racer)
	document.body.append(editor.trigger, editor.root)
	editor.trigger.click()
	return { client, editor }
}

describe('Racer personality editor', () => {
	it('loads Blue’s bundled voice on open and previews choices without writing', async () => {
		const request = vi.fn(async () => record())
		const { editor } = setup(request)
		await tick()

		expect(request).toHaveBeenCalledWith(
			undefined,
			`racer-personality/${racer}`,
		)
		expect(editor.root.hidden).toBe(false)
		expect(controls(editor.root)[0].value).toBe('cool')
		expect(controls(editor.root)[1].value).toBe('mixed')
		expect(editor.root.textContent).toContain('Cool & precise')
		editor.root
			.querySelector<HTMLButtonElement>('[data-action="voice-optimistic"]')
			?.click()
		expect(editor.root.textContent).toContain('Save beat four for unwinding the wheel as you leave the bend!')
		expect(request).toHaveBeenCalledTimes(1)
		expect(editor.dirty()).toBe(false)
	})

	it('edits voice and topic, previews the change, then publishes only after confirmation', async () => {
		const request = vi.fn(async (body?: Record<string, unknown>) => {
			if (!body) return record()
			return record(5, { voice: 'sunny', topic: 'garage' })
		})
		const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
		const { editor } = setup(request)
		await tick()
		const [voice, topic] = controls(editor.root)

		voice.value = 'sunny'
		voice.dispatchEvent(new Event('change'))
		topic.value = 'garage'
		topic.dispatchEvent(new Event('change'))
		expect(editor.dirty()).toBe(true)
		expect(editor.root.textContent).toContain('Preview only')
		editor.root
			.querySelector<HTMLButtonElement>('[data-action="voice-sarcastic"]')
			?.click()
		expect(request).toHaveBeenCalledTimes(1)

		click(editor.root, 'racer-voice-publish')
		await tick()
		expect(confirm).toHaveBeenCalledWith(
			'Publish this voice and topic for all outfits of this racer? Artwork will stay unchanged.', 'Publish personality',
		)
		expect(request).toHaveBeenLastCalledWith(
			{ personality: { voice: 'sunny', topic: 'garage' }, expectedRevision: 4 },
			`racer-personality/${racer}`,
		)
		await vi.waitFor(() => expect(editor.root.textContent).toContain(
			'Published for the next home conversation.',
		))
		expect(editor.dirty()).toBe(false)
	})

	it('does not publish when the confirmation is declined', async () => {
		const request = vi.fn(async (body?: Record<string, unknown>) =>
			body ? record(5, { voice: 'bold', topic: 'mixed' }) : record(),
		)
		vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
		const { editor } = setup(request)
		await tick()
		const [voice] = controls(editor.root)
		voice.value = 'bold'
		voice.dispatchEvent(new Event('change'))

		click(editor.root, 'racer-voice-publish')
		await tick()
		expect(request).toHaveBeenCalledTimes(1)
		expect(editor.dirty()).toBe(true)
	})

	it('rejects an identity mismatch returned by the personality endpoint', async () => {
		const request = vi.fn(async () => record(4, null, 'different-racer'))
		const { editor } = setup(request)
		await tick()

		expect(editor.root.textContent).toContain('Unexpected racer identity.')
		expect(
			editor.root.querySelector<HTMLButtonElement>(
				'[data-action="racer-voice-reload"]',
			)?.hidden,
		).toBe(false)
	})

	it('refuses a stale revision response and leaves the draft unpublished', async () => {
		const request = vi.fn(async (body?: Record<string, unknown>) => {
			if (!body) return record()
			return record(6, { voice: 'sunny', topic: 'garage' })
		})
		vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
		const { editor } = setup(request)
		await tick()
		const [voice] = controls(editor.root)
		voice.value = 'sunny'
		voice.dispatchEvent(new Event('change'))

		click(editor.root, 'racer-voice-publish')
		await tick()
		expect(editor.root.textContent).toContain(
			'Could not confirm personality publication. Reload to check the live version.',
		)
		expect(editor.root.textContent).not.toContain(
			'Published for the next home conversation.',
		)
		expect(editor.dirty()).toBe(true)
	})

	it('surfaces a server stale-write refusal without changing the live revision', async () => {
		const request = vi.fn(async (body?: Record<string, unknown>) => {
			if (!body) return record()
			throw new Error('Personality revision is stale.')
		})
		vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
		const { editor } = setup(request)
		await tick()
		const [, topic] = controls(editor.root)
		topic.value = 'racing'
		topic.dispatchEvent(new Event('change'))

		click(editor.root, 'racer-voice-publish')
		await tick()
		expect(editor.root.textContent).toContain('Personality revision is stale.')
		expect(editor.root.textContent).not.toContain(
			'Published for the next home conversation.',
		)
		expect(editor.dirty()).toBe(true)
	})
})
