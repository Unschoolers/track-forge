import assert from 'node:assert/strict'

const RGBA_CHANNELS = 4
const RGB_CHANNELS = 3
const MIN_ROAD_PROBES = 8
const CHANNEL_TOLERANCE = 12
const MIN_MATCH_FRACTION = .6

export async function readRoadColors(page, screenshot, probes) {
  return page.evaluate(async ({ png, points, rgbaChannels, rgbChannels }) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
    return points.map(({ x, y }) => {
      const column = Math.min(canvas.width - 1, Math.round(x))
      const row = Math.min(canvas.height - 1, Math.round(y))
      const first = (row * canvas.width + column) * rgbaChannels
      return Array.from(data.subarray(first, first + rgbChannels))
    })
  }, { png: screenshot.toString('base64'), points: probes, rgbaChannels: RGBA_CHANNELS, rgbChannels: RGB_CHANNELS })
}

export function assertRoadAppearanceRestored(draft, returned) {
  assert.equal(returned.length, draft.length)
  assert.ok(draft.length >= MIN_ROAD_PROBES, 'The draft needs at least eight visible road samples')
  const matched = draft.filter((pixel, index) => pixel.every((channel, component) =>
    Math.abs(channel - returned[index][component]) <= CHANNEL_TOLERANCE)).length
  assert.ok(matched >= draft.length * MIN_MATCH_FRACTION,
    `Return road texture matched ${matched} of ${draft.length} samples from the draft`)
}
