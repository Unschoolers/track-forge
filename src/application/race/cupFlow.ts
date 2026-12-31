import { GAME_NAME } from '@/domain/gameBrand'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'

import { activeWeeklyCup, sameWeeklyCup, WeeklyCupMenuCache } from '@/application/race/weeklyCupMenuCache'
import { RemoteCupCourseCache } from '@/application/race/remoteCupCourseCache'
import { isRemoteCupCourseId } from '@/domain/race/remoteCupCourse'
import { cupExtraReward, cupSnapshotRevisionPayload, isVerifiedCup, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { isScoredCup } from '@/domain/race/mixedCup'
import { compatibleWeeklyCupRevision, requireLegacyCupRace } from '@/application/race/weeklyCupCompatibility'
import { FixedCupStart } from '@/application/race/fixedCupStart'
import { decodeCupSubmissionGhosts, type WeeklyLeaderGhost } from '@/domain/race/weeklyCupGhost'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import { rememberCommunityPolicy } from '@/application/progression/communityConsent'
import { isCupMutationAcknowledgement, type CloudProgressPort } from '@/application/progression/cloudProgress'
import type { CupStore, KeyValueStore } from '@/application/ports/storage'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { Track } from '@/domain/model'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { validateTrack } from '@/domain/track/trackValidation'
import { isWeeklyCupId, weeklyCup, weeklyCupId, validCupName, PODIUM_CUP_START, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, CUP_RANKING, type SoloFixedCupBoard } from '@/domain/race/cupLeaderboard'
import { MAX_CUP_ROUNDS, DEFAULT_CUP_TRACK_IDS, CURATED_CUP_TRACK_IDS, cupLineupForView, fixedCupBoardForView, fixedCupSummary, queuedCupResult, completedCupSubmission, cupPublicationKey, cupPublicationOwner, cupPublicationOpen, pendingCupPublications, MAX_PENDING_CUP_PUBLICATIONS, cupTrackIds, cupRoundCount, validCupLineup, cupStandings, createCup, createSoloFixedCup, createSoloWeeklyCup, createConfiguredSoloCup, cupWeeklyResolver, advanceCup, cupGhostSetup, cupGridPositions, moveCupTrack, removeCupTrack, type CircuitCup, type CupProgress } from '@/application/race/circuitCup'

type CupCommand = Extract<AppCommand, { type: 'open-cup' | 'cup-navigate' | 'cup-refresh-weekly' | 'cup-add-track' | 'cup-load-curated' | 'cup-load-classic' | 'cup-remove-track' | 'cup-move-track' | 'start-cup' | 'prepare-weekly-cup' | 'start-weekly-cup' | 'host-nearby-cup' | 'resume-cup' | 'next-cup-race' | 'cup-publish-completed' | 'cup-discard-publication' }>

type CupSubmissionRun = NonNullable<ReturnType<typeof completedCupSubmission>>
interface CupPublicationRequest {
  readonly run: CupSubmissionRun
  readonly cloud: CloudProgressPort
  readonly owner: string
  readonly epoch: number | undefined
  readonly key: string
  readonly name: string
  readonly controller: AbortController
}

type ReadyWeeklyMenu = Extract<NonNullable<AppSnapshot['weeklyCupMenu']>, { status: 'ready' }>
const MENU_FRESH_MS = 30_000
function sameCupPrizePresentation(before: WeeklyCupConfiguration, after: WeeklyCupConfiguration): boolean {
  const previousReward = cupExtraReward(before)
  const nextReward = cupExtraReward(after)
  return previousReward?.skinId === nextReward?.skinId && previousReward?.topRank === nextReward?.topRank &&
    before.racerReward?.id === after.racerReward?.id && before.racerReward?.revision === after.racerReward?.revision
}

function sameMenuPresentation(previous: AppSnapshot['weeklyCupMenu'], next: NonNullable<AppSnapshot['weeklyCupMenu']>): boolean {
  if (!previous || previous.week !== next.week || previous.status !== next.status) return false
  if (previous.status !== 'ready' || next.status !== 'ready') return true
  const before = previous.configuration.effectiveWindow ?? previous.configuration.snapshot
  const after = next.configuration.effectiveWindow ?? next.configuration.snapshot
  return sameCupPrizePresentation(previous.configuration, next.configuration) &&
    previous.configuration.revision === next.configuration.revision &&
    previous.configuration.displayTitle === next.configuration.displayTitle &&
    before.startsAt === after.startsAt && before.endsAt === after.endsAt &&
    previous.courses === next.courses && previous.courseStatus === next.courseStatus && previous.rank === next.rank
}

interface WeeklyMenuRequest {
  readonly owner: string
  readonly cloud: CloudProgressPort
  readonly week: number
  readonly epoch: number | undefined
  readonly controller: AbortController
}

interface CupFlowDependencies {
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly tracks: () => readonly Track[]
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly goHome: () => void
  readonly cupStore: CupStore | undefined
  readonly weeklyMenuStorage?: KeyValueStore | undefined
  readonly cloud: CloudProgressPort | undefined
  readonly isOnline: () => boolean
  readonly nearby: NearbyRace | undefined
  readonly raceSession: Pick<RaceSessionPort, 'start'>
  readonly geometry: TrackGeometryService
  readonly rewardOwner?: () => string | undefined
  readonly queueWeeklyReward?: (cup: CircuitCup) => void
}

/** Owns Cup commands, lineup validation, round launch and persistence.
 * AppController remains the sole publisher of the application snapshot.
 */
export class CupFlow {
  private preCupTrack: Track | null = null
  private publication: AbortController | undefined
  private weeklyStart: AbortController | undefined
  private readonly fixedStart: FixedCupStart
  private menuRequest: AbortController | undefined
  private menuOwner: string | undefined
  private menuEpoch: number | undefined
  private lastMenuRead = -Infinity
  private readonly menuCache: WeeklyCupMenuCache
  private remoteCourseCache: RemoteCupCourseCache | undefined
  private weeklyCourses = new Map<string, Track>()

  constructor(private readonly dependencies: CupFlowDependencies) {
    this.menuCache = new WeeklyCupMenuCache(dependencies.weeklyMenuStorage)
    this.fixedStart = new FixedCupStart(dependencies.cloud)
  }

  get previousTrack(): Track | null { return this.preCupTrack }

  destroy(): void { this.fixedStart.cancel(); this.publication?.abort(); this.publication = undefined; this.weeklyStart?.abort(); this.weeklyStart = undefined; this.menuRequest?.abort(); this.menuRequest = undefined }

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  private update(state: AppSnapshot): void { this.dependencies.update(state) }

    dispatch(command: CupCommand): void {
    if (this.dependencies.cloud?.rehearsalKey?.() &&
        !['open-cup', 'cup-navigate', 'cup-refresh-weekly', 'prepare-weekly-cup'].includes(command.type)) return
    if (this.dispatchCupNavigation(command) || this.dispatchCupLineup(command) || this.dispatchCupTrackOrder(command) ||
      this.dispatchStartCup(command) || this.dispatchStartWeeklyCup(command) || this.dispatchHostCup(command) ||
      this.dispatchResumeCup(command) || this.dispatchPublication(command) || this.dispatchNext(command)) return
  }

    private dispatchCupNavigation(command: CupCommand): boolean {
    switch (command.type) {
      case 'open-cup':
        this.openCupMenu(command)
        break
case 'cup-refresh-weekly':
  void this.refreshWeeklyMenu(true)
  break
case 'cup-navigate':
if (this.state.overlay.type === 'cup' && !this.state.overlay.returnTo) {
this.update({ ...this.state, overlay: { type: 'cup', view: command.view }, notice: null })
if (command.view !== 'championship') void this.refreshWeeklyMenu()
}
break
      default:
        return false
    }
    return true
  }

  private openCupMenu(command: Extract<CupCommand, { type: 'open-cup' }>): void {
    if (this.state.mode !== 'home') return
    const overlay = this.state.overlay
    const fromNearby = overlay.type === 'nearby' && this.dependencies.nearby?.snapshot().phase === 'idle'
    if (overlay.type !== 'none' && !fromNearby) return
    this.update({ ...this.state, overlay: { type: 'cup',
      ...(command.view ? { view: command.view } : {}),
      ...(fromNearby ? { returnTo: 'nearby' as const } : {}) }, notice: null })
    void this.refreshWeeklyMenu()
  }

  projectMenu(state: AppSnapshot): AppSnapshot { return this.projectWeeklyMenu(this.fixedStart.project(state)) }

  /** Restore only the current account's active display data; never authorize racing from cache. */
  private projectWeeklyMenu(state: AppSnapshot): AppSnapshot {
    const cloud = this.dependencies.cloud
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    if (owner === this.menuOwner && epoch === this.menuEpoch) return this.expireWeeklyMenu(state)
    return this.restoreMenu(state, owner, epoch)
  }

  private restoreMenu(state: AppSnapshot, owner: string | undefined, epoch: number | undefined): AppSnapshot {
    const cloud = this.dependencies.cloud
    const switchedOwner = this.menuOwner !== undefined && this.menuOwner !== owner
    this.resetMenuResources()
    const rehearsal = Boolean(cloud?.rehearsalKey?.())
    if (switchedOwner && !rehearsal) this.menuCache.clear()
    this.menuOwner = owner
    this.menuEpoch = epoch
    const configuration = owner && !rehearsal ? this.menuCache.read(owner, Date.now()) : undefined
    const menu = configuration ? this.menuFromConfiguration(configuration) : undefined
    return { ...state, weeklyCupMenu: menu && cloud?.cupRank ? { ...menu, rank: 'unavailable' } : menu }
  }

  private resetMenuResources(): void {
    this.menuRequest?.abort()
    this.menuRequest = undefined
    this.lastMenuRead = -Infinity
    this.remoteCourseCache = undefined
  }

  private expireWeeklyMenu(state: AppSnapshot): AppSnapshot {
    const menu = state.weeklyCupMenu
    if (menu?.status !== 'ready' || this.activeMenuConfiguration(menu.configuration)) return state
    this.resetMenuResources()
    if (!this.dependencies.cloud?.rehearsalKey?.()) this.menuCache.clear()
    return { ...state, weeklyCupMenu: { week: weeklyCupId(Date.now()), status: this.weeklyOwner() ? 'loading' : 'unavailable' } }
  }

  preloadWeeklyMenu(): void {
    if (this.state.mode !== 'home') return
    void this.refreshWeeklyMenu(false, true)
  }

  private weeklyMenuVisible(): boolean {
    const overlay = this.state.overlay
    return overlay.type === 'cup' && !overlay.returnTo && (!overlay.view || overlay.view === 'weekly')
  }

  private weeklyMenuContext(): WeeklyMenuRequest | undefined {
    const owner = this.weeklyOwner()
    const cloud = this.dependencies.cloud
    const week = weeklyCupId(Date.now())
    if (!owner || !cloud || !isWeeklyCupId(week) || (!cloud.weeklyCupConfiguration && !cloud.currentWeeklyCupConfiguration)) return
    return { owner, cloud, week, epoch: cloud.accountEpoch?.(), controller: new AbortController() }
  }

  private menuRequestCurrent({ controller, owner, cloud, epoch }: WeeklyMenuRequest): boolean {
    return this.menuRequest === controller && !controller.signal.aborted &&
      this.weeklyOwner() === owner && cloud.accountEpoch?.() === epoch
  }

  private menuFromConfiguration(configuration: WeeklyCupConfiguration, previous?: ReadyWeeklyMenu): ReadyWeeklyMenu {
    const sameRevision = previous !== undefined && sameWeeklyCup(previous.configuration, configuration)
    const courses = sameRevision ? previous.courses : []
    const pending = configuration.snapshot.trackIds.some(id => isRemoteCupCourseId(id) && !courses.some(course => course.id === id))
    return { week: configuration.snapshot.week, status: 'ready', configuration, courses,
      ...(pending ? { courseStatus: 'loading' as const } : {}),
      ...(sameRevision && previous.rank !== undefined ? { rank: previous.rank } : {}) }
  }

  private publishWeeklyMenu(menu: NonNullable<AppSnapshot['weeklyCupMenu']>): void {
    if (this.state.mode !== 'home' || sameMenuPresentation(this.state.weeklyCupMenu, menu)) return
    this.update({ ...this.state, weeklyCupMenu: menu })
  }

  private activeMenuConfiguration(configuration: WeeklyCupConfiguration): boolean {
    const cloud = this.dependencies.cloud
    const runId = cloud?.rehearsalKey?.()
    if (!runId) return activeWeeklyCup(configuration, Date.now())
    const rehearsal = cloud?.snapshot()?.rehearsal
    return Boolean(rehearsal?.runId === runId && Date.now() < rehearsal.expiresAt &&
      configuration.source === 'published' && isVerifiedCup(configuration.snapshot))
  }

  private activeMenu(): ReadyWeeklyMenu | undefined {
    const menu = this.state.weeklyCupMenu
    return menu?.status === 'ready' && this.activeMenuConfiguration(menu.configuration) ? menu : undefined
  }

  private menuFresh(menu: ReadyWeeklyMenu | undefined): boolean {
    const age = Date.now() - this.lastMenuRead
    return Boolean(menu && !menu.courseStatus && age >= 0 && age < MENU_FRESH_MS)
  }

  private async refreshWeeklyMenu(background = false, preload = false, verified?: WeeklyCupConfiguration): Promise<void> {
    if (!preload && !this.weeklyMenuVisible()) return
    const projected = this.projectWeeklyMenu(this.state)
    if (projected !== this.state) this.update(projected)
    if (this.menuRequest) return
    const request = this.weeklyMenuContext()
    if (!request) return
    const ready = this.activeMenu()
    if (!background && this.menuFresh(ready)) return
    this.menuRequest = request.controller
    if (!ready) this.publishWeeklyMenu({ week: request.week, status: 'loading' })
    try {
      const configuration = verified ?? await this.fetchWeeklyConfiguration(request.cloud, undefined, request.controller.signal)
      if (!this.menuRequestCurrent(request)) return
      this.assertWeeklyStartIdentity(configuration.snapshot.week, request.owner, request.epoch, request.cloud, configuration)
      const menu = this.acceptWeeklyMenu(request, configuration, ready)
      await Promise.all([this.refreshMenuCourses(request, menu), this.refreshMenuRank(request, menu)])
    } catch (error) {
      if (this.menuRequestCurrent(request)) this.reportWeeklyMenuFailure(request.week, error)
    } finally {
      if (this.menuRequest === request.controller) this.menuRequest = undefined
    }
  }

  private acceptWeeklyMenu(request: WeeklyMenuRequest, configuration: WeeklyCupConfiguration, ready: ReadyWeeklyMenu | undefined): ReadyWeeklyMenu {
    if (ready && !sameWeeklyCup(ready.configuration, configuration)) {
      if (!request.cloud.rehearsalKey?.()) this.menuCache.clear()
      this.remoteCourseCache = undefined
    }
    if (!request.cloud.rehearsalKey?.()) this.menuCache.write(request.owner, configuration)
    this.lastMenuRead = Date.now()
    const menu = this.menuFromConfiguration(configuration, ready)
    const rank = request.cloud.rehearsalKey?.() ? null
      : request.cloud.cupRank && typeof menu.rank !== 'number' && menu.rank !== null ? 'loading' as const : menu.rank
    const next = { ...menu, rank }
    this.publishWeeklyMenu(next)
    return next
  }

  private patchWeeklyMenu(request: WeeklyMenuRequest, menu: ReadyWeeklyMenu, patch: Partial<ReadyWeeklyMenu>): void {
    const current = this.state.weeklyCupMenu
    if (!this.menuRequestCurrent(request) || current?.status !== 'ready' ||
        !sameWeeklyCup(current.configuration, menu.configuration) || !this.activeMenuConfiguration(current.configuration)) return
    this.publishWeeklyMenu({ ...current, ...patch })
  }

  private async refreshMenuCourses(request: WeeklyMenuRequest, menu: ReadyWeeklyMenu): Promise<void> {
    if (!menu.courseStatus) return
    try {
      const courses = [...(await this.loadWeeklyCourses(menu.configuration, request.controller.signal)).values()]
      this.patchWeeklyMenu(request, menu, { courses, courseStatus: undefined })
    } catch (error) {
      if (!this.menuRequestCurrent(request)) return
      console.warn('Could not preload Weekly Cup courses.', error)
      this.patchWeeklyMenu(request, menu, { courseStatus: 'unavailable' })
    }
  }

  private async refreshMenuRank(request: WeeklyMenuRequest, menu: ReadyWeeklyMenu): Promise<void> {
    if (request.cloud.rehearsalKey?.() || !request.cloud.cupRank) return
    try {
      const result = await request.cloud.cupRank(SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, request.controller.signal, menu.week)
      const { scoring } = menu.configuration.snapshot
      const expected = isScoredCup(scoring) ? scoring : CUP_RANKING
      if (result.ranking !== expected) throw new Error('Invalid Weekly Cup rank.')
      this.patchWeeklyMenu(request, menu, { rank: result.rank })
    } catch (error) {
      if (!this.menuRequestCurrent(request)) return
      console.warn('Could not preload Weekly Cup rank.', error)
      this.patchWeeklyMenu(request, menu, { rank: 'unavailable' })
    }
  }

  private reportWeeklyMenuFailure(week: number, error: unknown): void {
    console.warn('Could not refresh the Weekly Cup.', error)
    const current = this.state.weeklyCupMenu
    if (current?.status === 'ready' && this.activeMenuConfiguration(current.configuration)) {
      this.publishWeeklyMenu({ ...current, ...(current.courseStatus === 'loading' ? { courseStatus: 'unavailable' as const } : {}),
        ...(current.rank === 'loading' ? { rank: 'unavailable' as const } : {}) })
      return
    }
    this.publishWeeklyMenu({ week, status: 'unavailable' })
  }

  private dispatchCupLineup(command: CupCommand): boolean {
    switch (command.type) {
      case 'cup-add-track':
        this.openCupTrackPicker()
        break
      case 'cup-load-curated':
      case 'cup-load-classic':
        this.loadOfficialLineup(command.type === 'cup-load-classic' ? DEFAULT_CUP_TRACK_IDS : CURATED_CUP_TRACK_IDS)
        break
      default:
        return false
    }
    return true
  }

  private openCupTrackPicker(): void {
    const overlay = this.state.overlay
    if (overlay.type !== 'cup' || (this.state.cupProgress?.lineup?.length ?? DEFAULT_CUP_TRACK_IDS.length) >= MAX_CUP_ROUNDS) return
    this.update({ ...this.state, overlay: { type: 'track-library', purpose: 'cup',
      ...(overlay.returnTo ? { cupReturnTo: overlay.returnTo } : {}),
      ...(overlay.view === 'custom' || overlay.view === 'nearby' ? { cupView: overlay.view } : {}) },
      ...this.dependencies.librarySnapshot(), notice: null })
  }

  private loadOfficialLineup(lineup: typeof DEFAULT_CUP_TRACK_IDS | typeof CURATED_CUP_TRACK_IDS): void {
    if (this.state.overlay.type !== 'cup') return
    if (lineup.every(id => this.cupTrack(id))) this.setCupLineup(lineup)
    else this.update({ ...this.state, notice: 'The official Cup course is unavailable.' })
  }

  private dispatchCupTrackOrder(command: CupCommand): boolean {
    switch (command.type) {
      case 'cup-remove-track': {
if (this.state.overlay.type !== 'cup') break
const lineup = removeCupTrack(this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS, command.index)
if (lineup) this.setCupLineup(lineup)
break
}
case 'cup-move-track': {
if (this.state.overlay.type !== 'cup') break
const lineup = moveCupTrack(this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS, command.index, command.direction)
if (lineup) this.setCupLineup(lineup)
break
}
      default:
        return false
    }
    return true
  }


  private dispatchStartCup(command: CupCommand): boolean {
    if (command.type !== 'start-cup') return false
    const { overlay } = this.state
    if (overlay.type !== 'cup' || this.fixedStart.pending || !this.preserveStoredRewards()) return true
    const ids = cupLineupForView(overlay.view, this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS)
    if (!this.validateCupTracks(ids) || !this.preserveCompletedCheckpoint() || this.state.overlay !== overlay) return true
    const { car, difficulty } = this.state.preferences
    const owner = this.dependencies.rewardOwner?.()
    const board = fixedCupBoardForView(overlay.view)
    this.preCupTrack = this.state.currentTrack
    if (board) this.startFixedCup(board, createSoloFixedCup(board, car, owner))
    else this.launchCupRace(createCup(car, difficulty, ids, owner))
    return true
  }

  private startFixedCup(board: SoloFixedCupBoard, cup: CircuitCup): void {
    if (!this.weeklyOwner() || !this.dependencies.cloud?.fixedCupLeaderGhost) {
      this.launchCupRace(cup)
      return
    }
    const state = this.state
    void this.fixedStart.load(board, state, next => this.update(next), leader => {
      if (this.state.overlay !== state.overlay) return
      this.launchCupRace({ ...cup, leaderGhost: this.leaderTracksMatch(leader) ? leader : null })
    })
  }

  private dispatchStartWeeklyCup(command: CupCommand): boolean {
    switch (command.type) {
      case 'prepare-weekly-cup':
        this.openWeeklyPreparation(command.week)
        break
      case 'start-weekly-cup':
        this.confirmWeeklyPreparation(command.week)
        break
      default:
        return false
    }
    return true
  }

  private dispatchHostCup(command: CupCommand): boolean {
    switch (command.type) {
      case 'host-nearby-cup': {
const nearby = this.dependencies.nearby
if (this.state.overlay.type !== 'cup' || !nearby || nearby.snapshot().phase !== 'idle') break
const ids = this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS
if (!this.validateCupTracks(ids)) break
const tracks = ids.map(id => this.cupTrack(id)).filter((track): track is Track => !!track)
nearby.hostCup(tracks, this.state.preferences.car, this.state.preferences.raceLaps ?? 2)
this.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
break
}
      default:
        return false
    }
    return true
  }

  private dispatchResumeCup(command: CupCommand): boolean {
    switch (command.type) {
      case 'resume-cup':
        this.resumeCheckpoint()
        break
      default:
        return false
    }
    return true
  }


  private resumeCheckpoint(): void {
    const cup = this.state.cupProgress?.checkpoint
    if (!cup) return
    const reason = this.resumeBlockReason(cup)
    if (reason) {
      this.update({ ...this.state, notice: reason })
      return
    }
    if (cup.weeklyRevision && cup.rounds.length < cupRoundCount(cup)) {
      void this.resumeConfiguredCup(cup)
      return
    }
    this.resumeValidatedCheckpoint(cup)
  }

  private resumeValidatedCheckpoint(cup: CircuitCup): void {
    this.preCupTrack = this.state.currentTrack
    if (cup.fixedBoard && !this.leaderTracksMatch(cup.leaderGhost ?? null)) cup = { ...cup, leaderGhost: null }
    if (cup.rounds.length > cup.index && cup.index === cupRoundCount(cup) - 1) {
      this.update({ ...this.state, cup, overlay: { type: 'cup-final' } })
    } else if (this.validateCupTracks(cupTrackIds(cup))) {
      this.launchCupRace(cup.rounds.length > cup.index ? advanceCup(cup) : cup)
    }
  }

  private resumeBlockReason(cup: CircuitCup): string | undefined {
    const wrongCar = 'This Cup used the wrong car. Start a new Weekly Cup.'
    const week = cup.weeklyId
    if (week === undefined) return cup.solo && !cup.fixedBoard ? wrongCar : undefined
    if (cup.rounds.length < cupRoundCount(cup)) {
      const owner = this.weeklyOwner()
      if (!owner || cup.rewardOwner !== owner) return `Connect the original ${GAME_NAME} account in Profile to resume the Weekly Cup.`
      if (cup.solo && cup.leaderGhost === undefined) return 'Start a new Weekly Cup to race the global leader.'
      if (!cupPublicationOpen(cup)) return 'The Weekly Cup has ended. Start the current Cup.'
    }
    return cup.solo && cup.car !== cupWeeklyResolver(cup)(week).car ? wrongCar : undefined
  }

  private dispatchPublication(command: CupCommand): boolean {
    switch (command.type) {
      case 'cup-publish-completed': {
  if (this.state.overlay.type !== 'cup' || this.state.overlay.view !== 'completed') break
  const pending = pendingCupPublications(this.state.cupProgress)
  const latest = this.state.cupProgress?.lastCompleted
  const completed = command.index === undefined
    ? pending.find(cup => latest && cupPublicationKey(cup) === cupPublicationKey(latest))
    : pending[command.index]
  if (completed) void this.publish(completed, false)
  break
}
case 'cup-discard-publication': {
  if (this.state.overlay.type !== 'cup' || this.state.overlay.view !== 'completed') break
  const progress = this.state.cupProgress
  const pending = pendingCupPublications(progress)
  const cup = pending[command.index]
  if (!progress || !cup || !this.preserveReward(cup)) break
  const owner = cupPublicationOwner(cup)
  if (cupPublicationOpen(cup) && owner && owner !== this.dependencies.rewardOwner?.()) {
    this.update({ ...this.state, notice: 'Connect the original account to remove this pending result.' })
    break
  }
  this.commitProgress({ ...progress, pendingPublications: pending.filter((_, index) => index !== command.index) })
  break
}
      default:
        return false
    }
    return true
  }

  private dispatchNext(command: CupCommand): boolean {
    if (command.type !== 'next-cup-race') return false
    const cup = this.state.cup
    if (this.publication || !cup || (this.state.overlay.type !== 'results' && this.state.overlay.type !== 'cup-final')) return true
    if (cup.index === cupRoundCount(cup) - 1) {
      this.finishCup(cup, Boolean(command.localOnly))
      return true
    }
    if (cup.rounds.length > cup.index) this.launchCupRace(advanceCup(cup))
    return true
  }

  private finishCup(completed: CircuitCup, localOnly: boolean): void {
    if (completed.rounds.length !== cupRoundCount(completed) || !this.preserveStoredRewards() || !this.preserveReward(completed)) return
    const placement = completed.solo ? 0 : cupStandings(completed).findIndex(driver => driver.id === 'player') + 1
    const previous = this.state.cupProgress?.bestPlacement ?? null
    const run = completedCupSubmission(completed)
    const progress: CupProgress = { ...this.state.cupProgress,
      checkpoint: null, bestPlacement: placement > 0 ? Math.min(previous ?? placement, placement) : previous,
      lineup: this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS }
    const archived = run ? this.archiveCompletion(progress, completed) : progress
    if (!archived || !this.commitProgress(archived)) return
    const canPublish = cupPublicationOpen(completed)
    if (this.canPublishCup(run, canPublish, localOnly)) {
      void this.publish(completed, true)
      return
    }
    this.dependencies.goHome()
    this.update({ ...this.state, notice: this.cupCompletionNotice(run, canPublish) })
  }

  private canPublishCup(run: ReturnType<typeof completedCupSubmission>, canPublish: boolean, localOnly: boolean): boolean {
    const cloud = this.dependencies.cloud
    return !localOnly && Boolean(run && cloud?.publishCupResult && cloud.snapshot()?.userId &&
      !cloud.requiresReconnect?.() && this.dependencies.isOnline() && canPublish)
  }

  private cupCompletionNotice(run: ReturnType<typeof completedCupSubmission>, canPublish: boolean): string | null {
    if (!run) return null
    return canPublish ? 'Cup saved locally. Open Completed Cups to publish later.' : 'Weekly Cup ended. Result saved locally.'
  }

  private weeklyOwner(): string | undefined {
    const cloud = this.dependencies.cloud
    return this.dependencies.isOnline() && !cloud?.requiresReconnect?.() ? cloud?.snapshot()?.userId : undefined
  }

  private isCurrentWeeklyCup(week: number): boolean {
    if (!isWeeklyCupId(week) || (!this.dependencies.cloud?.currentWeeklyCupConfiguration && week !== weeklyCupId(Date.now()))) {
      this.update({ ...this.state, notice: 'The weekly championship changed. Reopen Cup to start this week.' })
      return false
    }
    return true
  }

  private openWeeklyPreparation(week: number): void {
    if (this.dependencies.cloud?.rehearsalKey?.()) return
    if (this.weeklyStart || this.state.overlay.type !== 'cup' || this.state.mode !== 'home') return
    const owner = this.weeklyOwner()
    if (!owner || !this.dependencies.cloud?.weeklyLeaderGhost) {
      this.update({ ...this.state, notice: `Connect your ${GAME_NAME} account in Profile and go online to enter the Weekly Cup.` })
      return
    }
    if (!this.isCurrentWeeklyCup(week)) return
    const cloud = this.dependencies.cloud
    if (cloud?.weeklyCupConfiguration) {
      void this.prepareConfiguredGarage(week, owner, cloud)
    } else this.openWeeklyGarage(week, owner)
  }

  private openWeeklyGarage(week: number, owner: string, configuration?: WeeklyCupConfiguration): void {
    this.update({ ...this.state, overlay: { type: 'garage', returnTo: 'cup', car: configuration?.snapshot.car ?? weeklyCup(week).car,
      weeklyCup: { week, owner, ...(configuration ? { configuration } : {}) } }, notice: null })
  }

  private async prepareConfiguredGarage(week: number, owner: string, cloud: CloudProgressPort): Promise<void> {
    const epoch = cloud.accountEpoch?.()
    await this.runWeeklyTask(async (controller, overlay) => {
      const configuration = await this.fetchWeeklyConfiguration(cloud, week, controller.signal)
      if (!this.weeklyStartCurrent(controller, overlay)) return
      this.assertWeeklyStartIdentity(week, owner, epoch, cloud, configuration)
      this.openWeeklyGarage(week, owner, configuration)
    })
  }

  private confirmWeeklyPreparation(week: number): void {
    const overlay = this.state.overlay
    if (overlay.type !== 'garage' || overlay.weeklyCup?.week !== week || overlay.draft || this.weeklyStart) return
    if (this.weeklyOwner() !== overlay.weeklyCup.owner) {
      this.update({ ...this.state, notice: 'Account or connection changed. Reopen Cup to enter.' })
      return
    }
    if (!this.isCurrentWeeklyCup(week)) return
    // The existing Cup menu owns the loading state, failure feedback and cancellation.
    this.update({ ...this.state, overlay: { type: 'cup', view: 'weekly' }, notice: null })
    void this.startWeekly(week, overlay.weeklyCup.configuration)
  }

  private weeklyStartCurrent(controller: AbortController, overlay: AppSnapshot['overlay']): boolean {
    return !controller.signal.aborted && this.state.overlay === overlay
  }

  private async runWeeklyTask(task: (controller: AbortController, overlay: AppSnapshot['overlay']) => Promise<void>): Promise<void> {
    if (this.weeklyStart) return
    const overlay = this.state.overlay
    const controller = new AbortController()
    this.weeklyStart = controller
    this.update({ ...this.state, weeklyCupLoading: true, notice: null })

    try { await task(controller, overlay) }
    catch (error) {
      if (this.weeklyStartCurrent(controller, overlay)) this.update({ ...this.state, notice: error instanceof Error ? error.message : 'Could not load the Weekly Cup.' })

    } finally {
      if (this.weeklyStart === controller) {
        this.weeklyStart = undefined
        this.update({ ...this.state, weeklyCupLoading: false })
      }
    }
  }


  private async fetchWeeklyConfiguration(cloud: CloudProgressPort, week: number | undefined, signal: AbortSignal): Promise<WeeklyCupConfiguration> {
    const owner = this.weeklyOwner()
    const epoch = cloud.accountEpoch?.()
    const configuration = cloud.currentWeeklyCupConfiguration
      ? await cloud.currentWeeklyCupConfiguration(signal)
      : await cloud.weeklyCupConfiguration?.(week ?? weeklyCupId(Date.now()), signal)
    if (configuration?.source === 'bundled') compatibleWeeklyCupRevision(configuration.snapshot.week, configuration)
    if (configuration && cloud.currentWeeklyCupConfiguration && !signal.aborted && owner &&
        this.weeklyOwner() === owner && cloud.accountEpoch?.() === epoch) this.observeCupSwitch(configuration, signal)
    if (!configuration || (week !== undefined && configuration.snapshot.week !== week))
      throw new Error('The Weekly Cup changed. Reopen Championship to enter the current Cup.')
    return configuration
  }

  private observeCupSwitch(configuration: WeeklyCupConfiguration, signal: AbortSignal): void {
    const menu = this.state.weeklyCupMenu
    if (signal === this.menuRequest?.signal || menu?.status !== 'ready' ||
        sameWeeklyCup(menu.configuration, configuration) || !this.activeMenuConfiguration(configuration)) return
    this.resetMenuResources()
    void this.refreshWeeklyMenu(true, true, configuration)
  }

  private async loadWeeklyCourses(configuration: WeeklyCupConfiguration, signal: AbortSignal): Promise<Map<string, Track>> {
    const ids = configuration.snapshot.trackIds.filter(isRemoteCupCourseId)
    if (!ids.length) return new Map<string, Track>()
    const cloud = this.dependencies.cloud
    if (!cloud?.weeklyCupCourse) throw new Error('Remote Cup course downloads are unavailable.')
    this.remoteCourseCache ??= new RemoteCupCourseCache(cloud.weeklyCupCourse.bind(cloud))
    const cache = this.remoteCourseCache
    const entries = await Promise.all(ids.map(async id => [id, await cache.load(configuration, id, signal)] as const))
    return new Map(entries)
  }

  private async startWeekly(week: number, expected?: WeeklyCupConfiguration): Promise<void> {
    if (this.dependencies.cloud?.rehearsalKey?.()) return
    const owner = this.weeklyOwner()
    const cloud = this.dependencies.cloud
    if (!owner || !cloud?.weeklyLeaderGhost || !this.isCurrentWeeklyCup(week)) return
    if (!this.preserveStoredRewards() || !this.preserveCompletedCheckpoint()) return
    const epoch = cloud.accountEpoch?.()
    await this.runWeeklyTask(async (controller, overlay) => {
      const configuration = cloud.weeklyCupConfiguration ? await this.fetchWeeklyConfiguration(cloud, week, controller.signal) : undefined
      requireLegacyCupRace(configuration)
      if (configuration?.revision !== expected?.revision) throw new Error('Weekly Cup changed. Prepare again.')
      const cup = configuration ? createConfiguredSoloCup(configuration, owner) : createSoloWeeklyCup(week, owner)
      const tracks = configuration ? await this.loadWeeklyCourses(configuration, controller.signal) : new Map<string, Track>()
      const leader = await cloud.weeklyLeaderGhost?.(week, controller.signal, configuration)
      if (!this.weeklyStartCurrent(controller, overlay)) return
      this.assertWeeklyStartIdentity(week, owner, epoch, cloud, configuration)
      this.weeklyCourses = tracks
      if (!this.validateCupTracks(cupTrackIds(cup))) return
      if (leader === undefined) throw new Error('Weekly Cup leader unavailable.')
      this.assertWeeklyLeaderTracks(leader)
      this.preCupTrack = this.state.currentTrack
      this.launchCupRace({ ...cup, leaderGhost: leader })
    })
  }

  private async resumeConfiguredCup(cup: CircuitCup): Promise<void> {
    const owner = this.weeklyOwner()
    const cloud = this.dependencies.cloud
    const week = cup.weeklyId
    if (!owner || !cloud || week === undefined) return
    const epoch = cloud.accountEpoch?.()
    await this.runWeeklyTask(async (controller, overlay) => {
      const configuration = await this.fetchWeeklyConfiguration(cloud, week, controller.signal)
      requireLegacyCupRace(configuration)
      if (configuration.revision !== cup.weeklyRevision ||
          cupSnapshotRevisionPayload(configuration.snapshot) !== cupSnapshotRevisionPayload(cupWeeklyResolver(cup)(week)))
        throw new Error('Weekly Cup changed. Start the current revision.')
      const tracks = await this.loadWeeklyCourses(configuration, controller.signal)
      if (!this.weeklyStartCurrent(controller, overlay)) return
      this.assertWeeklyStartIdentity(week, owner, epoch, cloud, configuration)
      this.weeklyCourses = tracks
      this.resumeValidatedCheckpoint({ ...cup, weeklyConfiguration: configuration })
    })
  }


  private assertWeeklyStartIdentity(week: number, owner: string, epoch: number | undefined, cloud: CloudProgressPort, configuration?: WeeklyCupConfiguration): void {
    const now = Date.now()
    const window = configuration?.effectiveWindow ?? configuration?.snapshot
    const rehearsal = cloud.rehearsalKey?.()
    const active = rehearsal && configuration
      ? configuration.snapshot.week === week && this.activeMenuConfiguration(configuration)
      : window ? configuration?.snapshot.week === week && now >= window.startsAt && now < window.endsAt : week === weeklyCupId(now)
    if (this.weeklyOwner() !== owner || cloud.accountEpoch?.() !== epoch || !active) {
      throw new Error('Account or week changed. Retry the Weekly Cup.')
    }
  }

  private assertWeeklyLeaderTracks(leader: WeeklyLeaderGhost | null): void {
    if (!this.leaderTracksMatch(leader)) throw new Error('The leader uses a different track revision. Update the game.')
  }

  private leaderTracksMatch(leader: WeeklyLeaderGhost | null): boolean {
    return leader === null || leader.rounds.every(round => {
      const track = this.cupTrack(round.trackId)
      return track !== undefined && (track.raceRevision ?? track.updatedAt) === round.revision
    })
  }

  /** Finish is the explicit publication intent. The result is durable before the request starts. */
  private async publish(cup: CircuitCup, finish: boolean): Promise<void> {
    if (this.publication) return
    const request = this.preparePublication(cup, finish)
    if (!request) return
    let notice: string
    try {
      const submitted = await this.submitPublication(cup, request)
      if (submitted === undefined) return
      notice = submitted
    } catch (error) {
      if (request.controller.signal.aborted) return
      notice = `Cup saved locally. Publication not confirmed: ${error instanceof Error ? error.message : 'Unknown error'}`
    } finally {
      if (this.publication === request.controller) this.publication = undefined
    }
    this.update({ ...this.state, cupPublishing: false })
    if (finish) this.dependencies.goHome()
    this.update({ ...this.state, notice })
  }

  private preparePublication(cup: CircuitCup, finish: boolean): CupPublicationRequest | undefined {
    const run = completedCupSubmission(cup)
    const cloud = this.dependencies.cloud
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    if (cupPublicationOwner(cup) && cupPublicationOwner(cup) !== owner) {
      this.rejectPublication(finish, 'Cup saved locally. Connect the original account to publish.')
      return undefined
    }
    if (!run || !cloud?.publishCupResult || !owner || cloud.requiresReconnect?.() || !this.dependencies.isOnline()) {
      this.rejectPublication(finish, 'Cup saved locally. Connect your account to publish.')
      return undefined
    }
    if (!cupPublicationOpen(cup)) {
      this.rejectPublication(finish, 'This weekly Cup has ended. The result remains saved locally.')
      return undefined
    }
    const key = this.bindPublicationOwner(cup, finish, owner)
    if (!key) return undefined
    const controller = new AbortController()
    this.publication = controller
    this.update({ ...this.state, cupPublishing: true, notice: null })
    return {
      run,
      cloud,
      owner,
      epoch,
      key,
      name: this.state.preferences.displayName?.trim().slice(0, 32) ?? '',
      controller,
    }
  }

  private rejectPublication(finish: boolean, notice: string): void {
    if (finish) this.dependencies.goHome()
    this.update({ ...this.state, notice })
  }

  private bindPublicationOwner(cup: CircuitCup, finish: boolean, owner: string): string | undefined {
    let key = cupPublicationKey(cup)
    const original = this.state.cupProgress
    const pending = pendingCupPublications(original)
    if (!original || !pending.some(entry => cupPublicationKey(entry) === key)) return undefined
    if (cupPublicationOwner(cup)) return key
    const bound = { ...queuedCupResult(cup), publicationOwner: owner }
    const latest = original.lastCompleted
    const updated = {
      ...original,
      pendingPublications: pending.map(entry => cupPublicationKey(entry) === key ? bound : entry),
      ...(latest && cupPublicationKey(latest) === key ? { lastCompleted: fixedCupSummary(bound) } : {}),
    }
    if (!this.commitProgress(updated)) {
      if (finish) {
        const notice = this.state.notice
        this.dependencies.goHome()
        this.update({ ...this.state, notice })
      }
      return undefined
    }
    key = cupPublicationKey(bound)
    return key
  }

  private savePublicationReceipt(request: CupPublicationRequest, cupXp?: number): string | undefined {
    const progress = this.state.cupProgress
    if (!progress) throw new Error('Local Cup progress is unavailable.')
    const latest = progress.lastCompleted
    const saved: CupProgress = {
      ...progress,
      pendingPublications: pendingCupPublications(progress).filter(entry => cupPublicationKey(entry) !== request.key),
      ...(latest && cupPublicationKey(latest) === request.key ? { lastCompletedPublished: true } : {}),
    }
    const error = this.saveCupProgress(saved)
    if (!error) this.update({ ...this.state, cupProgress: saved })
    return this.publicationSuccessNotice(request.run, error, cupXp)
  }

  private async submitPublication(cup: CircuitCup, request: CupPublicationRequest): Promise<string | undefined> {
    const ghosts = decodeCupSubmissionGhosts(cup.roundGhosts, request.run, cupWeeklyResolver(cup))
    if (request.run.board === SOLO_WEEKLY_BOARD && cup.leaderGhost !== undefined && !ghosts) throw new Error('Complete replay recordings are required for a new Weekly Cup result.')
    const name = validCupName(request.name) ? request.name : 'Player'
    const publish = request.cloud.publishCupResult
    if (!publish) throw new Error('Cup publication is unavailable.')
    await this.verifyPublicationRevision(cup, request)
    await rememberCommunityPolicy(request.cloud)
    request.controller.signal.throwIfAborted()
    this.requirePublicationOwner(request)
    const result = cup.weeklyRevision
      ? await publish.call(request.cloud, request.run, name, request.controller.signal, ghosts, cup.weeklyRevision)
      : ghosts
      ? await publish.call(request.cloud, request.run, name, request.controller.signal, ghosts)
      : await publish.call(request.cloud, request.run, name, request.controller.signal)
    if (request.controller.signal.aborted) return undefined
    this.requirePublicationOwner(request)
    const acknowledged = isCupMutationAcknowledgement(result, 'publish')
    if (!acknowledged && !result.personalBest) throw new Error('The server did not confirm your result.')
    return this.savePublicationReceipt(request, acknowledged ? result.cupXp : undefined)
  }

  private async verifyPublicationRevision(cup: CircuitCup, request: CupPublicationRequest): Promise<void> {
    if (cup.weeklyId === undefined || !request.cloud.currentWeeklyCupConfiguration) return
    const current = await this.fetchWeeklyConfiguration(request.cloud, cup.weeklyId, request.controller.signal)
    if (cup.weeklyRevision && current.revision !== cup.weeklyRevision) throw new Error('Weekly Cup revision changed.')
  }

  private requirePublicationOwner(request: CupPublicationRequest): void {
    if (request.cloud.snapshot()?.userId !== request.owner || request.cloud.accountEpoch?.() !== request.epoch) {
      throw new Error('Account changed during publication.')
    }
  }

  private publicationSuccessNotice(run: CupSubmissionRun, error: string | null, cupXp?: number): string {
    if (error) return 'Result accepted online, but local confirmation could not be saved. Retry from Completed Cups.'
    if (cupXp !== undefined) return `Cup published · ${cupXp} XP earned this Cup. Final placement bonus after close.`
    if (run.board === SOLO_WEEKLY_BOARD && run.week !== undefined && run.week >= PODIUM_CUP_START) {
      return 'Cup published · Podium rewards are based on final weekly standings.'
    }
    return 'Cup published · Your best is saved online.'
  }

  private rewardError(cup: CircuitCup | null | undefined): string | null {
    if (!cup) return null
    try { this.dependencies.queueWeeklyReward?.(cup); return null }
    catch (error) { return error instanceof Error ? error.message : 'Could not preserve the weekly reward.' }
  }

  private preserveReward(cup: CircuitCup | null | undefined): boolean {
    const notice = this.rewardError(cup)
    if (!notice) return true
    this.update({ ...this.state, notice })
    return false
  }

  private preserveStoredRewards(): boolean {
    return this.preserveReward(this.state.cupProgress?.checkpoint) &&
      this.preserveReward(this.state.cupProgress?.lastCompleted) &&
      pendingCupPublications(this.state.cupProgress).filter(cup => cupPublicationOpen(cup)).every(cup => this.preserveReward(cup))
  }

  private archiveCompletion(progress: CupProgress, cup: CircuitCup): CupProgress | undefined {
    const pending = pendingCupPublications(progress)
    const key = cupPublicationKey(cup)
    const existing = pending.find(entry => cupPublicationKey(entry) === key)
    const now = Date.now()
    if (!existing && cupPublicationOpen(cup, now) && pending.filter(entry => cupPublicationOpen(entry, now)).length >= MAX_PENDING_CUP_PUBLICATIONS) {
      this.update({ ...this.state, notice: 'Pending Cup results are full. Publish or discard a saved result before continuing.' })
      return undefined
    }
    const queued = queuedCupResult(cup)
    const upgrade = existing && queued.fixedBoard && queued.roundGhosts && !existing.roundGhosts
    const publications = existing ? pending.map(entry => upgrade && entry === existing ? queued : entry) : [...pending, queued]
    return { ...progress, lastCompleted: fixedCupSummary(cup), lastCompletedPublished: false, pendingPublications: publications }
  }

  private preserveCompletedCheckpoint(): boolean {
    const progress = this.state.cupProgress
    const checkpoint = progress?.checkpoint
    if (!progress || !checkpoint || !completedCupSubmission(checkpoint)) return true
    const archived = this.archiveCompletion(progress, checkpoint)
    return Boolean(archived && this.commitProgress(archived))
  }

  private commitProgress(progress: CupProgress): boolean {
    const notice = this.saveCupProgress(progress)
    if (notice) { this.update({ ...this.state, notice }); return false }
    this.update({ ...this.state, cupProgress: progress, notice: null })
    return true
  }

  private saveCupProgress(progress: CupProgress): string | null {
    if (this.dependencies.cloud?.rehearsalKey?.()) return 'Live Cup storage is unavailable during rehearsal.'
    return this.dependencies.cupStore?.save(progress) === false
      ? 'Cup progress could not be saved on this device.'
      : null
  }

  persistCup(checkpoint: CircuitCup): { progress: CupProgress; notice: string | null } {
    const progress: CupProgress = { ...this.state.cupProgress, checkpoint, bestPlacement: this.state.cupProgress?.bestPlacement ?? null,
      lineup: this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS }
    const rewardError = this.rewardError(checkpoint)
    const saveError = this.saveCupProgress(progress)
    return { progress, notice: rewardError ?? saveError }
  }

  setCupLineup(lineup: readonly string[]): void {
    const progress: CupProgress = { ...this.state.cupProgress, checkpoint: this.state.cupProgress?.checkpoint ?? null,
      bestPlacement: this.state.cupProgress?.bestPlacement ?? null, lineup }
    const notice = this.saveCupProgress(progress)
    this.update({ ...this.state, cupProgress: progress, notice })
  }

  private cupTrack(id: string): Track | undefined {
    return this.weeklyCourses.get(id) ?? OFFICIAL_COURSES.find(({ track }) => track.id === id)?.track ??
      this.dependencies.tracks().find(track => track.id === id && !track.drift)
  }

  private validateCupTracks(ids: readonly string[]): boolean {
    if (!validCupLineup(ids) || !ids.length || !ids.every(id => {
      const track = this.cupTrack(id)
      if (!track) return false
      const { path } = this.dependencies.geometry.get(track)
      return validateTrack(track, path.totalLength, path).ready
    })) {
      this.update({ ...this.state, notice: 'A Cup track is missing or not race-ready. Edit your lineup.' })
      return false
    }
    return true
  }

  private launchCupRace(cup: CircuitCup): void {
    const id = cupTrackIds(cup)[cup.index]
    const track = id && this.cupTrack(id)
    if (!track) {
      this.update({ ...this.state, notice: 'The next Cup track is unavailable.' })
      return
    }
    const playerTuning = cup.weeklyId !== undefined && cup.solo ? playerTuningForBuild(cup.car, this.state.preferences.playerBuilds?.[cup.car]) : undefined
    this.dependencies.raceSession.start(track, {
      car: cup.car,
      ...(playerTuning ? { playerTuning } : {}),
      difficulty: cup.difficulty,
      ...(cup.weeklyConfiguration?.snapshot.roundSettings
        ? cupRoundRaceSettings(cup.weeklyConfiguration.snapshot.roundSettings, cup.index, track.lighting) : { laps: 1 }),

      mode: cup.solo ? 'time-trial' : 'normal',
      ...cupGhostSetup(cup),
      gridPositions: cup.solo ? [0, 1, 2, 3] : cupGridPositions(cup),
    })
    const { progress, notice } = this.persistCup(cup)
    this.update({ ...this.state, cup, cupProgress: progress, currentTrack: track, mode: 'race', paused: false, overlay: { type: 'none' }, notice })
  }
}
