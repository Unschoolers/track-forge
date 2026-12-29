import { chalk, lamp, line, linear, oval, polygon, rect, round, scatter, shadow, smear } from './desert-outposts-art.mjs'

function roofDust(ctx, [x, y, w, h], random) {
  scatter(ctx, [x + 1, y + 1, w - 2, h - 2], random, ['#1c161c54', '#ffffff50', '#5e393046'], Math.round(w * h * 0.11))
  for (let index = 0; index < 11; index += 1) {
    const px = x + 7 + random() * (w - 14)
    const py = y + 6 + random() * (h - 12)
    smear(ctx, [px, py, 3 + random() * 5, 2 + random() * 2], '#4e312544')
  }
}

function seams(ctx, [x, y, w, h], step = 5) {
  for (let left = x + 3; left < x + w - 1; left += step) {
    line(ctx, [[left + 0.45, y], [left + 0.45, y + h]], '#2a1d2b65', 0.9)
    line(ctx, [[left - 0.65, y + 1], [left - 0.65, y + h]], '#fff3cf54', 0.75)
  }
}

export function pitched(ctx, [x, y, w, h], colors, random, ridgeRatio = 0.45) {
  const [light, north, south, trim] = colors
  const ridge = y + h * ridgeRatio
  shadow(ctx, [x, y, w, h], 16)
  round(ctx, [x - 1.7, y - 1.7, w + 3.4, h + 3.4], 1.5, trim)
  rect(ctx, [x, y, w, ridge - y], linear(ctx, [x, y, x, ridge], [north, light, north]))
  rect(ctx, [x, ridge, w, y + h - ridge], linear(ctx, [x, ridge, x, y + h], [north, south, south]))
  seams(ctx, [x, y + 1, w, h - 2])
  roofDust(ctx, [x, y, w, h], random)
  line(ctx, [[x, y + 0.6], [x + w - 1, y + 0.6]], light, 1.3)
  line(ctx, [[x, ridge + 0.6], [x + w, ridge + 0.6]], trim, 2)
  line(ctx, [[x + 0.4, ridge - 0.15], [x + w - 0.4, ridge - 0.15]], light, 1.05)
  line(ctx, [[x + 0.6, y + h - 0.8], [x + w, y + h - 0.8]], trim, 1.25)
}

export function flat(ctx, [x, y, w, h], colors, random, inset = 4) {
  const [light, base, dim, trim] = colors
  shadow(ctx, [x, y, w, h], 15)
  round(ctx, [x - 1.3, y - 1.3, w + 2.6, h + 2.6], 1.3, trim)
  rect(ctx, [x, y, w, h], dim)
  rect(ctx, [x + inset, y + inset, w - inset * 2, h - inset * 2],
    linear(ctx, [x, y, x + w, y + h], [dim, base, base, dim]))
  line(ctx, [[x + 1, y + h], [x + 1, y + 1], [x + w, y + 1]], light, 1.8)
  line(ctx, [[x + inset, y + h - inset], [x + w - inset, y + h - inset], [x + w - inset, y + inset]], light, 1.2)
  line(ctx, [[x + inset, y + h - inset], [x + inset, y + inset], [x + w - inset, y + inset]], trim, 1.5)
  for (let top = y + inset + 9; top < y + h - inset; top += 12) {
    line(ctx, [[x + inset, top], [x + w - inset, top - 1]], '#35272c52', 0.8)
  }
  roofDust(ctx, [x + inset, y + inset, w - inset * 2, h - inset * 2], random)
}

export function concrete(ctx, [x, y, w, h], random) {
  round(ctx, [x + 2, y + 3, w, h], 5, '#66504490')
  round(ctx, [x, y, w, h], 5, linear(ctx, [x, y, x + w, y + h], ['#d3ba92', '#b6a185', '#9f8e76']))
  scatter(ctx, [x + 2, y + 2, w - 4, h - 4], random, ['#5a4a3d56', '#f7e4c55c'], Math.round(w * h * 0.12))
  for (let top = y + 14; top < y + h; top += 17) {
    line(ctx, [[x + 2, top], [x + w - 2, top]], '#6254476b', 0.95)
  }
  line(ctx, [[x + 3, y + h - 2], [x + w - 3, y + h - 2]], '#e5cba18f', 1.3)
}

export function canopy(ctx, [x, y, w, h], colors, random, stripe) {
  const [light, base, dim, trim] = colors
  shadow(ctx, [x, y, w, h], 13)
  rect(ctx, [x, y, w, h], linear(ctx, [x, y, x, y + h], [light, base, dim]))
  seams(ctx, [x, y, w, h], 6.5)
  roofDust(ctx, [x, y, w, h], random)
  rect(ctx, [x, y + h - 3.5, w, 3.5], stripe ?? trim)
  line(ctx, [[x + 2, y + h - 1], [x + w - 2, y + h - 1]], light, 1.15)
  rect(ctx, [x + 8, y + h - 3.7, 6, 1.9], lamp)
  rect(ctx, [x + w - 14, y + h - 3.7, 6, 1.9], lamp)
}

export function tent(ctx, [x, y, w, h], colors, random, accent) {
  shadow(ctx, [x, y, w, h], 13)
  const center = [x + w * 0.5, y + h * 0.48]
  const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
  for (const [index, corner] of corners.entries()) {
    const after = corners[(index + 1) % corners.length]
    polygon(ctx, [center, corner, after], colors[index])
    line(ctx, [center, corner], '#f1cfdbac', 1)
  }
  polygon(ctx, [[x + w * 0.11, y + h * 0.74], [x + w * 0.89, y + h * 0.74], [x + w, y + h], [x, y + h]], accent)
  line(ctx, [[x, y + h], [x + w, y + h]], '#432c3b', 1.8)
  line(ctx, [[x, y], [x + w, y]], '#eed0ce', 1.1)
  scatter(ctx, [x + 1, y + 1, w - 2, h - 2], random, ['#23172238', '#fff0d758'], Math.round(w * h * 0.09))
  rect(ctx, [x + 8, y + h - 1.9, 6, 1.9], lamp)
  rect(ctx, [x + w - 14, y + h - 1.9, 6, 1.9], lamp)
}

function fencePanel(ctx, [x, y], [endX, endY]) {
  const dx = endX - x
  const dy = endY - y
  const count = Math.ceil(Math.hypot(dx, dy) / 4.2)
  for (let index = 1; index < count; index += 1) {
    const left = x + dx * index / count
    const top = y + dy * index / count
    line(ctx, [[left - 1.6, top - 2], [left + 1.6, top + 2]], '#dac4a171', 0.65)
    line(ctx, [[left + 1.6, top - 2], [left - 1.6, top + 2]], '#c4b59874', 0.65)
  }
}

export function fence(ctx, points) {
  const shifted = points.map(([x, y]) => [x + 3, y + 3])
  line(ctx, shifted, '#332a2573', 2.7)
  line(ctx, points, '#67554a', 3.2)
  line(ctx, points, '#a59879', 1.35)
  for (const [index, [x, y]] of points.entries()) {
    const next = points[index + 1]
    round(ctx, [x - 1.5, y - 1.5, 3, 3], 0.6, '#726157')
    if (next) fencePanel(ctx, [x, y], next)
  }
}

export function badge(ctx, [x, y, radius], colors) {
  const [edge, center] = colors
  oval(ctx, [x + 1, y + 2, radius, radius], '#372b2f8e')
  oval(ctx, [x, y, radius, radius], edge)
  oval(ctx, [x, y, radius - 1.4, radius - 1.4], center)
  oval(ctx, [x - radius * 0.25, y - radius * 0.29, radius * 0.24, radius * 0.12], '#faf1ca7a', -0.42)
}

export function chevrons(ctx, [x, y, w, h], color = chalk) {
  rect(ctx, [x, y, w, h], '#433732')
  for (let left = x + 2; left < x + w - 4; left += 6) {
    polygon(ctx, [[left, y + h - 0.5], [left + 3, y + 0.5], [left + 5, y + 0.5], [left + 2, y + h - 0.5]], color)
  }
}
