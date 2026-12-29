import {
  asphalt, barrels, car, chalk, cone, floodlight, glass, ground, lamp, line, linear, oval, palettes, polygon,
  rect, round, scatter, shrubs, sign, smear, text, tires, vent,
} from './desert-outposts-art.mjs'
import { badge, chevrons, concrete, flat, tent } from './desert-outposts-structures.mjs'

const teams = [
  {
    id: '07', name: 'DUST DEVILS', palette: ['#d99658', '#9e5940', '#733e30'], emblem: 'bolt',
    truck: [113, 89, 0], tent: [58, 124, 70, 48], spare: [148, 122, 45, 39], car: [170, 173, 0],
    lights: [[49, 129], [205, 149]], paint: ['#e0a654', '#9b5239'],
  },
  {
    id: '28', name: 'DRY LAKE', palette: ['#9fbfb5', '#598a83', '#446b69'], emblem: 'wave',
    truck: [167, 111, Math.PI / 2], tent: [58, 79, 70, 52], spare: [63, 139, 57, 34], car: [141, 179, 0.1],
    lights: [[49, 109], [210, 151]], paint: ['#83a89a', '#567a78'],
  },
  {
    id: '14', name: 'SAND SHIFT', palette: ['#d3ba8b', '#b19251', '#7d653e'], emblem: 'peak',
    truck: [88, 103, -Math.PI / 2], tent: [119, 78, 67, 51], spare: [134, 139, 53, 33], car: [87, 185, -0.16],
    lights: [[52, 140], [202, 111]], paint: ['#c5ad70', '#8d733d'],
  },
  {
    id: '63', name: 'NIGHT OWLS', palette: ['#a6a69b', '#6e797c', '#485459'], emblem: 'crescent',
    truck: [138, 118, Math.PI], tent: [115, 62, 68, 40], spare: [51, 117, 42, 50], car: [153, 178, -0.07],
    lights: [[50, 102], [209, 123], [210, 169]], paint: ['#a5a09a', '#626669'],
  },
]

const emblemShapes = {
  bolt: [[-2, -7], [5, -7], [1, -1], [6, -1], [-4, 8], [-2, 2], [-6, 2]],
  wave: [[-7, 3], [-3, -2], [0, -1], [4, -5], [7, -2], [4, 3], [0, 2], [-4, 6]],
  peak: [[-8, 5], [-3, -4], [0, 0], [3, -7], [8, 5], [4, 5], [3, 1], [1, 5]],
}

function emblem(ctx, x, y, team) {
  badge(ctx, [x, y, 10.5], ['#e0c28f', team.palette[2]])
  if (team.emblem === 'crescent') {
    oval(ctx, [x - 1, y, 6, 6], chalk)
    oval(ctx, [x + 2, y - 1.7, 5, 5], team.palette[2])
    oval(ctx, [x + 4.7, y + 3.4, 1.1, 1.1], lamp)
    return
  }
  polygon(ctx, emblemShapes[team.emblem].map(([dx, dy]) => [x + dx, y + dy]), chalk)
}

function truckCab(ctx, colors) {
  const [light, medium, dark] = colors
  round(ctx, [26, -11, 27, 22], 3, dark)
  round(ctx, [28, -10.7, 24, 20.2], 2.9, linear(ctx, [28, -11, 52, 11], [light, medium, dark]))
  rect(ctx, [42, -8, 5, 16], '#425358')
  line(ctx, [[42, -7], [45, 6]], '#9baea4', 0.85)
  rect(ctx, [46, -7, 5, 1.8], '#ebce9e')
  rect(ctx, [46, 6, 5, 1.8], '#ebce9e')
  round(ctx, [33, -13, 4, 2.2], 0.5, dark)
  round(ctx, [33, 10, 4, 2.2], 0.5, dark)
  for (const y of [-7, 6]) rect(ctx, [49, y, 2.5, 1.5], lamp)
}

function serviceTruck(ctx, team, random) {
  const [x, y, turn] = team.truck
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  smear(ctx, [5, 6, 63, 24], '#2b28278e')
  round(ctx, [-43, -12, 94, 24], 3, '#403635')
  round(ctx, [-42, -11, 70, 22], 2.2, '#837967')
  round(ctx, [-41, -10.2, 68, 19.6], 2.3, linear(ctx, [-41, -10, 26, 10], ['#ccb391', '#d4c3a2', '#aaa58f']))
  line(ctx, [[-40, -9], [25, -9]], '#f0d7ae', 1.4)
  line(ctx, [[-40, 8.8], [25, 8.8]], team.palette[2], 1.15)
  scatter(ctx, [-40, -9, 65, 17], random, ['#e6ddc090', '#584b4265'], 250)
  rect(ctx, [-40, -8, 64, 2.5], team.palette[0])
  rect(ctx, [-40, 6, 64, 2.5], team.palette[1])
  sign(ctx, [-28, -5, 48, 10], team.name, ['#d7c6a2', team.palette[2]])
  vent(ctx, [-38, -4, 7, 8])
  truckCab(ctx, team.palette)
  ctx.restore()
}

function rally(ctx, random, team) {
  ground(ctx, random, '#be8e65')
  asphalt(ctx, [42, 79, 173, 127], random, 131)
  concrete(ctx, [59, 94, 136, 78], random)
  shrubs(ctx, [[37, 148], [52, 188], [72, 204], [208, 91], [217, 144], [202, 200], [46, 72]], random)
  flat(ctx, team.spare, palettes[team.id === '63' ? 'blue' : 'olive'], random, 3)
  vent(ctx, [team.spare[0] + 7, team.spare[1] + 6, 14, 10])
  glass(ctx, [team.spare[0] + 7, team.spare[1] + 19, 17, 5])
  serviceTruck(ctx, team, random)
  tent(ctx, team.tent, palettes.enamel, random, team.palette[1])
  emblem(ctx, team.tent[0] + team.tent[2] * 0.5, team.tent[1] + team.tent[3] * 0.43, team)
  car(ctx, team.car, team.paint)
  text(ctx, team.id, [team.car[0] - 2, team.car[1], 6.3, 11])
  for (const [x, y] of team.lights) floodlight(ctx, x, y, true)
  barrels(ctx, [[57, 172, '#9a7048'], [64, 179, '#7b7668']])
  tires(ctx, [[196, 153, 5], [205, 157, 4], [192, 160, 3.5]])
  for (const [x, y] of [[189, 177], [194, 184], [192, 193], [97, 192]]) cone(ctx, x, y)
  chevrons(ctx, [107, 190, 48, 5], '#d5b17a')
}

export const rallyCamp = teams.map(team => (ctx, random) => rally(ctx, random, team))
