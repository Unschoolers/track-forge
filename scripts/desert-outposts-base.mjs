import artwork from './desert-outposts-base.json' with { type: 'json' }
import {
  asphalt, barrels, car, chalk, cone, floodlight, glass, ground, lamp, line, linear, oval, palettes, parking,
  polygon, rect, round, scatter, shrubs, sign, smear, text, vent,
} from './desert-outposts-art.mjs'
import { chevrons, concrete, fence, flat, pitched } from './desert-outposts-structures.mjs'

const military = ['#e7c876', '#313c32', '#fff0be']
const caution = ['#e1b362', '#43332b', '#fff0be']
const LANDING_RING = { shadowDrop: 2, bevelInset: 2.1, stripeInset: 5.8, bedInset: 7.1, seams: 8, seamInset: 5, seamWidth: 0.95 }
const DISH = { ribCount: 16, reflectorRadius: 38, grainRadius: 37, grainCount: 650 }
const SAUCER = { panels: 12, lampRing: .85, innerSeam: .55, outerSeam: .95, lampCycle: 3, grainDensity: 11 }
const SCAR = { debrisCount: 125, startX: 54, startY: 94, length: 109, slope: .43, spread: 36, minimumSize: .7, sizeRange: 2.1, aspect: .56, rotation: .45, lightCycle: 3 }
const HALF = .5

function compound(ctx, random) {
  ground(ctx, random, '#b88b65')
  asphalt(ctx, artwork.compound.accessRoad, random)
  concrete(ctx, artwork.compound.yard, random)
  fence(ctx, artwork.compound.westFence)
  fence(ctx, artwork.compound.eastFence)
  shrubs(ctx, artwork.compound.perimeterShrubs, random)
}

function landingRing(ctx, x, y, radius) {
  const { shadowDrop, bevelInset, stripeInset, bedInset, seams, seamInset, seamWidth } = LANDING_RING
  oval(ctx, [x + 1, y + shadowDrop, radius, radius], '#52443e8c')
  oval(ctx, [x, y, radius, radius], '#bdb19c')
  oval(ctx, [x, y, radius - bevelInset, radius - bevelInset], '#878279')
  oval(ctx, [x, y, radius - stripeInset, radius - stripeInset], '#ada38d')
  oval(ctx, [x, y, radius - bedInset, radius - bedInset], '#8a8077')
  for (let index = 0; index < seams; index += 1) {
    const angle = index * Math.PI / (seams * HALF)
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    line(ctx, [[x + dx * (radius - seamInset), y + dy * (radius - seamInset)],
      [x + dx * (radius - 1), y + dy * (radius - 1)]], '#565049', seamWidth)
  }
}

function helipad(ctx, x, y) {
  landingRing(ctx, x, y, 33)
  oval(ctx, [x, y, 23, 23], '#474d45')
  text(ctx, 'H', [x, y + 1, 38, 37], '#fff0be', 'monospace')
  chevrons(ctx, [x - 19, y + 31, 38, 6], '#e7b955')
}

function hangar(ctx, random) {
  compound(ctx, random)
  concrete(ctx, artwork.hangar.apron, random)
  pitched(ctx, artwork.hangar.hangarRoof, palettes.enamel, random, 0.45)
  pitched(ctx, artwork.hangar.annexRoof, palettes.olive, random, 0.51)
  sign(ctx, artwork.hangar.areaSign, 'AREA 51|HANGAR 01', military, 'monospace')
  text(ctx, '51', artwork.hangar.roofNumber, '#fff0be', 'monospace')
  glass(ctx, artwork.hangar.annexWindows)
  text(ctx, '02', artwork.hangar.annexNumber, '#e4d1a1', 'monospace')
  helipad(ctx, ...artwork.hangar.landingPad)
  chevrons(ctx, artwork.hangar.strip, '#edbe60')
  line(ctx, artwork.hangar.taxiGuide, '#e1bd779e', 1.75)
  car(ctx, artwork.hangar.patrolCar, ['#a4aa88', '#5b6554'])
  floodlight(ctx, ...artwork.hangar.rearFloodlight, true)
}

function dish(ctx, x, y, random) {
  const { ribCount, reflectorRadius, grainRadius, grainCount } = DISH
  smear(ctx, [x + 19, y + 18, 45, 38], '#302d2a96', 0.4)
  oval(ctx, [x + 5, y + 4, 41, 41], '#504547')
  oval(ctx, [x, y, 40, 40], '#d3ba98')
  oval(ctx, [x, y, reflectorRadius, reflectorRadius], linear(ctx, [x - reflectorRadius, y - 30, x + 33, y + 34],
    ['#687b7d', '#9ca9a6', '#dedbd0', '#666d66']))
  oval(ctx, [x - 6, y - 8, 27, 27], linear(ctx, [x - 33, y - 27, x + 15, y + 20],
    ['#536467', '#8e9e98', '#c4d3c3']))
  for (let index = 0; index < ribCount; index += 1) {
    const angle = index * Math.PI / (ribCount * HALF)
    line(ctx, [[x - 4, y - 6], [x + reflectorRadius * Math.cos(angle), y + reflectorRadius * Math.sin(angle)]], '#4c534f77', 0.68)
  }
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, grainRadius, 0, 2 * Math.PI)
  ctx.clip()
  scatter(ctx, [x - 36, y - 36, 72, 72], random, ['#5e584958', '#f3ecd166'], grainCount)
  ctx.restore()
  for (const [dx, dy] of [[-32, -12], [22, -23], [10, 33]]) {
    line(ctx, [[x + dx + 2, y + dy + 2], [x + 1, y + 5]], '#3d3c38', 2.45)
    line(ctx, [[x + dx, y + dy], [x - 1, y + 3]], '#d5cbbb', 1.6)
  }
  oval(ctx, [x - 2, y + 2, 6.5, 6.5], '#555d56')
  oval(ctx, [x - 3, y + 1, 5.5, 5.5], '#acaba0')
  oval(ctx, [x - 4, y, 2.2, 2.2], lamp)
}

function radar(ctx, random) {
  compound(ctx, random)
  landingRing(ctx, ...artwork.radar.pedestal)
  dish(ctx, ...artwork.radar.reflector, random)
  flat(ctx, artwork.radar.serviceRoof, palettes.plum, random)
  sign(ctx, artwork.radar.listeningSign, 'RADAR|LISTENING', military, 'monospace')
  glass(ctx, artwork.radar.serviceWindows)
  vent(ctx, artwork.radar.roofVent)
  line(ctx, artwork.radar.cable, '#af9569', 1.7)
  barrels(ctx, artwork.radar.serviceBarrels)
  floodlight(ctx, ...artwork.radar.westFloodlight)
  floodlight(ctx, ...artwork.radar.eastFloodlight)
  chevrons(ctx, artwork.radar.approachStrip, '#cab079')
}

function moved(ctx, random) {
  compound(ctx, random)
  flat(ctx, artwork.moved.officeRoof, palettes.enamel, random)
  vent(ctx, artwork.moved.westVent)
  vent(ctx, artwork.moved.eastVent)
  glass(ctx, artwork.moved.westWindows)
  glass(ctx, artwork.moved.eastWindows)
  sign(ctx, artwork.moved.movedSign, 'AREA 52|WE MOVED', military, 'monospace')
  polygon(ctx, artwork.moved.directionArrow, '#e5cc99')
  concrete(ctx, artwork.moved.forecourt, random)
  chevrons(ctx, artwork.moved.curb, '#ccb67e')
  car(ctx, artwork.moved.patrolCar, ['#aaa08e', '#726c62'])
  parking(ctx, artwork.moved.visitorSpace)
  for (const [x, y] of artwork.moved.trafficCones) cone(ctx, x, y)
  floodlight(ctx, ...artwork.moved.westFloodlight)
  floodlight(ctx, ...artwork.moved.eastFloodlight)
}

function alien(ctx, x, y) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(1.55, 1.55)
  oval(ctx, artwork.alien.badgeShadow, '#3b3932')
  oval(ctx, artwork.alien.badge, '#d1bc84')
  polygon(ctx, artwork.alien.face, '#749279')
  oval(ctx, artwork.alien.leftEye, '#283a36', 0.56)
  oval(ctx, artwork.alien.rightEye, '#283a36', -0.56)
  line(ctx, artwork.alien.smile, '#383d35', 0.85)
  ctx.restore()
}

function aliens(ctx, random) {
  compound(ctx, random)
  pitched(ctx, artwork.aliens.mainRoof, palettes.olive, random, 0.49)
  pitched(ctx, artwork.aliens.sideRoof, palettes.plum, random)
  sign(ctx, artwork.aliens.alienSign, 'DEFINITELY|NOT ALIENS', military, 'monospace')
  glass(ctx, artwork.aliens.westWindows)
  glass(ctx, artwork.aliens.eastWindows)
  alien(ctx, ...artwork.aliens.mascot)
  concrete(ctx, artwork.aliens.deliveryPad, random)
  chevrons(ctx, artwork.aliens.deliveryStrip)
  flat(ctx, artwork.aliens.shedRoof, palettes.enamel, random, 2)
  vent(ctx, artwork.aliens.shedVent)
  car(ctx, artwork.aliens.serviceCar, ['#b6a68d', '#7a7263'])
  floodlight(ctx, ...artwork.aliens.rearFloodlight, true)
  barrels(ctx, artwork.aliens.supplies)
}

function saucerPanels(ctx, x, y, radius) {
  const { panels, lampRing, innerSeam, outerSeam, lampCycle } = SAUCER
  for (let index = 0; index < panels; index += 1) {
    const angle = index * Math.PI / (panels * HALF)
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    const px = x + radius * lampRing * dx
    const py = y + radius * lampRing * dy
    line(ctx, [[x + radius * innerSeam * dx, y + radius * innerSeam * dy],
      [x + radius * outerSeam * dx, y + radius * outerSeam * dy]], '#65315c8c', 0.9)
    oval(ctx, [px, py, 2.3, 2.3], '#7b4b6a')
    oval(ctx, [px - 0.4, py - 0.5, 1.3, 1.3], index % lampCycle ? lamp : '#628f87')
  }
}

function saucer(ctx, x, y, radius, random) {
  oval(ctx, [x + 1, y + 1.7, radius, radius], '#452b43')
  oval(ctx, [x, y, radius - 0.5, radius - 0.5], linear(ctx, [x - radius, y - radius, x + radius, y + radius],
    ['#e5a2d4', '#ca6ac1', '#aa499f', '#74326d']))
  oval(ctx, [x, y, radius * 0.62, radius * 0.62], '#b883ae')
  oval(ctx, [x, y, radius * 0.53, radius * 0.53], '#544b5e')
  oval(ctx, [x - 1, y - 1, radius * 0.47, radius * 0.47], linear(ctx, [x - 14, y - 14, x + 13, y + 14],
    ['#aad4c2', '#668d8b', '#44575f']))
  oval(ctx, [x - 4, y - 5, radius * 0.29, radius * 0.13], '#e0dbbd97', -0.43)
  saucerPanels(ctx, x, y, radius)
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, radius - 1.5, 0, Math.PI * 2)
  ctx.clip()
  scatter(ctx, [x - radius, y - radius, radius * 2, radius * 2], random, ['#4533474b', '#ffffff70'], Math.round(radius * SAUCER.grainDensity))
  ctx.restore()
}

function ufoParking(ctx, random) {
  compound(ctx, random)
  parking(ctx, artwork.ufoParking.visitorSpace)
  landingRing(ctx, ...artwork.ufoParking.landingPad)
  flat(ctx, artwork.ufoParking.officeRoof, palettes.olive, random)
  glass(ctx, artwork.ufoParking.officeWindows)
  vent(ctx, artwork.ufoParking.roofVent)
  smear(ctx, artwork.ufoParking.saucerShadow, '#4232348a')
  saucer(ctx, ...artwork.ufoParking.parkedSaucer, random)
  sign(ctx, artwork.ufoParking.ufoSign, 'UFO PARKING ONLY', military, 'monospace')
  oval(ctx, artwork.ufoParking.parkingMark, '#867765')
  text(ctx, 'P', artwork.ufoParking.parkingLabel, chalk)
  floodlight(ctx, ...artwork.ufoParking.eastFloodlight)
  floodlight(ctx, ...artwork.ufoParking.westFloodlight)
  cone(ctx, ...artwork.ufoParking.visitorCone)
}

function balloon(ctx, x, y) {
  smear(ctx, [x + 10, y + 9, 21, 19], '#4d41345f')
  oval(ctx, [x, y, 18, 18], linear(ctx, [x - 15, y - 16, x + 14, y + 17], ['#f1dfb5', '#d3bc94', '#897956']))
  for (let index = -2; index <= 2; index += 1) {
    oval(ctx, [x + index * 2.5, y, 1, 16 - Math.abs(index)], '#7b705731', index * -0.13)
  }
  oval(ctx, [x - 3, y - 5, 5.6, 2.6], '#f3e7c784', -0.5)
  line(ctx, [[x, y + 16], [x + 2, y + 25]], '#403931', 0.85)
  rect(ctx, [x - 1, y + 23, 6, 7], '#775a43')
}

function balloonDepot(ctx, random) {
  compound(ctx, random)
  concrete(ctx, artwork.balloonDepot.depotApron, random)
  pitched(ctx, artwork.balloonDepot.depotRoof, palettes.enamel, random)
  sign(ctx, artwork.balloonDepot.depotSign, 'WEATHER BALLOON|DEPOT', military, 'monospace')
  glass(ctx, artwork.balloonDepot.westWindows)
  glass(ctx, artwork.balloonDepot.eastWindows)
  balloon(ctx, ...artwork.balloonDepot.westBalloon)
  balloon(ctx, ...artwork.balloonDepot.eastBalloon)
  chevrons(ctx, artwork.balloonDepot.loadingStrip, '#c9ae76')
  floodlight(ctx, ...artwork.balloonDepot.rearFloodlight)
  barrels(ctx, artwork.balloonDepot.spareBarrels)
}

function cow(ctx, x, y) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(0.44)
  ctx.scale(1.25, 1.25)
  smear(ctx, artwork.cow.groundShadow, '#3b493864')
  for (const [px, py] of artwork.cow.feet) {
    round(ctx, [px - 2.3, py - 1.6, 5.6, 3.4], 1, '#79634f')
  }
  oval(ctx, artwork.cow.coat, '#ebdbb5')
  oval(ctx, artwork.cow.shoulderSpot, '#5d4438', 0.2)
  oval(ctx, artwork.cow.flankSpot, '#5d4438', -0.3)
  oval(ctx, artwork.cow.ear, '#795748')
  oval(ctx, artwork.cow.head, '#d8c2a2')
  oval(ctx, artwork.cow.muzzle, '#c58d75')
  line(ctx, artwork.cow.tail, '#695143', 1)
  ctx.restore()
}

function abduction(ctx, random) {
  ground(ctx, random, '#bb8a62')
  smear(ctx, artwork.abduction.paddockDust, '#926a4a72')
  fence(ctx, artwork.abduction.paddockFence)
  shrubs(ctx, artwork.abduction.perimeterShrubs, random)
  smear(ctx, artwork.abduction.beamShadow, '#64564385', 0.2)
  oval(ctx, artwork.abduction.beamHalo, '#b6976a76', 0.22)
  oval(ctx, artwork.abduction.beamCenter, '#baa37587', 0.22)
  cow(ctx, ...artwork.abduction.cowInBeam)
  cow(ctx, ...artwork.abduction.secondCow)
  smear(ctx, artwork.abduction.saucerShadow, '#4c45336b')
  saucer(ctx, ...artwork.abduction.hoveringSaucer, random)
  flat(ctx, artwork.abduction.leanToRoof, palettes.wood, random, 2)
  sign(ctx, artwork.abduction.mooSign, 'MOO?', caution)
  floodlight(ctx, ...artwork.abduction.westFloodlight)
  floodlight(ctx, ...artwork.abduction.eastFloodlight)
}

function crashScar(ctx, random) {
  for (const [x, y, rx, ry] of artwork.crashScar.dustStreaks) {
    smear(ctx, [x, y, rx, ry], '#4d3a32a9', 0.5)
  }
  const { debrisCount, startX, startY, length, slope, spread, minimumSize, sizeRange, aspect, rotation, lightCycle } = SCAR
  for (let index = 0; index < debrisCount; index += 1) {
    const px = startX + random() * length
    const py = startY + (px - startX) * slope + (random() - HALF) * spread
    const size = minimumSize + random() * sizeRange
    oval(ctx, [px, py, size, size * aspect], index % lightCycle ? '#734d3ba5' : '#d9b182a8', rotation)
  }
}

function crash(ctx, random) {
  ground(ctx, random, '#bb8a62')
  smear(ctx, artwork.crash.siteDust, '#a4714a85')
  crashScar(ctx, random)
  fence(ctx, artwork.crash.westFence)
  fence(ctx, artwork.crash.eastFence)
  shrubs(ctx, artwork.crash.perimeterShrubs, random)
  smear(ctx, artwork.crash.saucerShadow, '#392c2b98', 0.3)
  saucer(ctx, ...artwork.crash.downedSaucer, random)
  polygon(ctx, artwork.crash.hullGash, '#483333')
  line(ctx, artwork.crash.gashRim, '#d7a47c', 1.1)
  sign(ctx, artwork.crash.incidentSign, 'INCIDENT 51-B', caution, 'monospace')
  for (const [x, y] of artwork.crash.safetyCones) cone(ctx, x, y)
  polygon(ctx, artwork.crash.westFragment, '#926387')
  polygon(ctx, artwork.crash.eastFragment, '#6e5267')
  car(ctx, artwork.crash.witnessCar, ['#a19b76', '#696b51'])
  floodlight(ctx, ...artwork.crash.eastFloodlight, true)
  floodlight(ctx, ...artwork.crash.westFloodlight)
}

export const base = [hangar, radar, moved, aliens, ufoParking, balloonDepot, abduction, crash]
