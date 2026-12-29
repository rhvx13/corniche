import * as THREE from 'three'

/**
 * Graphics helpers for the upgraded look: procedural noise textures (normal
 * maps, wet/puddle mask), world-space colour noise for every flat material,
 * the wet-road PBR material, the puddle reflector shader, sun-shaft / fire
 * textures and the speed motion-blur pass.
 */

/* ------------------------------------------------------------------ */
/* Tileable value noise (JS side, used to paint the procedural maps)  */
/* ------------------------------------------------------------------ */

function hash2(ix: number, iy: number, seed: number) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function smooth(t: number) {
  return t * t * (3 - 2 * t)
}

function tileNoise(x: number, y: number, period: number, seed: number) {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = smooth(x - x0)
  const fy = smooth(y - y0)
  const wrap = (v: number) => ((v % period) + period) % period
  const xa = wrap(x0)
  const xb = wrap(x0 + 1)
  const ya = wrap(y0)
  const yb = wrap(y0 + 1)
  const a = hash2(xa, ya, seed)
  const b = hash2(xb, ya, seed)
  const c = hash2(xa, yb, seed)
  const d = hash2(xb, yb, seed)
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
}

/** Tileable fbm; u and v in [0, 1). */
function tileFbm(u: number, v: number, period: number, octaves: number, seed: number) {
  let amp = 0.5
  let sum = 0
  let norm = 0
  let p = period
  let f = 1
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileNoise(u * p, v * p, p, seed + o * 31)
    norm += amp
    amp *= 0.5
    f *= 2
    p *= 2
  }
  void f
  return sum / norm
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

function makeDataTexture(data: Uint8Array, size: number, repeat = true) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.colorSpace = THREE.NoColorSpace
  tex.needsUpdate = true
  return tex
}

/* ------------------------------------------------------------------ */
/* Procedural normal maps (step 3)                                    */
/* ------------------------------------------------------------------ */

const normalCache = new Map<string, THREE.Texture>()
let surfaceAnisotropy = 4

/** Set anisotropic filtering for the procedural normal and puddle maps. */
export function setSurfaceAnisotropy(value: number) {
  const next = Math.max(1, Math.min(16, Math.floor(value) || 1))
  if (next === surfaceAnisotropy) return
  surfaceAnisotropy = next
  for (const tex of normalCache.values()) {
    tex.anisotropy = next
    tex.needsUpdate = true
  }
  if (puddleTex) {
    puddleTex.anisotropy = next
    puddleTex.needsUpdate = true
  }
}

type SurfaceKind = 'asphalt' | 'paving' | 'concrete' | 'metal'

function heightAt(kind: SurfaceKind, u: number, v: number) {
  switch (kind) {
    case 'asphalt': {
      const grain = tileFbm(u, v, 48, 3, 5)
      const stones = tileFbm(u, v, 14, 2, 41)
      const crack = Math.pow(clamp01(tileFbm(u, v, 5, 2, 77) * 1.3 - 0.55), 1.4)
      return grain * 0.55 + stones * 0.4 - crack * 0.25
    }
    case 'paving': {
      // 4 x 4 tiles per texture with recessed joints.
      const cx = (u * 4) % 1
      const cy = (v * 4) % 1
      const jx = smoothstep(0.0, 0.07, Math.min(cx, 1 - cx))
      const jy = smoothstep(0.0, 0.07, Math.min(cy, 1 - cy))
      const tile = 0.55 + 0.15 * hash2(Math.floor(u * 4), Math.floor(v * 4), 13)
      return tile * jx * jy + tileFbm(u, v, 40, 2, 23) * 0.18
    }
    case 'concrete': {
      const blotch = tileFbm(u, v, 9, 3, 31)
      const pore = tileFbm(u, v, 64, 2, 57)
      return blotch * 0.75 + pore * 0.25
    }
    case 'metal':
    default: {
      const brushed = tileFbm(u * 0.4, v, 40, 2, 67)
      return brushed * 0.8 + tileFbm(u, v, 12, 2, 71) * 0.2
    }
  }
}

/** Tangent-space normal map generated from a procedural height field. */
export function surfaceNormalTexture(kind: SurfaceKind, repeatX = 1, repeatY = 1): THREE.Texture {
  const key = `${kind}-${repeatX}-${repeatY}`
  const hit = normalCache.get(key)
  if (hit) return hit
  const size = 256
  const h = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      h[y * size + x] = heightAt(kind, x / size, y / size)
    }
  }
  const data = new Uint8Array(size * size * 4)
  const strength = kind === 'asphalt' ? 2.6 : kind === 'paving' ? 3.2 : kind === 'metal' ? 1.6 : 2.2
  const idx = (x: number, y: number) => ((y + size) % size) * size + ((x + size) % size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h[idx(x - 1, y)] - h[idx(x + 1, y)]) * strength
      const dy = (h[idx(x, y + 1)] - h[idx(x, y - 1)]) * strength
      const len = Math.hypot(dx, dy, 1)
      const o = (y * size + x) * 4
      data[o] = Math.round(((dx / len) * 0.5 + 0.5) * 255)
      data[o + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255)
      data[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255)
      data[o + 3] = 255
    }
  }
  const tex = makeDataTexture(data, size)
  tex.anisotropy = surfaceAnisotropy
  tex.repeat.set(repeatX, repeatY)
  normalCache.set(key, tex)
  return tex
}

/* ------------------------------------------------------------------ */
/* Puddle / wet mask and roughness map (step 4)                       */
/* ------------------------------------------------------------------ */

/** Size in metres of one tile of the puddle mask. */
export const PUDDLE_TILE = 12

let puddleTex: THREE.Texture | null = null

/**
 * RGBA data map: R = puddle blob (0..1), G = wetness (0..1),
 * B = fine grain, A = 255. Dry roughness 0.8, wet 0.2, puddle 0.
 */
export function puddleMaskTexture(): THREE.Texture {
  if (puddleTex) return puddleTex
  const size = 256
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      // Broad wetness: most of the street is wet after rain, with dry patches.
      const wNoise = tileFbm(u, v, 3, 3, 11)
      const wet = clamp01(0.15 + 0.85 * smoothstep(0.3, 0.62, wNoise))
      // Puddles: smooth blobs with a slightly noisy edge, only on wet ground.
      const pNoise = tileFbm(u, v, 2, 3, 47)
      const edge = tileFbm(u, v, 16, 2, 91)
      const pud = smoothstep(0.58, 0.72, pNoise + (edge - 0.5) * 0.08) * wet
      const grain = tileFbm(u, v, 24, 2, 5)
      const o = (y * size + x) * 4
      data[o] = Math.round(clamp01(pud) * 255)
      data[o + 1] = Math.round(wet * 255)
      data[o + 2] = Math.round(grain * 255)
      data[o + 3] = 255
    }
  }
  puddleTex = makeDataTexture(data, size)
  puddleTex.anisotropy = surfaceAnisotropy
  return puddleTex
}

/** GLSL: world-space puddle mask UV. Shared by the road and the reflector. */
const PUDDLE_GLSL = /* glsl */ `
  vec2 puddleUv(vec3 w, float scroll) {
    return vec2((w.x + 7.2) / ${PUDDLE_TILE.toFixed(1)}, (w.z + scroll) / ${PUDDLE_TILE.toFixed(1)});
  }
`

/* ------------------------------------------------------------------ */
/* World-space colour noise for every flat material (step 2)          */
/* ------------------------------------------------------------------ */

const NOISE_GLSL = /* glsl */ `
  float fxHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float fxNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(fxHash(i), fxHash(i + vec3(1.0, 0.0, 0.0)), f.x),
          mix(fxHash(i + vec3(0.0, 1.0, 0.0)), fxHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
      mix(mix(fxHash(i + vec3(0.0, 0.0, 1.0)), fxHash(i + vec3(1.0, 0.0, 1.0)), f.x),
          mix(fxHash(i + vec3(0.0, 1.0, 1.0)), fxHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
      f.z);
  }
  float fxFbm(vec3 p) {
    return fxNoise(p) * 0.62 + fxNoise(p * 2.13 + 7.1) * 0.38;
  }
`

function worldPosVertex(shader: { vertexShader: string }) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vFxWPos;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vFxWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #else
        vFxWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #endif`,
    )
}

/**
 * Patch a built-in material so every flat colour gets procedural fbm noise
 * (world-space, so there are no UV seams and instancing works).
 */
export function applyNoise<T extends THREE.Material>(mat: T, scale = 0.7, strength = 0.09): T {
  const key = `fx-noise-${scale}-${strength}`
  mat.onBeforeCompile = (shader) => {
    worldPosVertex(shader)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vFxWPos;\n${NOISE_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= 1.0 + (fxFbm(vFxWPos * ${scale.toFixed(3)}) - 0.5) * ${(strength * 2).toFixed(3)};`,
      )
  }
  mat.customProgramCacheKey = () => key
  return mat
}

/* ------------------------------------------------------------------ */
/* Wet road material: roughness map + colour noise (steps 2, 3, 4)    */
/* ------------------------------------------------------------------ */

/**
 * Road PBR material. The roughness map is evaluated per pixel from the
 * puddle mask: dry asphalt 0.8, wet 0.2, puddles 0 (mirror). It also gets
 * the asphalt normal map and world-space colour noise.
 */
export function roadMaterial(map: THREE.Texture, scroll: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map,
    color: '#f4efe9',
    roughness: 1,
    metalness: 0.06,
    normalMap: surfaceNormalTexture('asphalt', 5, 42),
    normalScale: new THREE.Vector2(0.75, 0.75),
    envMapIntensity: 0.9,
  })
  mat.onBeforeCompile = (shader) => {
    worldPosVertex(shader)
    shader.uniforms.uPuddleMap = { value: puddleMaskTexture() }
    shader.uniforms.uPuddleScroll = scroll
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFxWPos;
        uniform sampler2D uPuddleMap;
        uniform float uPuddleScroll;
        ${NOISE_GLSL}
        ${PUDDLE_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= 1.0 + (fxFbm(vFxWPos * 0.55) - 0.5) * 0.22;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        vec2 pmUv = puddleUv(vFxWPos, uPuddleScroll);
        vec4 pm = texture2D(uPuddleMap, pmUv);
        float pmDry = 0.8;
        float pmWet = 0.2;
        float pmPuddle = 0.0;
        float pmPudMask = smoothstep(0.35, 0.65, pm.r);
        // Dry 0.8, wet 0.2, puddles 0, plus a little grain on the dry parts.
        float pmRough = mix(mix(pmDry, pmWet, pm.g), pmPuddle, pmPudMask);
        roughnessFactor = pmRough + (pm.b - 0.5) * 0.05 * (1.0 - pmPudMask);`,
      )
  }
  mat.customProgramCacheKey = () => 'fx-wet-road'
  return mat
}

/* ------------------------------------------------------------------ */
/* Planar reflection on the wet road (step 8)                         */
/* ------------------------------------------------------------------ */

/** Reflector shader: mirrors the scene through the puddles and wet film only. */
export const puddleReflectorShader = {
  name: 'PuddleReflectorShader',
  uniforms: {
    color: { value: null as THREE.Color | null },
    tDiffuse: { value: null as THREE.Texture | null },
    textureMatrix: { value: null as THREE.Matrix4 | null },
    uPuddleMap: { value: null as THREE.Texture | null },
    uPuddleScroll: { value: 0 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vReflWorld;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vReflWorld = wp.xyz;
      vUv = textureMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform sampler2D uPuddleMap;
    uniform float uPuddleScroll;
    varying vec4 vUv;
    varying vec3 vReflWorld;
    ${PUDDLE_GLSL}
    void main() {
      vec2 uv = vUv.xy / vUv.w;
      vec3 refl = texture2D(tDiffuse, uv).rgb;
      vec2 pmUv = puddleUv(vReflWorld, uPuddleScroll);
      vec4 pm = texture2D(uPuddleMap, pmUv);
      float pud = smoothstep(0.35, 0.65, pm.r);
      float wet = pm.g;
      float dist = distance(cameraPosition, vReflWorld);
      float fade = 1.0 - smoothstep(110.0, 230.0, dist);
      float edge = 1.0 - smoothstep(6.6, 7.15, abs(vReflWorld.x));
      float alpha = clamp(pud * 0.85 + wet * 0.12, 0.0, 0.92) * fade * edge;
      if (alpha < 0.012) discard;
      gl_FragColor = vec4(refl * color, alpha);
    }
  `,
}

/* ------------------------------------------------------------------ */
/* Dusk sky environment (for clear-coat reflections)                  */
/* ------------------------------------------------------------------ */

let envTex: THREE.Texture | null = null

/** Equirectangular dusk environment in the direction of the sun. */
export function duskEnvTexture(sunDir: THREE.Vector3): THREE.Texture {
  if (envTex) return envTex
  const w = 512
  const h = 256
  const c = makeCanvas(w, h)
  const ctx = c.getContext('2d')!
  const sky = ctx.createLinearGradient(0, 0, 0, h)
  sky.addColorStop(0, '#16244e')
  sky.addColorStop(0.3, '#3d3868')
  sky.addColorStop(0.44, '#b56a5c')
  sky.addColorStop(0.5, '#ffb36e')
  sky.addColorStop(0.53, '#5a3a44')
  sky.addColorStop(0.7, '#221a2a')
  sky.addColorStop(1, '#14111c')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, h)

  // Neon light band on the left (city side) and the sea side (right).
  const neon = ctx.createLinearGradient(0, h * 0.44, 0, h * 0.56)
  neon.addColorStop(0, 'rgba(255,140,90,0)')
  neon.addColorStop(0.5, 'rgba(255,150,95,0.35)')
  neon.addColorStop(1, 'rgba(255,140,90,0)')
  ctx.fillStyle = neon
  ctx.fillRect(w * 0.55, h * 0.42, w * 0.3, h * 0.16)

  // Sun glow.
  const az = Math.atan2(sunDir.z, sunDir.x)
  const u = az / (Math.PI * 2) + 0.5
  const el = Math.asin(Math.max(-1, Math.min(1, sunDir.y)))
  const sv = clamp01(el / Math.PI + 0.5)
  const sx = u * w
  const sy = (1 - sv) * h
  for (const off of [-w, 0, w]) {
    const g = ctx.createRadialGradient(sx + off, sy, 0, sx + off, sy, 90)
    g.addColorStop(0, 'rgba(255,244,214,1)')
    g.addColorStop(0.18, 'rgba(255,206,140,0.9)')
    g.addColorStop(0.5, 'rgba(255,150,90,0.35)')
    g.addColorStop(1, 'rgba(255,140,90,0)')
    ctx.fillStyle = g
    ctx.fillRect(sx + off - 90, sy - 90, 180, 180)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.colorSpace = THREE.SRGBColorSpace
  envTex = tex
  return tex
}

/* ------------------------------------------------------------------ */
/* Sun shafts, fire and contact AO textures (steps 6, 9, 11)          */
/* ------------------------------------------------------------------ */

/** Soft streaked light shaft card: bright near the sun, fading to the ground. */
export function sunShaftTexture(): THREE.Texture {
  const w = 128
  const h = 256
  const c = makeCanvas(w, h)
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w
      const v = y / h // 0 = top (sun side), 1 = bottom (ground)
      const edge = Math.pow(Math.sin(Math.PI * u), 1.6)
      const fall = Math.pow(1 - v, 1.35) * smoothstep(0.0, 0.12, v)
      const streak = 0.45 + 0.55 * tileFbm(u, 0.13, 24, 2, 19) * (0.6 + 0.4 * tileFbm(u * 0.25, v * 0.6, 4, 2, 23))
      const a = clamp01(edge * fall * streak)
      const o = (y * w + x) * 4
      img.data[o] = 255
      img.data[o + 1] = 236
      img.data[o + 2] = 206
      img.data[o + 3] = Math.round(a * 255)
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

let fireTex: THREE.Texture | null = null

/** Warm flame sprite (teardrop, hot core, soft glow). */
export function fireTexture(): THREE.Texture {
  if (fireTex) return fireTex
  const s = 128
  const c = makeCanvas(s, s)
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, s, s)
  const blob = (x: number, y: number, r: number, stops: [number, string][]) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    for (const [p, col] of stops) g.addColorStop(p, col)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, s, s)
  }
  // Teardrop body stacked from wide base to a pointed tip.
  for (let i = 0; i < 9; i++) {
    const t = i / 8
    const y = s * 0.86 - t * s * 0.66
    const r = s * (0.26 - t * 0.2)
    const x = s * 0.5 + Math.sin(t * 5.2) * s * 0.035
    blob(x, y, r, [
      [0, 'rgba(255,236,170,0.85)'],
      [0.45, 'rgba(255,150,50,0.55)'],
      [1, 'rgba(255,80,20,0)'],
    ])
  }
  // Hot core.
  blob(s * 0.5, s * 0.76, s * 0.1, [
    [0, 'rgba(255,252,235,0.95)'],
    [0.5, 'rgba(255,220,140,0.6)'],
    [1, 'rgba(255,170,80,0)'],
  ])
  fireTex = new THREE.CanvasTexture(c)
  fireTex.colorSpace = THREE.SRGBColorSpace
  return fireTex
}

let aoTex: THREE.Texture | null = null

/** Soft black gradient strip used for contact ambient occlusion at bases. */
export function contactAOTexture(): THREE.Texture {
  if (aoTex) return aoTex
  const w = 64
  const h = 8
  const c = makeCanvas(w, h)
  const ctx = c.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, w, 0)
  g.addColorStop(0, 'rgba(0,0,0,0.72)')
  g.addColorStop(0.35, 'rgba(0,0,0,0.36)')
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  aoTex = new THREE.CanvasTexture(c)
  aoTex.colorSpace = THREE.NoColorSpace
  return aoTex
}

/* ------------------------------------------------------------------ */
/* Speed motion blur pass (step 10)                                   */
/* ------------------------------------------------------------------ */

/**
 * Radial zoom blur driven by speed. The middle of the screen (where the car
 * is) stays sharp; only the street and the edges streak.
 */
export const SpeedBlurShader = {
  name: 'SpeedBlurShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uStrength: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    varying vec2 vUv;
    void main() {
      vec2 center = vec2(0.5, 0.56);
      vec2 dir = vUv - center;
      float r = length(dir * vec2(1.0, 0.8));
      // Keep the car (centre of the screen) crisp; streak the surroundings.
      float mask = smoothstep(0.26, 0.66, r);
      float amt = uStrength * mask * 0.26;
      if (amt < 0.002) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }
      vec3 acc = vec3(0.0);
      float wsum = 0.0;
      for (int i = 0; i < 9; i++) {
        float t = float(i) / 8.0;
        vec2 suv = center + dir * (1.0 - amt * t);
        float w = 1.0 - t * 0.6;
        acc += texture2D(tDiffuse, suv).rgb * w;
        wsum += w;
      }
      gl_FragColor = vec4(acc / wsum, 1.0);
    }
  `,
}
