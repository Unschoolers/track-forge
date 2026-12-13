import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { createNearbyRaceSettings } from '@/ui/components/nearbyRaceSettings'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { NearbyConnectionModes } from '@/infrastructure/multiplayer/selectNearbyConnection'
import { MAX_PLAYERS } from '@/application/multiplayer/controlProtocol'
import type { RaceResult } from '@/application/race/raceSession'
import { createNearbyReactionView } from '@/ui/components/nearbyReactionView'
import { createFinishCelebration, medalForFinish } from '@/ui/components/finishMedal'
import { CAR_SPECS } from '@/domain/config'
import { populateNearbyLobby } from '@/ui/components/nearbyLobbyPanel'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime, ordinalSuffix } from '@/ui/format'
import { createModalFrame } from './modalFrame'
import { createTopperMarker } from '@/ui/components/playerTopperPicker'

function nearbyRacerLabel(racer: { readonly slot: number; readonly name?: string | undefined; readonly local: boolean }): string {
  return racer.name ? `${racer.name}${racer.local ? ' (You)' : ''}` : racer.local ? 'You' : `Player ${racer.slot + 1}`
}

type NearbyModalActions = {
  close: () => void; chooseTrack: () => void; configureCup: () => void; scan: () => void;
  saveTrack: () => void; declineTrack: () => void; connectByIp: (ip: string) => void;
  downloadDiagnostics: () => Promise<boolean>;
}
type NearbyModalSnapshot = ReturnType<NearbyRace['snapshot']>
type NearbyModalContext = {
  nearby: NearbyRace
  actions: NearbyModalActions
  connections: NearbyConnectionModes | undefined
  preview: HTMLElement | undefined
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
): HTMLElement {
  const snapshot = nearby.snapshot()
  const { phase, room, track, error } = snapshot
  const cup = snapshot.cup
  const frame = createModalFrame(snapshot.canRematch ? 'Next race' : phase === 'idle' ? 'Multiplayer' : phase === 'lobby' ? 'Race Lobby' : cup ? 'Nearby Cup' : 'Nearby Race',
    phase === 'idle' ? `Local racing · Up to ${MAX_PLAYERS} players` : phase === 'lobby' ? [track ?? 'Next race', room].filter(Boolean).join(' · ') : room ?? (cup ? `Cup · ${cup.total} tracks · Up to ${MAX_PLAYERS} players` : `Arcade · Up to ${MAX_PLAYERS} players`),
    actions.close, phase === 'lobby'
      ? 'nearby-race-modal nearby-static-modal nearby-lobby-modal race-preparation-modal'
      : 'nearby-race-modal nearby-static-modal')
  frame.body.classList.add('menu-buttons')
  if (error) {
    const message = element('p', 'modal-subtitle', error)
    message.setAttribute('role', 'status')
    frame.body.append(message)
  }
  nearbyPhaseRenderers[phase]({ nearby, actions, connections, preview, frame, snapshot })
  if (phase === 'lobby' || phase === 'hosting' || snapshot.canRematch || (phase === 'idle' && error)) {
    frame.body.append(diagnosticsDisclosure(actions.downloadDiagnostics))
  } else if (phase !== 'idle') frame.body.append(createDiagnosticsControl(actions.downloadDiagnostics))
  frame.footer.append(button(phase === 'lobby' ? 'LEAVE ROOM' : 'BACK', 'nearby-back', actions.close, phase === 'lobby' ? 'button button-danger' : 'button'))
  return frame.overlay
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
  if (!connections) return
  const section = element('div', 'nearby-entry-connection')
  section.append(element('h4', 'setup-label', 'Transport'))
  const choices = element('div', 'choice-row')
  choices.setAttribute('role', 'group')
  choices.setAttribute('aria-label', 'Connection for races')
  const message = element('p', 'modal-subtitle')
  message.setAttribute('role', 'status')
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

function renderNearbyHosting({ frame, nearby, snapshot, connections }: NearbyModalContext): void {
  const { track, purpose, players, canStart, cup, sharedCount } = snapshot
  if (!snapshot.canRematch && connections?.current() === 'lan') {
    const ip = connections.hostAddress()
    frame.body.append(element('p', 'modal-subtitle',
      ip ? `JOIN BY IP · Host address: ${ip} · TCP 47832`
        : 'Local Wi-Fi · Share this device’s Wi-Fi IPv4 address with your friends.'))
  }
  const round = cup ? ' · Cup ' + (cup.index + (snapshot.canRematch ? 2 : 1)) + '/' + cup.total : ''
  const name = snapshot.canRematch ? cup?.nextTrack ?? track : track
  const roster = purpose === 'share' ? 'Sharing with ' + (players - 1) + '/3 nearby friends' : players + '/' + MAX_PLAYERS + ' players'
  frame.body.append(element('p', 'modal-subtitle', `${name} · ${roster}${round}`))
  if (purpose === 'share') {
    frame.body.append(element('p', 'modal-subtitle',
      `${sharedCount} friend${sharedCount === 1 ? '' : 's'} saved the track. Keep this screen open to share with more devices.`))
  } else {
    frame.body.append(createNearbyRaceSettings(nearby, snapshot))
    const start = button('PREPARE RACE', 'nearby-start', () => nearby.start(), 'button button-primary')
    start.disabled = !canStart && !snapshot.canRematch
    if (start.disabled) frame.body.append(element('p', 'modal-subtitle',
      players > 1 ? 'Connecting players…' : 'Waiting for at least one nearby player to join.'))
    frame.footer.append(start)
  }
}

function renderNearbyScanning({ frame, nearby, actions, connections, snapshot }: NearbyModalContext): void {
  const { rooms, purpose } = snapshot
      frame.body.append(element('p', 'modal-subtitle', rooms.length ? 'Choose a room to join.' : purpose === 'share' ? 'Looking for nearby track senders…' : 'Looking for races…'))
      for (const [id, name] of rooms) frame.body.append(button(name, `nearby-room-${id}`, () => nearby.connect(id), 'button'))
      if (connections?.current() === 'lan') {
        const section = element('section', 'setup-section')
        section.append(element('h3', 'setup-label', 'CAN’T SEE THE HOST? JOIN BY IP'))
        const hint = element('p', 'modal-subtitle', 'Enter the host device’s Wi-Fi IPv4 address. This bypasses automatic discovery. Windows Firewall must allow TrackForge on private networks.')
        const form = element('form', 'name-form')
        const input = element('input', 'name-input')
        input.type = 'text'
        input.inputMode = 'decimal'
        input.autocomplete = 'off'
        input.maxLength = 15
        input.placeholder = '192.168.1.20'
        input.setAttribute('aria-label', 'LAN host IPv4 address')
        const join = button('JOIN BY IP', 'nearby-connect-ip', () => actions.connectByIp(input.value), 'button button-primary')
        form.addEventListener('submit', event => { event.preventDefault(); actions.connectByIp(input.value) })
        form.append(input, join)
        section.append(hint, form)
        frame.body.append(section)
      }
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

function renderNearbyLobby({ frame, nearby, snapshot, preview }: NearbyModalContext): void {
  populateNearbyLobby(frame, nearby, snapshot, preview)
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
  readonly diagnostics: HTMLDetailsElement | null
}

export function captureNearbyLobbyViewState(modal: HTMLElement): NearbyLobbyViewState {
  return {
    scrollTop: modal.querySelector<HTMLElement>('.modal-body')?.scrollTop ?? 0,
    diagnostics: modal.querySelector<HTMLDetailsElement>('.nearby-lobby-diagnostics'),
  }
}

/** Move the existing subtree before replacement to preserve an active export. */
export function restoreNearbyLobbyDiagnostics(modal: HTMLElement, state: NearbyLobbyViewState): void {
  const diagnostics = modal.querySelector('.nearby-lobby-diagnostics')
  if (diagnostics && state.diagnostics) diagnostics.replaceWith(state.diagnostics)
}

/** Scroll restoration requires an attached modal and a computed browser scroll range. */
export function restoreNearbyLobbyScroll(modal: HTMLElement, state: NearbyLobbyViewState): void {
  const body = modal.querySelector<HTMLElement>('.modal-body')
  if (body) body.scrollTop = state.scrollTop
}

export function createNearbyRaceResults(
  nearby: NearbyRace,
  result: RaceResult,
  actions: {
    leave: () => void
    race: () => void
    selectTrack: () => void
    downloadDiagnostics: () => Promise<boolean>
    equippedReactions?: () => readonly RaceReaction[]
  },
) {
  const firstSnapshot = nearby.snapshot()
  const frame = createModalFrame(firstSnapshot.cup ? 'NEARBY CUP RESULTS' : 'NEARBY RACE RESULTS',
    result.trackName, undefined, 'results-modal nearby-race-results')
  frame.overlay.dataset.modal = 'results'
  const title = frame.overlay.querySelector<HTMLElement>('.modal-title')
  const dialog = frame.overlay.querySelector<HTMLElement>('[role="dialog"]')
  const celebration = element('div', 'nearby-celebration')
  let celebrationKey = ''
  if (result.playerTime !== null) {
    frame.body.append(element('p', 'modal-subtitle', `Your time · ${formatRaceTime(result.playerTime)}`))
  }
  const list = createUiSurface('ol', 'nearby-player-tiles', 'dense')
  list.setAttribute('aria-label', 'Race standings')
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const nextTrack = element('p', 'modal-subtitle')
  const cupScores = element('div', 'nearby-cup-scores')
  const race = nearby.snapshot().role === 'host'
    ? button(firstSnapshot.cup ? 'NEXT CUP RACE' : 'NEXT RACE', 'nearby-race-again', actions.race, 'button button-primary')
    : null
  const selectTrack = race
    && !firstSnapshot.cup ? button('SELECT TRACK', 'nearby-next-track', actions.selectTrack, 'button')
    : null
  const reactions = createNearbyReactionView(nearby.reactions, slot => {
    const racer = nearby.standings().find(entry => entry.slot === slot)
    return nearbyRacerLabel(racer ?? { slot, local: false })
  }, actions.equippedReactions)
  function update() {
    const snapshot = nearby.snapshot()
    if (snapshot.phase !== 'racing') reactions.clear()
    reactions.refresh()
    const standings = nearby.standings()
    const finish = nearbyFinishState(standings, result.outcome)
    updateResultHeadline(title, dialog, finish, snapshot)
    celebrationKey = updateResultCelebration(celebration, finish, celebrationKey)
    if (snapshot.cup) updateCupScores(cupScores, snapshot, standings, nearby.localSlot())
    updateNextRaceStatus(nextTrack, status, race, selectTrack, snapshot, result.trackName)
    updateNearbyScoreboard(list, standings, reactions.stageFor)
  }
  update()
  const diagnostics = diagnosticsDisclosure(actions.downloadDiagnostics)
  frame.body.append(celebration, list, cupScores, status, nextTrack, diagnostics)
  frame.footer.append(reactions.element)
  if (race) frame.footer.append(race)
  if (selectTrack) frame.footer.append(selectTrack)
  frame.footer.append(button('LEAVE', 'nearby-leave-room', actions.leave, 'button button-danger'))
  const unsubscribe = nearby.subscribe(update)
  return { element: frame.overlay, cleanup: () => { unsubscribe(); reactions.cleanup() } }
}

type NearbyFinishState = {
  complete: boolean
  localTime: number | null | undefined
  winnerTime: number | null | undefined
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
  const winnerTime = standings.find(({ time }) => typeof time === 'number')?.time
  const place = localIndex + 1
  return {
    complete, localTime, winnerTime, place, outcome,
    medal: complete && typeof localTime === 'number' && outcome === 'finished'
      ? medalForFinish('finished', place) : null,
  }
}

function updateResultHeadline(
  title: HTMLElement | null,
  dialog: HTMLElement | null,
  finish: NearbyFinishState,
  snapshot: NearbyModalSnapshot,
): void {
  const { complete, localTime, place, outcome } = finish
  const headline = complete
    ? typeof localTime !== 'number'
      ? outcome === 'water' ? 'SUNK' : 'DID NOT FINISH'
      : place === 1 ? 'VICTORY!' : `FINISHED ${place}${ordinalSuffix(place)}`
    : snapshot.cup ? 'NEARBY CUP RESULTS' : 'NEARBY RACE RESULTS'
  if (title && title.textContent !== headline) {
    title.textContent = headline
    dialog?.setAttribute('aria-label', headline)
  }
}

function updateResultCelebration(celebration: HTMLElement, finish: NearbyFinishState, currentKey: string): string {
  const { complete, localTime, winnerTime, place, medal } = finish
  const key = complete ? `${place}:${medal ?? 'none'}:${localTime}` : 'waiting'
  if (key === currentKey) return currentKey
  const nodes: HTMLElement[] = []
  if (medal) nodes.push(createFinishCelebration(medal), element('p', 'race-finish-medal', `${medal} MEDAL`))
  if (complete && typeof localTime === 'number' && place > 1 && typeof winnerTime === 'number') {
    nodes.push(element('p', 'modal-subtitle', `Behind winner · +${formatRaceTime(Math.max(0, localTime - winnerTime))}`))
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

function updateNextRaceStatus(
  nextTrack: HTMLElement,
  status: HTMLElement,
  race: HTMLButtonElement | null,
  selectTrack: HTMLButtonElement | null,
  snapshot: NearbyModalSnapshot,
  trackName: string,
): void {
  if (snapshot.role === 'host') {
    nextTrack.textContent = snapshot.cup
      ? snapshot.cup.nextTrack ? `Next Cup race · ${snapshot.cup.nextTrack}` : 'Cup complete!'
      : `Next race · ${snapshot.track ?? trackName}`
    if (race) race.disabled = !snapshot.canRematch
    if (selectTrack) selectTrack.disabled = !snapshot.canRematch
    status.textContent = snapshot.error ?? hostRaceStatus(snapshot)
  } else {
    status.textContent = snapshot.error ?? guestRaceStatus(snapshot)
  }
}

function hostRaceStatus(snapshot: NearbyModalSnapshot): string {
  if (snapshot.phase === 'preparing' || snapshot.phase === 'staging') return 'Preparing the next race…'
  if (snapshot.cup?.finished && snapshot.cup.index === snapshot.cup.total - 1) return 'Cup complete! Final scores are ready.'
  return snapshot.canRematch ? 'Everyone finished. Ready for the next race.' : 'Waiting for the other racers to finish…'
}

function guestRaceStatus(snapshot: NearbyModalSnapshot): string {
  return snapshot.cup?.finished && snapshot.cup.index === snapshot.cup.total - 1
    ? 'Cup complete! Final scores are ready.' : 'Waiting for the host to choose the next race…'
}

function updateNearbyScoreboard(
  list: HTMLOListElement,
  standings: ReturnType<NearbyRace['standings']>,
  stageFor: (slot: number) => HTMLElement,
): void {
  const current = new Map(Array.from(list.children, child => [child.getAttribute('data-slot'), child]))
  list.dataset.count = String(standings.length)
  for (const [index, racer] of standings.entries()) {
    const key = String(racer.slot)
    const row = current.get(key) ?? createNearbyPlayerTile(racer, stageFor(racer.slot))
    current.delete(key)
    updateNearbyPlayerTile(row, racer, index)
    if (list.children[index] !== row) list.insertBefore(row, list.children[index] ?? null)
  }
  for (const obsolete of current.values()) obsolete.remove()
}

type NearbyStanding = ReturnType<NearbyRace['standings']>[number]

function createNearbyPlayerTile(racer: NearbyStanding, stage: HTMLElement): HTMLLIElement {
  const row = element('li', 'nearby-player-tile')
  row.dataset.slot = String(racer.slot)
  const topper = createTopperMarker(racer.identity)
  topper.title = `${racer.identity.color} ${racer.identity.icon} topper`
  topper.classList.add('nearby-reaction-idle')
  stage.prepend(topper)
  row.append(element('strong', 'nearby-scoreboard-name'), stage,
    element('small', 'nearby-player-car'), element('span', 'nearby-player-time'))
  return row
}

function updateNearbyPlayerTile(row: Element, racer: NearbyStanding, index: number): void {
  const { car, local, time, left } = racer
  const label = nearbyRacerLabel(racer)
  const name = row.querySelector('.nearby-scoreboard-name')
  const carLabel = row.querySelector('.nearby-player-car')
  const status = row.querySelector('.nearby-player-time')
  row.classList.toggle('player', local)
  if (name) {
    name.textContent = `${typeof time === 'number' ? `${index + 1}. ` : ''}${label}`
    name.setAttribute('title', label)
  }
  if (carLabel) carLabel.textContent = CAR_SPECS[car].name
  if (status) status.textContent = typeof time === 'number' ? formatRaceTime(time) : left ? 'LEFT' : time === null ? 'UNFINISHED' : 'RACING…'
}

function diagnosticsDisclosure(save: () => Promise<boolean>): HTMLElement {
  const details = element('details', 'nearby-lobby-diagnostics')
  details.append(element('summary', 'modal-subtitle', 'Diagnostics'), createDiagnosticsControl(save))
  return details
}

function createDiagnosticsControl(save: () => Promise<boolean>): HTMLElement {
  const section = element('section', 'setup-section')
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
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
