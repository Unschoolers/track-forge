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

function link(gl: WebGLRenderingContext): WebGLProgram {
  const program = gl.createProgram()
  if (!program) throw new Error('Could not allocate the racer preview program.')
  let vertex: WebGLShader | null = null
  let fragment: WebGLShader | null = null
  try {
    vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SOURCE)
    fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SOURCE)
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

type Resources = {
  program: WebGLProgram
  positions: WebGLBuffer
  uv: WebGLBuffer
  indices: WebGLBuffer
  texture: WebGLTexture
}

function allocate(gl: WebGLRenderingContext): Resources {
  const program = link(gl)
  const positions = gl.createBuffer()
  const uv = gl.createBuffer()
  const indices = gl.createBuffer()
  const texture = gl.createTexture()
  if (positions && uv && indices && texture) return { program, positions, uv, indices, texture }
  gl.deleteProgram(program)
  gl.deleteBuffer(positions)
  gl.deleteBuffer(uv)
  gl.deleteBuffer(indices)
  gl.deleteTexture(texture)
  throw new Error('Could not allocate the racer preview mesh.')
}

function release(gl: WebGLRenderingContext, resources: Resources) {
  gl.useProgram(null)
  gl.deleteProgram(resources.program)
  gl.deleteBuffer(resources.positions)
  gl.deleteBuffer(resources.uv)
  gl.deleteBuffer(resources.indices)
  gl.deleteTexture(resources.texture)
}

function bindAttribute(gl: WebGLRenderingContext, program: WebGLProgram, name: string, buffer: WebGLBuffer) {
  const location = gl.getAttribLocation(program, name)
  if (location < 0) throw new Error('Racer preview shader attribute unavailable.')
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.enableVertexAttribArray(location)
  gl.vertexAttribPointer(location, COORDS_PER_VERTEX, gl.FLOAT, false, 0, 0)
}

function initialize(gl: WebGLRenderingContext, resources: Resources, image: HTMLImageElement) {
  gl.useProgram(resources.program)
  bindAttribute(gl, resources.program, 'a_position', resources.positions)
  bindAttribute(gl, resources.program, 'a_uv', resources.uv)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, resources.texture)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
  gl.uniform1i(gl.getUniformLocation(resources.program, 'u_artwork'), 0)
  gl.clearColor(0, 0, 0, 0)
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

/** Draw normalized XY/UV pairs with Y measured down from the original artwork's top.
 * One texture and three buffers live for the preview's lifetime. Only XY changes per frame.
 */
export function createRacerRigRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const context = canvas.getContext('webgl', {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
  })
  if (!context) throw new Error('WebGL is unavailable for the racer preview.')
  const gl = context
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
      const indexBuffer = toIndexBuffer(uv, indices)
      gl.bindBuffer(gl.ARRAY_BUFFER, resources.uv)
      gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, resources.positions)
      gl.bufferData(gl.ARRAY_BUFFER, uv.byteLength, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, resources.indices)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexBuffer, gl.STATIC_DRAW)
      if (gl.getError() !== gl.NO_ERROR) throw new Error('Could not upload the racer preview mesh.')
      positionLength = uv.length
      indexCount = indexBuffer.length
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
