import type { CloudAccount, PublicTrackFilters, PublicTrackListing } from '@/application/progression/cloudProgress'
import { GuestLinkConflict } from '@/application/progression/deviceSession'
import { asTrackId, type CreatorGhostChallenge, type Track } from '@/domain/model'
import type { Friend } from '@/domain/progression/friends'
import type { GiftView } from '@/domain/progression/giftWire'
import { INBOX_RETENTION_MS, type InboxMessage } from '@/domain/progression/inbox'
import { defaultOutfitSelections } from '@/domain/progression/outfits'
import { newQuestLedger } from '@/domain/progression/quests'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'
import { circuit as driftLoop } from '@/domain/race/driftLayouts'
import { createCatalogPreview } from '@/domain/track/catalogPreview'
import { classifyGhostDuration } from '@/domain/track/trackDiscovery'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'
import { createRaceFlyover } from '@/ui/components/raceFlyover'
import { createAccountWelcomeModal } from '@/ui/modals/accountWelcomeModal'
import { createEmailCodeModal, openEmailCodeDialog } from '@/ui/modals/emailCodeModal'
import { createFriendChallengeModal } from '@/ui/modals/friendChallengeModal'
import { createFriendsModal } from '@/ui/modals/friendsModal'
import { createInboxModal } from '@/ui/modals/inboxModal'
import type { TypedGiftAccess } from '@/ui/modals/inboxTypedGifts'
import { syncPreparationGhost } from '@/ui/modals/racePreparation'
import { createSecureAccountModal } from '@/ui/modals/secureAccountModal'
import { createTrackMarketModal } from '@/ui/modals/trackMarketModal'
import { createTrackPublicationModal } from '@/ui/modals/trackPublicationModal'
import { createTrackShareModal } from '@/ui/modals/trackShareModal'
import { menuCloud, unavailable } from './cloudFixture'
import { menuState, noop, onDispose, track } from './fixtures'
import { nearbyMenus } from './nearby'

const fixtureTime = Date.parse('2026-12-16T14:00:00Z')
const timeToBeat = 92.438
const owner = 'preview-player'
const digestLength = 64
const msPerDay = 86_400_000
const challengeId = `${fixtureTime}:${'a'.repeat(digestLength)}`
const geometry = new TrackGeometryService()
const asyncNoop = async () => noop()
const incoming: Friend = { id: '01914c42-df30-49bf-a1cd-894f16665ce5', name: 'Luna Apex', state: 'incoming' }
const challenger: Friend = {
  id: '990bb3cc-2a73-4f27-8c30-0b6c1525b383', name: 'Mara Velo', state: 'accepted', avatar: { car: 'red', rarity: 'Legendary' },
}
const friendList: readonly Friend[] = [
  challenger,
  { id: 'c840537b-f22b-45e3-832f-3ce31ec50a67', name: 'Northstar', state: 'accepted', avatar: { car: 'blue', rarity: 'Super Rare' } },
  { id: '949ae2a6-4c41-4cb9-912d-2d1debf9ad6f', name: 'Sasha Drift', state: 'accepted', avatar: { car: 'green', rarity: 'Rare' } },
  incoming,
  { id: '5b5e365a-c35a-4170-a299-4e48a7896f56', name: 'Cedar Rooks', state: 'outgoing' },
]

function friends(requests = false): HTMLElement {
  const today = Math.floor(Date.now() / msPerDay)
  let items = friendList.map((friend, index) => friend.state === 'accepted' ? { ...friend, lastActiveDay: today - index } : friend)
  const modal = createFriendsModal({
    ...(requests ? { requests: true } : {}),
    list: async () => items,
    find: async name => name.trim(),
    request: async name => { items.push({ id: `preview-request-${name}`, name, state: 'outgoing' }) },
    act: async (id, action) => {
      items = items.flatMap(friend => {
        if (friend.id !== id) return [friend]
        return action === 'accept' ? [{ ...friend, state: 'accepted' }] : []
      })
    },
    challenge: noop,
    current: () => true,
  }, noop)
  return onDispose(modal.element, modal.dispose)
}

function inboxItems(): InboxMessage[] {
  return [
    { id: challengeId, createdAt: fixtureTime, readAt: null, event: {
      kind: 'track-challenge', sender: challenger.name, senderKey: 'b'.repeat(digestLength),
      senderAvatar: { car: 'red', rarity: 'Legendary' }, trackName: track.name, revision: 'c'.repeat(digestLength),
      targetTime: timeToBeat, previousTargetTime: 94.618, reaction: 'cool',
    } },
    { id: `${fixtureTime}:${'d'.repeat(digestLength)}`, createdAt: fixtureTime, readAt: null, event: {
      kind: 'friend-request', sender: incoming.name, relationshipId: incoming.id,
    } },
    { id: `${fixtureTime}:${'e'.repeat(digestLength)}`, createdAt: fixtureTime, readAt: null, event: {
      kind: 'admin-announcement', announcementId: 'f1d277f2-0656-4eca-8584-64f15830d058',
      title: 'Track builders’ weekend', body: 'Explore new community circuits in Discover.', sprayCans: 0, claimed: false,
    } },
    { id: `${fixtureTime}:${'f'.repeat(digestLength)}`, createdAt: fixtureTime, readAt: fixtureTime, event: {
      kind: 'quest-reward', receiptId: 'preview-daily-finish', paintCans: 3,
    } },
  ]
}

function typedGifts(): TypedGiftAccess {
  const dates = { issuedAt: fixtureTime, expiresAt: fixtureTime + INBOX_RETENTION_MS }
  const gifts = new Map<string, GiftView>([
    ['preview-paint', { ...dates, key: 'preview-paint', status: 'issued', rewardKind: 'paint-can',
      color: 'cyan', quantity: 3, message: 'A thank-you for trying the new community circuits.' }],
    ['preview-coins', { ...dates, key: 'preview-coins', status: 'claimed', claimedAt: fixtureTime,
      rewardKind: 'shop-coins', quantity: 25, message: 'Track builders’ weekend reward.' }],
  ])
  return {
    list: async () => ({ items: [...gifts.values()] }),
    claim: async key => {
      const gift = gifts.get(key)
      if (!gift) throw new Error('Preview gift is unavailable.')
      const claimed: GiftView = { ...gift, status: 'claimed', claimedAt: fixtureTime }
      gifts.set(key, claimed)
      return { gift: claimed, inventoryRefreshFailed: false }
    },
  }
}

function inbox(withGifts = false): HTMLElement {
  let items = inboxItems()
  const modal = createInboxModal({
    showFriends: true, current: () => true, changed: noop, navigate: noop, openChallenge: asyncNoop,
    ...(withGifts ? { typedGifts: typedGifts() } : {}),
    list: async () => ({ items, unread: items.filter(item => item.readAt === null).length }),
    read: async id => { items = items.map(item => item.id === id ? { ...item, readAt: fixtureTime } : item) },
  }, noop)
  return onDispose(modal.element, modal.dispose)
}

const challenge: CreatorGhostChallenge = {
  car: 'red', laps: 3, time: timeToBeat, conditions: { difficulty: 'hard', lighting: 'night', weather: 'clear' },
  frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: timeToBeat, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
  ],
}

function friendChallenge(): HTMLElement {
  const state = menuState()
  const received: Track = {
    ...track, origin: 'imported', id: asTrackId('preview-received-challenge'), creatorChallenge: challenge,
    inboxChallengeOrigin: { id: challengeId, owner },
  }
  const flyover = createRaceFlyover(received, geometry.get(received), challenge.car, {
    lighting: 'night', ghost: true, playback: { elapsedSeconds: 0, speed: 0 },
  })
  const modal = createFriendChallengeModal(state, received, {
    close: noop, start: noop, options: noop, garage: noop,
    showGhost: showGhost => {
      syncPreparationGhost(modal, { ...state, preferences: { ...state.preferences, showGhost } })
      flyover.setPresentation(challenge.car, 'night', showGhost)
    },
  }, flyover.element)
  return onDispose(modal, () => flyover.destroy())
}

const account: CloudAccount = {
  userId: owner, accountKind: 'registered', friendsAllowed: true, trackChallengesAllowed: true, trackBackupsAllowed: true,
  progress: {
    ledger: newQuestLedger(fixtureTime), revision: 1, legacyImported: false,
    ownedOutfits: [], equippedOutfits: defaultOutfitSelections(undefined, []),
  },
}
// Both track submissions check consent before the signing key is accessed.
async function rejectSigning(): Promise<never> {
  throw new Error('Track signing is unavailable in menu previews.')
}

const listingData: readonly Omit<PublicTrackListing, 'publishedAt' | 'preview' | 'revision' | 'myVote'>[] = [
  { trackId: 'a'.repeat(digestLength), name: 'The Docks at Dusk', author: challenger.name, isOwner: false,
    score: 48, shortCode: 'D0CKS', ghostTime: timeToBeat, tags: ['technical', 'bridges'] },
  { trackId: 'b'.repeat(digestLength), name: 'Harbor Loop', author: 'Northstar', isOwner: false,
    score: 26, shortCode: 'LNG90', routeKind: 'circuit', drift: { seconds: 45, laps: 2 }, tags: ['technical'] },
  { trackId: 'c'.repeat(digestLength), name: 'Sandstone Switchback', author: 'Sasha Drift', isOwner: false,
    score: 18, shortCode: 'S4NDS', ghostTime: 184.21, tags: ['off-road', 'jumps'] },
  { trackId: 'd'.repeat(digestLength), name: track.name, author: 'Racing Finch', isOwner: true,
    score: 11, shortCode: 'HBR07', ghostTime: timeToBeat, tags: ['drifting'] },
]

function listings(): PublicTrackListing[] {
  const { tracks } = menuState()
  return listingData.map((item, index) => {
    const circuit = item.drift ? trackFromDriftLayout(driftLoop, item.name) : item.isOwner ? track : tracks[index] ?? track
    return {
      ...item, publishedAt: fixtureTime + index, revision: 'e'.repeat(digestLength), myVote: 0,
      preview: createCatalogPreview(geometry.get(circuit).path, circuit.environmentId),
    }
  })
}

function matchesQuery(item: PublicTrackListing, query: string, filters: PublicTrackFilters, author?: string): boolean {
  return (!author || item.author === author) && `${item.name} ${item.author} ${item.shortCode}`.toLowerCase().includes(query) &&
    (!filters.environment || filters.environment === item.preview?.environmentId) &&
    (!filters.duration || filters.duration === classifyGhostDuration(item.ghostTime)) &&
    (filters.tag?.every(tag => item.tags?.includes(tag)) ?? true)
}

function discover(): HTMLElement {
  let items = listings()
  const find = (id: string) => {
    const item = items.find(candidate => candidate.trackId === id)
    if (!item) throw new Error('Preview circuit is unavailable.')
    return item
  }
  return createTrackMarketModal({
    ...menuCloud(account),
    listPublicTracks: async (_cursor, sort, search = '', filters = {}) => {
      const author = filters.creatorOf ? find(filters.creatorOf).author : undefined
      const query = search.trim().toLowerCase()
      const matches = items.filter(item => filters.kind === 'all' || Boolean(item.drift) === (filters.kind === 'drift'))
        .filter(item => matchesQuery(item, query, filters, author))
      matches.sort((a, b) => sort === 'new' ? b.publishedAt - a.publishedAt : b.score - a.score)
      return { items: matches }
    },
    votePublicTrack: async (id, _revision, vote) => {
      const item = find(id)
      const updated = { ...item, score: item.score - item.myVote + vote, myVote: vote }
      items = items.map(candidate => candidate.trackId === id ? updated : candidate)
      return updated
    },
    downloadPublicTrack: async id => ({ ...find(id), content: 'Preview circuit' }),
    creatorFriend: async id => friendList.find(friend => friend.name === find(id).author) ?? null,
    actOnFriend: asyncNoop, reportPublicTrack: asyncNoop,
    blockPublicCreator: async id => {
      const author = find(id).author
      items = items.filter(item => item.author !== author)
    },
  }, noop, asyncNoop, noop)
}

function trackShare(direct = false): HTMLElement {
  const modal = createTrackShareModal({
    track, geometry: geometry.get(track), challenge, nearby: noop, exportFile: noop, close: noop,
    sender: {
      cloud: { snapshot: () => account, acceptCommunityPolicy: rejectSigning },
      list: async () => friendList, send: asyncNoop, current: () => true,
      playerName: 'Racing Finch', playerAvatar: { car: 'blue', rarity: 'Rare' },
      selectedId: direct ? challenger.id : undefined,
    },
  })
  return onDispose(modal.element, modal.dispose)
}

function publication(): HTMLElement {
  let listing = listings().find(item => item.isOwner) ?? null
  const path = geometry.get(track).path
  return createTrackPublicationModal({
    track, close: noop, ghost: challenge, validation: validateTrack(track, path.totalLength, path),
    client: {
      ...menuCloud(account), acceptCommunityPolicy: rejectSigning,
      findPublicTrack: async () => listing, publishPublicTrack: rejectSigning,
      unpublishPublicTrack: async () => { listing = null },
    },
  })
}

const emailSignIn = { requestCode: async () => ({ challengeId: 'preview-email-code' }), verifyCode: unavailable }

function dismissEmailDialog(): void {
  document.querySelector<HTMLButtonElement>('.email-code-modal [data-action="close-dialog"]')?.click()
}

function accountWelcome(): HTMLElement {
  return onDispose(createAccountWelcomeModal({
    ...menuCloud(account), snapshot: () => undefined,
    requestEmailCode: emailSignIn.requestCode, verifyEmailCode: unavailable,
  }, noop, undefined, { startGuest: unavailable }), dismissEmailDialog)
}

function secureAccount(): HTMLElement {
  const modal = createSecureAccountModal(async () => { throw new GuestLinkConflict({
    guest: { userId: 'guest_preview', xp: 8640, cans: 12, legendary: 1, revision: 1 },
    existing: { userId: owner, xp: 21750, cans: 48, legendary: 3, revision: 1 },
  }) }, noop, undefined, undefined, {
    chooseAccount: unavailable,
    openEmail: () => openEmailCodeDialog(emailSignIn),
  })
  return onDispose(modal, dismissEmailDialog)
}

export const socialMenus = {
  friends: () => friends(),
  'friends-requests': () => friends(true),
  inbox: () => inbox(),
  'inbox-gifts': () => inbox(true),
  ...nearbyMenus,
  'friend-challenge': friendChallenge,
  discover,
  'drift-share': () => {
    const course = trackFromDriftLayout(driftLoop, 'Harbor Loop')
    const modal = createTrackShareModal({ track: course, geometry: geometry.get(course), challenge: undefined,
      sender: undefined, nearby: noop, exportFile: noop, close: noop })
    return onDispose(modal.element, modal.dispose)
  },
  'drift-publication': () => {
    const course = { ...trackFromDriftLayout(driftLoop, 'Harbor Loop'), id: asTrackId('harbor-loop'), origin: 'local' as const }
    const path = geometry.get(course).path
    return createTrackPublicationModal({ track: course, close: noop, ghost: undefined,
      validation: validateTrack(course, path.totalLength, path),
      client: { ...menuCloud(account), acceptCommunityPolicy: rejectSigning, findPublicTrack: async () => null,
        publishPublicTrack: rejectSigning, unpublishPublicTrack: asyncNoop } })
  },
  'track-share': () => trackShare(),
  'track-share-challenge': () => trackShare(true),
  'track-publication': publication,
  'account-welcome': accountWelcome,
  'secure-account': secureAccount,
  'email-sign-in': () => createEmailCodeModal(emailSignIn, noop),
} satisfies Record<string, () => HTMLElement>
