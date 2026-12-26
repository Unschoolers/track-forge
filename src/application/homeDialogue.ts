import { composeExchange } from '@/domain/dialogue/conversation'
import type { RecentBankReply } from '@/domain/dialogue/dialogueBank'
import { withBankReplies } from '@/domain/dialogue/curatedExchange'
import type { PlayerDialogueMemory } from '@/domain/dialogue/playerMemory'
import type { DialogueMemory } from '@/domain/dialogue/memory'
import type { Exchange, Tone } from '@/domain/dialogue/story'
import type { RacerPersonality } from '@/domain/contentStudio/racerPersonality'
import { HomeConversation } from './racerReply'

export const DIALOGUE_RESTORE_MS = 850
const BANK_RECENT_LIMIT = 50

interface DialogueStore {
  load(owner: string, racer: string): readonly DialogueMemory[]
  pending(owner: string, racer: string): readonly DialogueMemory[]
  pendingRacers(owner: string): readonly string[]
  append(owner: string, racer: string, entry: DialogueMemory): void
  reconcile(owner: string, racer: string, sent: readonly DialogueMemory[], server: readonly DialogueMemory[]): void
}

interface Dependencies {
  owner(): string | undefined
  online(): boolean
  readProfile(id: string): Promise<RacerPersonality>
  readMemory(owner: string): PlayerDialogueMemory | undefined
  sync(id: string, memories: readonly DialogueMemory[]): Promise<readonly DialogueMemory[]>
  readonly store: DialogueStore
  draw(): number
  uuid(): string
  now(): number
}

// Serialize per driver. A late download must never erase a choice made while it was in flight.
function createSync(deps: Dependencies) {
  const active = new Map<string, Promise<void>>()
  async function refresh(owner: string, racer: string, download = false): Promise<void> {
    const key = `${owner}:${racer}`
    const previous = active.get(key)
    if (previous !== undefined) {
      await previous
      return refresh(owner, racer)
    }
    if (!deps.online() || owner !== deps.owner()) return
    const sent = deps.store.pending(owner, racer)
    if (!sent.length && !download) return
    const task = deps.sync(racer, sent).then(server => {
      if (owner === deps.owner()) deps.store.reconcile(owner, racer, sent, server)
    }).catch(() => {
      console.warn('Racer history unavailable. Keeping local replies for the next sync.')
    }).finally(() => active.delete(key))
    active.set(key, task)
    return task
  }
  return refresh
}

async function allowBriefRestore(sync: Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, DIALOGUE_RESTORE_MS) })
  await Promise.race([sync, deadline])
  clearTimeout(timer)
}

/** One exchange per signed-in player per boot. No state in the simulation or progression snapshot. */
export function createHomeDialogue(deps: Dependencies) {
  const finished = new Set<string>()
  const recentReplies = new Map<string, readonly RecentBankReply[]>()
  const sync = createSync(deps)
  let current: { owner: string; racer: string; chat: Promise<HomeConversation> } | undefined

  function finish(owner: string, racer: string, exchange: Exchange, tone?: Tone) {
    if (owner !== deps.owner() || current?.owner !== owner || current.racer !== racer) return
    if (!tone) { finished.add(owner); current = undefined; return }
    if (finished.has(owner)) return
    finished.add(owner)
    const { voice, story, recalled } = exchange
    deps.store.append(owner, racer, {
      id: deps.uuid(), at: deps.now(), story, tone, voice, ...(recalled ? { recalled } : {}),
    })
    void sync(owner, racer)
  }

  async function prepare(owner: string, racer: string, isCurrent: () => boolean): Promise<HomeConversation> {
    const [profile] = await Promise.all([deps.readProfile(racer), allowBriefRestore(sync(owner, racer, true))])
    const memory = isCurrent() ? deps.readMemory(owner) : undefined
    const authored = composeExchange(profile, deps.store.load(owner, racer), deps.draw, racer, memory?.fact)
    const recent = recentReplies.get(owner) ?? []
    const { exchange, chosen } = withBankReplies(authored, racer, memory, recent, deps.draw)
    return new HomeConversation(exchange, tone => {
      finish(owner, racer, exchange, tone)
      if (!tone || !isCurrent()) return
      const reply = chosen.get(tone)
      if (reply) recentReplies.set(owner, [...recent, reply].slice(-BANK_RECENT_LIMIT))
    }, isCurrent)
  }

  async function flush(except?: string) {
    const owner = deps.owner()
    if (!owner || !deps.online()) return
    for (const racer of deps.store.pendingRacers(owner)) if (racer !== except) await sync(owner, racer)
  }

  function leave() {
    const pending = current
    current = undefined
    if (pending) void pending.chat.then(chat => chat.stop())
  }

  async function open(racer: string) {
    const owner = deps.owner()
    if (!owner) return leave()
    if (current?.owner !== owner || current.racer !== racer) {
      leave()
      if (finished.has(owner)) return
      const chat: Promise<HomeConversation> = prepare(owner, racer, () => current?.chat === chat && deps.owner() === owner)
      current = { owner, racer, chat }
      void flush(racer)
    }
    const pending = current
    const chat = await pending.chat
    return pending === current && owner === deps.owner() ? chat : undefined
  }

  return { open, flush, leave }
}
