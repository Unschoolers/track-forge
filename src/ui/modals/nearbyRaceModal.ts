import type { PartyMode } from '@/domain/party/rules'
import { partyTitles, partyBrief } from '../party/partyCopy'
import { hideGuide } from '../party/hideGuide'
import { partyEntry } from '../party/partyMenu'
import type { PreparationCars } from '@/ui/components/racePreparationLayout'
import { GAME_NAME } from '@/domain/gameBrand'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { createHidingTimeSettings, createNearbyRaceSettings } from '@/ui/components/nearbyRaceSettings'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { NearbyConnectionModes } from '@/infrastructure/multiplayer/selectNearbyConnection'
import { MAX_PLAYERS } from '@/application/multiplayer/controlProtocol'
import type { RaceResult } from '@/application/race/raceSession'
import { createNearbyReactionView } from '@/ui/components/nearbyReactionView'
import { createFinishCelebration, medalForFinish } from '@/ui/components/finishMedal'
import { populateNearbyLobby, type NearbyGarage } from '@/ui/components/nearbyLobbyPanel'
import { button, createUiSurface, element, labelGroup, statusText } from '@/ui/dom'
import { formatRaceTime, ordinalSuffix } from '@/ui/format'
import { createModalFrame } from './modalFrame'
import { describeDrift } from './driftSolo'
import { addResultSheet } from './resultSheet'
import { createNearbyStandings, nearbyRacerLabel } from '@/ui/components/nearbyStandings'

type NearbyModalActions = {
  hostParty?: (mode: PartyMode) => void
  close: () => void; chooseTrack: () => void; configureCup: () => void; scan: () => void;
  saveTrack: () => void; declineTrack: () => void; connectByIp: (ip: string) => void;
  downloadDiagnostics: () => Promise<boolean>;
  garage?: NearbyGarage
}
type NearbyModalSnapshot = ReturnType<NearbyRace['snapshot']>
type NearbyModalContext = {
  nearby: NearbyRace
  actions: NearbyModalActions
  connections: NearbyConnectionModes | undefined
  preview: HTMLElement | undefined
  cars: PreparationCars
  frame: ReturnType<typeof createModalFrame>
  snapshot: NearbyModalSnapshot
}

type NearbyPhaseRenderer = (context: NearbyModalContext) => void

const nearbyPhaseRenderers: Record<NearbyModalSnapshot['phase'], NearbyPhaseRenderer> = {
  idle: renderNearbyIdle,
  opening: renderNearbyOpening,
  hosting: renderNearbyHosting,
  scanning: renderNearbyScanning,
  connecting: renderNearbyConnecting,
  waiting: renderNearbyWaiting,
  lobby: renderNearbyLobby,
  preparing: renderNearbyPreparing,
  'share-review': renderNearbyShareReview,
  staging: renderNearbyStaging,
  racing: context => { if (context.snapshot.canRematch) renderNearbyHosting(context) },
}

/** A confirmation is part of the existing Nearby overlay, not a room transition. */
export function createNearbyLeaveConfirmation(
  role: ReturnType<NearbyRace['snapshot']>['role'],
  actions: { stay: () => void; leave: () => void },
): HTMLElement {
  const frame = createModalFrame('Leave room?', 'Multiplayer', actions.stay, 'nearby-race-modal', 'dismiss')
  frame.body.append(element('p', 'modal-subtitle', role === 'host'
    ? 'Leaving will close the room for everyone.'
    : 'You will disconnect from the room and miss the next race.'))
  frame.footer.append(
    button('STAY IN ROOM', 'nearby-stay', actions.stay, 'button button-primary'),
    button('LEAVE ROOM', 'nearby-confirm-leave', actions.leave, 'button button-danger'),
  )
  return frame.overlay
}

export function createNearbyRaceModal(
  nearby: NearbyRace,
  actions: NearbyModalActions,
  connections?: NearbyConnectionModes,
  preview?: HTMLElement,
  cars: PreparationCars = { preferences: {} },
): HTMLElement {
  const snapshot = nearby.snapshot()
  const { phase, room, track, error } = snapshot
  const frame = createNearbyModalFrame(snapshot, track, room, actions.close)
  frame.body.classList.add('menu-buttons')
  if (error) {
    const message = statusText('modal-subtitle', error)
    frame.body.append(message)
  }
  nearbyPhaseRenderers[phase]({ nearby, actions, connections, preview, cars, frame, snapshot })
  if (actions.garage && phase === 'idle') {
    const open = actions.garage
    frame.footer.prepend(button('Garage', 'nearby-garage', () => open()))
  }
  appendNearbyDiagnostics(frame, snapshot, error, actions.downloadDiagnostics)
  appendNearbyBackButton(frame, phase, actions.close)
  return frame.overlay
}

function nearbyModalTitle({ phase, cup, canRematch, drift, party }: NearbyModalSnapshot): string {
  if (party) return partyTitles[party.mode]
  if (canRematch) return 'Next race'
  if (phase === 'idle') return 'Multiplayer'
  if (phase === 'lobby') return drift ? 'Drift Lobby' : 'Race Lobby'
  return cup ? 'Nearby Cup' : 'Nearby Race'
}

function nearbyModalSubtitle({ phase, cup, party, players }: NearbyModalSnapshot, track: string | undefined, room: string | null): string {
  if (party?.mode === 'hide' && room) return `${room} · ${players}/${MAX_PLAYERS} players`
  if (phase === 'idle') return `Local racing · Up to ${MAX_PLAYERS} players`
  if (phase === 'lobby') return [track ?? 'Next race', room].filter(Boolean).join(' · ')
  return room ?? (cup ? `Cup · ${cup.total} tracks · Up to ${MAX_PLAYERS} players` : `Arcade · Up to ${MAX_PLAYERS} players`)
}

function createNearbyModalFrame(
  snapshot: NearbyModalSnapshot, track: string | undefined, room: string | null, close: () => void,
): ReturnType<typeof createModalFrame> {
  const { phase } = snapshot
  const title = nearbyModalTitle(snapshot)
  const subtitle = nearbyModalSubtitle(snapshot, track, room)
  const className = phase === 'lobby'
    ? 'nearby-race-modal nearby-static-modal nearby-lobby-modal race-preparation-modal'
    : 'nearby-race-modal nearby-static-modal'
  const frame = createModalFrame(title, subtitle, close, className)
  if (snapshot.party?.mode === 'hide') frame.overlay.classList.add('nearby-hide-room')
  return frame
}

function appendNearbyDiagnostics(
  frame: ReturnType<typeof createModalFrame>, snapshot: NearbyModalSnapshot,
  error: string | null, download: () => Promise<boolean>,
): void {
  const disclosure = snapshot.phase === 'lobby' || snapshot.phase === 'hosting' ||
    snapshot.canRematch || (snapshot.phase === 'idle' && Boolean(error))
  if (disclosure) frame.body.append(diagnosticsDisclosure(download))
  else if (snapshot.phase !== 'idle') frame.body.append(createDiagnosticsControl(download))
}

function appendNearbyBackButton(frame: ReturnType<typeof createModalFrame>, phase: NearbyModalSnapshot['phase'], close: () => void): void {
  const inLobby = phase === 'lobby'
  frame.footer.append(button(inLobby ? 'LEAVE ROOM' : 'BACK', 'nearby-back', close,
    inLobby ? 'button button-danger' : 'button'))
}

function renderNearbyIdle({ frame, actions, connections }: NearbyModalContext): void {
  const race = createUiSurface('section', 'nearby-entry-section', 'dense')
  race.setAttribute('aria-label', 'Race')
  const secondary = element('div', 'nearby-entry-host-actions')
  secondary.append(
    button('JOIN RACE', 'nearby-scan', actions.scan),
    button('HOST CUP', 'nearby-host-cup', actions.configureCup),
  )
  race.append(button('HOST RACE', 'nearby-choose-track', actions.chooseTrack, 'button button-primary'), secondary)
  frame.body.append(race)
  if (actions.hostParty) frame.body.append(partyEntry(actions.hostParty, actions.scan))
  if (!connections) return
  const section = element('div', 'nearby-entry-connection')
  section.append(element('h4', 'setup-label', 'Transport'))
  const choices = labelGroup(element('div', 'choice-row'), 'Connection for races')
  const message = statusText('modal-subtitle')
  const updateChoice = () => {
    const selected = connections.current()
    for (const node of choices.querySelectorAll<HTMLButtonElement>('button[data-mode]')) {
      const active = node.dataset.mode === selected
      node.classList.toggle('selected-connection', active)
      node.setAttribute('aria-pressed', String(active))
    }
    const activeChoice = connections.choices.find(option => option.mode === selected)
    const activeTransport = selected === 'lan' ? 'Local Wi-Fi' : 'Android Nearby'
    message.textContent = activeChoice
      ? `Active transport: ${activeTransport} · ${activeChoice.description}`
      : `Active transport: ${activeTransport}`
  }
  for (const option of connections.choices) {
    const choice = button(option.label, `nearby-mode-${option.mode}`, () => {
      if (connections.choose(option.mode)) updateChoice()
    }, 'setup-choice')
    choice.dataset.mode = option.mode
    choices.append(choice)
  }
  section.append(choices, message)
  updateChoice()
  frame.body.append(section)
}

function renderNearbyOpening({ frame }: NearbyModalContext): void {
  frame.body.append(element('p', 'modal-subtitle', 'Opening nearby room…'))
}

function appendNearbyHostAddress(frame: NearbyModalContext['frame'], snapshot: NearbyModalSnapshot, connections: NearbyConnectionModes | undefined): void {
  if (snapshot.canRematch || connections?.current() !== 'lan') return
  const ip = connections.hostAddress()
  frame.body.append(element('p', 'modal-subtitle',
    ip ? `JOIN BY IP · Host address: ${ip} · TCP 47832`
      : 'Local Wi-Fi · Share this device’s Wi-Fi IPv4 address with your friends.'))
}

function hostingSummary({ purpose, track, players, drift, routeKind, cup, canRematch }: NearbyModalSnapshot): string {
  if (purpose === 'share') return `${track} · Sharing with ${players - 1}/3 nearby friends`
  const round = cup ? ` · Cup ${cup.index + (canRematch ? 2 : 1)}/${cup.total}` : ''
  const name = canRematch ? cup?.nextTrack ?? track : track
  const rules = drift ? ` · Drift · ${describeDrift({ routeKind: routeKind ?? 'circuit', ...drift })}` : ''
  return `${name}${rules} · ${players}/${MAX_PLAYERS} players${round}`
}

function waitingMessage(players: number, mode: PartyMode | undefined) {
  if (players > 1) return 'Connecting players…'
  return mode === 'hide' ? 'Waiting for another player…' : 'Waiting for at least one nearby player to join.'
}

function renderNearbyHosting(context: NearbyModalContext): void {
  const { frame, nearby, snapshot, connections } = context
  const { purpose, sharedCount, party } = snapshot
  if (party?.mode === 'hide') frame.body.append(createHidingTimeSettings(nearby, party))
  appendNearbyHostAddress(frame, snapshot, connections)
  if (party?.mode === 'hide') frame.body.append(hideGuide('host'))
  else frame.body.append(element('p', 'modal-subtitle', hostingSummary(snapshot)))
  if (purpose === 'share') {
    frame.body.append(element('p', 'modal-subtitle',
      `${sharedCount} friend${sharedCount === 1 ? '' : 's'} saved the track. Keep this screen open to share with more devices.`))
    return
  }
  if (!party) frame.body.append(createNearbyRaceSettings(nearby, snapshot))
  if (party?.mode === 'potato') frame.body.append(element('p', 'modal-subtitle', partyBrief.potato))
  appendHostStart(context)
}

function appendHostStart({ frame, nearby, snapshot }: NearbyModalContext) {
  const { party, players, canStart } = snapshot
  const start = button(party ? 'OPEN LOBBY' : 'PREPARE RACE', 'nearby-start', () => nearby.start(), 'button button-primary')
  start.disabled = !canStart && !snapshot.canRematch
  if (start.disabled) frame.body.append(statusText('modal-subtitle', waitingMessage(players, party?.mode)))
  frame.footer.append(start)
}

function renderNearbyScanning({ frame, nearby, actions, connections, snapshot }: NearbyModalContext): void {
  const { rooms, purpose } = snapshot
      frame.body.append(element('p', 'modal-subtitle', rooms.length ? 'Choose a room to join.' : purpose === 'share' ? 'Looking for nearby track senders…' : 'Looking for nearby games…'))
      for (const [id, name] of rooms) frame.body.append(button(name, `nearby-room-${id}`, () => nearby.connect(id), 'button'))
      if (connections?.current() === 'lan') frame.body.append(createIpJoinSection(actions.connectByIp))
}

function createIpJoinSection(connectByIp: (ip: string) => void): HTMLElement {
  const section = createUiSurface('section', 'setup-section')
  section.append(element('h3', 'setup-label', 'CAN’T SEE THE HOST? JOIN BY IP'))
  const hint = element('p', 'modal-subtitle', `Enter the host device’s Wi-Fi IPv4 address. This bypasses automatic discovery. Windows Firewall must allow ${GAME_NAME} on private networks.`)
  const form = element('form', 'name-form')
  const input = element('input', 'name-input')
  input.type = 'text'
  input.inputMode = 'decimal'
  input.autocomplete = 'off'
  input.maxLength = 15
  input.placeholder = '192.168.1.20'
  input.setAttribute('aria-label', 'LAN host IPv4 address')
  const submit = () => connectByIp(input.value)
  form.addEventListener('submit', event => { event.preventDefault(); submit() })
  form.append(input, button('JOIN BY IP', 'nearby-connect-ip', submit, 'button button-primary'))
  section.append(hint, form)
  return section
}

function renderNearbyConnecting({ frame }: NearbyModalContext): void {
  frame.body.append(element('p', 'modal-subtitle', 'Connecting…'))
}

function renderNearbyWaiting({ frame, snapshot }: NearbyModalContext): void {
  const { purpose, shareStatus } = snapshot
      frame.body.append(element('p', 'modal-subtitle', purpose === 'share'
        ? shareStatus === 'saved' ? 'Track saved to your library. You can leave the sharing room.'
          : shareStatus === 'declined' ? 'Track declined. You can leave the sharing room.'
          : 'Waiting for the track…'
        : 'Waiting for the host to start the race.'))
}

function renderNearbyLobby({ frame, nearby, snapshot, preview, actions, cars }: NearbyModalContext): void {
  populateNearbyLobby(frame, nearby, snapshot, { preview, garage: actions.garage, cars })
}

function renderNearbyPreparing({ frame, snapshot }: NearbyModalContext): void {
  const { purpose } = snapshot
      frame.body.append(element('p', 'modal-subtitle', purpose === 'share' ? 'Receiving and checking the track…' : 'Sharing the track with all players…'))
}

function renderNearbyShareReview({ frame, actions, snapshot }: NearbyModalContext): void {
  const { incomingTrack } = snapshot
      frame.body.append(
        element('h3', 'results-heading', 'INCOMING TRACK'),
        element('p', 'modal-subtitle', incomingTrack ?? 'Track ready'),
        element('p', 'modal-subtitle', 'Save a separate copy to your library?'),
        button('SAVE TRACK', 'nearby-save-track', actions.saveTrack, 'button button-primary'),
        button('DECLINE', 'nearby-decline-track', actions.declineTrack, 'button'),
      )
}

function renderNearbyStaging({ frame }: NearbyModalContext): void {
  frame.body.append(element('p', 'modal-subtitle', 'Loading everyone into the race…'))
}


/** Carry lobby-only transient interaction state across roster-driven redraws. */
export interface NearbyLobbyViewState {
  readonly scrollTop: number
  readonly guideOpen: boolean
  readonly diagnostics: HTMLDetailsElement | null
}

export function captureNearbyLobbyViewState(modal: HTMLElement): NearbyLobbyViewState {
  return {
    scrollTop: modal.querySelector<HTMLElement>('.modal-body')?.scrollTop ?? 0,
    guideOpen: !!modal.querySelector('.hide-guide details[open]'),
    diagnostics: modal.querySelector<HTMLDetailsElement>('.nearby-lobby-diagnostics'),
  }
}

/** Move the existing subtree before replacement to preserve an active export. */
export function restoreNearbyLobbyDiagnostics(modal: HTMLElement, state: NearbyLobbyViewState): void {
  if (state.guideOpen) modal.querySelector('.hide-guide details')?.setAttribute('open', '')
  const diagnostics = modal.querySelector('.nearby-lobby-diagnostics')
  if (diagnostics && state.diagnostics) diagnostics.replaceWith(state.diagnostics)
}

/** Scroll restoration requires an attached modal and a computed browser scroll range. */
export function restoreNearbyLobbyScroll(modal: HTMLElement, state: NearbyLobbyViewState): void {
  const body = modal.querySelector<HTMLElement>('.modal-body')
  if (body) body.scrollTop = state.scrollTop
}

interface NearbyResultsActions {
  leave: () => void
  race: () => void
  selectTrack: () => void
  downloadDiagnostics: () => Promise<boolean>
  equippedReactions?: () => readonly RaceReaction[]
}

export function createNearbyRaceResults(nearby: NearbyRace, result: RaceResult, actions: NearbyResultsActions) {
  const firstSnapshot = nearby.snapshot()
  const frame = createModalFrame(result.trackName, '', undefined, 'results-modal nearby-race-results')
  frame.overlay.dataset.modal = 'results'
  frame.overlay.dataset.outcome = result.outcome
  frame.header.replaceChildren(element('p', 'nearby-results-track', result.trackName))
  frame.body.classList.add('nearby-results-hero')
  frame.footer.classList.add('nearby-results-footer')
  const dialog = frame.overlay.querySelector<HTMLElement>('[role="dialog"]')
  const title = element('h2', 'modal-title race-finish-outcome')
  title.setAttribute('aria-live', 'polite')
  frame.body.append(title)
  if (result.playerTime !== null) {
    const time = element('p', 'race-finish-time')
    const points = nearby.standings().find(racer => racer.local)?.driftPoints
    if (points === undefined) time.append(element('span', 'visually-hidden', 'Your time '), formatRaceTime(result.playerTime))
    else time.textContent = `${points} PTS`
    frame.body.append(time)
  }
  const celebration = element('div', 'nearby-celebration')
  frame.body.append(celebration)
  let celebrationKey = ''

  const status = statusText('modal-subtitle')
  const reactions = createNearbyReactionView(nearby.reactions, slot => {
    const racer = nearby.standings().find(entry => entry.slot === slot)
    return nearbyRacerLabel(racer ?? { slot, local: false })
  }, actions.equippedReactions)
  const list = createNearbyStandings(reactions.stageFor)
  const cupScores = element('div', 'nearby-cup-scores')
  const details = createUiSurface('div', 'nearby-results-details', 'dense')
  details.append(list.element, cupScores, diagnosticsDisclosure(actions.downloadDiagnostics))
  const standingsAction = addResultSheet(frame, 'STANDINGS', details, 'nearby-open-standings', 'nearby-close-standings')
  const { dock, race, selectTrack } = createNearbyResultsDock(firstSnapshot, actions, standingsAction)
  const notice = element('div', 'nearby-results-notice')
  notice.append(status, reactions.activity)
  frame.footer.append(notice, reactions.element, dock)

  function update() {
    const snapshot = nearby.snapshot()
    if (snapshot.phase !== 'racing') reactions.clear()
    reactions.refresh()
    const standings = nearby.standings()
    const finish = nearbyFinishState(standings, result.outcome)
    updateResultHeadline(title, dialog, finish)
    celebrationKey = updateResultCelebration(celebration, finish, celebrationKey)
    if (snapshot.cup) updateCupScores(cupScores, snapshot, standings, nearby.localSlot())
    const message = snapshot.error ?? (snapshot.role === 'host' ? hostRaceStatus(snapshot, result.trackName) : guestRaceStatus(snapshot))
    if (status.textContent !== message) status.textContent = message
    if (race) race.disabled = !snapshot.canRematch
    if (selectTrack) selectTrack.disabled = !snapshot.canRematch
    list.update(standings)
  }
  update()
  const unsubscribe = nearby.subscribe(update)
  return { element: frame.overlay, cleanup: () => { unsubscribe(); reactions.cleanup() } }
}

function createNearbyResultsDock(snapshot: NearbyModalSnapshot, actions: NearbyResultsActions, standings: HTMLElement) {
  const dock = element('div', 'nearby-results-actions')
  const race = snapshot.role === 'host'
    ? button(snapshot.cup ? 'NEXT CUP RACE' : 'NEXT RACE', 'nearby-race-again', actions.race, 'button button-primary')
    : null
  const selectTrack = race && !snapshot.cup ? button('SELECT TRACK', 'nearby-next-track', actions.selectTrack) : null
  if (race) dock.append(race)
  if (selectTrack) dock.append(selectTrack)
  dock.append(standings, button('LEAVE', 'nearby-leave-room', actions.leave, 'button button-danger'))
  return { dock, race, selectTrack }
}

type NearbyFinishState = {
  complete: boolean
  localTime: number | null | undefined
  winnerTime: number | null | undefined
  pointsBehind: number | undefined
  place: number
  outcome: RaceResult['outcome']
  medal: ReturnType<typeof medalForFinish> | null
}

function nearbyFinishState(
  standings: ReturnType<NearbyRace['standings']>,
  outcome: RaceResult['outcome'],
): NearbyFinishState {
  const complete = standings.length > 0 && standings.every(({ time, left }) => time !== undefined || left)
  const localIndex = standings.findIndex(({ local }) => local)
  const localTime = standings[localIndex]?.time
  const winner = standings.find(({ time }) => typeof time === 'number')
  const localPoints = standings[localIndex]?.driftPoints
  const pointsBehind = localPoints !== undefined && winner?.driftPoints !== undefined ? winner.driftPoints - localPoints : undefined
  const place = localIndex + 1
  return {
    complete, localTime, winnerTime: winner?.time, pointsBehind, place, outcome,
    medal: complete && typeof localTime === 'number' && outcome === 'finished'
      ? medalForFinish('finished', place) : null,
  }
}

function updateResultHeadline(
  title: HTMLElement,
  dialog: HTMLElement | null,
  finish: NearbyFinishState,
): void {
  const { complete, localTime, place, outcome } = finish
  let headline = outcome === 'water' ? 'SUNK' : 'DID NOT FINISH'
  if (outcome === 'finished' && !complete) headline = 'FINISHED'
  if (outcome === 'finished' && complete && typeof localTime === 'number') {
    headline = place === 1 ? 'VICTORY!' : `FINISHED ${place}${ordinalSuffix(place)}`
  }
  if (title.textContent !== headline) {
    title.textContent = headline
    dialog?.setAttribute('aria-label', headline)
  }
}

function updateResultCelebration(celebration: HTMLElement, finish: NearbyFinishState, currentKey: string): string {
  const { complete, localTime, winnerTime, place, medal } = finish
  const key = complete ? `${place}:${medal ?? 'none'}:${localTime}` : 'waiting'
  if (key === currentKey) return currentKey
  const nodes: HTMLElement[] = []
  if (medal) nodes.push(createFinishCelebration(medal, false, true))
  if (complete && typeof localTime === 'number' && place > 1 && typeof winnerTime === 'number') {
    const margin = finish.pointsBehind ? `${finish.pointsBehind} pts behind`
      : `+${formatRaceTime(Math.max(0, localTime - winnerTime))} to winner`
    nodes.push(element('p', 'nearby-results-margin', margin))
  }
  celebration.replaceChildren(...nodes)
  return key
}

function updateCupScores(
  cupScores: HTMLElement,
  snapshot: NearbyModalSnapshot,
  standings: ReturnType<NearbyRace['standings']>,
  localSlot: number,
): void {
  const { cup } = snapshot
  if (!cup) return
  cupScores.replaceChildren(
    element('h3', 'results-heading', `CUP STANDINGS · ROUND ${cup.index + 1}/${cup.total}`),
    ...cup.standings.map(({ slot, points }, rank) => {
      const racer = standings.find(candidate => candidate.slot === slot) ?? { slot, local: slot === localSlot }
      return element('p', 'modal-subtitle', `${rank + 1}. ${nearbyRacerLabel(racer)} · ${points} pts`)
    }),
  )
}

function hostRaceStatus(snapshot: NearbyModalSnapshot, trackName: string): string {
  if (snapshot.phase === 'preparing' || snapshot.phase === 'staging') return 'Preparing the next race…'
  if (snapshot.cup?.finished && snapshot.cup.index === snapshot.cup.total - 1) return 'Cup complete! Final scores are ready.'
  if (!snapshot.canRematch) return 'Waiting for other racers to finish…'
  const nextTrack = snapshot.cup?.nextTrack ?? snapshot.track
  return nextTrack && nextTrack !== trackName ? `Next race · ${nextTrack}` : 'Ready for the next race.'
}

function guestRaceStatus(snapshot: NearbyModalSnapshot): string {
  return snapshot.cup?.finished && snapshot.cup.index === snapshot.cup.total - 1
    ? 'Cup complete! Final scores are ready.' : 'Waiting for the host…'
}

function diagnosticsDisclosure(save: () => Promise<boolean>): HTMLElement {
  const details = element('details', 'nearby-lobby-diagnostics')
  details.append(element('summary', 'modal-subtitle', 'Diagnostics'), createDiagnosticsControl(save))
  return details
}

function createDiagnosticsControl(save: () => Promise<boolean>): HTMLElement {
  const section = element('section', 'setup-section')
  const status = statusText('modal-subtitle')
  const download = button('DOWNLOAD DIAGNOSTICS', 'nearby-download-diagnostics', () => {
    download.disabled = true
    status.textContent = 'Preparing report…'
    void save().then((saved) => {
      status.textContent = saved ? 'Diagnostic report saved.' : ''
    }).catch(() => {
      status.textContent = 'Could not save the diagnostic report. Try again.'
    }).finally(() => {
      download.disabled = false
    })
  }, 'button')
  section.append(download, status)
  return section
}

export function createNearbyRaceMenu(resume: () => void, leave: () => void, downloadDiagnostics?: () => Promise<boolean>): HTMLElement {
  const frame = createModalFrame('Nearby Race', 'The race keeps running.', resume, 'nearby-race-modal', 'dismiss')
  if (downloadDiagnostics) frame.body.append(createDiagnosticsControl(downloadDiagnostics))
  frame.footer.append(
    button('RESUME', 'resume-race', resume, 'button button-primary'),
    button('LEAVE RACE', 'quit-race', leave, 'button button-danger'),
  )
  return frame.overlay
}
