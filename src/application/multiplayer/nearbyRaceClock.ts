import { CLOCK_PROBE_COUNT, NearbyClock, type ClockEstimate } from './nearbyClock'
import type { Control } from './controlProtocol'

const CLOCK_AUDIT_INTERVAL_MS = 15_000
const CLOCK_AUDIT_TIMEOUT_MS = 5000
const CLOCK_STAGING_PROBE_TIMEOUT_MS = 1000

interface RaceClockPorts {
  hostId(): string | null
  phase(): string
  round(): number
  localSceneReady(): boolean
  now(): number
  record(event: string, details?: Record<string, unknown>): void
  sendControl(ids: string[], message: Control): void
  fail(message: string, source?: string): void
}

/** Owns clock probes, diagnostic drift audits and the synchronized race time. */
export class NearbyRaceClock {
  private readonly clock = new NearbyClock()
  private clockProbeTimer: ReturnType<typeof setTimeout> | undefined
  private readonly clockAudit = new NearbyClock(CLOCK_PROBE_COUNT)
  private clockAuditNextAt = Infinity
  private clockAuditDeadline: number | null = null
  private clockAuditResult: (ClockEstimate & { atMs: number; offsetDriftMs: number }) | null = null
  private clockAuditFailures = 0
  private sharedStartAt: number | null = null
  private lastSimulationElapsed: number | null = null
  private finalClockElapsed: number | null = null

  constructor(private readonly ports: RaceClockPorts) {}

  private get hostId() { return this.ports.hostId() }
  private get phase() { return this.ports.phase() }
  private get round() { return this.ports.round() }
  private get localSceneReady() { return this.ports.localSceneReady() }
  get estimate() { return this.clock.estimate }

  diagnostics() {
    const clockElapsed = this.synchronizedElapsed()
    return { clock: this.clock.estimate, localGoAtMs: this.sharedStartAt, hostGoAtMs: this.sharedStartAt === null ? null :
        this.sharedStartAt + (this.clock.estimate?.offsetMs ?? 0),
      clockAudit: this.clockAuditResult, clockAuditFailures: this.clockAuditFailures,
      simulationElapsedSeconds: this.lastSimulationElapsed,
      clockElapsedSeconds: clockElapsed,
      simulationDriftMs: this.lastSimulationElapsed === null || clockElapsed === null ? null :
        (clockElapsed - this.lastSimulationElapsed) * 1000 }
  }

  recordSimulationElapsed(elapsed: number): void {
    this.lastSimulationElapsed = elapsed
  }

  captureFinal(elapsed: number): void {
    this.lastSimulationElapsed = elapsed
    this.finalClockElapsed = this.synchronizedElapsed()
  }

  begin(startsAt: number): void {
    this.sharedStartAt = startsAt
    this.clockAuditNextAt = startsAt + CLOCK_AUDIT_INTERVAL_MS
  }

  probeClock(): void {
    if (!this.hostId || this.phase !== 'staging') return
    const estimate = this.clock.estimate
    if (estimate) {
      this.ports.record('clock_synchronized', estimate)
      this.ports.sendControl([this.hostId], { type: 'armed', round: this.round })
      return
    }
    const request = this.clock.request(this.ports.now())
    if (!request) {
      this.ports.fail('Could not synchronize the multiplayer clock. Rejoin the room and try again.', 'clock')
      return
    }
    const { probe } = request
    this.clockProbeTimer = setTimeout(() => {
      if (!this.clock.expire(probe)) return
      this.ports.record('clock_probe_timeout', { probe })
      this.probeClock()
    }, CLOCK_STAGING_PROBE_TIMEOUT_MS)
    this.ports.sendControl([this.hostId], { type: 'clock-probe', round: this.round, probe })
  }

  private resetStagingClock(): void {
    clearTimeout(this.clockProbeTimer)
    this.clock.reset()
  }

  reset(): void {
    this.resetStagingClock()
    this.clockAudit.reset()
    this.clockAuditNextAt = Infinity
    this.clockAuditDeadline = null
    this.clockAuditResult = null
    this.clockAuditFailures = 0
    this.sharedStartAt = null
    this.lastSimulationElapsed = null
    this.finalClockElapsed = null
  }

  /** Low-rate diagnostic probes never move GO or change local physics speed. */
  advanceClockAudit(): void {
    if (!this.hostId || !this.clock.estimate) return
    const now = this.ports.now()
    if (this.clockAuditDeadline !== null) {
      if (now < this.clockAuditDeadline) return
      this.clockAuditFailures++
      this.ports.record('clock_audit_timeout')
      this.clockAuditDeadline = null
      this.clockAuditNextAt = now + CLOCK_AUDIT_INTERVAL_MS
      return
    }
    if (now < this.clockAuditNextAt) return
    this.clockAudit.restart()
    this.clockAuditDeadline = now + CLOCK_AUDIT_TIMEOUT_MS
    this.sendAuditProbe()
  }

  private sendAuditProbe(): void {
    if (!this.hostId || this.clockAuditDeadline === null) return
    const now = this.ports.now()
    const estimate = this.clockAudit.estimate
    const baseline = this.clock.estimate
    if (estimate && baseline) {
      this.clockAuditResult = { ...estimate, atMs: now, offsetDriftMs: estimate.offsetMs - baseline.offsetMs }
      this.clockAuditDeadline = null
      this.clockAuditNextAt = now + CLOCK_AUDIT_INTERVAL_MS
      this.ports.record('clock_audit', this.clockAuditResult)
      return
    }
    const request = this.clockAudit.request(now)
    if (request) this.ports.sendControl([this.hostId], { type: 'clock-probe', round: this.round, probe: request.probe })
  }

  waitingForGo(): boolean {
    return this.sharedStartAt !== null && this.ports.now() < this.sharedStartAt
  }

  /** Real elapsed race time; independent of capped physics catch-up. */
  synchronizedElapsed(): number | null {
    if (this.finalClockElapsed !== null) return this.finalClockElapsed
    return this.sharedStartAt === null ? null : Math.max(0, (this.ports.now() - this.sharedStartAt) / 1000)
  }

  receiveClockProbe(id: string, message: Control, guestSlot: number | undefined, incomingRound: number): boolean {
    if (guestSlot === undefined || message.type !== 'clock-probe' || incomingRound !== this.round ||
        !(this.phase === 'staging' && message.probe < CLOCK_PROBE_COUNT ||
          this.phase === 'racing' && message.probe >= CLOCK_PROBE_COUNT)) return false
      const receivedAt = this.ports.now()
      this.ports.sendControl([id], { type: 'clock-reply', round: this.round, probe: message.probe,
        receivedAt, sentAt: this.ports.now() })
    return true
  }

  receiveClockReply(message: Control, fromHost: boolean, incomingRound: number): boolean {
    if (!fromHost || message.type !== 'clock-reply' || incomingRound !== this.round) return false
    if (this.phase === 'staging' && this.localSceneReady) {
      if (this.clock.receive(message.probe, message.receivedAt, message.sentAt, this.ports.now())) {
        clearTimeout(this.clockProbeTimer)
        this.probeClock()
      }
    } else if (this.phase === 'racing' && this.clockAuditDeadline !== null && this.ports.now() <= this.clockAuditDeadline) {
      if (this.clockAudit.receive(message.probe, message.receivedAt, message.sentAt, this.ports.now())) this.sendAuditProbe()
    }
    return true
  }
}
