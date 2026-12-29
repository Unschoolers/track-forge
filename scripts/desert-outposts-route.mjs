import {
  asphalt, barrels, car, chalk, cone, floodlight, glass, ground, lamp, line, linear, oval, palettes,
  parking, polygon, rect, round, scatter, shadow, shrubs, sign, smear, text, tires, vent,
} from './desert-outposts-art.mjs'
import { badge, canopy, chevrons, concrete, fence, flat, pitched } from './desert-outposts-structures.mjs'

const oldRed = ['#dfaf76', '#6f392f']
const oldBlue = ['#d0be87', '#3c5658']
const oldGold = ['#cfaa63', '#4d3930']

function lot(ctx, random, box, entrance) {
  ground(ctx, random)
  asphalt(ctx, box, random, entrance)
  shrubs(ctx, [[34, 131], [44, 181], [218, 137], [216, 181], [194, 72], [50, 85]], random)
}

function skylights(ctx, points) {
  for (const [x, y, w] of points) glass(ctx, [x, y, w, 6])
}

function gas(ctx, random) {
  lot(ctx, random, [42, 77, 169, 126], 127)
  concrete(ctx, [57, 115, 143, 51], random)
  flat(ctx, [66, 57, 111, 45], palettes.sand, random)
  for (const x of [74, 162]) vent(ctx, [x, 65, 8, 10])
  skylights(ctx, [[94, 66, 24], [136, 66, 16]])
  sign(ctx, [80, 80, 82, 15], 'GAS & FURIOUS', oldRed)
  canopy(ctx, [58, 112, 136, 31], palettes.enamel, random, '#a55038')
  line(ctx, [[60, 137], [192, 137]], '#ecd395', 1.4)
  for (const x of [79, 127, 176]) {
    round(ctx, [x - 5, 152, 13, 7], 2, '#d6bc8e')
    round(ctx, [x - 3, 153, 8, 4], 1, '#8d4737')
    rect(ctx, [x + 1, 153, 2, 3], lamp)
  }
  car(ctx, [77, 174, 0.02], ['#c4914d', '#925936'])
  car(ctx, [176, 178, Math.PI / 2], ['#679b98', '#496867'])
  floodlight(ctx, 201, 161)
  badge(ctx, [199, 87, 11], ['#cda976', '#734735'])
  text(ctx, '66', [199, 88, 12, 17], chalk, 'serif')
}

function chickenBadge(ctx, x, y) {
  badge(ctx, [x, y, 13], ['#e1bb70', '#a45c3b'])
  oval(ctx, [x - 1, y + 1, 6.3, 7], '#eee1bc', 0.7)
  oval(ctx, [x + 2, y - 3, 4.6, 4.8], '#f4e6c5')
  oval(ctx, [x + 1.5, y - 7, 2.9, 2], '#a34a3b', 0.4)
  polygon(ctx, [[x + 5, y - 4], [x + 9, y - 2.4], [x + 5.1, y - 1.2]], '#eeb766')
  oval(ctx, [x + 3.9, y - 4.3, 0.85, 0.9], '#372d2e')
}

function pollos(ctx, random) {
  lot(ctx, random, [39, 82, 172, 118], 156)
  parking(ctx, [55, 153, 3])
  concrete(ctx, [55, 128, 147, 27], random)
  pitched(ctx, [52, 60, 100, 76], palettes.clay, random, 0.36)
  flat(ctx, [145, 75, 49, 63], palettes.enamel, random)
  skylights(ctx, [[65, 67, 21], [113, 67, 26], [155, 82, 16]])
  sign(ctx, [66, 96, 78, 30], 'LOS POLLOS|PNEUMÁTICOS', oldGold)
  chickenBadge(ctx, 170, 111)
  tires(ctx, [[54, 141, 6], [59, 144, 5], [182, 145, 5], [69, 145, 4], [175, 147, 4]])
  barrels(ctx, [[194, 145], [199, 150, '#588680']])
  car(ctx, [87, 171, -Math.PI / 2], ['#c9ab83', '#8a765f'])
  car(ctx, [47, 177, -1.3], ['#8b9b70', '#626a54'])
  floodlight(ctx, 203, 175, true)
}

function rim(ctx, x, y, radius) {
  badge(ctx, [x, y, radius], ['#433730', '#949692'])
  badge(ctx, [x, y, radius - 4], ['#b9ac94', '#4f4c49'])
  for (let index = 0; index < 8; index += 1) {
    const angle = index * Math.PI / 4
    line(ctx, [[x, y], [x + Math.cos(angle) * (radius - 5), y + Math.sin(angle) * (radius - 5)]], '#d1b99b', 1.8)
  }
  oval(ctx, [x, y, 4, 4], '#c8bfa7')
  oval(ctx, [x - 0.7, y - 0.7, 2.2, 2.2], '#655d55')
}

function lord(ctx, random) {
  lot(ctx, random, [45, 78, 166, 125], 116)
  pitched(ctx, [63, 56, 121, 83], palettes.enamel, random, 0.46)
  pitched(ctx, [144, 111, 55, 40], palettes.black, random)
  rim(ctx, 123, 86, 21)
  sign(ctx, [71, 115, 74, 15], 'LORD OF THE RIMS', oldGold, 'serif')
  skylights(ctx, [[71, 67, 21], [148, 67, 27], [154, 130, 23]])
  parking(ctx, [57, 155, 3])
  tires(ctx, [[202, 107, 6], [193, 97, 5], [205, 121, 8], [189, 157, 4], [196, 157, 6], [199, 166, 5]])
  car(ctx, [89, 173, 1.59], ['#bc7057', '#864637'])
  car(ctx, [155, 179, -0.11], ['#a3a38d', '#6d6f63'])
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
  lot(ctx, random, [43, 86, 171, 120], 153)
  fence(ctx, [[48, 169], [48, 94], [54, 76], [86, 70], [190, 70], [199, 83], [203, 111], [203, 169]])
  flat(ctx, [67, 64, 116, 60], palettes.plum, random)
  canopy(ctx, [77, 114, 94, 19], palettes.sand, random, '#936540')
  sign(ctx, [75, 77, 97, 29], 'TOW INFINITY|& BEYOND', ['#d1ad68', '#3c3e49'])
  skylights(ctx, [[122, 121, 27]])
  vent(ctx, [171, 107, 8, 9])
  towTruck(ctx, 151, 164)
  towTruck(ctx, 89, 184)
  barrels(ctx, [[61, 141], [61, 150], [67, 145, '#6f7975']])
  chevrons(ctx, [150, 185, 47, 5], '#d6b16b')
  for (const [x, y] of [[191, 159], [189, 171], [63, 176]]) cone(ctx, x, y)
  floodlight(ctx, 193, 117)
}

function pool(ctx, [x, y, w, h], random) {
  concrete(ctx, [x - 4, y - 4, w + 8, h + 8], random)
  round(ctx, [x, y, w, h], 8, '#527b79')
  round(ctx, [x + 2, y + 2, w - 4, h - 4], 7, linear(ctx, [x, y, x + w, y + h], ['#95c1b0', '#629fa0', '#427881']))
  for (let index = 0; index < 16; index += 1) {
    const px = x + 5 + random() * (w - 11)
    const py = y + 6 + random() * (h - 12)
    line(ctx, [[px - 3, py], [px, py - 0.7], [px + 3, py + 0.5]], '#dbedd68c', 0.9)
  }
  line(ctx, [[x + w - 6, y + 6], [x + w - 6, y + 12]], '#d5d1ae', 1.2)
  line(ctx, [[x + w - 10, y + 6], [x + w - 10, y + 12]], '#d5d1ae', 1.2)
}

function motel(ctx, random) {
  lot(ctx, random, [43, 83, 174, 123], 134)
  concrete(ctx, [72, 98, 104, 73], random)
  pitched(ctx, [43, 56, 163, 48], palettes.enamel, random)
  pitched(ctx, [45, 103, 34, 52], palettes.blue, random)
  pitched(ctx, [171, 103, 33, 52], palettes.blue, random)
  sign(ctx, [68, 74, 113, 24], 'MOTEL 404|ROOM NOT FOUND', ['#e0bb7e', '#643d3d'])
  skylights(ctx, [[54, 65, 18], [177, 65, 19], [53, 114, 18], [180, 116, 16], [53, 139, 18], [180, 139, 16]])
  pool(ctx, [99, 118, 50, 37], random)
  parking(ctx, [57, 162, 3])
  parking(ctx, [169, 162, 1])
  car(ctx, [86, 179, -1.56], ['#a9ae86', '#7e805f'])
  car(ctx, [179, 182, 1.58], ['#d7a15f', '#8d5d40'])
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
  lot(ctx, random, [39, 84, 176, 124], 114)
  concrete(ctx, [54, 137, 142, 19], random)
  dinerRoof(ctx, random)
  sign(ctx, [68, 87, 88, 28], 'THE FAST|AND THE HUNGRY', oldRed)
  badge(ctx, [175, 102, 13], ['#e4bb86', '#607c75'])
  oval(ctx, [175, 99, 8, 3.5], '#d39d53')
  rect(ctx, [168, 102, 14, 2], '#703c30')
  rect(ctx, [168, 104, 14, 1.5], '#a2a56e')
  oval(ctx, [175, 106, 7, 2.2], '#d39d53')
  skylights(ctx, [[76, 125, 24], [106, 125, 24], [139, 125, 29]])
  parking(ctx, [50, 155, 3])
  parking(ctx, [167, 155, 1])
  car(ctx, [81, 173, 1.53], ['#8da9a7', '#54716d'])
  car(ctx, [177, 174, -Math.PI / 2], ['#d4ad61', '#956836'])
  floodlight(ctx, 199, 178, true)
}

function museum(ctx, random) {
  lot(ctx, random, [44, 86, 167, 123], 119)
  concrete(ctx, [57, 72, 139, 84], random)
  pitched(ctx, [69, 58, 117, 78], palettes.blue, random)
  canopy(ctx, [55, 109, 145, 38], palettes.enamel, random, '#76613d')
  sign(ctx, [81, 69, 94, 28], 'ROUTE 66|MUSEUM OF MILES', oldBlue, 'serif')
  skylights(ctx, [[72, 115, 40], [137, 115, 45]])
  const stone = '#ceb68e'
  for (const [x, y] of [[63, 161], [97, 181], [162, 181], [192, 162]]) {
    round(ctx, [x - 14, y - 7, 28, 14], 3, stone)
    rect(ctx, [x - 8, y - 3, 16, 6], '#74513c')
    rect(ctx, [x - 6, y - 2, 12, 2], '#cfad71')
  }
  car(ctx, [163, 161, 0.13], ['#b06148', '#87463b'])
  floodlight(ctx, 200, 146)
  floodlight(ctx, 56, 148)
}

function driveIn(ctx, random) {
  lot(ctx, random, [40, 66, 178, 142], 128)
  fence(ctx, [[43, 153], [43, 91], [50, 65], [72, 61], [191, 61], [213, 75], [215, 157]])
  flat(ctx, [65, 64, 125, 32], palettes.black, random)
  canopy(ctx, [68, 94, 119, 20], palettes.plum, random)
  sign(ctx, [76, 70, 103, 22], 'REEL FAST DRIVE-IN', oldRed)
  for (const top of [122, 153]) {
    for (let left = 58; left < 198; left += 28) {
      line(ctx, [[left, top], [left + 18, top]], '#d2bda16c', 1.2)
      rect(ctx, [left + 7, top + 2, 3, 3], '#b4a290')
    }
  }
  car(ctx, [69, 139, -1.6], ['#5d8882', '#446460'])
  car(ctx, [127, 139, -1.52], ['#c89a66', '#8c6549'])
  car(ctx, [183, 163, -1.61], ['#9f624d', '#734738'])
  flat(ctx, [102, 175, 52, 25], palettes.enamel, random, 3)
  glass(ctx, [120, 179, 15, 6])
  floodlight(ctx, 50, 170)
  floodlight(ctx, 205, 166)
}

export const route = [gas, pollos, lord, tow, motel, diner, museum, driveIn]
