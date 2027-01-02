import { createHistoryPanel } from './historyPanel'
import { createEventCalendar } from './eventCalendar'
import { bindStudioOwner, clearStudioDevice, signoutKey } from './studioRecovery'
import { adminDialogs, dismissAdminDialog, reviewingAdminChange } from './adminDialog'
import { createArcadeStudio } from './arcadeStudio'
import { GAME_NAME } from '@/domain/gameBrand'
import { createRacerClient } from './contentStudio/racerClient'
import { shortcutDestination } from './adminShortcuts'
import { createRecentPlayers } from './recentPlayers'
import { AdminPlaces } from './adminPlaces'
import { enterAdminWorkspace, adminSuccess } from './adminFeedback'
import type { IncidentFilters } from './operations/incidentFeed'
import { createMigrationsPanel } from './migrationsPanel'
import { adminIcon } from './adminIcons'
import { overviewInsights } from './overviewInsights'
import { createAdminNavigation } from './adminNavigation'
import { adminMetric } from './adminComponents'
import { createMarketPanel } from './marketPanel'
import type { MarketPanelElement } from './marketPanel'
import { createDataAnalytics } from './dataAnalytics'
import { createOperationsPanel } from './operations/operationsPanel'
import { AccountCreationPolicyConflict, createAccountCreationPolicyPanel } from './security/accountCreationPolicyPanel'
import { createPlayersPanel } from './playersPanel'
import { createRaceInspector } from './races/raceInspector'
import type { RaceLookup } from './races/raceEvidence'
import '@/styles/tokens.css'
import '@/styles/menu-system.css'
import './admin.css'
import './adminMobile.css'
import '@/styles/racer-preview.css'
import { createNotificationsWorkspace } from './notificationsWorkspace'
import { createCupDraftPanel } from './cupDraftPanel'
import { AdminSessionClient, AdminSessionError, AdminDeviceStorageError } from './adminSessionClient'
import { restoreRememberedAdminSession } from './adminSessionRestore'
import { createContentStudioPanel, type ContentStudioPanelElement } from './contentStudio/studioPanel'
import { createSeasonWorkspace } from './seasonStudio/workspace'
import { createShopWorkspace, ShopConfigConflict } from './shopStudio/workspace'
import { createLiveOverview } from './liveOverview'
import { queueResponse, overviewTools } from './overviewPanel'
import { button, createUiSurface, element } from '@/ui/dom'
import { createMenuLayout } from '@/ui/menu/menuLayout'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import './raceControl.css'
import { createTrackPreview } from '@/ui/modals/trackPreview'
import { createModerationPanel, type ModerationCase, type ModerationQueue, type Decision } from './moderationPanel'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { AdminNavigationCoordinator } from './navigationCoordinator'
import { AdminDecisionFeedback, AdminPanelCache } from './lifecycle'

interface GoogleSignIn {
  initialize(config: { client_id: string; auto_select: boolean; callback: (result: { credential?: string }) => void }): void
  renderButton(target: HTMLElement, config: { theme: string; size: string }): void
  disableAutoSelect(): void
}
const googleIdentity = () => (window as Window & { google?: { accounts?: { id?: GoogleSignIn } } }).google?.accounts?.id
const app = document.getElementById('app')
if (!app) throw new Error('Admin root missing')
const layout = createMenuLayout('static')
layout.root.classList.add('admin')
app.append(layout.root)
const heading = element('h1', '', 'Moderation')
const brand = element('div', 'admin-brand')
brand.append(element('p', 'admin-kicker', GAME_NAME.toUpperCase()), heading)
const headerTools = element('div', 'admin-header-tools')
layout.header.append(brand, headerTools)
const auth = element('div', 'admin-auth')
const googleSlot = element('div')
const authRetry = button('Retry session', 'admin-session-retry', () => { void restoreSession() }, 'tf-menu-action')
authRetry.hidden = true
const authHint = element('p', 'admin-muted', 'This browser can remember your owner session for up to 30 days. Sign out on shared devices.')
auth.append(googleSlot, authRetry, authHint)
const status = element('p', 'admin-status', 'Sign in with the owner account.')
status.setAttribute('role', 'status')
const summary = createUiSurface('section', 'admin-summary', 'dense')
const list = element('div', 'admin-workspace')
const outcome = element('div', 'admin-outcome')
const toolbar = element('div', 'admin-review-tools')
const signout = button('Sign out', 'admin-signout', () => { void logout() }, 'tf-menu-action')
const refresh = button('Refresh', 'admin-refresh', () => { void refreshTab(true) }, 'tf-menu-action')
const toggle = button('Show monitoring', 'admin-monitor', () => { showMonitoring = !showMonitoring; reviewPage = 1; void loadQueue() }, 'tf-menu-action')
const destinations = [
  { id: 'overview', label: 'Home', action: 'admin-overview' },
  { id: 'calendar', label: 'Event calendar', action: 'admin-calendar' },
  { id: 'history', label: 'Action history', action: 'admin-history' },
  { id: 'players', label: 'Players', action: 'admin-players' },
  { id: 'races', label: 'Race Inspector', action: 'admin-races' },
  { id: 'health', label: 'Incidents & Health', action: 'admin-health' },
  { id: 'migrations', label: 'Migrations', action: 'admin-migrations' },
  { id: 'analytics', label: 'Data analytics', action: 'admin-analytics' },
  { id: 'market', label: 'Marketplace', action: 'admin-market' },
  { id: 'moderation', label: 'Moderation', action: 'admin-moderation' },
  { id: 'content', label: 'Content Studio', action: 'admin-content-studio' },
  { id: 'seasons', label: 'Season Studio', action: 'admin-season-studio' },
  { id: 'arcade', label: 'Arcade Studio', action: 'admin-arcade' },
  { id: 'cups', label: 'Cup Studio', action: 'admin-cups' },
  { id: 'shop', label: 'Shop Studio', action: 'admin-shop-studio' },
  { id: 'announcements', label: 'Notifications', action: 'admin-notifications' },
] as const
function openDestination(id: string) {
  const destination = destinations.find(item => item.id === id)
  if (destination) void switchTab(destination.id)
}
const places = new AdminPlaces(layout.content)
const recent = createRecentPlayers()
const navigation = createAdminNavigation(destinations, openDestination, routeShortcut, () => {
  const tools = overviewPanel?.querySelector('.admin-home-tools .admin-tool-grid')
  const updated = overviewTools(routeShortcut, navigation.showShortcuts).querySelector('.admin-tool-grid')
  if (updated) tools?.replaceWith(updated)
})
const live = createLiveOverview(navigation.element, request, (id, week) => {
  if (id === 'cups') void openCupStudio('schedule', week)
  else if (id === 'payments') routeShortcut('payments')
  else if (id === 'health') {
    incidentFilters = { window: '24h', severity: 'degraded', service: live.rewardFailures() ? 'rewards' : 'all' }
    places.forget('health')
    openDestination(id)
  } else openDestination(id)
})
const account = element('details', 'admin-account')
const accountLabel = element('summary', 'admin-account-label', 'Account')
refresh.replaceChildren(adminIcon('refresh'), element('span', '', 'Refresh'))
refresh.setAttribute('aria-label', 'Refresh')
accountLabel.replaceChildren(adminIcon('account'), element('span', '', 'Account'))
accountLabel.setAttribute('aria-label', 'Account')
account.append(accountLabel, signout)
signout.addEventListener('click', () => { account.open = false })
headerTools.append(refresh, account)
const studioLink = button('', 'admin-switch-studio', () => {
  if (tab === 'seasons') void openCupStudio('schedule')
  else if (tab === 'cups') {
    places.forget('seasons')
    seasonStudio?.showSchedule()
    void switchTab('seasons')
  }
}, 'tf-menu-action admin-studio-link')
headerTools.prepend(studioLink)
status.classList.add('admin-page-status')
toolbar.append(toggle)
const queueHeader = element('div', 'admin-queue-header')
queueHeader.append(summary, toolbar)
layout.content.append(status, auth, outcome, queueHeader, list)
layout.actions.append(navigation.element)
const clientId = import.meta.env.VITE_TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID as string | undefined
const endpoint = import.meta.env.VITE_TRACKFORGE_ADMIN_API_URL as string | undefined
const sessionClient = endpoint && /^https:\/\/[^/]+$/.test(endpoint) ? new AdminSessionClient(endpoint) : undefined
let authenticated = false
let authBusy = false
let rememberWarning = ''
let queueMs: number | undefined
let queue: ModerationQueue | undefined
let showMonitoring = false
let reviewPage = 1
let analyticsView: 'payments' | 'players' = 'players'
let tab: typeof destinations[number]['id'] = 'overview'
let incidentFilters: IncidentFilters = {}
let playersPanel: ReturnType<typeof createPlayersPanel> | undefined
function openEvent(id: 'cups' | 'seasons' | 'shop' | 'push' | 'arcade') {
  if (id === 'cups') return void openCupStudio('schedule')
  if (id === 'push') {
    void switchTab('announcements')
    notificationsWorkspace?.showPush()
    return
  }
  if (id === 'seasons') seasonStudio?.showSchedule()
  openDestination(id)
}
const tools = { history: createHistoryPanel, calendar: createCalendarTool, migrations: (send: (body?: Record<string, unknown>) => Promise<unknown>, valid: () => boolean) => {
  return createMigrationsPanel((route, body) => route === 'migrations' ? send() : request(body, route), valid)
}, players: createPlayersPanel, health: createHealthTool, analytics: createAnalyticsTool, market: createMarketPanel }
function createCalendarTool(_send: () => Promise<unknown>, valid: () => boolean) {
  return createEventCalendar(route => request(undefined, route), valid, openEvent)
}
function createAnalyticsTool(_send: () => Promise<unknown>, valid: () => boolean) {
  return createDataAnalytics(route => request(undefined, route), valid, () => request({}, 'operations/metrics'), analyticsView,
    body => request(body, 'billing'))
}
function createHealthTool(send: (body?: Record<string, unknown>) => Promise<unknown>, valid: () => boolean) {
  const session = epoch
  const panel = createOperationsPanel(send, valid, (route, body) => request(body, route), incidentFilters, () => {
    if (session === epoch && authenticated && !authBusy) void live.refreshIncidents(true)
  })
  const policy = createAccountCreationPolicyPanel(body => request(body, 'account-creation-policy'), valid)
  panel.services.append(policy)
  return panel
}
let raceLookup: RaceLookup | undefined
const panelCache = new AdminPanelCache<'races', HTMLElement>()
const decisionFeedback = new AdminDecisionFeedback()
let marketPanel: MarketPanelElement | undefined
function mountTool(id: keyof typeof tools): void {
  const session = epoch
  const send = (body?: Record<string, unknown>) => request(body, id === 'history' ? 'action-history' : id)
  const validSession = () => authenticated && session === epoch && !authBusy
  if (id === 'market') {
    marketPanel ??= createMarketPanel(send, validSession, (content, target) => renderEvidence({ content }, session, target))
    list.replaceChildren(marketPanel)
  } else if (id === 'players') {
    playersPanel ??= tools.players(send, validSession, openPlayerRaces, (route, body) => request(body, route), recent)
    list.replaceChildren(playersPanel)
  } else {
    list.replaceChildren(tools[id](send, () => validSession() && tab === id))
  }
}
function openPlayerRaces(lookup: RaceLookup): void {
  places.forget('races')
  panelCache.delete('races')
  raceLookup = lookup
  void switchTab('races')
}
function mountRaceInspector(): void {
  const session = epoch
  list.replaceChildren(panelCache.get('races', () => createRaceInspector((action, body) => request(body, `races/${action}`),
    () => authenticated && !authBusy && session === epoch && tab === 'races', raceLookup)))
  raceLookup = undefined
}
function isTool(id: typeof tab): id is keyof typeof tools { return Object.hasOwn(tools, id) }

let notificationsWorkspace: ReturnType<typeof createNotificationsWorkspace> | undefined
let arcadeStudio: ReturnType<typeof createArcadeStudio> | undefined
let cupPanel: ReturnType<typeof createCupDraftPanel> | undefined
let contentStudioPanel: ContentStudioPanelElement | undefined
let seasonStudio: ReturnType<typeof createSeasonWorkspace> | undefined
let shopStudio: ReturnType<typeof createShopWorkspace> | undefined
let overviewPanel: HTMLElement | undefined
let overviewLoadedAt = 0
let busy = false
let epoch = 0
const navigationCoordinator = new AdminNavigationCoordinator<typeof destinations[number]['id']>(tab)
function renderModerationSummary(): void {
  summary.replaceChildren()
  if (!queue) return
  if (tab !== 'moderation') return
  const stats = element('div', 'admin-stats')
  stats.append(adminMetric('Needs review', queue.needsReview), adminMetric('Pending cases', queue.total))
  stats.append(adminMetric('Response', queueResponse(queueMs)))
  summary.append(stats)
}

function renderHeader(): void {
  auth.hidden = authenticated || authBusy
  const destination = destinations.find(item => item.id === tab)
  heading.textContent = authenticated ? destination?.label ?? 'Race Control' : 'Owner sign-in'
  headerTools.hidden = !authenticated
  signout.disabled = authBusy
  refresh.hidden = ['analytics', 'players', 'races'].includes(tab) || (tab === 'seasons' && seasonStudio?.scheduleActive() === false)
  studioLink.hidden = !authenticated || !['cups', 'seasons'].includes(tab)
  if (!studioLink.hidden) {
    const target = tab === 'cups' ? 'Season Studio' : 'Cup Studio'
    studioLink.setAttribute('aria-label', target)
    studioLink.replaceChildren(adminIcon(tab === 'cups' ? 'seasons' : 'cups'), element('span', '', target))
  }
}

function render(): void {
  renderHeader()
  layout.actions.hidden = !authenticated
  toolbar.hidden = !authenticated || tab !== 'moderation'
  layout.root.dataset.view = authenticated ? tab : 'signin'
  navigation.select(tab)
  summary.hidden = !authenticated || tab !== 'moderation' || !queue
  toggle.textContent = showMonitoring ? 'Hide monitoring' : 'Show monitoring'
  toggle.setAttribute('aria-pressed', String(showMonitoring))
  renderModerationSummary()
  renderActiveTab()
}
function renderActiveTab(): void {
  list.replaceChildren()
  if (!authenticated) return
  if (tab === 'races') { mountRaceInspector(); return }
  if (isTool(tab)) { mountTool(tab); return }
  const panel = activePanel()
  if (panel) list.append(panel)
}

function activePanel(): HTMLElement | undefined {
  if (tab === 'overview') return overviewView()
  if (tab === 'moderation') return queue ? createModerationPanel(queue, showMonitoring, moderationActions()) : undefined
  if (tab === 'announcements') return notificationsWorkspace?.element
  return studioPanel()
}

function studioPanel(): HTMLElement | undefined {
  if (tab === 'arcade') { arcadeStudio ??= createArcadeStudio(request); return arcadeStudio.element }
  if (tab === 'cups') return cupPanel?.element
  if (tab === 'seasons') {
    seasonStudio ??= createSeasonWorkspace(createRacerClient(request), live.readCalendar,
      week => { void openCupStudio('schedule', week) }, onSchedule => { refresh.hidden = !onSchedule }, request)
    return seasonStudio.element
  }
  if (tab === 'shop') return shopStudioView()
  if (tab === 'content') { contentStudioPanel ??= createContentStudioPanel(request); return contentStudioPanel }
}

function shopStudioView(): HTMLElement {
  const session = epoch
  shopStudio ??= createShopWorkspace(body => request(body, 'shop-config'), () => authenticated && !authBusy && session === epoch)
  return shopStudio.element
}

function overviewView(): HTMLElement {
  if (overviewPanel) return overviewPanel
  overviewLoadedAt = Date.now()
  overviewPanel = createUiSurface('section', 'admin-overview', 'dense')
  overviewPanel.append(live.notices)
  const activity = element('details', 'admin-home-activity')
  activity.append(element('summary', '', 'Activity, health & recent updates'))
  const session = epoch
  activity.addEventListener('toggle', () => {
    if (!activity.open || session !== epoch || !authenticated || activity.childElementCount > 1) return
    activity.append(overviewInsights((route, body) => request(body, route),
      id => id === 'cup-drafts' ? routeShortcut(id) : openDestination(id)))
  })
  overviewPanel.append(overviewTools(routeShortcut, navigation.showShortcuts), live.banner, recent.element, activity)
  return overviewPanel
}

function moderationActions() {
  const session = epoch
  return {
    page: (page: number) => { reviewPage = page; void loadQueue() },
    suspensions: (body: Record<string, unknown>) => request(body, 'review'),
    current: () => authenticated && session === epoch && !authBusy && tab === 'moderation',
    inspect: (item: ModerationCase, index: number, target: HTMLElement) => { void inspect(item, index, target) },
    decide: (item: ModerationCase, action: Decision) => { void decide(item, action) },
  }
}

function clearOwnerViews() {
  bindStudioOwner()
  dismissAdminDialog()
  analyticsView = 'players'
  reviewPage = 1
  outcome.replaceChildren()
  live.reset()
  places.reset()
  recent.clear()
  navigation.element.querySelector<HTMLDialogElement>('dialog[open]')?.close()
  notificationsWorkspace = undefined
  arcadeStudio?.suspend()
  arcadeStudio = undefined
  cupPanel?.dispose()
  cupPanel = undefined
  contentStudioPanel?.dispose()
  contentStudioPanel = undefined
  marketPanel = undefined
  panelCache.clear()
  decisionFeedback.clear()
  seasonStudio?.dispose()
  seasonStudio = undefined
  shopStudio?.dispose()
  shopStudio = undefined
  playersPanel = undefined
  raceLookup = undefined
  incidentFilters = {}
  showMonitoring = false
  queueMs = undefined
}

function resetDashboard(message: string): void {
  epoch++
  navigationCoordinator.select('overview')
  navigationCoordinator.invalidate()
  authenticated = false
  queue = undefined
  clearOwnerViews()
  tab = 'overview'
  overviewPanel = undefined
  busy = false
  refresh.disabled = false
  rememberWarning = ''
  googleIdentity()?.disableAutoSelect()
  status.textContent = message
  render()
}
async function logout(): Promise<void> {
  if (authBusy || !sessionClient) return
  authBusy = true
  signout.disabled = true
  try {
    await sessionClient.logout()
    resetDashboard(clearStudioDevice() ? 'Signed out.' : 'Signed out. Browser storage could not be cleared.')
    googleSlot.hidden = false
  } catch (error) {
    if (error instanceof AdminDeviceStorageError) {
      clearStudioDevice()
      resetDashboard('Signed out on the server. Browser storage could not be cleared; reload before signing in again.')
      googleSlot.hidden = true
      authRetry.hidden = false
    } else {
      status.textContent = `Sign-out not confirmed. ${error instanceof Error ? error.message : 'Retry.'}`
      account.open = true
    }
  } finally {
    authBusy = false
    render()
  }
}
async function invalidateSession(message: string): Promise<void> {
  resetDashboard(message)
  try {
    await sessionClient?.forget()
    googleSlot.hidden = false
    authRetry.hidden = true
  } catch {
    status.textContent = 'Session ended but browser storage could not be cleared. Retry.'
    authRetry.hidden = false
    googleSlot.hidden = true
  }
}
async function decodeAdminResponse(response: Response, route: string): Promise<unknown> {
  if (response.status === 401 || response.status === 403) throw new AdminSessionError(response.status, 'Sign-in expired or administrator access denied.')
  if (response.status === 409) {
    if (route === 'account-creation-policy') throw new AccountCreationPolicyConflict()
    if (route === 'shop-config') throw new ShopConfigConflict()
  }
  if (response.status === 204) return undefined
  const result = await response.json() as { error?: string; diagnostic?: unknown; execution?: unknown }
  if (!response.ok) {
    const error = new Error(result.error ?? 'Request failed.')
    if (route.startsWith('migrations/')) Object.assign(error, { migrationReport: { status: response.status, diagnostic: result.diagnostic, execution: result.execution } })
    throw error
  }
  return result
}

async function request(body?: Record<string, unknown>, route = 'review'): Promise<unknown> {
  if (!authenticated || authBusy || !endpoint || !sessionClient) throw new Error('Sign in first.')
  const session = epoch
  try {
    const token = await sessionClient.token()
    if (session !== epoch || authBusy) throw new Error('Account changed.')
    const response = await fetch(`${endpoint.replace(/\/$/, '')}/api/trackforge/admin/${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      credentials: 'omit', cache: 'no-store', ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (session !== epoch) throw new Error('Account changed.')
    return await decodeAdminResponse(response, route)
  } catch (error) {
    if (session === epoch && error instanceof AdminSessionError && (error.status === 401 || error.status === 403)) {
      await invalidateSession(error.message)
    }
    throw error
  }
}
function failure(error: unknown): void { status.textContent = error instanceof Error ? error.message : 'Request failed.' }
function cupView(action: string) {
  if (action === 'cup-create') return 'create'
  if (action === 'cup-schedule') return 'schedule'
  if (action === 'cup-drafts') return 'drafts'
  return undefined
}

function routeShortcut(action: string) {
  if (!authenticated || authBusy) return
  const view = cupView(action)
  if (view) return void openCupStudio(view)
  if (action === 'payments' || action === 'activity') {
    analyticsView = action === 'payments' ? 'payments' : 'players'
    if (tab === 'analytics') return mountTool('analytics')
  }
  const destination = shortcutDestination(action)
  if (!destination) return
  places.forget(destination)
  openDestination(destination)
  if (action === 'find-player') playersPanel?.showLookup()
}

async function openCupStudio(view: 'schedule' | 'create' | 'drafts', week?: number) {
  places.forget('cups')
  const selected = switchTab('cups')
  cupPanel?.showView(view)
  await selected
  if (tab === 'cups' && week !== undefined) cupPanel?.revealWeek(week)
}

async function switchTab(next: typeof tab): Promise<void> {
  if (authBusy || !authenticated) return
  if (next === tab) { places.stop(); layout.content.scrollTop = 0; return }
  suspendStudio()
  places.leave(tab)
  outcome.replaceChildren()
  account.open = false
  tab = next
  if (next === 'moderation') { queue = undefined; reviewPage = 1 }
  navigationCoordinator.select(next)
  decisionFeedback.clear()
  refresh.disabled = false
  status.textContent = ''
  layout.content.scrollTop = 0
  prepareWorkspace()
  render()
  if (tab === 'content') contentStudioPanel?.resume()
  enterAdminWorkspace(list)
  const ready = !isTool(tab) && tab !== 'races' ? refreshTab() : undefined
  places.restore(tab, list)
  await ready
}

function suspendStudio() {
  if (tab === 'arcade') arcadeStudio?.suspend()
  if (tab === 'content') contentStudioPanel?.suspend()
  if (tab === 'seasons') seasonStudio?.suspend()
}

function prepareWorkspace() {
  if (tab === 'cups' && !cupPanel) {
    const session = epoch
    const sessionCurrent = () => session === epoch && authenticated && !authBusy
    cupPanel = createCupDraftPanel(body => request(body, 'cup-drafts'), () => sessionCurrent() && tab === 'cups',
      live.readCalendar, body => request(body, 'cup-advance'), {
        sessionCurrent, recoveryRequest: body => request(body, 'operations/cup-verification'), racerClient: createRacerClient(request),
      })
  }
  if (tab === 'announcements' && !notificationsWorkspace) {
    const session = epoch
    notificationsWorkspace = createNotificationsWorkspace(body => request(body, 'inbox'), body => request(body, 'push-notifications'),
      () => session === epoch && authenticated && !authBusy && tab === 'announcements')
  }
}

async function refreshTab(explicitRefresh = false): Promise<void> {
  if (explicitRefresh) decisionFeedback.clear()
  if (!authenticated || authBusy || tab === 'races') return
  if (isTool(tab)) {
    if (tab === 'market' && marketPanel) return marketPanel.refresh()
    mountTool(tab)
    return
  }
  if (tab === 'announcements') return notificationsWorkspace?.refresh()
  if (tab === 'overview') return refreshHome(explicitRefresh)
  return refreshStudio(explicitRefresh)
}

async function refreshStudio(explicitRefresh: boolean) {
  if (tab === 'seasons') return seasonStudio?.refresh(explicitRefresh)
  if (tab === 'shop') return shopStudio?.refresh()
  if (tab === 'content') return refreshContentStudio(explicitRefresh)
  if (tab === 'arcade') return arcadeStudio?.refresh()
  if (tab === 'cups') return cupPanel?.refresh()
  return loadQueue()
}
function refreshContentStudio(explicit: boolean): Promise<void> {
  return explicit ? contentStudioPanel?.refresh() ?? Promise.resolve() : Promise.resolve()
}
async function refreshHome(explicit = false) {
  if (explicit || Date.now() - overviewLoadedAt >= 60_000) {
    const expanded = overviewPanel?.querySelector<HTMLDetailsElement>('.admin-home-activity')?.open
    overviewPanel = undefined
    renderActiveTab()
    if (expanded) list.querySelector('.admin-home-activity')?.setAttribute('open', '')
  }
  await Promise.all([loadQueue(), live.refresh(explicit)])
}
function applyQueue(next: ModerationQueue, paginated: boolean) {
  queue = next
  if (paginated) reviewPage = next.page ?? 1
  const urgent = next.hasUrgent ?? next.items.some(item => item.priority === 'urgent')
  live.setReports(next.needsReview, urgent)
  status.textContent = decisionFeedback.current || rememberWarning || `Updated ${new Date().toLocaleTimeString()}`
  render()
}

function queueRoute(paginated: boolean) {
  return paginated ? `review?page=${reviewPage}&monitoring=${showMonitoring ? 1 : 0}` : 'review'
}

async function loadQueue(): Promise<void> {
  if (authBusy || !authenticated) return
  const session = epoch
  const destination = tab === 'moderation' ? 'moderation' : 'overview'
  const ticket = navigationCoordinator.begin()
  const current = () => session === epoch && navigationCoordinator.isCurrent(destination, ticket)
  refresh.disabled = true
  status.textContent = decisionFeedback.current || 'Refreshing…'
  try {
    const started = performance.now()
    const paginated = destination === 'moderation'
    const next = await request(undefined, queueRoute(paginated)) as ModerationQueue
    if (!current()) return
    queueMs = performance.now() - started
    applyQueue(next, paginated)
  } catch (error) {
    if (current()) status.textContent = decisionFeedback.queueRefreshFailure(error instanceof Error ? error.message : 'Request failed.')
  } finally {
    if (current()) refresh.disabled = false
  }
}
type ModerationEvidence = { content?: string; name?: string; timeMs?: number; ghosts?: { replay?: { frames?: { x: number; y: number }[] } }[] }

async function renderEvidence(data: ModerationEvidence, session: number, target: HTMLElement): Promise<void> {
  if (typeof data.content === 'string') {
    const decoded = await parseSharedTrackImport(data.content)
    if (session !== epoch || !target.isConnected) return
    if (!decoded.ok) throw new Error(decoded.message)
    const track = decoded.track
    target.append(element('h3', '', track.name), createTrackPreview(new TrackGeometryService().get(track).path, track.points[0], track.environmentId),
      element('p', 'admin-muted', track.creator?.name ?? 'Unknown author'))
    const content = data.content
    const download = button('Save track for in-game review', 'admin-download', () => {
      const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
      const link = element('a')
      link.href = url
      link.download = 'moderation-track.trackforge'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, 'tf-menu-action')
    target.append(download)
  } else {
    target.append(element('h3', '', data.name ?? 'Cup entry'), element('p', '', `${((data.timeMs ?? 0) / 1000).toFixed(3)} seconds`))
    for (const ghost of data.ghosts ?? []) {
      const points = ghost.replay?.frames ?? []
      if (points.length) target.append(createTrackPreview({ points, closed: false }))
    }
  }
}

async function inspect(item: ModerationCase, index: number, target: HTMLElement): Promise<void> {
  if (busy) return
  busy = true
  const session = epoch
  target.textContent = 'Loading evidence…'
  try {
    const data = await request({ action: 'inspect', caseId: item.id, lookup: item.lookup, evidenceIndex: index }) as ModerationEvidence
    if (session !== epoch || !target.isConnected) return
    target.replaceChildren()
    await renderEvidence(data, session, target)
  } catch (error) { if (session === epoch && target.isConnected) target.textContent = error instanceof Error ? error.message : 'Evidence unavailable.' }
  finally {
    if (session === epoch) {
      busy = false
      if (target.isConnected && item.evidenceCount > 1) {
        const navigation = element('div', 'admin-actions')
        const previous = button('Previous', 'admin-evidence-prev', () => { void inspect(item, index - 1, target) }, 'tf-menu-action')
        previous.disabled = index === 0
        const next = button('Next', 'admin-evidence-next', () => { void inspect(item, index + 1, target) }, 'tf-menu-action')
        next.disabled = index + 1 >= item.evidenceCount
        navigation.append(previous, element('span', '', `${index + 1} / ${item.evidenceCount}`), next)
        target.append(navigation)
      }
    }
  }
}
async function decide(item: ModerationCase, action: Decision): Promise<void> {
  const labels = { dismissed: 'Dismiss all reports', 'track-hidden': 'Hide track', 'cup-entry-hidden': 'Hide racer identity', 'creator-suspended': 'Suspend creator' }
  const decision = labels[action]
  if (busy || !await adminDialogs.confirm(`${item.title} · This applies to every report in this case.`, decision)) return
  busy = true
  outcome.replaceChildren()
  decisionFeedback.clear()
  const session = epoch
  try {
    await request({ action, caseId: item.id, lookup: item.lookup })
    if (session === epoch && tab === 'moderation') {
      adminSuccess(outcome, `Decision saved for ${item.title}.`)
    }
  } catch (error) {
    if (session === epoch && tab === 'moderation') {
      decisionFeedback.set(error instanceof Error ? error.message : 'Request failed.')
      status.textContent = decisionFeedback.current
    }
  }
  finally { if (session === epoch) busy = false }
  if (session === epoch && (tab === 'moderation' || tab === 'overview')) await loadQueue()
}
async function startDashboard(): Promise<void> {
  epoch++
  navigationCoordinator.select('overview')
  navigationCoordinator.invalidate()
  authenticated = true
  authRetry.hidden = true
  busy = false
  queue = undefined
  clearOwnerViews()
  bindStudioOwner(sessionClient?.ownerScope)
  tab = 'overview'
  overviewPanel = undefined
  authBusy = false
  recent.onOpen(lookup => {
    if (authBusy || !authenticated) return
    places.forget('players')
    void switchTab('players')
    playersPanel?.openLookup(lookup)
  })
  render()
  await refreshHome()
}
async function enroll(credential: string): Promise<void> {
  if (!sessionClient || authBusy || authenticated) return
  authBusy = true
  status.textContent = 'Signing in…'
  render()
  try {
    const remembered = await sessionClient.enroll(credential)
    rememberWarning = remembered ? '' : 'This browser could not save the device. Sign-in lasts until you close the page.'
    await startDashboard()
  } catch (error) { failure(error) }
  finally { authBusy = false; render() }
}
async function restoreSession(): Promise<void> {
  if (!sessionClient || authBusy || authenticated) return
  authBusy = true
  googleSlot.hidden = true
  authRetry.hidden = true
  status.textContent = 'Checking remembered session…'
  render()
  try {
    await restoreRememberedAdminSession(sessionClient, { status, googleSlot, authRetry }, startDashboard, invalidateSession)
  } finally { authBusy = false; render() }
}
function initialize(): void {
  if (!clientId || !sessionClient) { status.textContent = 'Admin build configuration is missing.'; return }
  const google = googleIdentity()
  if (google) {
    google.initialize({ client_id: clientId, auto_select: false, callback: result => {
      if (result.credential) void enroll(result.credential)
    } })
    google.renderButton(googleSlot, { theme: 'outline', size: 'large' })
  } else authHint.textContent = 'Google sign-in unavailable. A remembered session may still work.'
  void restoreSession()
}
render()
attachMenuGlass(app, layout.root)
if (document.readyState === 'complete') initialize()
else window.addEventListener('load', initialize, { once: true })
document.addEventListener('visibilitychange', () => {
  if (document.hidden || reviewingAdminChange() || busy) return
  if (tab === 'overview' || tab === 'moderation') void refreshTab()
})

window.addEventListener('storage', event => {
  if (event.key === signoutKey && authenticated && !authBusy) void invalidateSession('Signed out in another tab.')
})
