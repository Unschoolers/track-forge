import type { CloudAccount } from '../progression/cloudProgress'
import type { CloudAccountAccess } from '../progression/cloudAccountAccess'
import type { SavedPlayground } from '../ports/playgroundStore'
import type { ArcadeCard } from '@/domain/playground/arcade'
import { decodeArcadeBoard, decodeArcadeCatalog, decodeArcadeDraft, decodeArcadeLevel } from '@/domain/playground/arcadeWire'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { playgroundAuthor } from './access'

export type ArcadeClient = ReturnType<typeof createArcadeClient>

/** Bind requests to the account which opened Arcade, including launches and finishes across sign-ins. */
export function createArcadeClient(access: CloudAccountAccess, account: () => CloudAccount | undefined) {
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
    catalog: (signal?: AbortSignal) => send('arcade', undefined, decodeArcadeCatalog, signal),
    course: (card: ArcadeCard, signal?: AbortSignal) => send(route(card), undefined, value => decodeArcadeLevel(value, card), signal),
    board: (card: ArcadeCard, signal?: AbortSignal) => send(`${route(card)}&board=1`, undefined, value => decodeArcadeBoard(value, card.revision), signal),
    async submit(card: ArcadeCard, proof: unknown) {
      if (!ranked()) throw new Error('Sign in to post a score.')
      return send('arcade', { action: 'submit', kind: card.kind, revision: card.revision, proof }, value => decodeArcadeBoard(value, card.revision))
    },
    async stage({ name, level }: SavedPlayground) {
      if (!playgroundAuthor(account())) throw new Error('Administrator access required.')
      const snapshot = { rules: level.rules, track: encodeStoredCourse(level.track) }
      return send('arcade', { action: 'stage', name, level: snapshot }, decodeArcadeDraft)
    },
  }
}
