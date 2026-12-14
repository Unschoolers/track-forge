import { COMMUNITY_POLICY_VERSION, type BlockedCreator, type CommunityReportKind, type CommunityReportReason } from '@/domain/community/publicContentPolicy'
import { isTrackTag, MAX_TRACK_TAGS } from '@/domain/track/trackDiscovery'
import { object, personalHash, validatePublicTrackContent, decodePublicTrack, isDigest, MAX_PUBLIC_TRACK_CONTENT_CHARS } from './cloudProgressWire'
import type { PublicTrackVote, PublicTrackSort, PublicTrackListing, PublicTrackFilters, PublicTrackPage, DownloadedPublicTrack } from './cloudProgressWire'
import { sendCommunityAction, HTTP_OK, HTTP_NO_CONTENT, type CloudAccountAccess } from './cloudAccountAccess'

const MAX_LOCAL_TRACK_ID_CHARS = 128
const MAX_PUBLIC_TRACK_CURSOR_CHARS = 8192
const MAX_PUBLIC_TRACK_SEARCH_CHARS = 128
const MAX_PUBLIC_TRACK_PAGE_SIZE = 50
const MAX_BLOCKED_CREATORS = 200
const MAX_CREATOR_NAME_CHARS = 128

/** Public publication, discovery, votes and creator moderation. Authentication remains with the account owner. */
export class CloudMarketplaceClient {
  constructor(private readonly access: CloudAccountAccess) {}

  async findPublicTrack(localTrackId: string): Promise<PublicTrackListing | null> {
    if (!localTrackId.trim() || localTrackId.length > MAX_LOCAL_TRACK_ID_CHARS) throw new Error('Invalid local track ID.')
    return this.access.request(`tracks/public?${new URLSearchParams({ localTrackId })}`, { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || !Array.isArray(value.items) || value.items.length > 1) throw new Error('Invalid publication status.')
      if (!value.items.length) return null
      const listing = decodePublicTrack(value.items[0])
      if (!listing.isOwner) throw new Error('Invalid publication owner.')
      return listing
    })
  }

  async publishPublicTrack(localTrackId: string, content: string, policyVersion: string): Promise<PublicTrackListing> {
    if (typeof localTrackId !== 'string' || !localTrackId.trim() || localTrackId.length > MAX_LOCAL_TRACK_ID_CHARS) throw new Error('Invalid local track ID.')
    if (policyVersion !== COMMUNITY_POLICY_VERSION) throw new Error('Accept the current community rules before publishing.')
    validatePublicTrackContent(content)
    const generation = this.access.epoch()
    const owner = this.access.owner()
    const expectedRevision = await personalHash(content)
    if (generation !== this.access.epoch() || this.access.owner() !== owner) throw new Error('Account changed.')
    return this.access.request('tracks/public', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ localTrackId, content, policyVersion }) }, async response => {
      const listing = decodePublicTrack(await response.json())
      if (listing.revision !== expectedRevision) throw new Error('Published track checksum does not match.')
      return listing
    })
  }

  async unpublishPublicTrack(trackId: string): Promise<void> {
    if (!isDigest(trackId)) throw new Error('Invalid public track ID.')
    await this.access.request(`tracks/public/${encodeURIComponent(trackId)}`, { method: 'DELETE' }, async response => {
      if (response.status !== HTTP_NO_CONTENT && response.status !== HTTP_OK) throw new Error('Invalid unpublish acknowledgement.')
      if (response.status === HTTP_OK) {
        const body: unknown = await response.json()
        if (!object(body) || body.accepted !== true) throw new Error('Invalid unpublish acknowledgement.')
      }
    })
  }

  async listPublicTracks(cursor?: string, sort: PublicTrackSort = 'new', search = '', filters: PublicTrackFilters = {}): Promise<PublicTrackPage> {
    if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > MAX_PUBLIC_TRACK_CURSOR_CHARS)) throw new Error('Invalid public track cursor.')
    if (search.length > MAX_PUBLIC_TRACK_SEARCH_CHARS) throw new Error('Search is too long.')
    const params = publicTrackSearchParams(cursor, sort, search, filters)
    if (filters.creatorOf !== undefined) {
      if (!isDigest(filters.creatorOf)) throw new Error('Invalid creator circuit.')
      params.set('creatorOf', filters.creatorOf)
    }
    for (const tag of filters.tag ?? []) {
      if (!isTrackTag(tag)) throw new Error('Invalid public track tag filter.')
      params.append('tag', tag)
    }
    if ((filters.tag?.length ?? 0) > MAX_TRACK_TAGS) throw new Error('Too many public track tag filters.')
    const query = params.size ? `?${params}` : ''
    return this.access.request(`tracks/public${query}`, { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || !Array.isArray(value.items) || value.items.length > MAX_PUBLIC_TRACK_PAGE_SIZE ||
          (value.cursor !== undefined && (typeof value.cursor !== 'string' || value.cursor.length > MAX_PUBLIC_TRACK_CURSOR_CHARS))) throw new Error('Invalid public track page.')
      if (filters.creatorOf !== undefined && value.creatorOf !== filters.creatorOf) throw new Error('Creator browsing requires an updated community service.')
      return { items: value.items.map(decodePublicTrack), ...(typeof value.cursor === 'string' && value.cursor ? { cursor: value.cursor } : {}) }
    })
  }

  async votePublicTrack(trackId: string, revision: string, value: PublicTrackVote): Promise<PublicTrackListing> {
    if (!isDigest(trackId) || !isDigest(revision) || (value !== -1 && value !== 0 && value !== 1)) throw new Error('Invalid public vote.')
    return this.access.request(`tracks/public/${trackId}/vote`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision, value }) }, async response => {
      const listing = decodePublicTrack(await response.json())
      if (listing.trackId !== trackId || listing.revision !== revision || listing.isOwner || listing.myVote !== value) throw new Error('Invalid vote acknowledgement.')
      return listing
    })
  }

  async reportPublicTrack(trackId: string, revision: string, kind: CommunityReportKind, reason: CommunityReportReason): Promise<void> {
    if (!isDigest(trackId) || !isDigest(revision)) throw new Error('Invalid public track.')
    await sendCommunityAction(this.access.request, `tracks/public/${trackId}/report`, 'POST', { revision, kind, reason })
  }
  async blockPublicCreator(trackId: string): Promise<void> {
    if (!isDigest(trackId)) throw new Error('Invalid public track.')
    await sendCommunityAction(this.access.request, `tracks/public/${trackId}/block-creator`, 'POST')
  }
  async unblockPublicCreator(creatorKey: string): Promise<void> {
    if (!isDigest(creatorKey)) throw new Error('Invalid creator.')
    await sendCommunityAction(this.access.request, `community/blocked/${creatorKey}`, 'DELETE')
  }
  async listBlockedCreators(): Promise<readonly BlockedCreator[]> {
    return this.access.request('community/blocked', { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || !Array.isArray(value.items) || value.items.length > MAX_BLOCKED_CREATORS) throw new Error('Invalid blocked creators list.')
      return value.items.map((item: unknown) => {
        if (!object(item) || !isDigest(item.key) || typeof item.name !== 'string' || !item.name || item.name.length > MAX_CREATOR_NAME_CHARS) throw new Error('Invalid blocked creator.')
        return { key: item.key, name: item.name }
      })
    })
  }

  async downloadPublicTrack(trackId: string): Promise<DownloadedPublicTrack> {
    if (!isDigest(trackId)) throw new Error('Invalid public track ID.')
    return this.access.request(`tracks/public/${encodeURIComponent(trackId)}`, { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      const listing = decodePublicTrack(value)
      if (listing.isOwner) throw new Error('You cannot download your own publication.')
      if (!object(value) || listing.trackId !== trackId || typeof value.content !== 'string' ||
          value.content.length > MAX_PUBLIC_TRACK_CONTENT_CHARS || await personalHash(value.content) !== listing.revision) {
        throw new Error('Public track checksum does not match.')
      }
      return { ...listing, content: value.content }
    })
  }
}

function publicTrackSearchParams(cursor: string | undefined, sort: PublicTrackSort, search: string, filters: PublicTrackFilters): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries({ cursor, sort: sort === 'top' ? sort : undefined, q: search.trim(), environment: filters.environment, duration: filters.duration })) {
    if (value) params.set(key, value)
  }
  return params
}
