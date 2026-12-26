const TICK_EPSILON = 1e-9

function emptySector() {
  return { brakingSeconds: 0, grassSeconds: 0, iceSeconds: 0, recoveries: 0 }
}

function addDuration(sector, vehicle, seconds) {
  if (seconds <= 0) return
  if (vehicle.braking) sector.brakingSeconds += seconds
  if (vehicle.currentSurface === 'grass') sector.grassSeconds += seconds
  if (vehicle.currentSurface === 'ice') sector.iceSeconds += seconds
}

/** Captures only completed authoritative gate intervals for one vehicle. */
export function createTrialSectorCapture(vehicleId = 'player') {
  let sector = emptySector()
  let sectorStart = 0
  const sectors = []

  function close(event) {
    const seconds = event.time - sectorStart
    sectors.push({
      lap: event.lap,
      gate: event.gate,
      seconds,
      brakingSeconds: sector.brakingSeconds,
      grassSeconds: sector.grassSeconds,
      iceSeconds: sector.iceSeconds,
      recoveries: sector.recoveries,
    })
    sector = emptySector()
    sectorStart = event.time
  }

  function observeStep(previous, result) {
    const vehicle = result.state.vehicles.find(candidate => candidate.id === vehicleId)
    if (!vehicle) return
    const end = result.state.elapsed
    let from = previous.elapsed
    const gates = []
    let recoveryCount = 0
    for (const event of result.events) {
      if (event.vehicleId !== vehicleId) continue
      if (event.type === 'gate-crossed') gates.push(event)
      if (event.type === 'vehicle-recovered') recoveryCount += 1
    }
    for (const gate of gates) {
      const boundary = Math.min(end, Math.max(from, gate.time))
      addDuration(sector, vehicle, boundary - from)
      if (gate.time >= end - TICK_EPSILON) {
        sector.recoveries += recoveryCount
        recoveryCount = 0
      }
      close(gate)
      from = boundary
    }
    addDuration(sector, vehicle, end - from)
    sector.recoveries += recoveryCount
  }

  return { observeStep, sectors }
}
