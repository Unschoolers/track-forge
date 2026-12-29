export const SIZE = 1024
export const TAU = 2 * Math.PI

export function randomSource(seed) {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

export function mix(a, b, weight) {
  return a + (b - a) * weight
}

function wrap(value, period) {
  return ((value % period) + period) % period
}

function curve(value) {
  return value * value * (3 - 2 * value)
}

export function smooth(from, to, value) {
  return curve(Math.max(0, Math.min(1, (value - from) / (to - from))))
}

export function noise(seed, cells) {
  const random = randomSource(seed)
  const grid = Float32Array.from({ length: cells * cells }, random)
  const sample = (x, y) => grid[wrap(y, cells) * cells + wrap(x, cells)]
  const scale = cells / SIZE
  return (x, y) => {
    const cx = x * scale
    const cy = y * scale
    const ix = Math.floor(cx)
    const iy = Math.floor(cy)
    const tx = curve(cx - ix)
    const ty = curve(cy - iy)
    return mix(
      mix(sample(ix, iy), sample(ix + 1, iy), tx),
      mix(sample(ix, iy + 1), sample(ix + 1, iy + 1), tx),
      ty,
    )
  }
}

export function canvas() {
  const surface = document.createElement('canvas')
  surface.width = SIZE
  surface.height = SIZE
  const ctx = surface.getContext('2d')
  if (!ctx) throw new Error('Desert ground artwork requires a 2D canvas')
  return ctx
}

export function writeColor(data, index, channels, tone) {
  const [red, green, blue] = channels
  data[index] = red + tone
  data[index + 1] = green + tone
  data[index + 2] = blue + tone
  data[index + 3] = 255
}

export function rgba(channels, alpha) {
  return `rgba(${channels.join(',')},${alpha})`
}

export function dot(ctx, x, y, radius, color) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, TAU)
  ctx.fill()
}

function anchors(position, margin) {
  if (position < margin) return [position, position + SIZE]
  if (position > SIZE - margin) return [position, position - SIZE]
  return [position]
}

// Use the same drawing at all copies, including wrapping at tile corners.
export function wrapped(x, y, margin, draw) {
  for (const row of anchors(y, margin)) {
    for (const col of anchors(x, margin)) draw(col, row)
  }
}

function fractureSites(seed, cells) {
  const random = randomSource(seed)
  return Array.from({ length: cells * cells }, () => ({
    x: mix(0.05, 0.95, random()),
    y: mix(0.05, 0.95, random()),
    tone: random(),
  }))
}

function nearbySites(x, y, cells, sites) {
  const points = []
  for (let row = y - 2; row <= y + 2; row++) {
    for (let col = x - 2; col <= x + 2; col++) {
      const site = sites[wrap(row, cells) * cells + wrap(col, cells)]
      points.push({ x: col + site.x, y: row + site.y, tone: site.tone })
    }
  }
  return points
}

function nearestPair(px, py, candidates) {
  let first = Infinity
  let second = Infinity
  let site
  let neighbor
  for (const candidate of candidates) {
    const dx = px - candidate.x
    const dy = py - candidate.y
    const squared = dx * dx + dy * dy
    if (squared < first) {
      second = first
      neighbor = site
      first = squared
      site = candidate
    } else if (squared < second) {
      second = squared
      neighbor = candidate
    }
  }
  const separation = Math.hypot(site.x - neighbor.x, site.y - neighbor.y)
  return { edge: (second - first) / (2 * separation), tone: site.tone }
}

// A periodic Voronoi field gives each weathered plate a different base tone.
export function fractures(seed, cells) {
  const sites = fractureSites(seed, cells)
  const windows = sites.map((_, index) => nearbySites(index % cells, Math.floor(index / cells), cells, sites))
  const span = SIZE / cells
  return (x, y) => {
    const px = wrap(x, SIZE) / span
    const py = wrap(y, SIZE) / span
    const { edge, tone } = nearestPair(px, py, windows[Math.floor(py) * cells + Math.floor(px)])
    return { edge: edge * span, tone }
  }
}
