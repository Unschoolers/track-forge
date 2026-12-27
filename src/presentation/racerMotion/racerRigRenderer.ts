import type { LayeredRigMeshFrame } from './layeredRigMotion'
import { createLayeredBlinkUniforms, LAYERED_BLINK_FRAGMENT_SOURCE } from './layeredRigBlinkShader.js'

const VERTEX_SOURCE = `
attribute vec2 a_position;
attribute vec2 a_uv;
varying mediump vec2 v_uv;
void main() {
  gl_Position = vec4(a_position.x * 2.0 - 1.0, 1.0 - a_position.y * 2.0, 0.0, 1.0);
  v_uv = a_uv;
}`

const FRAGMENT_SOURCE = `
precision mediump float;
uniform sampler2D u_artwork;
varying mediump vec2 v_uv;
void main() {
  gl_FragColor = texture2D(u_artwork, v_uv);
}`

const COORDS_PER_VERTEX = 2
const INDICES_PER_TRIANGLE = 3
const MAX_MESH_INDEX = 65535

function compile(gl: WebGLRenderingContext, kind: number, source: string): WebGLShader {
  const shader = gl.createShader(kind)
  if (!shader) throw new Error('Could not allocate the racer preview shader.')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
  const message = gl.getShaderInfoLog(shader)
  gl.deleteShader(shader)
  throw new Error(message || 'Could not compile the racer preview shader.')
}

function link(gl: WebGLRenderingContext, fragmentSource = FRAGMENT_SOURCE): WebGLProgram {
  const program = gl.createProgram()
  if (!program) throw new Error('Could not allocate the racer preview program.')
  let vertex: WebGLShader | null = null
  let fragment: WebGLShader | null = null
  try {
    vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SOURCE)
    fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource)
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'Could not link the racer preview program.')
    }
    return program
  } catch (error) {
    gl.deleteProgram(program)
    throw error
  } finally {
    gl.deleteShader(vertex)
    gl.deleteShader(fragment)
  }
}

type MeshResources = {
  positions: WebGLBuffer
  uv: WebGLBuffer
  indices: WebGLBuffer
  texture: WebGLTexture
}

type Resources = MeshResources & { program: WebGLProgram }

function allocateMesh(gl: WebGLRenderingContext): MeshResources {
  const positions = gl.createBuffer()
  const uv = gl.createBuffer()
  const indices = gl.createBuffer()
  const texture = gl.createTexture()
  if (positions && uv && indices && texture) return { positions, uv, indices, texture }
  gl.deleteBuffer(positions)
  gl.deleteBuffer(uv)
  gl.deleteBuffer(indices)
  gl.deleteTexture(texture)
  throw new Error('Could not allocate the racer preview mesh.')
}

function allocate(gl: WebGLRenderingContext): Resources {
  const program = link(gl)
  try {
    return { program, ...allocateMesh(gl) }
  } catch (error) {
    gl.deleteProgram(program)
    throw error
  }
}

function releaseMesh(gl: WebGLRenderingContext, resources: MeshResources) {
  gl.deleteBuffer(resources.positions)
  gl.deleteBuffer(resources.uv)
  gl.deleteBuffer(resources.indices)
  gl.deleteTexture(resources.texture)
}

function release(gl: WebGLRenderingContext, resources: Resources) {
  gl.useProgram(null)
  gl.deleteProgram(resources.program)
  releaseMesh(gl, resources)
}

function bindAttribute(gl: WebGLRenderingContext, program: WebGLProgram, name: string, buffer: WebGLBuffer) {
  const location = gl.getAttribLocation(program, name)
  if (location < 0) throw new Error('Racer preview shader attribute unavailable.')
  bindAttributeLocation(gl, location, buffer)
}

function bindAttributeLocation(gl: WebGLRenderingContext, location: number, buffer: WebGLBuffer) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.enableVertexAttribArray(location)
  gl.vertexAttribPointer(location, COORDS_PER_VERTEX, gl.FLOAT, false, 0, 0)
}

function initialize(gl: WebGLRenderingContext, resources: Resources, image: HTMLImageElement) {
  gl.useProgram(resources.program)
  bindAttribute(gl, resources.program, 'a_position', resources.positions)
  bindAttribute(gl, resources.program, 'a_uv', resources.uv)
  uploadTexture(gl, resources.texture, image)
  gl.uniform1i(gl.getUniformLocation(resources.program, 'u_artwork'), 0)
  gl.clearColor(0, 0, 0, 0)
}

function uploadTexture(gl: WebGLRenderingContext, texture: WebGLTexture, image: HTMLImageElement) {
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
  if (gl.getError() !== gl.NO_ERROR) throw new Error('Could not upload the racer preview artwork.')
}

function toIndexBuffer(uv: Float32Array, indices: Uint32Array): Uint16Array {
  const vertices = uv.length / COORDS_PER_VERTEX
  if (!vertices || !Number.isInteger(vertices) || !indices.length || indices.length % INDICES_PER_TRIANGLE !== 0) {
    throw new Error('Invalid racer preview geometry.')
  }
  for (const index of indices) {
    if (index >= vertices || index > MAX_MESH_INDEX) throw new Error('Racer preview mesh index out of range.')
  }
  return new Uint16Array(indices)
}

function uploadMesh(gl: WebGLRenderingContext, resources: MeshResources, uv: Float32Array, indices: Uint32Array) {
  const indexBuffer = toIndexBuffer(uv, indices)
  gl.bindBuffer(gl.ARRAY_BUFFER, resources.uv)
  gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ARRAY_BUFFER, resources.positions)
  gl.bufferData(gl.ARRAY_BUFFER, uv.byteLength, gl.DYNAMIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, resources.indices)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexBuffer, gl.STATIC_DRAW)
  if (gl.getError() !== gl.NO_ERROR) throw new Error('Could not upload the racer preview mesh.')
  return indexBuffer.length
}

function contextFor(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl', {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
  })
  if (!context) throw new Error('WebGL is unavailable for the racer preview.')
  return context
}

/** Draw normalized XY/UV pairs with Y measured down from the original artwork's top.
 * One texture and three buffers live for the preview's lifetime. Only XY changes per frame.
 */
export function createRacerRigRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const gl = contextFor(canvas)
  const resources = allocate(gl)
  try {
    initialize(gl, resources, image)
  } catch (error) {
    release(gl, resources)
    throw error
  }
  let indexCount = 0, positionLength = 0, disposed = false
  function checkContext() {
    if (disposed || gl.isContextLost()) throw new Error('Racer preview closed or its graphics context was lost.')
  }
  return {
    setMesh(uv: Float32Array, indices: Uint32Array) {
      checkContext()
      indexCount = uploadMesh(gl, resources, uv, indices)
      positionLength = uv.length
    },
    draw(positions: Float32Array) {
      checkContext()
      if (!indexCount || positions.length !== positionLength) throw new Error('Racer preview geometry is not ready.')
      gl.bindBuffer(gl.ARRAY_BUFFER, resources.positions)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions)
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0)
    },
    dispose() {
      if (disposed) return
      disposed = true
      release(gl, resources)
    },
  }
}

type LayerResources = {
  resources: MeshResources
  frame: LayeredRigMeshFrame
  indexCount: number
}

function allocateLayer(gl: WebGLRenderingContext, frame: LayeredRigMeshFrame, image: HTMLImageElement): LayerResources {
  const resources = allocateMesh(gl)
  try {
    uploadTexture(gl, resources.texture, image)
    return { resources, frame, indexCount: uploadMesh(gl, resources, frame.uv, frame.indices) }
  } catch (error) {
    releaseMesh(gl, resources)
    throw error
  }
}

function sameValues(left: Float32Array | Uint32Array, right: Float32Array | Uint32Array) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function updateLayer(gl: WebGLRenderingContext, layer: LayerResources, frame: LayeredRigMeshFrame) {
  if (!sameValues(layer.frame.uv, frame.uv) || !sameValues(layer.frame.indices, frame.indices)) {
    layer.indexCount = uploadMesh(gl, layer.resources, frame.uv, frame.indices)
  }
  layer.frame = frame
}

type AttributeLocations = { position: number; uv: number }

function drawLayer(gl: WebGLRenderingContext, layer: LayerResources, locations: AttributeLocations) {
  const { resources, frame, indexCount } = layer
  bindAttributeLocation(gl, locations.position, resources.positions)
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.positions)
  bindAttributeLocation(gl, locations.uv, resources.uv)
  gl.bindTexture(gl.TEXTURE_2D, resources.texture)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, resources.indices)
  gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0)
}

function createLayerResources(gl: WebGLRenderingContext, frames: readonly LayeredRigMeshFrame[], images: ReadonlyMap<string, HTMLImageElement>) {
  const layers: LayerResources[] = []
  try {
    for (const frame of frames) {
      const image = images.get(frame.id)
      if (!image) throw new Error('Layered rig artwork is missing.')
      layers.push(allocateLayer(gl, frame, image))
    }
    return layers
  } catch (error) {
    for (const layer of layers) releaseMesh(gl, layer.resources)
    throw error
  }
}

/** One shared WebGL program with independent layer textures. Composite in manifest order. */
export function createLayeredRacerRigRenderer(
  canvas: HTMLCanvasElement,
  frames: readonly LayeredRigMeshFrame[],
  images: ReadonlyMap<string, HTMLImageElement>,
) {
  const gl = contextFor(canvas)
  const program = link(gl, LAYERED_BLINK_FRAGMENT_SOURCE)
  const applyBlink = createLayeredBlinkUniforms(gl, program)
  const locations = { position: gl.getAttribLocation(program, 'a_position'), uv: gl.getAttribLocation(program, 'a_uv') }
  let layers: LayerResources[]
  try {
    if (locations.position < 0 || locations.uv < 0) throw new Error('Racer preview shader attribute unavailable.')
    gl.useProgram(program)
    gl.uniform1i(gl.getUniformLocation(program, 'u_artwork'), 0)
    gl.clearColor(0, 0, 0, 0)
    layers = createLayerResources(gl, frames, images)
  } catch (error) {
    gl.useProgram(null)
    gl.deleteProgram(program)
    throw error
  }
  let disposed = false
  function checkContext() {
    if (disposed || gl.isContextLost()) throw new Error('Racer preview closed or its graphics context was lost.')
  }
  return {
    setMeshes(updated: readonly LayeredRigMeshFrame[]) {
      checkContext()
      if (updated.length !== layers.length) throw new Error('Layered rig topology changed; reload its artwork.')
      for (const [index, layer] of layers.entries()) {
        const frame = updated[index]
        if (!frame || frame.id !== layer.frame.id) throw new Error('Layered rig draw order changed; reload its artwork.')
        updateLayer(gl, layer, frame)
      }
    },
    draw(isolate?: string) {
      checkContext()
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      for (const layer of layers) {
        if (isolate === undefined || layer.frame.id === isolate) {
          applyBlink(layer.frame)
          drawLayer(gl, layer, locations)
        }
      }
      gl.disable(gl.BLEND)
    },
    dispose() {
      if (disposed) return
      disposed = true
      gl.useProgram(null)
      gl.deleteProgram(program)
      for (const layer of layers) releaseMesh(gl, layer.resources)
      layers = []
    },
  }
}
