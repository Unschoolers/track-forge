// Run with node qa/perf/texture-brush.mjs. This isolates input and preview serialization.
// GPU upload, frame pacing and the editor UI require separate on-device measurements.
import { performance } from 'node:perf_hooks'
import { gzipSync } from 'node:zlib'
import { createServer } from 'vite'

const server = await createServer({
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
})

const path = { runs: 55, warmup: 5, points: 96, stride: 12, offset: 576, amplitude: 180, period: 14 }
const stats = { digits: 3, median: .5, tail: .95 }

function measure(TextureStroke, radius, materials) {
  const timings = []
  let paint = []
  for (let pass = 0; pass < path.runs; pass++) {
    const stroke = new TextureStroke({ radius, material: materials[pass % materials.length].id, opacity: .85 }, [])
    for (let i = 0; i < path.points; i++) {
      const point = { x: i * path.stride - path.offset, y: path.amplitude * Math.sin(i / path.period) }
      const start = performance.now()
      const rejected = stroke.add(point)
      paint = stroke.preview()
      const elapsed = performance.now() - start
      if (rejected || !paint?.length) throw new Error('Brush benchmark rejected its fixture')
      if (pass >= path.warmup) timings.push(elapsed)
    }
  }
  const serialized = JSON.stringify({ texturePaint: paint })
  timings.sort((a, b) => a - b)
  const percentile = q => Number(timings[Math.ceil(timings.length * q) - 1].toFixed(stats.digits))
  return { radius, samples: timings.length, p50ms: percentile(stats.median), p95ms: percentile(stats.tail),
    chunks: paint.length, bytes: Buffer.byteLength(serialized), gzipBytes: gzipSync(serialized).length }
}

try {
  const { TextureStroke } = await server.ssrLoadModule('/src/domain/editor/textureBrush.ts')
  const { TEXTURE_SIZES, GRASS_MATERIALS } = await server.ssrLoadModule('/src/domain/track/texturePaint.ts')
  console.table(TEXTURE_SIZES.map(({ radius }) => measure(TextureStroke, radius, GRASS_MATERIALS)))
} finally {
  await server.close()
}
