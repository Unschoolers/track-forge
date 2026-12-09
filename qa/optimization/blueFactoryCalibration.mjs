// Experiment only. Uses the production integrator, never writes production tuning.
import { createServer } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const out = resolve('qa/results/blue-calibration')
const variant = process.env.BLUE_VARIANT ?? 'both'
if (!['street', 'ice', 'both'].includes(variant)) throw new Error('Invalid BLUE_VARIANT')
const surfaces = ['street', 'dirt', 'ice', 'grass']
const cars = ['red', 'blue', 'green', 'yellow']
const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom', logLevel: 'error' })

function radius(probe) {
  const value = probe.handling.high.effectiveTurnRadius
  if (value === null || !Number.isFinite(value)) throw new Error('Unmeasurable high-speed turn')
  return value
}

function rank(value, rivals) {
  return 1 + rivals.filter(other => other < value).length
}

function summarize(probe, rivals) {
  return {
    maxSpeed: probe.straight.maxSpeed,
    secondsTo100: probe.straight.secondsToSpeed[1],
    stoppingDistance: probe.braking.high.stopped ? probe.braking.high.distance : null,
    stoppingRank: rank(probe.braking.high.distance, rivals.map(row => row.braking.high.distance)),
    brakeTurnSlip: probe.brakeTurn.high.meanSlipDegrees,
    turnRadius: radius(probe),
    turnRank: rank(radius(probe), rivals.map(radius)),
    turnSlip: probe.handling.high.meanSlipDegrees,
    turnExitSpeed: probe.handling.high.finalSpeed,
  }
}

function trialPhysics(base, pavementBrakeMultiplier, iceGrip, iceBrakeMultiplier) {
  return {
    car: { ...base.car, pavementBrakeMultiplier, iceBrakeMultiplier },
    terrain: { ...base.terrain, ice: { ...base.terrain.ice, grip: iceGrip } },
  }
}

function streetEligible(row, stock, green, yellow) {
  // Preserve the existing handling-identity contract: Yellow must stop
  // at least 13% shorter than Blue, and Green at least 6% shorter.
  return row.stoppingDistance !== null && row.stoppingDistance < stock.stoppingDistance &&
    yellow < row.stoppingDistance * 0.87 && green < row.stoppingDistance * 0.94 &&
    row.brakeTurnSlip !== null && stock.brakeTurnSlip !== null &&
    row.brakeTurnSlip <= stock.brakeTurnSlip + 0.1
}

function iceEligible(row, stock) {
  return row.turnRank >= 2 && row.turnRank <= 3 &&
    row.turnRadius < stock.turnRadius &&
    row.turnSlip !== null && stock.turnSlip !== null && row.turnSlip <= stock.turnSlip + 0.1 &&
    row.turnExitSpeed >= stock.turnExitSpeed - 1 &&
    row.stoppingDistance !== null && Math.abs(row.stoppingDistance - stock.stoppingDistance) <= 0.5
}

try {
  const { runGarageProbe } = await server.ssrLoadModule('/qa/lanes/garagePhysicsProbes.ts')
  const { resolvePlayerTuning, PLAYER_TUNING_REVISION } = await server.ssrLoadModule('/src/domain/race/playerTuning.ts')
  const { DEFAULT_PLAYER_BUILDS } = await server.ssrLoadModule('/src/domain/race/playerStatAllocation.ts')
  const basePhysics = car => resolvePlayerTuning(car, {
    revision: PLAYER_TUNING_REVISION, allocation: DEFAULT_PLAYER_BUILDS[car],
  })
  const factory = Object.fromEntries(surfaces.map(surface => [surface,
    Object.fromEntries(cars.map(car => [car, runGarageProbe(car, surface, basePhysics(car))]))]))
  const rivals = surface => cars.filter(car => car !== 'blue').map(car => factory[surface][car])
  const measure = (surface, physics) => summarize(runGarageProbe('blue', surface, physics), rivals(surface))
  const stock = Object.fromEntries(surfaces.map(surface => [surface, summarize(factory[surface].blue, rivals(surface))]))
  const base = basePhysics('blue')
  const oldIceBrake = base.car.iceBrakeMultiplier ?? 1
  const oldIceGrip = base.terrain.ice.grip
  const oldPavementBrake = base.car.pavementBrakeMultiplier ?? 1
  const street = [1.01, 1.02, 1.03, 1.04, 1.05, 1.06].map(multiplier => {
    const row = measure('street', trialPhysics(base, multiplier, oldIceGrip, oldIceBrake))
    return { pavementBrakeMultiplier: multiplier, ...row, eligible: streetEligible(row, stock.street, factory.street.green.braking.high.distance,
      factory.street.yellow.braking.high.distance) }
  })
  const ice = [1.03, 1.06, 1.09, 1.12, 1.15, 1.18].flatMap(grip =>
    // A separate service-brake scale compensates for changed grip. Search
    // around both inverse-grip and original scale; never alter the old target.
    [0.985 / grip, 1 / grip, 1.015 / grip, 1].map(factor => {
      const iceBrakeMultiplier = oldIceBrake * factor
      const row = measure('ice', trialPhysics(base, oldPavementBrake, grip, iceBrakeMultiplier))
      return { iceGrip: grip, iceBrakeMultiplier, ...row, eligible: iceEligible(row, stock.ice) }
    }))
  const streetWinner = variant === 'ice' ? undefined : street.filter(row => row.eligible).at(-1)
  const iceWinner = variant === 'street' ? undefined : ice.filter(row => row.eligible).sort((a, b) =>
    a.iceGrip - b.iceGrip || Math.abs(a.stoppingDistance - stock.ice.stoppingDistance) -
      Math.abs(b.stoppingDistance - stock.ice.stoppingDistance))[0]
  const candidate = {
    pavementBrakeMultiplier: streetWinner?.pavementBrakeMultiplier ?? oldPavementBrake,
    iceGrip: iceWinner?.iceGrip ?? oldIceGrip,
    iceBrakeMultiplier: iceWinner?.iceBrakeMultiplier ?? oldIceBrake,
  }
  const physics = trialPhysics(base, candidate.pavementBrakeMultiplier, candidate.iceGrip, candidate.iceBrakeMultiplier)
  const after = Object.fromEntries(surfaces.map(surface => [surface, measure(surface, physics)]))
  for (const surface of surfaces) {
    if (JSON.stringify(runGarageProbe('blue', surface, physics).straight) !== JSON.stringify(factory[surface].blue.straight))
      throw new Error('Candidate changed straight-line speed or acceleration on ' + surface)
    if (surface === 'dirt' || surface === 'grass') {
      if (JSON.stringify(after[surface]) !== JSON.stringify(stock[surface]))
        throw new Error('Candidate changed unrelated terrain: ' + surface)
    }
  }
  const report = { variant, stock, street, ice, candidate, after,
    selected: { street: Boolean(streetWinner), ice: Boolean(iceWinner) },
    caveat: 'Fixed-entry coasting turn radius is a proxy, not sustained corner speed. No automatic promotion.' }
  await mkdir(out, { recursive: true })
  await writeFile(resolve(out, 'selection.json'), JSON.stringify(report, null, 2) + '\n')
  console.log('BLUE_CALIBRATION ' + JSON.stringify({ variant, stock, candidate, after, selected: report.selected }))
  console.table(street)
  console.table(ice)
} finally {
  await server.close()
}
