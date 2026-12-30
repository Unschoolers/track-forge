/** One world-space quad, only for the detonation. Turbulence moves outward
 * with the flame front and continues rolling as incandescent gas cools. */
export const timeBombFragment = `
precision highp float;
varying vec2 outTexCoord;
uniform float age;

float hash(vec2 p) {
  vec3 a = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x),
             mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
}
float cloud(vec2 p) {
  mat2 m = mat2(1.66, 1.23, -1.23, 1.66);
  float v = .50 * noise(p);
  p = m * p; v += .26 * noise(p);
  p = m * p; v += .14 * noise(p);
  p = m * p; v += .07 * noise(p);
  return v + .035 * noise(m * p);
}
void main() {
  vec2 p = (outTexCoord - .5) * 2.;
  float d = length(p);
  if (d > 1.) discard;
  float t = age;
  float growth = 1. - exp(-t * 8.);
  float radius = .085 + .42 * growth + .09 * t;
  vec2 uv = p / radius;
  vec2 flow = uv * (2.95 - .42 * t) + vec2(7.4, 5.3 - .8 * t);
  float roll = cloud(flow + vec2(.8, -.7) * t);
  float gas = cloud(flow * 1.8 + vec2(1.3, -1.8) * roll - t * .48);
  float licks = noise(uv * 31. + gas * 3. - 1.4 * t);
  float r = length(uv);
  float edge = r + .72 * (.5 - roll) + .66 * (.5 - gas);
  float thickness = 1. - smoothstep(.60 - .26 * t, 1.06, edge);
  float density = max(thickness, 1. - smoothstep(.28, .44, r));
  float h = .88 + .15 * licks + gas * 1.17 + roll * .4 - r * .89 - 1.25 * pow(t, .74);
  vec3 ash = mix(vec3(.076, .063, .072), vec3(.39, .35, .32), smoothstep(.27,.85, gas)) * (.86 + uv.y * .32 + .13 * licks);
  vec3 fire = mix(ash, vec3(.68, .088, .008), smoothstep(.08, .43, h));
  fire = mix(fire, vec3(1., .42, .025), smoothstep(.36, .63, h));
  fire = mix(fire, vec3(1., .92, .27), smoothstep(.59, .92, h));
  fire = mix(fire, vec3(1., 1., .94), smoothstep(.87, 1.25, h));
  float wave = 1. - exp(-t * 6.);
  float shock = (1. - smoothstep(0., .039, abs(d - wave))) * exp(-t * 6.);
  float glow = exp(-4. * d * d) * exp(-4.8 * t) * 1.45;
  vec3 light = vec3(1., .57, .15) * glow + vec3(1., .86, .6) * shock;
  float fade = 1. - smoothstep(.81, 1., d);
  gl_FragColor = vec4((fire * density + light) * fade, density * fade);
}`
