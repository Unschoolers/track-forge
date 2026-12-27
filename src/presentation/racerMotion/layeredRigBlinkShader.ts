import type { LayeredRigBlink } from './layeredRigBlink.js'
import type { LayeredRigMeshFrame } from './layeredRigMotion.js'

// Compress the eye texture perpendicular to its axis, pulling adjacent pixels
// toward the lash line. The inverse warp stays inside its ellipse, reaches the
// identity with zero displacement slope at its boundary, and never folds or opens a seam.
export const LAYERED_BLINK_FRAGMENT_SOURCE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_artwork;
uniform float u_blink;
uniform vec2 u_textureSize;
uniform vec4 u_eye0;
uniform vec4 u_eye1;
uniform vec4 u_eyeAxes;
varying mediump vec2 v_uv;

vec2 blinkEye(vec2 p, vec4 eye, vec2 axis) {
  if (eye.z <= 0.0 || eye.w <= 0.0) return p;
  vec2 normal = vec2(-axis.y, axis.x);
  vec2 delta = p - eye.xy;
  float x = dot(delta, axis) / eye.z;
  if (abs(x) >= 1.0) return p;
  float side = 1.0 - x * x;
  float radius = eye.w * sqrt(side);
  float y = dot(delta, normal) / radius;
  if (abs(y) >= 1.0) return p;
  float edge = 1.0 - abs(y);
  float squeezed = y / (1.0 - 0.94 * u_blink * side * side * edge * edge);
  return p + normal * ((squeezed - y) * radius);
}

void main() {
  vec2 uv = v_uv;
  if (u_blink > 0.0) {
    vec2 p = uv * u_textureSize;
    p = blinkEye(p, u_eye0, u_eyeAxes.xy);
    p = blinkEye(p, u_eye1, u_eyeAxes.zw);
    uv = p / u_textureSize;
  }
  gl_FragColor = texture2D(u_artwork, uv);
}`

type Eye = LayeredRigBlink['eyes'][number]
type BlinkGl = Pick<WebGLRenderingContext, 'getUniformLocation' | 'uniform1f' | 'uniform2f' | 'uniform4f'>

function uploadEye(gl: Pick<BlinkGl, 'uniform4f'>, location: WebGLUniformLocation | null, eye: Eye | undefined) {
  gl.uniform4f(location, eye?.x ?? 0, eye?.y ?? 0, eye?.halfWidth ?? 0, eye?.halfHeight ?? 0)
}

/** The same program draws all meshes. Clear the effect for every non-face layer
 * so shared uniforms never leak a blink into a neighboring piece of artwork.
 */
export function createLayeredBlinkUniforms(gl: BlinkGl, program: WebGLProgram) {
  const amount = gl.getUniformLocation(program, 'u_blink')
  const textureSize = gl.getUniformLocation(program, 'u_textureSize')
  const eye0 = gl.getUniformLocation(program, 'u_eye0')
  const eye1 = gl.getUniformLocation(program, 'u_eye1')
  const axes = gl.getUniformLocation(program, 'u_eyeAxes')
  return (frame: LayeredRigMeshFrame) => {
    const strength = frame.blink ? frame.blinkAmount ?? 0 : 0
    gl.uniform1f(amount, strength)
    if (!frame.blink || strength <= 0) return
    const [first, second] = frame.blink.eyes
    gl.uniform2f(textureSize, frame.blink.width, frame.blink.height)
    uploadEye(gl, eye0, first)
    uploadEye(gl, eye1, second)
    const a = first?.angle ?? 0, b = second?.angle ?? 0
    gl.uniform4f(axes, Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b))
  }
}
