import {
  asphalt, barrels, car, chalk, cone, floodlight, glass, ground, lamp, line, linear, oval, palettes, parking,
  polygon, rect, round, scatter, shrubs, sign, smear, text, vent,
} from './desert-outposts-art.mjs'
import { chevrons, concrete, fence, flat, pitched } from './desert-outposts-structures.mjs'

const military = ['#b5ae84', '#3e463a']
const caution = ['#d1a96a', '#4e4030']
const yard = [[39, 164], [39, 95], [54, 69], [93, 54], [169, 56], [200, 67], [218, 97], [217, 159], [188, 184]]

function compound(ctx, random, entrance = 128) {
  ground(ctx, random, '#b88b65')
  asphalt(ctx, [46, 65, 166, 139], random, entrance)
  fence(ctx, yard)
  shrubs(ctx, [[40, 138], [47, 174], [56, 190], [196, 75], [202, 175], [216, 158], [218, 115]], random)
}

function landingRing(ctx, x, y, radius) {
  oval(ctx, [x + 1, y + 2, radius, radius], '#52443e8c')
  oval(ctx, [x, y, radius, radius], '#bdb19c')
  oval(ctx, [x, y, radius - 2.1, radius - 2.1], '#878279')
  oval(ctx, [x, y, radius - 5.8, radius - 5.8], '#ada38d')
  oval(ctx, [x, y, radius - 7.1, radius - 7.1], '#8a8077')
  for (let index = 0; index < 8; index += 1) {
    const angle = index * Math.PI / 4
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    line(ctx, [[x + dx * (radius - 5), y + dy * (radius - 5)],
      [x + dx * (radius - 1), y + dy * (radius - 1)]], '#565049', 0.95)
  }
}

function hangar(ctx, random) {
  compound(ctx, random)
  concrete(ctx, [50, 131, 152, 45], random)
  pitched(ctx, [47, 64, 86, 80], palettes.enamel, random, 0.49)
  pitched(ctx, [145, 81, 59, 64], palettes.olive, random, 0.51)
  for (const [x, y, w] of [[58, 75, 16], [78, 75, 16], [98, 75, 16], [157, 91, 17], [177, 91, 17]]) {
    glass(ctx, [x, y, w, 5])
  }
  sign(ctx, [60, 107, 60, 25], 'AREA 51|HANGAR 01', military, 'monospace')
  text(ctx, '02', [175, 126, 18, 36], '#e4d1a1', 'monospace')
  chevrons(ctx, [49, 145, 82, 6], '#d4a75b')
  chevrons(ctx, [147, 146, 55, 6], '#d4a75b')
  line(ctx, [[86, 154], [86, 189], [126, 189]], '#dbbf7d9c', 1.5)
  line(ctx, [[175, 155], [175, 189], [135, 189]], '#dbbf7d9c', 1.5)
  car(ctx, [63, 175, 1.57], ['#8b9274', '#5b6554'])
  barrels(ctx, [[199, 158, '#8b774d'], [193, 164, '#7d846d']])
  floodlight(ctx, 198, 179, true)
}

function dish(ctx, x, y, random) {
  smear(ctx, [x + 19, y + 18, 45, 38], '#302d2a96', 0.4)
  oval(ctx, [x + 5, y + 4, 41, 41], '#504547')
  oval(ctx, [x, y, 40, 40], '#d3ba98')
  oval(ctx, [x, y, 38, 38], linear(ctx, [x - 38, y - 30, x + 33, y + 34],
    ['#797e75', '#a4aba1', '#d2cfc0', '#756e62']))
  oval(ctx, [x - 6, y - 8, 27, 27], linear(ctx, [x - 33, y - 27, x + 15, y + 20],
    ['#747d76', '#8d9994', '#c5c9ae']))
  for (let index = 0; index < 16; index += 1) {
    const angle = index * Math.PI / 8
    line(ctx, [[x - 4, y - 6], [x + 38 * Math.cos(angle), y + 38 * Math.sin(angle)]], '#4c534f77', 0.68)
  }
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, 37, 0, 2 * Math.PI)
  ctx.clip()
  scatter(ctx, [x - 36, y - 36, 72, 72], random, ['#5e584958', '#f3ecd166'], 650)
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
  compound(ctx, random, 118)
  landingRing(ctx, 102, 119, 47)
  dish(ctx, 96, 108, random)
  flat(ctx, [149, 99, 55, 68], palettes.plum, random)
  sign(ctx, [153, 118, 47, 29], 'RADAR|LISTENING', military, 'monospace')
  glass(ctx, [157, 106, 31, 6])
  vent(ctx, [188, 151, 10, 10])
  line(ctx, [[105, 154], [120, 163], [146, 163]], '#af9569', 1.7)
  barrels(ctx, [[161, 176, '#939175'], [172, 180, '#7c6a50']])
  floodlight(ctx, 69, 175)
  floodlight(ctx, 205, 174)
  chevrons(ctx, [70, 190, 43, 5], '#cab079')
}

function moved(ctx, random) {
  compound(ctx, random)
  flat(ctx, [54, 67, 142, 77], palettes.enamel, random)
  vent(ctx, [64, 75, 20, 11])
  vent(ctx, [175, 75, 12, 11])
  glass(ctx, [94, 75, 31, 6])
  glass(ctx, [131, 75, 31, 6])
  sign(ctx, [68, 93, 113, 27], 'AREA 52|WE MOVED', military, 'monospace')
  polygon(ctx, [[98, 126], [131, 126], [131, 121], [143, 131], [131, 140], [131, 135], [98, 135]], '#e5cc99')
  concrete(ctx, [67, 147, 116, 27], random)
  chevrons(ctx, [65, 146, 122, 5], '#ccb67e')
  car(ctx, [84, 164, -0.07], ['#aaa08e', '#726c62'])
  parking(ctx, [163, 158, 1])
  for (const [x, y] of [[68, 180], [79, 185], [193, 165]]) cone(ctx, x, y)
  floodlight(ctx, 54, 157)
  floodlight(ctx, 209, 150)
}

function alien(ctx, x, y) {
  oval(ctx, [x + 0.8, y + 1.1, 14, 14], '#3b3932')
  oval(ctx, [x, y, 14, 14], '#d1bc84')
  polygon(ctx, [[x - 8, y - 5], [x - 5, y - 8], [x + 5, y - 8], [x + 8, y - 5],
    [x + 7, y + 3], [x, y + 9], [x - 7, y + 3]], '#749279')
  oval(ctx, [x - 4, y, 3, 1.55], '#283a36', 0.56)
  oval(ctx, [x + 4, y, 3, 1.55], '#283a36', -0.56)
  line(ctx, [[x - 2, y + 5], [x + 2, y + 5]], '#383d35', 0.85)
}

function aliens(ctx, random) {
  compound(ctx, random, 143)
  pitched(ctx, [48, 70, 106, 73], palettes.olive, random, 0.49)
  pitched(ctx, [150, 104, 54, 49], palettes.plum, random)
  sign(ctx, [57, 83, 88, 29], 'DEFINITELY|NOT ALIENS', military, 'monospace')
  glass(ctx, [67, 130, 21, 6])
  glass(ctx, [97, 130, 21, 6])
  alien(ctx, 177, 128)
  concrete(ctx, [64, 148, 72, 34], random)
  chevrons(ctx, [67, 174, 66, 5])
  flat(ctx, [150, 156, 37, 22], palettes.enamel, random, 2)
  vent(ctx, [174, 160, 9, 12])
  car(ctx, [92, 161, 0.1], ['#b6a68d', '#7a7263'])
  floodlight(ctx, 197, 167, true)
  barrels(ctx, [[50, 157, '#afa070'], [60, 160, '#7a8066']])
}

function saucerPanels(ctx, x, y, radius) {
  for (let index = 0; index < 12; index += 1) {
    const angle = index * Math.PI / 6
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    const px = x + radius * 0.85 * dx
    const py = y + radius * 0.85 * dy
    line(ctx, [[x + radius * 0.55 * dx, y + radius * 0.55 * dy],
      [x + radius * 0.95 * dx, y + radius * 0.95 * dy]], '#65315c8c', 0.9)
    oval(ctx, [px, py, 2.3, 2.3], '#7b4b6a')
    oval(ctx, [px - 0.4, py - 0.5, 1.3, 1.3], index % 3 ? lamp : '#9ae3ca')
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
  scatter(ctx, [x - radius, y - radius, radius * 2, radius * 2], random, ['#4533474b', '#ffffff70'], Math.round(radius * 11))
  ctx.restore()
}

function ufoParking(ctx, random) {
  compound(ctx, random)
  parking(ctx, [174, 155, 1])
  landingRing(ctx, 112, 110, 46)
  flat(ctx, [152, 69, 45, 57], palettes.olive, random)
  glass(ctx, [159, 77, 29, 6])
  vent(ctx, [162, 106, 18, 10])
  smear(ctx, [120, 120, 34, 31], '#4232348a')
  saucer(ctx, 108, 106, 32, random)
  sign(ctx, [60, 161, 105, 21], 'UFO PARKING ONLY', military, 'monospace')
  oval(ctx, [180, 140, 11, 11], '#867765')
  text(ctx, 'P', [180, 141, 15, 19], chalk)
  floodlight(ctx, 197, 140)
  floodlight(ctx, 53, 142)
  for (const [x, y] of [[162, 134], [166, 144], [163, 155]]) cone(ctx, x, y)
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
  compound(ctx, random, 118)
  concrete(ctx, [55, 115, 142, 71], random)
  pitched(ctx, [57, 66, 138, 57], palettes.enamel, random)
  sign(ctx, [72, 79, 107, 26], 'WEATHER BALLOON|DEPOT', military, 'monospace')
  glass(ctx, [89, 111, 28, 5])
  glass(ctx, [134, 111, 28, 5])
  balloon(ctx, 88, 144)
  balloon(ctx, 130, 150)
  balloon(ctx, 175, 142)
  chevrons(ctx, [64, 175, 123, 6], '#c9ae76')
  floodlight(ctx, 199, 167)
  barrels(ctx, [[201, 123, '#b7a47b'], [202, 132, '#7e7e67']])
}

function cow(ctx, x, y) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(0.44)
  smear(ctx, [2, 3, 19, 12], '#3b493864')
  for (const [px, py] of [[-9, -6], [-9, 5], [6, -6], [7, 5]]) {
    round(ctx, [px - 2.3, py - 1.6, 5.6, 3.4], 1, '#79634f')
  }
  oval(ctx, [-1, 0, 11.6, 6.4], '#ebdbb5')
  oval(ctx, [-5.5, -2.3, 3.2, 3], '#5d4438', 0.2)
  oval(ctx, [0.8, 3.6, 4, 2.5], '#5d4438', -0.3)
  oval(ctx, [7.3, -2.3, 3, 2.4], '#795748')
  oval(ctx, [10, 0.2, 4.2, 3.1], '#d8c2a2')
  oval(ctx, [12.5, 0.5, 2.2, 2.2], '#c58d75')
  line(ctx, [[-11, 0], [-14, 2], [-15.5, 1.4]], '#695143', 1)
  ctx.restore()
}

function abduction(ctx, random) {
  ground(ctx, random, '#bb8a62')
  smear(ctx, [128, 169, 82, 54], '#926a4a72')
  fence(ctx, [[43, 185], [45, 124], [51, 87], [68, 67], [182, 64], [207, 85], [209, 171], [190, 186], [158, 194]])
  shrubs(ctx, [[61, 161], [55, 150], [188, 160], [178, 185], [69, 185], [198, 111], [78, 120]], random)
  smear(ctx, [140, 137, 55, 41], '#87cda88c')
  smear(ctx, [140, 137, 37, 29], '#bfd4a4c9')
  polygon(ctx, [[102, 102], [137, 101], [171, 144], [109, 155]], '#c9dfb16b')
  line(ctx, [[108, 101], [109, 151]], '#cedfba89', 1.35)
  line(ctx, [[134, 101], [168, 145]], '#cedfba89', 1.35)
  cow(ctx, 144, 136)
  cow(ctx, 165, 177)
  smear(ctx, [168, 134, 32, 27], '#4c45336b')
  saucer(ctx, 111, 91, 30, random)
  flat(ctx, [60, 157, 48, 27], palettes.wood, random, 2)
  sign(ctx, [64, 162, 40, 16], 'MOO?', caution)
  floodlight(ctx, 57, 177)
  floodlight(ctx, 197, 177)
}

function crashScar(ctx, random) {
  for (const [x, y, rx, ry] of [[130, 128, 67, 39], [100, 111, 60, 16], [82, 102, 41, 10]]) {
    smear(ctx, [x, y, rx, ry], '#4d3a32a9', 0.5)
  }
  for (let index = 0; index < 125; index += 1) {
    const px = 54 + random() * 109
    const py = 94 + (px - 54) * 0.43 + (random() - 0.5) * 36
    const size = 0.7 + random() * 2.1
    oval(ctx, [px, py, size, size * 0.56], index % 3 ? '#734d3ba5' : '#d9b182a8', 0.45)
  }
}

function crash(ctx, random) {
  ground(ctx, random, '#bb8a62')
  smear(ctx, [151, 151, 68, 49], '#a4714a85')
  crashScar(ctx, random)
  fence(ctx, [[45, 135], [48, 181], [73, 194], [172, 197], [202, 175], [213, 142], [211, 105]])
  shrubs(ctx, [[58, 71], [65, 120], [180, 66], [202, 99], [60, 166], [171, 181]], random)
  smear(ctx, [153, 137, 42, 31], '#392c2b98', 0.3)
  saucer(ctx, 142, 119, 34, random)
  polygon(ctx, [[121, 93], [132, 104], [126, 108], [136, 119], [129, 126], [138, 143], [129, 148], [124, 129],
    [129, 119], [120, 111], [123, 105]], '#483333')
  line(ctx, [[120, 94], [126, 107], [122, 111], [131, 120], [126, 129]], '#d7a47c', 1.1)
  sign(ctx, [67, 161, 105, 19], 'INCIDENT 51-B', caution, 'monospace')
  for (const [x, y] of [[101, 139], [111, 153], [179, 150], [188, 139], [193, 121], [178, 87], [121, 78]]) cone(ctx, x, y)
  car(ctx, [190, 169, -0.23], ['#a19b76', '#696b51'])
  floodlight(ctx, 206, 144, true)
  floodlight(ctx, 55, 160)
}

export const base = [hangar, radar, moved, aliens, ufoParking, balloonDepot, abduction, crash]
