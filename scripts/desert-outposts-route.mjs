import {
  asphalt, barrels, car, cone, floodlight, glass, ground, lamp, line, linear, oval, palettes,
  parking, polygon, rect, round, scatter, shadow, shrubs, sign, smear, text, tires, vent,
} from './desert-outposts-art.mjs'
import { badge, canopy, chevrons, concrete, fence, flat, pitched } from './desert-outposts-structures.mjs'
import routeGeometry from './desert-outposts-route.json' with { type: 'json' }

const oldRed = ['#ffd392', '#73352e', '#fff2d2']
const oldBlue = ['#eac884', '#354f54', '#fff2d2']
const oldGold = ['#f0be60', '#4d352c', '#fff3d1']

function lot(ctx, random, box) {
  ground(ctx, random)
  asphalt(ctx, box, random)
  shrubs(ctx, [[34, 131], [44, 181], [218, 137], [216, 181], [194, 72], [50, 85]], random)
}

function skylights(ctx, points) {
  for (const [x, y, w] of points) glass(ctx, [x, y, w, 6])
}

function checkers(ctx, [x, y, count], colors) {
  const tile = 5
  for (let column = 0; column < count; column += 1) {
    rect(ctx, [x + column * tile, y, tile, tile], colors[column % colors.length])
    rect(ctx, [x + column * tile, y + tile, tile, tile], colors[(column + 1) % colors.length])
  }
}

function pump(ctx, x, y) {
  round(ctx, [x - 12, y - 6, 24, 13], 4, '#e9d0a6')
  round(ctx, [x - 8, y - 4.5, 14, 9], 2, '#984339')
  rect(ctx, [x - 5, y - 2.9, 5, 5.5], '#efe2bd')
  line(ctx, [[x + 3, y - 3], [x + 8, y - 1], [x + 7, y + 4], [x + 3, y + 3]], '#3e3432', 1.3)
}

function roadShield(ctx, x, y) {
  const shield = routeGeometry.shield.outline
  const shape = shield.map(([dx, dy]) => [x + dx, y + dy])
  polygon(ctx, shape, '#463532')
  const innerScale = 0.86
  const lettering = { size: 17, width: 22 }
  polygon(ctx, shield.map(([dx, dy]) => [x + dx * innerScale, y + dy * innerScale]), '#ffedc3')
  text(ctx, '66', [x, y + 1, lettering.size, lettering.width], '#563933', 'serif')
}

function gas(ctx, random) {
  lot(ctx, random, [42, 77, 169, 126])
  concrete(ctx, [57, 115, 143, 51], random)
  flat(ctx, [66, 57, 111, 45], palettes.sand, random)
  for (const x of [74, 162]) vent(ctx, [x, 65, 8, 10])
  skylights(ctx, [[94, 66, 24], [136, 66, 16]])
  sign(ctx, [75, 78, 94, 18], 'GAS & FURIOUS', oldRed)
  canopy(ctx, [55, 109, 139, 32], palettes.enamel, random, '#823b3d')
  checkers(ctx, [59, 126, 26], ['#f4e4c7', '#563936'])
  pump(ctx, 83, 151)
  pump(ctx, 145, 151)
  car(ctx, [77, 181, 0.04], ['#d29c4f', '#865333'])
  car(ctx, [177, 176, Math.PI / 2], ['#77a9a4', '#466969'])
  floodlight(ctx, 201, 161)
  roadShield(ctx, 199, 85)
}

function chickenBadge(ctx, x, y) {
  ctx.save()
  ctx.translate(x, y)
  const badgeScale = 1.45
  ctx.scale(badgeScale, badgeScale)
  const chicken = routeGeometry.chicken
  badge(ctx, chicken.badge, ['#f8d28b', '#71362a'])
  oval(ctx, chicken.body, '#eee1bc', chicken.bodyTurn)
  oval(ctx, chicken.head, '#f4e6c5')
  oval(ctx, chicken.comb, '#a34a3b', chicken.combTurn)
  polygon(ctx, chicken.beak, '#eeb766')
  oval(ctx, chicken.eye, '#372d2e')
  ctx.restore()
}

function pollos(ctx, random) {
  lot(ctx, random, [39, 82, 172, 118])
  concrete(ctx, [55, 128, 147, 27], random)
  parking(ctx, [59, 153, 2])
  pitched(ctx, [52, 60, 100, 76], palettes.clay, random, 0.36)
  flat(ctx, [145, 75, 49, 63], palettes.enamel, random)
  skylights(ctx, [[65, 67, 21], [113, 67, 26], [155, 82, 16]])
  sign(ctx, [58, 91, 90, 35], 'LOS POLLOS|PNEUMÁTICOS', oldGold)
  chickenBadge(ctx, 170, 108)
  checkers(ctx, [60, 129, 17], ['#e9c27a', '#563c33'])
  tires(ctx, [[171, 151, 8], [184, 155, 7], [191, 146, 6]])
  car(ctx, [86, 178, -Math.PI / 2], ['#e9bb7c', '#977456'])
  floodlight(ctx, 203, 175, true)
}

function rim(ctx, x, y, radius) {
  badge(ctx, [x, y, radius], ['#433730', '#949692'])
  badge(ctx, [x, y, radius - 4], ['#b9ac94', '#4f4c49'])
  const spoke = { count: 8, halfTurns: 4, inset: 5, width: 1.8 }
  for (let index = 0; index < spoke.count; index += 1) {
    const angle = index * Math.PI / spoke.halfTurns
    const reach = radius - spoke.inset
    line(ctx, [[x, y], [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach]], '#d1b99b', spoke.width)
  }
  oval(ctx, [x, y, 4, 4], '#c8bfa7')
  oval(ctx, [x - 0.7, y - 0.7, 2.2, 2.2], '#655d55')
}

function lord(ctx, random) {
  lot(ctx, random, [45, 78, 166, 125])
  pitched(ctx, [63, 56, 121, 83], palettes.enamel, random, 0.46)
  pitched(ctx, [144, 111, 55, 40], palettes.black, random)
  rim(ctx, 123, 86, 25)
  sign(ctx, [69, 115, 84, 19], 'LORD OF THE RIMS', oldGold, 'serif')
  skylights(ctx, [[71, 67, 21], [148, 67, 27], [154, 130, 23]])
  parking(ctx, [65, 155, 2])
  tires(ctx, [[203, 109, 8], [193, 97, 6], [205, 126, 9]])
  car(ctx, [79, 180, 1.59], ['#d37d61', '#864637'])
  chevrons(ctx, [144, 155, 52, 5], '#d2a65e')
  floodlight(ctx, 200, 189)
}

function towTruck(ctx, x, y) {
  smear(ctx, [x + 6, y + 5, 30, 15], '#29222395')
  round(ctx, [x - 29, y - 8, 57, 16], 3, '#302a2a')
  round(ctx, [x - 28, y - 7, 35, 14], 1, '#5d5450')
  round(ctx, [x + 5, y - 8, 23, 16], 2.5, '#a76b3c')
  round(ctx, [x + 6, y - 7.6, 19, 13], 2.3, '#d39956')
  rect(ctx, [x + 18, y - 6, 4, 12], '#435150')
  line(ctx, [[x - 25, y - 5], [x + 2, y - 5]], '#b09c82', 1.1)
  line(ctx, [[x - 25, y + 5], [x + 2, y + 5]], '#b09c82', 1.1)
  line(ctx, [[x + 6, y], [x - 22, y], [x - 30, y + 4]], '#bc8952', 2.75)
  rect(ctx, [x + 7, y - 5, 3, 10], lamp)
}

function tow(ctx, random) {
  lot(ctx, random, [43, 86, 171, 120])
  fence(ctx, [[48, 169], [48, 94], [54, 76], [86, 70], [190, 70], [199, 83], [203, 111], [203, 169]])
  flat(ctx, [67, 64, 116, 60], palettes.plum, random)
  canopy(ctx, [77, 114, 94, 19], palettes.sand, random, '#936540')
  sign(ctx, [75, 77, 97, 29], 'TOW INFINITY|& BEYOND', ['#d1ad68', '#3c3e49'])
  skylights(ctx, [[122, 121, 27]])
  vent(ctx, [171, 107, 8, 9])
  towTruck(ctx, 170, 170)
  car(ctx, [76, 166, -0.2], ['#927863', '#624c43'], 'wreck')
  barrels(ctx, [[61, 141], [61, 150], [67, 145, '#6f7975']])
  chevrons(ctx, [149, 185, 49, 6], '#d6b16b')
  for (const [x, y] of [[199, 153], [62, 185]]) cone(ctx, x, y)
  floodlight(ctx, 193, 117)
}

function pool(ctx, [x, y, w, h], random) {
  concrete(ctx, [x - 4, y - 4, w + 8, h + 8], random)
  round(ctx, [x, y, w, h], 14, '#ede0b7')
  round(ctx, [x + 2, y + 2, w - 4, h - 4], 12, linear(ctx, [x, y, x + w, y + h], ['#9dd7bd', '#58abb0', '#34798f']))
  const ripple = { count: 16, insetX: 5, insetY: 6, trimX: 11, trimY: 12, reach: 3, crest: 0.7, trough: 0.5, width: 0.9 }
  for (let index = 0; index < ripple.count; index += 1) {
    const px = x + ripple.insetX + random() * (w - ripple.trimX)
    const py = y + ripple.insetY + random() * (h - ripple.trimY)
    line(ctx, [[px - ripple.reach, py], [px, py - ripple.crest], [px + ripple.reach, py + ripple.trough]], '#dbedd68c', ripple.width)
  }
  line(ctx, [[x + w - 6, y + 6], [x + w - 6, y + 12]], '#d5d1ae', 1.2)
  line(ctx, [[x + w - 10, y + 6], [x + w - 10, y + 12]], '#d5d1ae', 1.2)
}

function motel(ctx, random) {
  lot(ctx, random, [43, 83, 174, 123])
  concrete(ctx, [72, 98, 104, 73], random)
  pitched(ctx, [43, 56, 163, 48], palettes.enamel, random)
  pitched(ctx, [45, 103, 34, 52], palettes.blue, random)
  pitched(ctx, [171, 103, 33, 52], palettes.blue, random)
  sign(ctx, [62, 69, 124, 27], 'MOTEL 404|ROOM NOT FOUND', ['#e0bb7e', '#643d3d'])
  skylights(ctx, [[54, 65, 18], [177, 65, 19], [53, 114, 18], [180, 116, 16], [53, 139, 18], [180, 139, 16]])
  checkers(ctx, [82, 103, 18], ['#e9ddbf', '#496158'])
  pool(ctx, [88, 119, 73, 43], random)
  parking(ctx, [56, 162, 2])
  parking(ctx, [166, 162, 1])
  car(ctx, [82, 184, -0.12], ['#d8a267', '#8d5d40'])
  floodlight(ctx, 199, 191)
}

function dinerRoof(ctx, random) {
  const box = [48, 69, 151, 72]
  shadow(ctx, box, 16)
  const [x, y, w, h] = box
  round(ctx, box, 17, '#724348')
  round(ctx, [x + 2, y + 2, w - 4, h - 4], 16,
    linear(ctx, [x, y, x, y + h], ['#d3b59a', '#edd8bf', '#b6b5a5', '#858a80']))
  round(ctx, [x + 5, y + 10, w - 10, h - 21], 10,
    linear(ctx, [x, y, x, y + h], ['#d96dcd', '#e273d6', '#a04296']))
  line(ctx, [[x + 17, y + 8], [x + w - 17, y + 8]], '#f5e3bf', 1.2)
  line(ctx, [[x + 17, y + h - 7], [x + w - 17, y + h - 7]], '#573d39', 2)
  scatter(ctx, [x + 10, y + 9, w - 20, h - 18], random, ['#60423c55', '#fff9dc7c'], 710)
  for (let left = x + 16; left < x + w - 10; left += 15) {
    oval(ctx, [left, y + 6, 0.8, 0.8], '#615148')
    oval(ctx, [left, y + h - 5, 0.8, 0.8], '#e8cfaa')
  }
}

function diner(ctx, random) {
  lot(ctx, random, [39, 84, 176, 124])
  concrete(ctx, [54, 137, 142, 19], random)
  dinerRoof(ctx, random)
  sign(ctx, [68, 87, 88, 28], 'THE FAST|AND THE HUNGRY', oldRed)
  badge(ctx, [175, 100, 17], ['#f9d085', '#603f39'])
  oval(ctx, [175, 96, 11, 5.5], '#f2b35c')
  rect(ctx, [164, 101, 22, 3.7], '#79422a')
  rect(ctx, [164, 105, 21, 2.8], '#94a463')
  oval(ctx, [175, 108, 10, 3.5], '#e3a554')
  checkers(ctx, [63, 125, 25], ['#f0e0ba', '#593735'])
  parking(ctx, [55, 154, 2])
  parking(ctx, [163, 154, 1])
  car(ctx, [70, 179, 1.53], ['#8da9a7', '#54716d'])
  car(ctx, [177, 177, -Math.PI / 2], ['#d4ad61', '#956836'])
  floodlight(ctx, 199, 178, true)
}

function museum(ctx, random) {
  lot(ctx, random, [44, 86, 167, 123])
  concrete(ctx, [57, 72, 139, 84], random)
  pitched(ctx, [69, 58, 117, 78], palettes.blue, random)
  canopy(ctx, [55, 109, 145, 38], palettes.enamel, random, '#76613d')
  sign(ctx, [81, 69, 94, 28], 'ROUTE 66|MUSEUM OF MILES', oldBlue, 'serif')
  checkers(ctx, [63, 132, 26], ['#f2dfbf', '#466465'])
  roadShield(ctx, 103, 119)
  roadShield(ctx, 151, 119)
  concrete(ctx, [58, 151, 53, 34], random)
  concrete(ctx, [150, 151, 54, 34], random)
  car(ctx, [84, 168, -0.03], ['#d6a75f', '#886113'])
  car(ctx, [174, 168, 0.03], ['#b76949', '#87463b'])
  floodlight(ctx, 200, 146)
  floodlight(ctx, 56, 148)
}

function driveIn(ctx, random) {
  lot(ctx, random, [40, 66, 178, 142])
  fence(ctx, [[43, 153], [43, 91], [50, 65], [72, 61], [191, 61], [213, 75], [215, 157]])
  flat(ctx, [65, 64, 125, 32], palettes.black, random)
  canopy(ctx, [68, 94, 119, 20], palettes.plum, random)
  sign(ctx, [76, 70, 103, 22], 'REEL FAST DRIVE-IN', oldRed)
  checkers(ctx, [72, 101, 22], ['#e9dfc3', '#54444e'])
  const stall = { top: 122, bottom: 177, stripe: 1.4, speakerTop: 124, speakerOffset: 5, speakerSize: 5 }
  for (const left of [56, 90, 155, 189]) {
    line(ctx, [[left, stall.top], [left, stall.bottom]], '#d2bda188', stall.stripe)
    rect(ctx, [left + stall.speakerOffset, stall.speakerTop, stall.speakerSize, stall.speakerSize], '#b4a290')
  }
  car(ctx, [72, 150, -1.55], ['#7aa9a2', '#446460'])
  car(ctx, [175, 155, -1.58], ['#c89a66', '#8c6549'])
  flat(ctx, [58, 179, 48, 24], palettes.enamel, random, 3)
  glass(ctx, [72, 184, 20, 6])
  floodlight(ctx, 50, 170)
  floodlight(ctx, 205, 166)
}

export const route = [gas, pollos, lord, tow, motel, diner, museum, driveIn]
