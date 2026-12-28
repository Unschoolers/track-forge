const FRAMES = 60
const CAPTURE_TIMEOUT_MS = 15_000

export function captureWebGl(page) {
  return page.evaluate(async ({ frameLimit, timeoutMs }) => {
    const canvas = document.querySelector('#game-container canvas')
    const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl')
    if (!gl) throw new Error('The race canvas has no WebGL context')
    function raceSample() {
      const race = window.__trackForgeQa.snapshot().race
      if (race?.phase !== 'running' || !race.player) throw new Error('Expected live racing for the WebGL sample')
      const { x, y } = race.player
      return { elapsed: race.elapsed, x, y }
    }
    const start = raceSample()
    const calls = {}
    const original = new Map()
    const methods = [
      'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements',
      'texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'texStorage2D', 'texStorage3D',
      'compressedTexImage2D', 'compressedTexSubImage2D', 'compressedTexImage3D', 'compressedTexSubImage3D',
      'copyTexImage2D', 'copyTexSubImage2D', 'copyTexSubImage3D', 'generateMipmap', 'bufferData', 'bufferSubData',
    ]
    let drawCalls = 0
    let sampling = false
    for (const name of methods) {
      const method = gl[name]
      if (typeof method !== 'function') continue
      original.set(name, method)
      gl[name] = function (...args) {
        if (sampling) {
          calls[name] = (calls[name] ?? 0) + 1
          if (name.startsWith('draw')) drawCalls++
        }
        return Reflect.apply(method, this, args)
      }
    }

    const drawsPerFrame = []
    let nextFrame
    let timeout
    try {
      await new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`WebGL rendered fewer than ${frameLimit} frames`)), timeoutMs)
        function countFrame() {
          if (sampling && drawCalls) drawsPerFrame.push(drawCalls)
          if (drawsPerFrame.length >= frameLimit) return resolve()
          drawCalls = 0
          sampling = true
          nextFrame = requestAnimationFrame(countFrame)
        }
        nextFrame = requestAnimationFrame(countFrame)
      })
    } finally {
      clearTimeout(timeout)
      cancelAnimationFrame(nextFrame)
      for (const [name, method] of original) gl[name] = method
    }
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    const count = pattern => Object.entries(calls).reduce((total, [name, times]) => total + (pattern.test(name) ? times : 0), 0)
    return {
      start, end: raceSample(), context: gl.constructor.name,
      renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      frames: drawsPerFrame.length,
      drawsPerFrame,
      drawCalls: count(/^draw/),
      textureUploads: count(/tex|Mipmap/i),
      bufferUploads: count(/^buffer/),
      calls,
    }
  }, { frameLimit: FRAMES, timeoutMs: CAPTURE_TIMEOUT_MS })
}
