/** Body-local painted mask, illuminated from a fixed world direction. */
export const vehicleMetallicFragment = `
precision mediump float;
varying vec2 outTexCoord;
uniform sampler2D paintMask;
uniform vec2 lightDirection;
uniform float aspect;
uniform float strength;
uniform float night;
uniform vec3 finishBands;
uniform vec2 finishMaterial;

void main() {
  float mask = texture2D(paintMask, outTexCoord).a;
  // Canvas coordinates run downwards, while shader UVs run upwards.
  vec2 p = vec2((outTexCoord.x - .5) * aspect, .5 - outTexCoord.y);
  float reach = max(length(vec2(aspect * lightDirection.x, lightDirection.y)) * .42, .001);
  float t = clamp(.5 + dot(p, lightDirection) / (2.0 * reach), 0.0, 1.0);
  float highlight = smoothstep(.39, .54, t) * (1.0 - smoothstep(.54, .62, t));
  highlight = mix(highlight, highlight * highlight, finishMaterial.x);
  float sky = smoothstep(.70, .84, t) * (1.0 - smoothstep(.84, 1.0, t));
  float shadow = smoothstep(.0, .26, t) * (1.0 - smoothstep(.26, .39, t));
  shadow += smoothstep(.62, .71, t) * (1.0 - smoothstep(.71, .84, t));
  // Chrome has a subtle smoked mirror tint even between the reflected bands.
  shadow += finishMaterial.x * .18;
  vec3 bright = mix(vec3(1.0, .97, .90), vec3(.76, .87, 1.0), night);
  vec3 dark = mix(vec3(.09, .13, .20), vec3(.04, .08, .20), night);
  bright = mix(bright, vec3(.95, .98, 1.0), finishMaterial.x * .78);
  dark = mix(dark, vec3(.035, .055, .09), finishMaterial.x * .6);
  if (finishMaterial.y > 0.0) {
    // The body turns beneath the same world light. Only the highlight shifts hue.
    vec2 view = lightDirection * .5 + .5;
    vec3 pearl = mix(vec3(.15, .96, .79), vec3(.96, .32, 1.0), view.x);
    pearl = mix(pearl, mix(vec3(1.0, .60, .28), vec3(.30, .62, 1.0), view.y), .32);
    bright = mix(bright, pearl, finishMaterial.y);
  }
  float a = clamp(dot(vec3(highlight, sky, shadow), finishBands) * mask * strength, 0.0, 1.0);
  vec3 color = mix(dark, bright, clamp((highlight + sky * .45) / max(highlight + sky * .45 + shadow * .33, .001), 0.0, 1.0));
  gl_FragColor = vec4(color * a, a);
}`
