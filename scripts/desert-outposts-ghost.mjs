import {
  barrels, car, chalk, floodlight, glass, ground, line, linear, oval, palettes, polygon, rect, round,
  scatter, shrubs, sign, smear, tires, vent,
} from './desert-outposts-art.mjs'
import { concrete, fence, flat, pitched } from './desert-outposts-structures.mjs'
import ghostGeometry from './desert-outposts-ghost.json' with { type: 'json' }

const sepia = ['#c9a370', '#563a26', '#f9e4b4']

function ghostGround(ctx, random, width = 73) {
  ground(ctx, random, '#bd8c63')
  smear(ctx, [128, 162, width, 74], '#a6735162')
  smear(ctx, [109, 200, 18, 33], '#d0a078b4', -0.12)
  smear(ctx, [136, 201, 18, 34], '#d0a07884', -0.12)
  shrubs(ctx, [[40, 131], [46, 179], [195, 60], [198, 99], [204, 153], [194, 207], [59, 71], [53, 193]], random)
}

function boardwalk(ctx, [x, y, count, depth], random) {
  const timber = ['#a97b52', '#8c613e', '#b68a5c', '#714b33']
  const plank = { spacing: 5, width: 4.1, jitter: 4, halfJitter: 2, missingEvery: 11, missingAt: 7 }
  const grain = { width: 0.8, topInset: 3, bottomInset: 2 }
  const shadowDepth = 0.55
  const shadowY = y + depth * shadowDepth
  line(ctx, [[x, shadowY], [x + count * plank.spacing, shadowY]], '#51392d8b', depth + 1)
  for (let index = 0; index < count; index += 1) {
    if (index % plank.missingEvery === plank.missingAt) continue
    const left = x + index * plank.spacing
    const offset = random() * plank.jitter - plank.halfJitter
    line(ctx, [[left, y + offset], [left + offset, y + depth]], timber[index % timber.length], plank.width)
    line(ctx, [[left - 1, y + grain.topInset], [left + offset - 1, y + depth - grain.bottomInset]], '#e7bb8277', grain.width)
  }
}

function well(ctx, x, y) {
  smear(ctx, [x + 5, y + 7, 25, 22], '#4a342b93')
  oval(ctx, [x, y, 17, 17], '#725540')
  oval(ctx, [x, y, 15, 15], '#c6a780')
  oval(ctx, [x, y, 10, 10], '#4a382f')
  oval(ctx, [x, y, 6, 6], '#655c52')
  for (const [dx, dy] of ghostGeometry.wellCapstones) {
    oval(ctx, [x + dx, y + dy, 3.3, 2.5], '#d2b48c')
  }
  line(ctx, [[x - 13, y - 5], [x + 13, y - 5]], '#6d4e34', 3)
}

function cart(ctx, x, y) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(-0.32)
  smear(ctx, [0, 3, 23, 15], '#51382c85')
  round(ctx, [-14, -8, 23, 17], 2, '#5f422f')
  rect(ctx, [-13, -6, 21, 13], '#9e704b')
  for (const top of [-4, 1, 5]) line(ctx, [[-13, top], [8, top]], '#d5a875', 0.7)
  for (const top of [-10, 10]) line(ctx, [[-6, top], [4, top]], '#493a30', 2.7)
  line(ctx, [[5, -6], [20, -4]], '#8a6544', 2.3)
  line(ctx, [[5, 6], [20, 4]], '#8a6544', 2.3)
  ctx.restore()
}

function saloon(ctx, random) {
  ghostGround(ctx, random)
  fence(ctx, [[50, 156], [51, 119], [46, 111], [55, 83], [66, 68], [174, 66], [195, 93], [201, 149]])
  ctx.save()
  ctx.translate(126, 103)
  ctx.rotate(-0.065)
  pitched(ctx, [-70, -42, 132, 85], palettes.wood, random)
  pitched(ctx, [-52, -56, 67, 70], palettes.plum, random, 0.39)
  boardwalk(ctx, [-71, 47, 27, 16], random)
  sign(ctx, [-51, 13, 95, 26], 'DEAD END|SALOON', sepia, 'serif')
  vent(ctx, [44, -20, 11, 14])
  ctx.restore()
  barrels(ctx, [[57, 170], [64, 174]])
  cart(ctx, 80, 190)
  well(ctx, 176, 181)
}

const wrecks = [
  [[75, 111, -0.42], ['#b88358', '#825447']],
  [[171, 106, 0.3], ['#b05e48', '#714338']],
  [[80, 157, 0.16], ['#a65e4e', '#783d35']],
  [[168, 153, -0.14], ['#8d9877', '#626449']],
]

function graveyard(ctx, random) {
  ghostGround(ctx, random)
  fence(ctx, [[43, 186], [46, 89], [59, 67], [176, 64], [201, 80], [207, 117], [204, 182], [169, 201]])
  boardwalk(ctx, [72, 84, 24, 9], random)
  flat(ctx, [65, 56, 124, 28], palettes.plum, random)
  sign(ctx, [77, 62, 100, 16], 'RUST IN PEACE', sepia, 'serif')
  for (const [position, color] of wrecks) car(ctx, position, color, 'wreck')
  for (const [x, y] of [[70, 122], [153, 122], [157, 167], [54, 155], [91, 111], [179, 174]]) {
    smear(ctx, [x, y, 12, 6], '#4a3a307c', -0.25)
  }
  tires(ctx, [[185, 186, 7], [195, 181, 6], [47, 122, 6]])
  barrels(ctx, [[169, 188], [159, 188, '#7a7770']])
  shrubs(ctx, [[128, 122], [167, 90], [156, 190], [55, 168], [99, 157], [182, 126]], random)
  floodlight(ctx, 188, 84)
}

function skeleton(ctx, x, y) {
  ctx.save()
  ctx.translate(x, y)
  const pose = { angle: -0.3, scale: 1.63 }
  ctx.rotate(pose.angle)
  ctx.scale(pose.scale, pose.scale)
  const anatomy = ghostGeometry.skeleton
  smear(ctx, anatomy.shadow, '#4b362b92')
  const bone = '#dbcba5'
  line(ctx, anatomy.spine, '#b8a580', anatomy.spineWidth)
  for (const limb of [...anatomy.arms, ...anatomy.legs]) line(ctx, limb, bone, anatomy.limbWidth)
  const ribs = { left: -7, right: 3, spacing: 2.2, top: -4.5, bottom: 5.3, bend: 1.7, width: 0.9 }
  for (let left = ribs.left; left < ribs.right; left += ribs.spacing) {
    line(ctx, [[left, ribs.top], [left + ribs.bend, 1], [left, ribs.bottom]], bone, ribs.width)
  }
  oval(ctx, anatomy.skull, '#e6d5ab')
  for (const eye of anatomy.eyeSockets) oval(ctx, eye, '#5b493e')
  rect(ctx, anatomy.jaw, '#ceb894')
  ctx.restore()
}

function stillWaiting(ctx, random) {
  ghostGround(ctx, random, 68)
  concrete(ctx, [48, 114, 153, 70], random)
  round(ctx, [48, 135, 151, 38], 3.4, '#a58a70')
  scatter(ctx, [51, 136, 146, 39], random, ['#ddd0a885', '#59433765'], 310)
  pitched(ctx, [67, 83, 118, 57], palettes.plum, random, 0.43)
  sign(ctx, [75, 98, 102, 31], 'STILL WAITING|BUS STOP', sepia)
  glass(ctx, [72, 87, 18, 5])
  glass(ctx, [163, 87, 15, 5])
  round(ctx, [91, 143, 62, 25], 2, '#513b31')
  const slats = { start: 146, end: 164, spacing: 6, x: 93, width: 58, height: 2.7 }
  for (let y = slats.start; y <= slats.end; y += slats.spacing) {
    rect(ctx, [slats.x, y, slats.width, slats.height], '#ae7b53')
  }
  skeleton(ctx, 121, 154)
  round(ctx, [58, 155, 13, 11], 1.3, '#5f4f42')
  line(ctx, [[54, 173], [196, 173]], '#dac394', 1.3)
  line(ctx, [[105, 174], [97, 220]], '#ae907563', 2)
  line(ctx, [[140, 174], [148, 220]], '#ae907563', 2)
  barrels(ctx, [[178, 148, '#827f66']])
  shrubs(ctx, [[60, 141], [68, 177], [185, 135], [199, 170], [169, 188]], random)
  floodlight(ctx, 195, 156)
}

function tankLid(ctx, x, y, random) {
  const radius = 40
  oval(ctx, [x + 4, y + 4, radius + 2, radius + 2], '#46342d')
  oval(ctx, [x, y, radius + 2, radius + 2], '#6c4637')
  oval(ctx, [x, y, radius, radius], linear(ctx, [x - 40, y - 40, x + 40, y + 39],
    ['#d587c6', '#b155a5', '#934387', '#713367']))
  const seams = { count: 32, halfTurns: 16, start: 9, end: 39, highlightOffset: 0.9 }
  for (let index = 0; index < seams.count; index += 1) {
    const angle = index * Math.PI / seams.halfTurns
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    const { start, end, highlightOffset } = seams
    const seamWidth = 0.85
    const highlightWidth = 0.75
    line(ctx, [[x + dx * start, y + dy * start], [x + dx * end, y + dy * end]], '#54274bb0', seamWidth)
    line(ctx, [[x + dx * start - highlightOffset, y + dy * start - highlightOffset],
      [x + dx * end - highlightOffset, y + dy * end - highlightOffset]], '#e7a5c0ba', highlightWidth)
  }
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, 39, 0, Math.PI * 2)
  ctx.clip()
  scatter(ctx, [x - 39, y - 39, 78, 78], random, ['#49312c77', '#fff1d061', '#94614549'], 1140)
  ctx.restore()
  oval(ctx, [x, y, 9, 9], '#704e3c')
  oval(ctx, [x - 0.7, y - 0.9, 7.5, 7.5], '#ad865e')
  line(ctx, [[x - 4, y + 1], [x + 4, y + 1]], '#684b3b', 1)
}

function tower(ctx, random) {
  ghostGround(ctx, random, 64)
  fence(ctx, [[50, 174], [52, 104], [67, 80], [167, 69], [192, 102], [199, 167], [183, 186]])
  for (const [x, y] of [[77, 112], [152, 108], [80, 160], [156, 157]]) {
    rect(ctx, [x - 4, y - 4, 8, 8], '#a29178')
    line(ctx, [[x, y], [x + 47, y + 31]], '#583c3068', 3.2)
  }
  smear(ctx, [158, 151, 53, 39], '#563a2e6b', 0.32)
  oval(ctx, [155, 145, 41, 33], '#563a2e81')
  line(ctx, [[86, 157], [132, 158], [132, 182]], '#655247', 3.2)
  line(ctx, [[85, 156], [131, 157], [131, 181]], '#af9475', 1.05)
  tankLid(ctx, 114, 107, random)
  sign(ctx, [83, 116, 62, 22], 'LAST DROP|WATER CO.', sepia, 'serif')
  pitched(ctx, [138, 156, 36, 27], palettes.wood, random)
  cart(ctx, 75, 182)
  barrels(ctx, [[86, 161], [99, 171], [183, 168, '#747763']])
  const emblem = ghostGeometry.tankEmblem
  polygon(ctx, emblem.drop, chalk)
  line(ctx, emblem.contour, '#a17d68', emblem.contourWidth)
  floodlight(ctx, 153, 142)
  polygon(ctx, [[139, 184], [142, 189], [137, 189]], '#5d5147')
}

export const ghost = [saloon, graveyard, stillWaiting, tower]
