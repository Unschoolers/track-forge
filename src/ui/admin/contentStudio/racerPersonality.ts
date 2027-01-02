import { studioRecovery } from '../studioRecovery'
import { adminDialogs } from '../adminDialog'
import { decodeRacerPersonalityRecord, TOPICS, VOICES, type RacerPersonality, type RacerPersonalityRecord } from '@/domain/contentStudio/racerPersonality'
import { defaultPersonality, driverId } from '@/domain/dialogue/identity'
import { composeExchange } from '@/domain/dialogue/conversation'
import { withBankReplies } from '@/domain/dialogue/curatedExchange'
import { createUiSurface, element, statusText } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { dialogueFace } from '@/ui/components/dialogueFace'
import type { RacerClient } from './racerClient'
import './racerPersonality.css'

const PREVIEW_DRAW = .32
const voiceLabels = { cool: 'Cool & precise', bold: 'Fierce rival', mischief: 'Playful troublemaker', sunny: 'Upbeat teammate' }
const topicLabels = { mixed: 'A bit of both', racing: 'Mostly racing', garage: 'Mostly off track' }

function picker<T extends string>(label: string, values: readonly T[], labels: Record<T, string>, update: () => void) {
  const field = element('label', 'studio-field', label)
  const control = element('select', 'admin-announcement-input')
  for (const value of values) {
    const option = element('option', '', labels[value])
    option.value = value
    control.append(option)
  }
  control.addEventListener('change', update)
  field.append(control)
  return { field, control, read() {
    const value = values.find(key => key === control.value)
    if (!value) throw new Error('Select a valid personality.')
    return value
  } }
}

function preview(personality: RacerPersonality, id: string) {
  const authored = composeExchange(personality, [], () => PREVIEW_DRAW, id)
  const { exchange: sample } = withBankReplies(authored, id, undefined, [], () => PREVIEW_DRAW)
  const box = createUiSurface('div', 'voice-preview')
  const line = element('p', '', sample.opening)
  const response = element('p')
  response.setAttribute('aria-live', 'polite')
  box.append(line)
  for (const option of sample.choices) {
    const btn = createMenuAction(option.text, `voice-${option.tone}`, () => {
      for (const choice of box.querySelectorAll('button')) choice.setAttribute('aria-pressed', String(choice === btn))
      response.textContent = option.reaction
    })
    btn.prepend(dialogueFace(option.tone))
    btn.setAttribute('aria-label', `${option.tone} · ${option.text}`)
    box.append(btn)
  }
  box.append(response)
  return box
}

function personalityControls(toggle: () => void, edit: () => void, save: () => Promise<void>, load: () => Promise<void>) {
  const root = createUiSurface('section', 'racer-voice', 'dense')
  root.hidden = true
  const trigger = createMenuAction('Personality', 'racer-personality', toggle)
  trigger.setAttribute('aria-expanded', 'false')
  const status = statusText('admin-status')
  const form = element('div', 'racer-voice-fields')
  const voice = picker('Voice', VOICES, voiceLabels, edit)
  const topic = picker('Conversation', TOPICS, topicLabels, edit)
  const sample = element('div', 'racer-voice-sample')
  const publish = createMenuAction('Publish personality', 'racer-voice-publish', () => { void save() }, 'primary')
  const retry = createMenuAction('Reload', 'racer-voice-reload', () => { void load() })
  return { root, trigger, status, form, voice, topic, sample, publish, retry }
}

export function createPersonalityEditor(client: RacerClient, racer: string) {
  const id = driverId(racer)
  const local = studioRecovery('personality', id)
  const { root, trigger, status, form, voice, topic, sample, publish, retry } = personalityControls(toggle, edit, save, load)
  const defaults = defaultPersonality(id)
  let saved: RacerPersonalityRecord | undefined
  let busy = false
  const value = () => ({ voice: voice.read(), topic: topic.read() })
  const changed = () => {
    const before = saved?.personality ?? defaults
    return !!saved && (before.voice !== voice.read() || before.topic !== topic.read())
  }
  function edit() {
    if (saved && changed()) local.save({ id, revision: saved.revision, personality: value() })
    else local.clear()
    render()
  }
  function restore(raw: unknown) {
    const copy = decodeRacerPersonalityRecord(raw)
    if (!copy.personality || changed() || copy.id !== id || copy.revision !== saved?.revision) return false
    voice.control.value = copy.personality.voice
    topic.control.value = copy.personality.topic
    render()
    return true
  }
  function render() {
    sample.replaceChildren(preview(value(), id))
    publish.disabled = !changed()
    status.textContent = changed() ? 'Preview only' : 'Live personality'
  }
  function toggle() {
    root.hidden = !root.hidden
    trigger.setAttribute('aria-expanded', String(!root.hidden))
    trigger.textContent = root.hidden ? 'Personality' : 'Artwork'
    if (!root.hidden && !saved && !busy) void load()
  }
  async function request(task: () => Promise<RacerPersonalityRecord>) {
    busy = form.inert = true
    retry.hidden = true
    try {
      saved = await task()
      const configured = saved.personality ?? defaults
      voice.control.value = configured.voice
      topic.control.value = configured.topic
      form.hidden = false
      render()
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not load personality.'
      retry.hidden = false
    } finally { busy = form.inert = false }
  }
  async function load() {
    if (changed() && !await adminDialogs.confirm('Discard this personality preview and load the live version?', 'Discard changes')) return
    if (changed()) local.clear()
    status.textContent = 'Loading personality…'
    await request(() => client.personality(id))
    if (saved && retry.hidden) local.offer(restore)
  }
  async function save() {
    const revision = saved?.revision
    if (busy || revision === undefined || !changed()) return
    if (!await adminDialogs.confirm('Publish this voice and topic for all outfits of this racer? Artwork will stay unchanged.', 'Publish personality')) return
    status.textContent = 'Publishing…'
    await request(() => client.personality(id, { personality: value(), expectedRevision: revision }))
    if (retry.hidden) { local.clear(); status.textContent = 'Published for the next home conversation.' }
  }
  form.hidden = true
  form.append(voice.field, topic.field, sample, publish)
  root.append(local.notice, element('p', '', 'All cards and avatars for this driver share a voice. Preview replies without saving a conversation.'), form, status, retry)
  return { trigger, root, discard: local.clear, dirty: () => busy || changed() }
}
