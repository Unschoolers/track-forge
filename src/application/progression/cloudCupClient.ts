import type { VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { COMMUNITY_POLICY_VERSION, type CommunityReportReason } from '@/domain/community/publicContentPolicy'
import { CUP_MIXED_CLIENT_CONTRACT, CUP_VERIFIED_CLIENT_CONTRACT, decodeWeeklyCupConfiguration, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { MIXED_CUP_SCORING } from '@/domain/race/mixedCup'
import { decodeRemoteCupCourse, type RemoteCupCourse } from '@/domain/race/remoteCupCourse'
import { decodeFixedLeaderGhost, decodeWeeklyLeaderGhost, type WeeklyLeaderGhost, type WeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import { decodeChampionshipStandings, SEASON_CHAMPIONSHIP, type ChampionshipRoster, type ChampionshipStandings } from '@/domain/race/seasonChampionship'
import type { SeasonDefinition } from '@/domain/progression/seasonDefinition'
import type { DifficultyId } from '@/domain/model'
import { decodeCupLeaderboard, decodeCupRankResponse, CUP_RANKING, SOLO_CUP_DIFFICULTY, SOLO_WEEKLY_BOARD, type CupBoard, type CupEntryModeration, type CupLeaderboard, type CupRankResponse, type CupSubmission, type SoloFixedCupBoard } from '@/domain/race/cupLeaderboard'
import type { CloudAccount, CupBoardContext, CupMutationAction, CupMutationResult } from './cloudProgressWire'
import { decodeCupMutationAcknowledgement, object, isDigest } from './cloudProgressWire'
import { sendCommunityAction, type CloudAccountRequest } from './cloudAccountAccess'

interface BoardRequest {
  readonly board: CupBoard
  readonly difficulty: DifficultyId
  readonly week: number | undefined
}

export function championshipSeasonForAccount(account: CloudAccount | null | undefined): SeasonDefinition | undefined {
  return account?.currentSeason ?? account?.progress?.seasonPasses?.reduce<SeasonDefinition | undefined>((latest, { season }) =>
    !latest || season.startsAt > latest.startsAt ? season : latest, undefined)
}

/** Cup protocols, compatibility decoders and moderation use the shared authenticated request. */
export class CloudCupClient {
  constructor(private readonly request: CloudAccountRequest) {}

  cupLeaderboard(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number) {
    return this.cupBoardRequest({ board, difficulty, week }, { method: 'GET' }, signal)
  }

  seasonChampionship(signal?: AbortSignal, roster: ChampionshipRoster = SEASON_CHAMPIONSHIP): Promise<ChampionshipStandings> {
    const path = roster.id === SEASON_CHAMPIONSHIP.id ? 'season-championship' : `season-championship?${new URLSearchParams({ seasonId: roster.id })}`
    return this.request(path, { method: 'GET' }, async response => {
      const standings = decodeChampionshipStandings(await response.json(), roster)
      if (!standings) throw new Error('Invalid season standings response.')
      return standings
    }, signal)
  }

  cupRank(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupRankResponse> {
    const query = new URLSearchParams({ board, difficulty, ...(week === undefined ? {} : { week: String(week) }), response: 'rank' })
    return this.request(`cup-leaderboard?${query}`, { method: 'GET' }, async response => {
      const body: unknown = await response.json()
      const rank = decodeCupRankResponse(body)
      if (rank) return rank
      // Pre-rank-only APIs ignore the response selector and return the full board.
      const legacy = decodeCupLeaderboard(body)
      if (!legacy?.ranking) throw new Error('Invalid Cup rank response.')
      const { ranking } = legacy
      if (legacy.personalBest === null) return { ranking, rank: null }
      if (legacy.personalRank !== undefined && legacy.personalRank !== null) return { ranking, rank: legacy.personalRank }
      const mine = legacy.entries.find(entry => entry.mine)
      if (!mine || ranking !== CUP_RANKING) throw new Error('Cup rank is unavailable from this API version.')
      return { ranking, rank: legacy.entries.filter(entry => entry.timeMs < mine.timeMs).length + 1 }
    }, signal)
  }

  officialCupAttempt(body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    return this.request(`weekly-cup/attempt?contract=${CUP_VERIFIED_CLIENT_CONTRACT}&mixedContract=${CUP_MIXED_CLIENT_CONTRACT}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) }, response => response.json(), signal)
  }

  cupPractice(body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    return this.request('weekly-cup/practice', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) }, response => response.json(), signal)
  }
  weeklyCupConfiguration(week: number, signal?: AbortSignal): Promise<WeeklyCupConfiguration> {
    return this.loadWeeklyCupConfiguration(week, signal)
  }

  currentWeeklyCupConfiguration(signal?: AbortSignal): Promise<WeeklyCupConfiguration> {
    return this.loadWeeklyCupConfiguration(undefined, signal)
  }

  private loadWeeklyCupConfiguration(week: number | undefined, signal?: AbortSignal): Promise<WeeklyCupConfiguration> {
    return this.request(week === undefined ? 'weekly-cup' : `weekly-cup?week=${week}`, { method: 'GET' }, async response => {
      const config = decodeWeeklyCupConfiguration(await response.json())
      if (!config || (week !== undefined && config.snapshot.week !== week)) throw new Error('Invalid Weekly Cup configuration.')
      return config
    }, signal)
  }
  weeklyLeaderGhost(week: number, signal?: AbortSignal, configuration?: WeeklyCupConfiguration): Promise<WeeklyLeaderGhost | null> {
    if (configuration?.snapshot.scoring === MIXED_CUP_SCORING) return Promise.resolve(null)
    return this.readLeaderGhost(SOLO_WEEKLY_BOARD, week,
      value => decodeWeeklyLeaderGhost(value, week, configuration ? () => configuration.snapshot : undefined), signal)
  }

  fixedCupLeaderGhost(board: SoloFixedCupBoard, signal?: AbortSignal): Promise<WeeklyLeaderGhost | null> {
    return this.readLeaderGhost(board, undefined, value => decodeFixedLeaderGhost(value, board), signal)
  }

  private readLeaderGhost(board: SoloFixedCupBoard | typeof SOLO_WEEKLY_BOARD, week: number | undefined,
    decode: (value: unknown) => WeeklyLeaderGhost | undefined, signal?: AbortSignal): Promise<WeeklyLeaderGhost | null> {
    const query = new URLSearchParams({ board, difficulty: SOLO_CUP_DIFFICULTY,
      ...(week === undefined ? {} : { week: String(week) }), response: 'leader-ghost' })
    return this.request(`cup-leaderboard?${query}`, { method: 'GET' }, async response => {
      const body: unknown = await response.json()
      if (!object(body) || !('leader' in body)) {
        throw new Error(board === SOLO_WEEKLY_BOARD ? 'Weekly ghost response is invalid. Update the API.' : 'Cup ghost response is invalid. Update the API.')
      }
      if (body.leader === null) return null
      const leader = decode(body.leader)
      if (!leader) throw new Error('The leaderboard ghost is invalid.')
      return leader
    }, signal)
  }

  verifiedCupLeaderRound(week: number, round: number, projection?: string, signal?: AbortSignal, rival?: VerifiedCupRival): Promise<unknown> {
    const query = new URLSearchParams({ board: 'weekly-v2', difficulty: 'normal', week: String(week),
      response: 'verified-leader-ghost', round: String(round), ...(projection ? { projection } : {}),
      ...(rival ? { rival: rival.kind } : {}), ...(rival?.kind === 'friend' ? { friendId: rival.friendId } : {}) })
    return this.request(`cup-leaderboard?${query}`, { method: 'GET' }, response => response.json(), signal)
  }

  weeklyCupCourse(week: number, revision: string, trackId: string, signal?: AbortSignal): Promise<RemoteCupCourse> {
    const query = new URLSearchParams({ week: String(week), revision, trackId })
    return this.request(`weekly-cup/course?${query}`, { method: 'GET' }, async response => {
      const course = decodeRemoteCupCourse(await response.json())
      if (!course || course.trackId !== trackId) throw new Error('Invalid remote Cup course.')
      return course
    }, signal)
  }

  async moderateCupEntry(board: CupBoardContext, target: CupEntryModeration,
    action: { readonly type: 'block' } | { readonly type: 'report'; readonly kind: 'cup-entry' | 'creator'; readonly reason: CommunityReportReason }): Promise<void> {
    if (!isDigest(target.entryId) || !isDigest(target.revision)) throw new Error('Invalid Cup entry.')
    const query = new URLSearchParams({ board: board.board, difficulty: board.difficulty, ...(board.week === undefined ? {} : { week: String(board.week) }) })
    await sendCommunityAction(this.request, `cup-leaderboard?${query}`, 'POST', { ...target, action: action.type,
      ...(action.type === 'report' ? { kind: action.kind, reason: action.reason } : {}) })
  }

  publishCupResult(run: CupSubmission, name: string, signal?: AbortSignal, ghosts?: readonly WeeklyRoundGhost[], cupRevision?: string) {
    return this.cupBoardRequest({ board: run.board, difficulty: run.difficulty, week: run.week }, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, run, name, ...(ghosts ? { ghosts } : {}), ...(cupRevision ? { cupRevision } : {}) }) }, signal, 'publish')
  }

  withdrawCupResult(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number) {
    return this.cupBoardRequest({ board, difficulty, week }, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'withdraw' }) }, signal, 'withdraw')
  }

  claimWeeklyCupReward(week: number, _difficulty: DifficultyId, signal?: AbortSignal) {
    return this.cupBoardRequest({ board: 'weekly-v2', difficulty: 'normal', week }, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'claim-reward' }) }, signal, 'claim-reward')
  }

  private cupBoardRequest(context: BoardRequest, init: RequestInit, signal?: AbortSignal): Promise<CupLeaderboard>
  private cupBoardRequest(context: BoardRequest, init: RequestInit, signal: AbortSignal | undefined, mutationAction: CupMutationAction): Promise<CupMutationResult>
  private cupBoardRequest({ board, difficulty, week }: BoardRequest, init: RequestInit, signal?: AbortSignal,
    mutationAction?: CupMutationAction): Promise<CupMutationResult> {
    const query = new URLSearchParams({ board, difficulty, ...(week === undefined ? {} : { week: String(week) }),
      ...(mutationAction ? { response: 'ack' } : {}) })
    return this.request(`cup-leaderboard?${query}`, init, async response => {
      const body: unknown = await response.json()
      const acknowledgement = mutationAction ? decodeCupMutationAcknowledgement(body, mutationAction) : undefined
      if (acknowledgement) return acknowledgement
      if (object(body) && 'accepted' in body) {
        throw new Error(mutationAction ? 'Invalid Cup mutation acknowledgement.' : 'Invalid Cup leaderboard.')
      }
      const result = decodeCupLeaderboard(body)
      if (!result) throw new Error('Invalid Cup leaderboard.')
      return result
    }, signal)
  }
}
