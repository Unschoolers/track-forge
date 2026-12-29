import {
  barrels, car, chalk, cone, floodlight, ground, lamp, line, linear, oval, palettes, polygon,
  rect, round, scatter, shrubs, sign, smear, text, tires, vent,
} from './desert-outposts-art.mjs'
import { badge, tent } from './desert-outposts-structures.mjs'
import layout from './desert-outposts-rally.json' with { type: 'json' }

const HALFWAY = 0.5
const quarterTurn = Math.PI * HALFWAY

function emblem(ctx, x, y, team) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(...layout.emblem.scale)
  emblemMark(ctx, team)
  ctx.restore()
}

function emblemMark(ctx, team) {
  badge(ctx, layout.emblem.badge, ['#f7d69b', team.palette[2]])
  if (team.emblem === 'crescent') {
    oval(ctx, layout.emblem.crescentLight, chalk)
    oval(ctx, layout.emblem.crescentCutout, team.palette[2])
    oval(ctx, layout.emblem.crescentStar, lamp)
    return
  }
  polygon(ctx, layout.emblem.shapes[team.emblem], chalk)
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
  const { position: [x, y], quarterTurns } = team.truck
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(quarterTurns * quarterTurn)
  ctx.scale(...layout.van.scale)
  smear(ctx, [5, 6, 63, 24], '#2b28278e')
  round(ctx, [-43, -12, 94, 24], 3, '#403635')
  round(ctx, [-42, -11, 70, 22], 2.2, '#837967')
  round(ctx, [-41, -10.2, 68, 19.6], 2.3, linear(ctx, [-41, -10, 26, 10], ['#ccb391', '#d4c3a2', '#aaa58f']))
  line(ctx, [[-40, -9], [25, -9]], '#f0d7ae', 1.4)
  line(ctx, [[-40, 8.8], [25, 8.8]], team.palette[2], 1.15)
  scatter(ctx, [-40, -9, 65, 17], random, ['#e6ddc090', '#584b4265'], 250)
  rect(ctx, [-40, -8, 64, 2.5], team.palette[0])
  rect(ctx, [-40, 6, 64, 2.5], team.palette[1])
  sign(ctx, layout.van.nameplate, team.name, ['#d7c6a2', team.palette[2]])
  vent(ctx, layout.van.vent)
  truckCab(ctx, team.palette)
  ctx.restore()
}

function dirtPad(ctx, random) {
  const dirt = layout.dirt
  smear(ctx, dirt.halo, '#99715382')
  const compacted = ctx.createRadialGradient(...dirt.gradient)
  compacted.addColorStop(0, '#a8815fdd')
  compacted.addColorStop(dirt.gradientMidpoint, '#9c785ba5')
  compacted.addColorStop(1, '#89694e00')
  polygon(ctx, dirt.perimeter, compacted)
  scatter(ctx, dirt.grit, random, ['#dfb68e78', '#523b2c45', '#e9c1975b'], dirt.flecks)
  for (const { points, color, width } of dirt.tracks) line(ctx, points, color, width)
}

function spareBay(ctx, [x, y, w, h], colors) {
  const bay = layout.spareBay
  const sides = 2
  const { matInset, shadowOffset } = bay
  smear(ctx, [x + w / sides + shadowOffset, y + h / sides + shadowOffset, w * bay.shadowWidth, h * bay.shadowHeight], '#50413690')
  round(ctx, [x, y, w, h], bay.rimRadius, '#564c44')
  round(ctx, [x + matInset, y + matInset, w - sides * matInset, h - sides * matInset], bay.matRadius, '#837869')
  tires(ctx, bay.tires.map(([dx, dy, radius]) => [x + dx, y + dy, radius]))
  const box = bay.case
  round(ctx, [x + w - box.rightOffset, y + box.topOffset, box.width, h - box.verticalInset], box.radius, colors[1])
  line(ctx, box.trim.map(([dx, dy]) => [x + w - dx, y + dy]), '#e4c99a', box.trimWidth)
}

function firePit(ctx, x, y) {
  const pit = layout.firePit
  const [shadowX, shadowY, ...shadowRadii] = pit.shadow
  oval(ctx, [x + shadowX, y + shadowY, ...shadowRadii], '#604a3a')
  oval(ctx, [x, y, ...pit.rimRadii], '#b4a28a')
  oval(ctx, [x, y, ...pit.insideRadii], '#4e3c33')
  for (const { endpoints, color } of pit.logs) {
    line(ctx, endpoints.map(([dx, dy]) => [x + dx, y + dy]), color, pit.logWidth)
  }
  oval(ctx, [x, y, ...pit.emberRadii], '#bb7354')
}

function rally(ctx, random, team) {
  const props = layout.props
  ground(ctx, random, '#be8e65')
  dirtPad(ctx, random)
  shrubs(ctx, props.shrubs, random)
  spareBay(ctx, team.spare, team.palette)
  serviceTruck(ctx, team, random)
  tent(ctx, team.tent, palettes.enamel, random, team.palette[1])
  emblem(ctx, team.tent[0] + team.tent[2] * layout.emblem.tentX, team.tent[1] + team.tent[3] * layout.emblem.tentY, team)
  car(ctx, team.car, team.paint)
  const { xOffset, size, maxWidth } = props.carNumber
  text(ctx, team.id, [team.car[0] - xOffset, team.car[1], size, maxWidth])
  for (const [x, y] of team.lights) floodlight(ctx, x, y, true)
  firePit(ctx, ...team.fire)
  barrels(ctx, props.barrels)
  for (const [x, y] of props.cones) cone(ctx, x, y)
}

export const rallyCamp = layout.teams.map(team => (ctx, random) => rally(ctx, random, team))
