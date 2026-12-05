/** Body-local painted mask, illuminated from a fixed world direction. */
export const vehicleMetallicFragment = `
precision mediump float;
varying vec2 outTexCoord;
uniform sampler2D paintMask;
uniform vec2 lightDirection;
uniform float aspect;
uniform float strength;
uniform float night;

void main() {
  float mask = texture2D(paintMask, outTexCoord).a;
  // Canvas coordinates run downwards, while shader UVs run upwards.
  vec2 p = vec2((outTexCoord.x - .5) * aspect, .5 - outTexCoord.y);
  float reach = max(length(vec2(aspect * lightDirection.x, lightDirection.y)) * .42, .001);
  float t = clamp(.5 + dot(p, lightDirection) / (2.0 * reach), 0.0, 1.0);
  float highlight = smoothstep(.39, .54, t) * (1.0 - smoothstep(.54, .62, t));
  float sky = smoothstep(.70, .84, t) * (1.0 - smoothstep(.84, 1.0, t));
  float shadow = smoothstep(.0, .26, t) * (1.0 - smoothstep(.26, .39, t));
  shadow += smoothstep(.62, .71, t) * (1.0 - smoothstep(.71, .84, t));
  vec3 bright = mix(vec3(1.0, .97, .90), vec3(.76, .87, 1.0), night);
  vec3 dark = mix(vec3(.09, .13, .20), vec3(.04, .08, .20), night);
  float a = clamp((highlight * .90 + sky * .40 + shadow * .30) * mask * strength, 0.0, 1.0);
  vec3 color = mix(dark, bright, clamp((highlight + sky * .45) / max(highlight + sky * .45 + shadow * .33, .001), 0.0, 1.0));
  gl_FragColor = vec4(color * a, a);
}`
