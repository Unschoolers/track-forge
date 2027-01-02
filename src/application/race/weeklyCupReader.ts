import type { AppSnapshot } from '../appState'
import type { KeyValueStore } from '../ports/storage'
import type { CloudProgressPort } from '../progression/cloudProgress'
import type { Track } from '@/domain/model'
import { isWeeklyCupId, weeklyCupId, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, CUP_RANKING } from '@/domain/race/cupLeaderboard'
import { activeWeeklyCup, sameWeeklyCup, WeeklyCupMenuCache } from '@/application/race/weeklyCupMenuCache'
import { RemoteCupCourseCache } from '@/application/race/remoteCupCourseCache'
import { isRemoteCupCourseId } from '@/domain/race/remoteCupCourse'
import { cupExtraReward, isVerifiedCup, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { isScoredCup } from '@/domain/race/mixedCup'
import { compatibleWeeklyCupRevision } from '@/application/race/weeklyCupCompatibility'

type WeeklyCloud = Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'requiresReconnect' | 'rehearsalKey' |
  'currentWeeklyCupConfiguration' | 'weeklyCupConfiguration' | 'weeklyCupCourse' | 'cupRank'>

interface Dependencies {
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly now: () => number
  readonly cloud: WeeklyCloud | undefined
  readonly isOnline: () => boolean
  readonly storage: KeyValueStore | undefined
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
  return sameMenuConfiguration(previous.configuration, next.configuration) &&
    previous.courses === next.courses && previous.courseStatus === next.courseStatus && previous.rank === next.rank
}

function sameMenuConfiguration(previous: WeeklyCupConfiguration, next: WeeklyCupConfiguration): boolean {
  const before = previous.effectiveWindow ?? previous.snapshot
  const after = next.effectiveWindow ?? next.snapshot
  return sameCupPrizePresentation(previous, next) && previous.revision === next.revision &&
    previous.displayTitle === next.displayTitle && before.startsAt === after.startsAt && before.endsAt === after.endsAt
}

interface WeeklyMenuRequest {
  readonly owner: string
  readonly cloud: WeeklyCloud
  readonly week: number
  readonly epoch: number | undefined
  readonly controller: AbortController
}

/** Owns the account-scoped Cup menu reads. A cached menu never authorizes a start. */
export class WeeklyCupReader {
  private deferredMenu: AppSnapshot['weeklyCupMenu']
  private menuRequest: AbortController | undefined
  private menuOwner: string | undefined
  private menuEpoch: number | undefined
  private lastMenuRead = -Infinity
  private readonly menuCache: WeeklyCupMenuCache
  private remoteCourseCache: RemoteCupCourseCache | undefined

  constructor(private readonly dependencies: Dependencies) {
    this.menuCache = new WeeklyCupMenuCache(dependencies.storage)
  }

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  destroy(): void { this.resetMenuResources() }

  /** Restore only the current account's active display data. Racing needs server approval. */
  project(state: AppSnapshot): AppSnapshot {
    const cloud = this.dependencies.cloud
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    if (owner !== this.menuOwner || epoch !== this.menuEpoch) return this.restoreMenu(state, owner, epoch)
    const deferred = this.deferredMenu
    if (!deferred) return this.expireWeeklyMenu(state)
    if (state.mode !== 'home') return state
    this.deferredMenu = undefined
    return this.expireWeeklyMenu({ ...state, weeklyCupMenu: deferred })
  }

  private restoreMenu(state: AppSnapshot, owner: string | undefined, epoch: number | undefined): AppSnapshot {
    const cloud = this.dependencies.cloud
    const switchedOwner = this.menuOwner !== undefined && this.menuOwner !== owner
    this.resetMenuResources()
    const rehearsal = Boolean(cloud?.rehearsalKey?.())
    if (switchedOwner && !rehearsal) this.menuCache.clear()
    this.menuOwner = owner
    this.menuEpoch = epoch
    const configuration = owner && !rehearsal ? this.menuCache.read(owner, this.dependencies.now()) : undefined
    const menu = configuration ? this.menuFromConfiguration(configuration) : undefined
    return { ...state, weeklyCupMenu: menu && cloud?.cupRank ? { ...menu, rank: 'unavailable' } : menu }
  }

  private resetMenuResources(): void {
    this.deferredMenu = undefined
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
    return { ...state, weeklyCupMenu: { week: weeklyCupId(this.dependencies.now()), status: this.connectedOwner() ? 'loading' : 'unavailable' } }
  }

  preload(): void {
    if (this.state.mode !== 'home') return
    void this.readMenu(false)
  }

  private weeklyMenuVisible(): boolean {
    const overlay = this.state.overlay
    return overlay.type === 'cup' && !overlay.returnTo && (!overlay.view || overlay.view === 'weekly')
  }

  private weeklyMenuContext(): WeeklyMenuRequest | undefined {
    const owner = this.connectedOwner()
    const cloud = this.dependencies.cloud
    const week = weeklyCupId(this.dependencies.now())
    if (!owner || !cloud || !isWeeklyCupId(week) || (!cloud.weeklyCupConfiguration && !cloud.currentWeeklyCupConfiguration)) return
    return { owner, cloud, week, epoch: cloud.accountEpoch?.(), controller: new AbortController() }
  }

  private sameSession(owner: string, epoch: number | undefined): boolean {
    return this.connectedOwner() === owner && this.dependencies.cloud?.accountEpoch?.() === epoch
  }

  private menuRequestCurrent({ controller, owner, epoch }: WeeklyMenuRequest): boolean {
    return this.menuRequest === controller && !controller.signal.aborted && this.sameSession(owner, epoch)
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
    // Retain the latest merged response without publishing a UI update during play.
    if (this.state.mode !== 'home') {
      this.deferredMenu = menu
      return
    }
    if (sameMenuPresentation(this.state.weeklyCupMenu, menu)) return
    this.dependencies.update({ ...this.state, weeklyCupMenu: menu })
  }

  private activeMenuConfiguration(configuration: WeeklyCupConfiguration): boolean {
    const cloud = this.dependencies.cloud
    const runId = cloud?.rehearsalKey?.()
    if (!runId) return activeWeeklyCup(configuration, this.dependencies.now())
    const rehearsal = cloud?.snapshot()?.rehearsal
    return Boolean(rehearsal?.runId === runId && this.dependencies.now() < rehearsal.expiresAt &&
      configuration.source === 'published' && isVerifiedCup(configuration.snapshot))
  }

  private activeMenu(): ReadyWeeklyMenu | undefined {
    const menu = this.state.weeklyCupMenu
    return menu?.status === 'ready' && this.activeMenuConfiguration(menu.configuration) ? menu : undefined
  }

  private menuFresh(menu: ReadyWeeklyMenu | undefined): boolean {
    const age = this.dependencies.now() - this.lastMenuRead
    return Boolean(menu && !menu.courseStatus && menu.rank !== 'loading' && age >= 0 && age < MENU_FRESH_MS)
  }

  refresh(source: 'open' | 'poll' = 'open'): void {
    if (this.weeklyMenuVisible()) void this.readMenu(source === 'poll')
  }

  private async readMenu(force: boolean, verified?: WeeklyCupConfiguration): Promise<void> {
    const projected = this.project(this.state)
    if (projected !== this.state) this.dependencies.update(projected)
    if (this.menuRequest) return
    const request = this.weeklyMenuContext()
    if (!request) return
    const ready = this.activeMenu()
    if (!force && this.menuFresh(ready)) return
    this.menuRequest = request.controller
    if (!ready) this.publishWeeklyMenu({ week: request.week, status: 'loading' })
    try {
      const configuration = verified ?? await this.configuration(undefined, request.controller.signal)
      if (!this.menuRequestCurrent(request)) return
      this.assertCurrent(configuration.snapshot.week, request.owner, request.epoch, configuration)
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
    this.lastMenuRead = this.dependencies.now()
    const menu = this.menuFromConfiguration(configuration, ready)
    const rank = request.cloud.rehearsalKey?.() ? null
      : request.cloud.cupRank && typeof menu.rank !== 'number' && menu.rank !== null ? 'loading' as const : menu.rank
    const next = { ...menu, rank }
    this.publishWeeklyMenu(next)
    return next
  }

  private patchWeeklyMenu(request: WeeklyMenuRequest, menu: ReadyWeeklyMenu, patch: Partial<ReadyWeeklyMenu>): void {
    const current = this.deferredMenu ?? this.state.weeklyCupMenu
    if (!this.menuRequestCurrent(request) || current?.status !== 'ready' ||
        !sameWeeklyCup(current.configuration, menu.configuration) || !this.activeMenuConfiguration(current.configuration)) return
    this.publishWeeklyMenu({ ...current, ...patch })
  }

  private async refreshMenuCourses(request: WeeklyMenuRequest, menu: ReadyWeeklyMenu): Promise<void> {
    if (!menu.courseStatus) return
    try {
      const courses = [...(await this.courses(menu.configuration, request.controller.signal)).values()]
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
    const current = this.deferredMenu ?? this.state.weeklyCupMenu
    if (current?.status === 'ready' && this.activeMenuConfiguration(current.configuration)) {
      this.publishWeeklyMenu({ ...current, ...(current.courseStatus === 'loading' ? { courseStatus: 'unavailable' as const } : {}),
        ...(current.rank === 'loading' ? { rank: 'unavailable' as const } : {}) })
      return
    }
    this.publishWeeklyMenu({ week, status: 'unavailable' })
  }

  connectedOwner(): string | undefined {
    const cloud = this.dependencies.cloud
    return this.dependencies.isOnline() && !cloud?.requiresReconnect?.() ? cloud?.snapshot()?.userId : undefined
  }

  checkWeek(week: number): boolean {
    if (!isWeeklyCupId(week) || (!this.dependencies.cloud?.currentWeeklyCupConfiguration && week !== weeklyCupId(this.dependencies.now()))) {
      this.dependencies.update({ ...this.state, notice: 'The weekly championship changed. Reopen Cup to start this week.' })
      return false
    }
    return true
  }

  async configuration(week: number | undefined, signal: AbortSignal): Promise<WeeklyCupConfiguration> {
    const cloud = this.dependencies.cloud
    if (!cloud) throw new Error('Weekly Cup unavailable.')
    const owner = this.connectedOwner()
    const epoch = cloud.accountEpoch?.()
    const configuration = await this.fetchConfiguration(cloud, week, signal)
    if (configuration?.source === 'bundled') compatibleWeeklyCupRevision(configuration.snapshot.week, configuration)
    if (configuration && cloud.currentWeeklyCupConfiguration && owner) this.observeCupSwitch(configuration, signal, owner, epoch)
    if (!configuration || (week !== undefined && configuration.snapshot.week !== week))
      throw new Error('The Weekly Cup changed. Reopen Championship to enter the current Cup.')
    return configuration
  }

  private fetchConfiguration(cloud: WeeklyCloud, week: number | undefined, signal: AbortSignal) {
    return cloud.currentWeeklyCupConfiguration
      ? cloud.currentWeeklyCupConfiguration(signal)
      : cloud.weeklyCupConfiguration?.(week ?? weeklyCupId(this.dependencies.now()), signal)
  }

  private observeCupSwitch(configuration: WeeklyCupConfiguration, signal: AbortSignal, owner: string, epoch: number | undefined): void {
    if (signal.aborted || !this.sameSession(owner, epoch)) return
    const menu = this.deferredMenu ?? this.state.weeklyCupMenu
    if (signal === this.menuRequest?.signal || menu?.status !== 'ready' ||
        sameWeeklyCup(menu.configuration, configuration) || !this.activeMenuConfiguration(configuration)) return
    this.resetMenuResources()
    void this.readMenu(true, configuration)
  }

  async courses(configuration: WeeklyCupConfiguration, signal: AbortSignal): Promise<Map<string, Track>> {
    const ids = configuration.snapshot.trackIds.filter(isRemoteCupCourseId)
    if (!ids.length) return new Map<string, Track>()
    const cloud = this.dependencies.cloud
    if (!cloud?.weeklyCupCourse) throw new Error('Remote Cup course downloads are unavailable.')
    this.remoteCourseCache ??= new RemoteCupCourseCache(cloud.weeklyCupCourse.bind(cloud))
    const cache = this.remoteCourseCache
    const entries = await Promise.all(ids.map(async id => [id, await cache.load(configuration, id, signal)] as const))
    return new Map(entries)
  }

  assertCurrent(week: number, owner: string, epoch: number | undefined, configuration?: WeeklyCupConfiguration): void {
    const active = configuration
      ? configuration.snapshot.week === week && this.activeMenuConfiguration(configuration)
      : week === weeklyCupId(this.dependencies.now())
    if (!this.sameSession(owner, epoch) || !active) {
      throw new Error('Account or week changed. Retry the Weekly Cup.')
    }
  }
}
