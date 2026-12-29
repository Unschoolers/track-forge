import {
  barrels, car, chalk, floodlight, glass, ground, line, linear, oval, palettes, polygon, rect, round,
  scatter, shrubs, sign, smear, text, tires, vent,
} from './desert-outposts-art.mjs'
import { canopy, concrete, fence, flat, pitched } from './desert-outposts-structures.mjs'

const sepia = ['#bd9c6e', '#4f3629']

function ghostGround(ctx, random, width = 73) {
  ground(ctx, random, '#bd8c63')
  smear(ctx, [128, 162, width, 74], '#a6735162')
  smear(ctx, [109, 200, 18, 33], '#d0a078b4', -0.12)
  smear(ctx, [136, 201, 18, 34], '#d0a07884', -0.12)
  shrubs(ctx, [[40, 131], [46, 179], [195, 60], [198, 99], [204, 153], [194, 207], [59, 71], [53, 193]], random)
}

function dryTimbers(ctx, x, y, count) {
  for (let index = 0; index < count; index += 1) {
    const left = x + index * 4
    line(ctx, [[left + 1, y + 1], [left + 1, y + 13]], '#453127', 3.5)
    line(ctx, [[left, y], [left, y + 12]], '#ad815a', 2.4)
    line(ctx, [[left - 0.6, y + 2], [left - 0.6, y + 9]], '#d1a36d', 0.7)
  }
}

function saloon(ctx, random) {
  ghostGround(ctx, random)
  fence(ctx, [[50, 159], [51, 119], [46, 111], [55, 83], [66, 68], [174, 66], [195, 93], [201, 162]])
  concrete(ctx, [59, 143, 133, 18], random)
  pitched(ctx, [61, 63, 133, 84], palettes.wood, random)
  pitched(ctx, [71, 75, 65, 70], palettes.plum, random, 0.39)
  canopy(ctx, [58, 142, 138, 17], palettes.wood, random)
  sign(ctx, [72, 110, 112, 29], 'DEAD END|SALOON', sepia, 'serif')
  glass(ctx, [82, 82, 22, 8])
  glass(ctx, [151, 80, 24, 8], false)
  vent(ctx, [171, 96, 12, 12])
  barrels(ctx, [[70, 167], [66, 173], [184, 168], [189, 175, '#857b64']])
  dryTimbers(ctx, 153, 168, 5)
  car(ctx, [91, 190, -0.18], ['#899576', '#624e43'], 'wreck')
  scatter(ctx, [70, 175, 128, 24], random, ['#5a3f2d52', '#e6be8975'], 90)
}

const wrecks = [
  [[71, 104, -0.23], ['#b17f58', '#825447']],
  [[125, 101, 0.17], ['#b05e48', '#714338']],
  [[173, 107, 0.25], ['#98826d', '#625248']],
  [[81, 142, 0.16], ['#b35b4e', '#783d35']],
  [[135, 141, -0.14], ['#8d9877', '#626449']],
  [[181, 149, 0.32], ['#bd9569', '#836344']],
  [[68, 181, -0.31], ['#7f9393', '#556365']],
  [[106, 181, 0.17], ['#9c718d', '#624c55']],
]

function graveyard(ctx, random) {
  ghostGround(ctx, random)
  fence(ctx, [[43, 186], [46, 89], [59, 67], [176, 64], [201, 80], [207, 117], [204, 182], [169, 201]])
  flat(ctx, [70, 60, 114, 28], palettes.plum, random)
  sign(ctx, [84, 67, 86, 14], 'RUST IN PEACE', sepia, 'serif')
  for (const [position, color] of wrecks) car(ctx, position, color, 'wreck')
  for (const [x, y] of [[70, 122], [153, 122], [157, 167], [54, 155], [91, 111], [179, 174]]) {
    smear(ctx, [x, y, 12, 6], '#4a3a307c', -0.25)
  }
  tires(ctx, [[185, 186, 6], [194, 181, 5], [199, 190, 4], [49, 103, 5], [47, 119, 4], [68, 91, 4]])
  barrels(ctx, [[169, 188], [159, 188, '#7a7770']])
  shrubs(ctx, [[128, 122], [167, 90], [156, 190], [55, 168], [99, 157], [182, 126]], random)
  floodlight(ctx, 188, 84)
}

function skeleton(ctx, x, y) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(-0.3)
  smear(ctx, [3, 0, 21, 12], '#4b362b92')
  const bone = '#dbcba5'
  line(ctx, [[-10, 1], [9, 1]], '#b8a580', 2.3)
  line(ctx, [[-7, -4], [-2, -10], [4, -10]], bone, 1.65)
  line(ctx, [[-7, 5], [-1, 9], [4, 8]], bone, 1.65)
  line(ctx, [[4, -2], [10, -5], [18, -3]], bone, 1.65)
  line(ctx, [[4, 3], [10, 6], [19, 6]], bone, 1.65)
  for (let left = -7; left < 3; left += 2.2) {
    line(ctx, [[left, -4.5], [left + 1.7, 1], [left, 5.3]], bone, 0.9)
  }
  oval(ctx, [-12, 1, 4.6, 4.6], '#e6d5ab')
  oval(ctx, [-14, -0.5, 1.25, 1.25], '#5b493e')
  oval(ctx, [-13.8, 2.8, 1.25, 1.25], '#5b493e')
  rect(ctx, [-9, -1, 1.8, 4], '#ceb894')
  ctx.restore()
}

function stillWaiting(ctx, random) {
  ghostGround(ctx, random, 68)
  concrete(ctx, [48, 114, 153, 70], random)
  round(ctx, [48, 135, 151, 38], 3.4, '#a58a70')
  scatter(ctx, [51, 136, 146, 39], random, ['#ddd0a885', '#59433765'], 310)
  pitched(ctx, [67, 83, 118, 57], palettes.plum, random, 0.43)
  sign(ctx, [82, 102, 86, 24], 'STILL WAITING|BUS STOP', sepia)
  glass(ctx, [72, 87, 18, 5])
  glass(ctx, [163, 87, 15, 5])
  round(ctx, [98, 145, 47, 14], 2, '#513b31')
  for (const y of [147, 151, 155]) rect(ctx, [100, y, 43, 2.2], '#ae7b53')
  skeleton(ctx, 122, 151)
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
  for (let index = 0; index < 32; index += 1) {
    const angle = index * Math.PI / 16
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    line(ctx, [[x + dx * 9, y + dy * 9], [x + dx * 39, y + dy * 39]], '#54274bb0', 0.85)
    line(ctx, [[x + dx * 9 - 0.9, y + dy * 9 - 0.9], [x + dx * 39 - 0.9, y + dy * 39 - 0.9]], '#e7a5c0ba', 0.75)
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
  dryTimbers(ctx, 70, 169, 4)
  barrels(ctx, [[86, 161], [99, 171], [183, 168, '#747763']])
  text(ctx, '1912', [111, 93, 8, 30], chalk, 'serif')
  floodlight(ctx, 153, 142)
  polygon(ctx, [[139, 184], [142, 189], [137, 189]], '#5d5147')
}

export const ghost = [saloon, graveyard, stillWaiting, tower]
