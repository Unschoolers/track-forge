import type { CloudAccountAccess, CloudAccountIdentity } from '../progression/cloudAccountAccess'
import type { SavedPlayground } from '../ports/playgroundStore'
import { isArcadeDraftKey, type ArcadeCard } from '@/domain/playground/arcade'
import { decodeArcadeBoard, decodeArcadeCatalog, decodeArcadeDiscovery, decodeArcadeDraft, decodeArcadeLevel, decodeArcadeOpening } from '@/domain/playground/arcadeWire'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { playgroundAuthor } from './access'

export type ArcadeClient = ReturnType<typeof createArcadeClient>

export interface PublishedArcadeDraft {
  readonly draftKey: string
  readonly generation: number
}

function decodePublishedDrafts(value: unknown): readonly PublishedArcadeDraft[] {
  if (typeof value !== 'object' || value === null || !('published' in value) || !Array.isArray(value.published)) {
    throw new Error('Invalid published Arcade drafts.')
  }
  return value.published.map(item => {
    if (typeof item !== 'object' || item === null || !('draftKey' in item) || !('generation' in item) ||
        !isArcadeDraftKey(item.draftKey) || typeof item.generation !== 'number' || !Number.isSafeInteger(item.generation) || item.generation < 1) {
      throw new Error('Invalid published Arcade draft.')
    }
    return { draftKey: item.draftKey, generation: item.generation }
  })
}

/** Bind requests to the account which opened Arcade, including launches and finishes across sign-ins. */
export function createArcadeClient(access: CloudAccountAccess, account: () => CloudAccountIdentity | undefined) {
  const owner = access.owner()
  const epoch = access.epoch()
  const active = () => Boolean(owner && owner === access.owner() && epoch === access.epoch() && !account()?.rehearsal)
  const ranked = () => active() && account()?.accountKind === 'registered'
  async function send<T>(path: string, body: object | undefined, decode: (value: unknown) => T, signal?: AbortSignal) {
    if (!active()) throw new Error('Account changed.')
    const init = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method: 'GET' }
    return access.request(path, init, async response => decode(await response.json()), signal)
  }
  const route = ({ kind, revision }: ArcadeCard) => `arcade?${new URLSearchParams({ kind, revision })}`
  return {
    active, ranked,
    async publishedDrafts() {
      if (!playgroundAuthor(account())) throw new Error('Administrator access required.')
      return send('arcade?drafts=published', undefined, decodePublishedDrafts)
    },
    catalog: (signal?: AbortSignal) => send('arcade', undefined, decodeArcadeCatalog, signal),
    discovery: (signal?: AbortSignal) => send('arcade', undefined, decodeArcadeDiscovery, signal),
    opening: (card: ArcadeCard, signal?: AbortSignal) => send(`${route(card)}&board=with-course`, undefined, value => decodeArcadeOpening(value, card), signal),
    course: (card: ArcadeCard, signal?: AbortSignal) => send(route(card), undefined, value => decodeArcadeLevel(value, card), signal),
    board: (card: ArcadeCard, signal?: AbortSignal) => send(`${route(card)}&board=1`, undefined, value => decodeArcadeBoard(value, card.revision), signal),
    async submit(card: ArcadeCard, proof: unknown, retryDay?: number) {
      if (!ranked()) throw new Error('Sign in to post a score.')
      const retry = retryDay === undefined ? {} : { retryDay }
      return send('arcade', { action: 'submit', kind: card.kind, revision: card.revision, proof, ...retry },
        value => decodeArcadeBoard(value, card.revision))
    },
    async stage({ name, level, draftKey, generation }: SavedPlayground) {
      if (!playgroundAuthor(account())) throw new Error('Administrator access required.')
      const snapshot = { rules: level.rules, track: encodeStoredCourse(level.track) }
      return send('arcade', {
        action: 'stage', name, level: snapshot,
        ...(draftKey === undefined ? {} : { draftKey }),
        ...(generation === undefined ? {} : { generation }),
      }, decodeArcadeDraft)
    },
  }
}
