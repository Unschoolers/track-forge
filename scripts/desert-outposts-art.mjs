import layout from './desert-outposts-art.json' with { type: 'json' }

export const lamp = '#b7aa82'
export const chalk = '#ebd9b9'

export const palettes = {
  enamel: ['#ea62dd', '#cc42c2', '#aa299e', '#76306d'],
  plum: ['#d475cb', '#aa4da2', '#8b3583', '#592653'],
  clay: ['#c07149', '#ab5938', '#8b462e', '#613528'],
  blue: ['#8bb0ab', '#5e9195', '#3a6362', '#29434a'],
  zinc: ['#d1c2a9', '#a69d8b', '#79776c', '#52544f'],
  sand: ['#e1c2a0', '#bfac8d', '#9b8b70', '#634e3d'],
  wood: ['#be8d60', '#986c45', '#705035', '#533d2f'],
  olive: ['#a9a889', '#838971', '#656c58', '#494f45'],
  black: ['#968879', '#6d655e', '#574d48', '#3c3633'],
}

export function rect(ctx, [x, y, w, h], fill) {
  ctx.fillStyle = fill
  ctx.fillRect(x, y, w, h)
}

export function round(ctx, [x, y, w, h], radius, fill) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  ctx.fillStyle = fill
  ctx.fill()
}

export function oval(ctx, [x, y, rx, ry], fill, angle = 0) {
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, angle, 0, 2 * Math.PI)
  ctx.fillStyle = fill
  ctx.fill()
}

export function polygon(ctx, points, fill) {
  ctx.beginPath()
  ctx.moveTo(...points[0])
  for (const point of points.slice(1)) ctx.lineTo(...point)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
}

export function line(ctx, points, stroke, width = 1) {
  ctx.beginPath()
  ctx.moveTo(...points[0])
  for (const point of points.slice(1)) ctx.lineTo(...point)
  ctx.strokeStyle = stroke
  ctx.lineWidth = width
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.stroke()
}

export function linear(ctx, points, colors) {
  const paint = ctx.createLinearGradient(...points)
  for (const [index, color] of colors.entries()) paint.addColorStop(index / (colors.length - 1), color)
  return paint
}

export function rng(seed) {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

export function scatter(ctx, [x, y, w, h], random, colors, count) {
  for (let index = 0; index < count; index += 1) {
    const width = 0.35 + random() * 1.5
    const color = colors[Math.floor(random() * colors.length)]
    rect(ctx, [x + random() * (w - width), y + random() * (h - 1), width, 0.45 + random() * 0.9], color)
  }
}

export function smear(ctx, [x, y, rx, ry], color, angle = 0) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.scale(rx, ry)
  const paint = ctx.createRadialGradient(0, 0, 0.08, 0, 0, 1)
  paint.addColorStop(0, color)
  paint.addColorStop(0.43, color)
  paint.addColorStop(1, `${color.slice(0, 7)}00`)
  oval(ctx, [0, 0, 1, 1], paint)
  ctx.restore()
}

export function shadow(ctx, [x, y, w, h], distance = 21) {
  smear(ctx, [x + w * 0.5 + distance * 0.65, y + h + distance * 0.26, w * 0.56, h * 0.48], '#36252278')
  polygon(ctx, [
    [x, y + h - 6], [x + w - 7, y + 5], [x + w + distance, y + 5 + distance * 0.52],
    [x + w + distance, y + h + distance * 0.52], [x + distance + 1, y + h + distance * 0.52],
  ], '#2e25236d')
}

function scrub(ctx, x, y, random) {
  const width = 3 + random() * 5
  smear(ctx, [x + 2, y + 1, width, width * 0.62], '#4b392860')
  for (let index = 0; index < 8; index += 1) {
    const angle = random() * 2 * Math.PI
    const length = width * (0.42 + random() * 0.64)
    const dx = Math.cos(angle) * length
    const dy = Math.sin(angle) * length
    const color = ['#8a7549', '#b2925c', '#827749', '#d3b17c'][index % 4]
    line(ctx, [[x, y], [x + dx * 0.56, y + dy * 0.7 - 1], [x + dx, y + dy]], color, 0.8)
  }
}

export function ground(ctx, random, tone = '#bb986d') {
  smear(ctx, [125, 135, 115, 105], tone)
  smear(ctx, [82, 111, 64, 59], '#d2a07473', -0.32)
  smear(ctx, [162, 172, 72, 48], '#97715171', -0.13)
  smear(ctx, [129, 207, 99, 31], '#c99e777e')
  for (let index = 0; index < 1200; index += 1) {
    const x = 24 + random() * 209
    const y = 39 + random() * 188
    const edge = Math.hypot((x - 128) / 108, (y - 133) / 98)
    if (edge > 0.99 || random() < edge ** 5) continue
    const size = 0.25 + random() ** 2 * 1.8
    oval(ctx, [x, y, size, size * 0.65], index % 3 === 0 ? '#53392b55' : '#ebc29366')
  }
}

export function shrubs(ctx, points, random) {
  for (const [x, y] of points) scrub(ctx, x, y, random)
}

function asphaltCuts(ctx, [x, y, w, h], random) {
  for (let index = 0; index < 19; index += 1) {
    const px = x + 5 + random() * (w - 13)
    const py = y + 5 + random() * (h - 13)
    const bend = random() * 4
    line(ctx, [[px, py], [px + 2, py + bend], [px + 7, py + bend + 1]], '#3b33307c', 0.7)
    line(ctx, [[px, py + 1], [px + 2, py + bend + 1], [px + 7, py + bend + 2]], '#d9bd8c4d', 0.6)
  }
}

function asphaltWear(ctx, [x, y, w, h], random) {
  for (let index = 0; index < 34; index += 1) {
    const px = x + 5 + random() * (w - 10)
    const py = index % 2 ? y + 1 + random() * 4 : y + h - 5 + random() * 4
    smear(ctx, [px, py, 2 + random() * 6, 0.9 + random() * 2.1], '#be9c7288', random() - 0.5)
  }
  smear(ctx, [x + w * 0.72, y + h * 0.91, w * 0.21, 9], '#ad8e6a70', -0.22)
  smear(ctx, [x + w * 0.21, y + h * 0.96, w * 0.19, 7], '#c39e7570', 0.12)
}

export function asphalt(ctx, box, random) {
  const way = 128
  const [x, y, w, h] = box
  smear(ctx, [x + w * 0.53, y + h * 0.57, w * 0.56, h * 0.56], '#8e765455')
  round(ctx, box, layout.asphalt.cornerRadius, linear(ctx, [x, y, x + w * layout.asphalt.gradientRun, y + h], ['#8d8377', '#76716a', '#655e58']))
  polygon(ctx, [[way - 18, y + h - 5], [way + 13, y + h - 5], [way + 31, 232], [way - 31, 232]],
    linear(ctx, [0, y + h - 7, 0, 232], ['#77695f', '#6c5c53c8', '#86705d05']))
  scatter(ctx, [x + 5, y + 4, w - 10, h - 8], random, ['#daceab35', '#2d262670', '#2d262643'], 720)
  asphaltCuts(ctx, box, random)
  asphaltWear(ctx, box, random)
  for (const { points, width } of layout.asphalt.leftCracks) {
    line(ctx, points.map(([offset, depth]) => [x + offset, y + h * depth]), '#413832ab', width)
  }
  const rightCrack = layout.asphalt.bottomRightCrack.map(([dx, dy]) => [x + w - dx, y + h - dy])
  line(ctx, rightCrack, '#413832ab', layout.asphalt.bottomRightCrackWidth)
  line(ctx, [[way - 18, y + h - 3], [way - 28, 226]], '#dbb38b45')
  line(ctx, [[way + 15, y + h - 3], [way + 28, 226]], '#dbb38b45')
}

export function parking(ctx, [x, y, count], color = '#d1b88ba9') {
  for (let space = 0; space <= count; space += 1) {
    const left = x + space * layout.parking.spacePitch
    line(ctx, [[left, y], [left, y + layout.parking.spaceDepth]], color, layout.parking.sideStripeWidth)
    line(ctx, [[left + 1, y], [left + layout.parking.frontStripeLength, y]], color, layout.parking.frontStripeWidth)
    line(ctx, [[left, y + 8], [left, y + 10]], '#75675e', 1.4)
  }
}

export function text(ctx, label, [x, y, size, maxWidth], color = chalk, family = 'sans-serif') {
  ctx.fillStyle = color
  ctx.font = ['bold', `${size}px`, family].join(' ')
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x, y, maxWidth)
}

export function sign(ctx, [x, y, w, h], label, colors = ['#bd9765', '#493233'], style = 'sans-serif') {
  const [outer, inner, lettering = chalk] = colors
  round(ctx, [x + 2, y + 2, w, h], 3.2, '#3425238a')
  round(ctx, [x, y, w, h], 3.2, outer)
  round(ctx, [x + 1.6, y + 1.5, w - 3.2, h - 3], 2, inner)
  line(ctx, [[x + 3, y + 2], [x + w - 3, y + 2]], '#f0c98b64', 0.65)
  const lines = label.split('|')
  const lineHeight = (h - 4) / lines.length
  for (const [index, row] of lines.entries()) {
    text(ctx, row, [x + w / 2, y + 2 + (index + 0.5) * lineHeight, lineHeight * 0.83, w - 8], lettering, style)
  }
  rect(ctx, [x + 3, y + h - 3, 1, 1], '#a78c6e')
  rect(ctx, [x + w - 4, y + h - 3, 1, 1], '#a78c6e')
}

export function glass(ctx, [x, y, w, h]) {
  rect(ctx, [x - 1, y - 1, w + 2, h + 2], '#302828')
  rect(ctx, [x, y, w, h], linear(ctx, [x, y, x + w, y + h], ['#8db1af', '#5b777b', '#293c40']))
  polygon(ctx, [[x + 1, y + 1], [x + w * 0.66, y + 1], [x + w * 0.32, y + h], [x, y + h]], '#d9dcac55')
  rect(ctx, [x - 1, y + h, w + 2, 1], '#d1b091')
}

export function vent(ctx, [x, y, w, h]) {
  round(ctx, [x + 2, y + 2, w + 1, h + 1], 1.4, '#3326296c')
  round(ctx, [x, y, w, h], 1.4, '#67645f')
  rect(ctx, [x + 0.8, y + 0.7, w - 2, h - 2], '#abaa9b')
  for (let offset = 2; offset < h - 1; offset += 1.4) {
    line(ctx, [[x + 2, y + offset], [x + w - 2, y + offset]], '#4e4f4a', 0.7)
  }
}

export function tires(ctx, points) {
  for (const [x, y, radius] of points) {
    oval(ctx, [x + 0.6, y + 0.8, radius + 0.2, radius], '#30272696')
    oval(ctx, [x, y, radius, radius], '#45413d')
    oval(ctx, [x - 0.7, y - 0.5, radius * 0.84, radius * 0.84], '#59534f')
    oval(ctx, [x - 0.25, y - 0.25, radius * 0.53, radius * 0.53], '#272728')
    oval(ctx, [x - 0.5, y + 0.5, radius * 0.32, radius * 0.32], '#8d7060')
  }
}

function rustPanel(ctx, seed) {
  const { rustArea, rustFlecks, missingPanel, bodyScratch, bodyScratchWidth } = layout.car
  scatter(ctx, rustArea, rng(seed), ['#6e3c28c8', '#c17c4cce'], rustFlecks)
  polygon(ctx, missingPanel, '#3b302a')
  line(ctx, bodyScratch, '#ead39c91', bodyScratchWidth)
}

export function car(ctx, [x, y, angle = 0], colors = ['#e5b35f', '#ae732f'], condition = 'parked') {
  const [body, shade] = colors
  const shape = layout.car
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.scale(...shape.scale)
  smear(ctx, shape.shadow, '#222023b0')
  for (const wheel of shape.wheels) round(ctx, wheel, shape.wheelRadius, '#252526')
  round(ctx, shape.underbody, shape.underbodyRadius, shade)
  round(ctx, shape.shell, shape.shellRadius, linear(ctx, shape.shellGradient, [body, body, shade]))
  for (const fin of shape.tailFins) polygon(ctx, fin, body)
  line(ctx, shape.rearBumper, '#c3b8a3', shape.rearBumperWidth)
  line(ctx, shape.frontBumper, '#cec6b4', shape.frontBumperWidth)
  line(ctx, shape.fenderTrim, '#ffdfad80', shape.fenderTrimWidth)
  polygon(ctx, shape.windows, '#34444a')
  polygon(ctx, shape.windowReflection, '#8ba29b91')
  rect(ctx, shape.roof, body)
  line(ctx, shape.roofTrim, '#f9dcad96', shape.roofTrimWidth)
  for (const light of shape.tailLights) rect(ctx, light, '#a4372d')
  for (const light of shape.headLights) rect(ctx, light, '#f3ddb7')
  if (condition === 'wreck') rustPanel(ctx, x + y)
  ctx.restore()
}

export function cone(ctx, x, y) {
  oval(ctx, [x + 2, y + 2, 4.5, 3.6], '#36262971')
  rect(ctx, [x - 3.5, y - 3.5, 7, 7], '#754939')
  oval(ctx, [x, y, 3.1, 3.1], '#c66b31')
  oval(ctx, [x - 0.4, y - 0.4, 2.2, 2.2], '#e2b07e')
  oval(ctx, [x - 0.6, y - 0.6, 1.25, 1.25], '#ff9d4c')
}

export function barrels(ctx, points) {
  for (const [x, y, color = '#965d42'] of points) {
    oval(ctx, [x + 2, y + 3, 6, 5], '#372a2783')
    oval(ctx, [x, y, 5.3, 5.3], '#50433b')
    oval(ctx, [x - 0.3, y - 0.4, 4.6, 4.6], color)
    oval(ctx, [x - 0.35, y - 0.4, 3.8, 3.8], '#968b733e')
    oval(ctx, [x + 1.5, y - 1.1, 0.8, 0.8], '#433c35')
  }
}

export function floodlight(ctx, x, y, pair = false) {
  line(ctx, [[x, y], [x + 17, y + 11]], '#35282991', 2.6)
  oval(ctx, [x, y, 3, 3], '#524c43')
  line(ctx, [[x - 4, y], [x + 6, y]], '#756d5f', 2.4)
  round(ctx, [x + 2, y - 2.6, 9, 5], 1, '#5c5a4b')
  rect(ctx, [x + 3, y - 2, 7, 3], lamp)
  if (!pair) return
  round(ctx, [x - 9, y - 2.6, 9, 5], 1, '#5c5a4b')
  rect(ctx, [x - 8, y - 2, 7, 3], lamp)
}
