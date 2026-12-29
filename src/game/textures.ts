import * as THREE from 'three'

/* Procedural canvas textures keep the game asset-free. */

const cache = new Map<string, THREE.Texture>()
const photoTextures = new Set<THREE.Texture>()
let anisotropy = 4

/** Set anisotropic filtering for all generated and photo textures. */
export function setTextureAnisotropy(value: number) {
  const next = Math.max(1, Math.min(16, Math.floor(value) || 1))
  if (next === anisotropy) return
  anisotropy = next
  // Photo textures still downloading pick up the new value when they upload.
  for (const tex of cache.values()) {
    tex.anisotropy = next
    if (tex.image) tex.needsUpdate = true
  }
  for (const tex of photoTextures) {
    tex.anisotropy = next
    if (tex.image) tex.needsUpdate = true
  }
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return { c, ctx: c.getContext('2d')! }
}

function finish(key: string, c: HTMLCanvasElement, opts: { repeat?: boolean; srgb?: boolean } = {}) {
  const tex = new THREE.CanvasTexture(c)
  if (opts.repeat) {
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
  }
  if (opts.srgb !== false) tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = anisotropy
  cache.set(key, tex)
  return tex
}

/** Real photo texture (bundled locally), tiled and colour-managed. */
export function photoTexture(url: string, repeatX: number, repeatY: number) {
  const tex = new THREE.TextureLoader().load(url)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = anisotropy
  tex.repeat.set(repeatX, repeatY)
  photoTextures.add(tex)
  return tex
}

/** Soft white radial glow, tinted by the material colour. */
export function glowTexture() {
  const hit = cache.get('glow')
  if (hit) return hit
  const { c, ctx } = canvas(128, 128)
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.22, 'rgba(255,255,255,0.72)')
  g.addColorStop(0.55, 'rgba(255,255,255,0.2)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  return finish('glow', c)
}

/** Soft elliptical light pool laid flat on the road. */
export function poolTexture() {
  const hit = cache.get('pool')
  if (hit) return hit
  const { c, ctx } = canvas(128, 128)
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, 'rgba(255,255,255,0.75)')
  g.addColorStop(0.4, 'rgba(255,255,255,0.32)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  return finish('pool', c)
}

/** Black blob shadow with soft edges. */
export function shadowTexture() {
  const hit = cache.get('shadow')
  if (hit) return hit
  const { c, ctx } = canvas(128, 128)
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, 'rgba(0,0,0,0.88)')
  g.addColorStop(0.48, 'rgba(0,0,0,0.62)')
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  return finish('shadow', c)
}

/** Soft smoke puff built from overlapping blobs. */
export function smokeTexture() {
  const hit = cache.get('smoke')
  if (hit) return hit
  const { c, ctx } = canvas(128, 128)
  let seed = 991
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < 14; i++) {
    const x = 64 + (rnd() - 0.5) * 46
    const y = 64 + (rnd() - 0.5) * 46
    const r = 22 + rnd() * 26
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, 'rgba(255,255,255,0.22)')
    g.addColorStop(0.6, 'rgba(255,255,255,0.09)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
  }
  return finish('smoke', c)
}

/** Vertical beam gradient for fake volumetric lamp shafts (bright at the lamp). */
export function shaftTexture() {
  const hit = cache.get('shaft')
  if (hit) return hit
  const { c, ctx } = canvas(64, 256)
  const v = ctx.createLinearGradient(0, 0, 0, 256)
  v.addColorStop(0, 'rgba(255,255,255,0.95)')
  v.addColorStop(0.35, 'rgba(255,255,255,0.42)')
  v.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = v
  ctx.fillRect(0, 0, 64, 256)
  const h = ctx.createLinearGradient(0, 0, 64, 0)
  h.addColorStop(0, 'rgba(0,0,0,0)')
  h.addColorStop(0.25, 'rgba(255,255,255,1)')
  h.addColorStop(0.75, 'rgba(255,255,255,1)')
  h.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.globalCompositeOperation = 'destination-in'
  ctx.fillStyle = h
  ctx.fillRect(0, 0, 64, 256)
  ctx.globalCompositeOperation = 'source-over'
  return finish('shaft', c)
}

/** Tiny sparkle normal map for metallic flake paint. */
export function flakeNormalTexture() {
  const hit = cache.get('flake')
  if (hit) return hit
  const { c, ctx } = canvas(128, 128)
  ctx.fillStyle = 'rgb(128,128,255)'
  ctx.fillRect(0, 0, 128, 128)
  let seed = 4242
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < 2600; i++) {
    const x = Math.floor(rnd() * 128)
    const y = Math.floor(rnd() * 128)
    const nx = Math.round(128 + (rnd() - 0.5) * 90)
    const ny = Math.round(128 + (rnd() - 0.5) * 90)
    ctx.fillStyle = `rgb(${nx},${ny},255)`
    ctx.fillRect(x, y, rnd() > 0.7 ? 2 : 1, 1)
  }
  const tex = finish('flake', c, { repeat: true, srgb: false })
  return tex
}

/** Equirectangular night-city environment for glossy paint reflections. */
export function nightEnvTexture() {
  const hit = cache.get('env')
  if (hit) return hit
  const { c, ctx } = canvas(256, 128)
  const sky = ctx.createLinearGradient(0, 0, 0, 128)
  sky.addColorStop(0, '#03050f')
  sky.addColorStop(0.34, '#0a1430')
  sky.addColorStop(0.48, '#3b2247')
  sky.addColorStop(0.53, '#8a4a3e')
  sky.addColorStop(0.6, '#1a1a2e')
  sky.addColorStop(1, '#070b16')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 256, 128)
  // Moon and its halo.
  const moon = ctx.createRadialGradient(56, 36, 0, 56, 36, 26)
  moon.addColorStop(0, 'rgba(255,244,220,1)')
  moon.addColorStop(0.25, 'rgba(190,185,215,0.6)')
  moon.addColorStop(1, 'rgba(90,100,160,0)')
  ctx.fillStyle = moon
  ctx.fillRect(20, 0, 72, 72)
  // Neon and window blobs along the horizon so paint picks up city colour.
  const blobs: [number, number, number, number, string][] = [
    [22, 64, 10, 9, '#ffb055'],
    [88, 66, 12, 8, '#4fe8c6'],
    [124, 62, 16, 10, '#ff6e55'],
    [158, 66, 10, 7, '#ffc77a'],
    [190, 63, 12, 9, '#6fd6ff'],
    [222, 66, 11, 8, '#ff8fbf'],
    [244, 64, 9, 7, '#ffb347'],
    [106, 70, 8, 5, '#fff0c8'],
    [172, 70, 8, 5, '#ffe0a0'],
  ]
  for (const [x, y, rx, ry, col] of blobs) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(rx, ry) * 1.9)
    g.addColorStop(0, col)
    g.addColorStop(0.45, col)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(1, ry / rx)
    ctx.translate(-x, -y)
    ctx.fillStyle = g
    ctx.fillRect(x - rx * 2.2, y - rx * 2.2, rx * 4.4, rx * 4.4)
    ctx.restore()
  }
  return finish('env', c)
}

/** Lit-window facade for buildings. Returns map + emissive-friendly texture. */
export function facadeTexture(variant: number) {
  const key = `facade-${variant}`
  const hit = cache.get(key)
  if (hit) return hit
  const palettes = [
    { wall: '#0e1a30', trim: '#1a2c48', warm: '#ffc77a', cool: '#7bdcd6', pink: '#ff8fa4' },
    { wall: '#14152e', trim: '#252048', warm: '#ffd190', cool: '#84cdf5', pink: '#ff9cbd' },
    { wall: '#0e2030', trim: '#193648', warm: '#ffbb6a', cool: '#6fe8cd', pink: '#ffa882' },
    { wall: '#1b162c', trim: '#2c2042', warm: '#ffc47f', cool: '#8ccbf2', pink: '#ff86b5' },
    { wall: '#0c1a30', trim: '#162c4a', warm: '#ffd79b', cool: '#7accdf', pink: '#ff9784' },
  ]
  const p = palettes[variant % palettes.length]
  const { c, ctx } = canvas(256, 512)
  ctx.fillStyle = p.wall
  ctx.fillRect(0, 0, 256, 512)

  // Subtle vertical shading so the facade is not flat.
  const shade = ctx.createLinearGradient(0, 0, 256, 0)
  shade.addColorStop(0, 'rgba(0,0,0,0.25)')
  shade.addColorStop(0.5, 'rgba(255,255,255,0.05)')
  shade.addColorStop(1, 'rgba(0,0,0,0.3)')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, 256, 512)

  const cols = 6 + (variant % 3)
  const rows = 12
  const marginX = 16
  const marginY = 20
  const cw = (256 - marginX * 2) / cols
  const ch = (512 - marginY * 2) / rows
  let seed = 7919 + variant * 131
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const rects: [number, number, number, number][] = []
  for (let r = 0; r < rows; r++) {
    // Horizontal floor bands.
    ctx.fillStyle = p.trim
    ctx.fillRect(0, marginY + r * ch - 2, 256, 2)
    for (let col = 0; col < cols; col++) {
      const x = marginX + col * cw + cw * 0.16
      const y = marginY + r * ch + ch * 0.2
      const w = cw * 0.68
      const h = ch * 0.58
      rects.push([x, y, w, h])
      const lit = rnd() > 0.52
      if (!lit) {
        ctx.fillStyle = 'rgba(5,12,26,0.85)'
      } else {
        const colors = [p.warm, p.warm, p.warm, p.cool, p.pink]
        ctx.fillStyle = colors[Math.floor(rnd() * colors.length)]
        ctx.globalAlpha = 0.45 + rnd() * 0.45
      }
      ctx.fillRect(x, y, w, h)
      ctx.globalAlpha = 1
      if (lit) {
        // Curtain / mullion marks inside some windows.
        ctx.fillStyle = 'rgba(10,16,32,0.4)'
        if (rnd() > 0.5) ctx.fillRect(x, y + h * (0.35 + rnd() * 0.3), w, 1.5)
      }
    }
  }
  // Art-deco vertical pilasters.
  ctx.fillStyle = p.trim
  ctx.fillRect(6, 0, 5, 512)
  ctx.fillRect(245, 0, 5, 512)

  // Height map for parallax occlusion mapping, stored in the alpha channel:
  // wall = high, window frames = mid, glass = recessed.
  const img = ctx.getImageData(0, 0, 256, 512)
  const d = img.data
  for (let i = 3; i < d.length; i += 4) d[i] = 255
  for (const [rx, ry, rw, rh] of rects) {
    const x0 = Math.max(0, Math.floor(rx))
    const y0 = Math.max(0, Math.floor(ry))
    const x1 = Math.min(255, Math.ceil(rx + rw))
    const y1 = Math.min(511, Math.ceil(ry + rh))
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const edge = Math.min(px - x0, py - y0, x1 - 1 - px, y1 - 1 - py)
        d[(py * 256 + px) * 4 + 3] = edge < 2 ? 96 : 28
      }
    }
  }
  ctx.putImageData(img, 0, 0)
  return finish(key, c)
}

/** Vertical neon sign with Arabic shop text. */
export function signTexture(text: string, accent: string, bg = '#081326') {
  const key = `sign-${text}-${accent}`
  const hit = cache.get(key)
  if (hit) return hit
  const { c, ctx } = canvas(640, 200)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 640, 200)
  ctx.strokeStyle = accent
  ctx.lineWidth = 8
  ctx.strokeRect(10, 10, 620, 180)
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'
  ctx.lineWidth = 2
  ctx.strokeRect(24, 24, 592, 152)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = accent
  ctx.shadowBlur = 26
  ctx.fillStyle = '#fff3dc'
  ctx.font = '700 108px "Lalezar", "Tahoma", sans-serif'
  ctx.fillText(text, 320, 108)
  ctx.shadowBlur = 0
  // Two small bulbs on each side.
  ctx.fillStyle = accent
  for (const x of [46, 594]) {
    ctx.beginPath()
    ctx.arc(x, 64, 9, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(x, 136, 9, 0, Math.PI * 2)
    ctx.fill()
  }
  return finish(key, c)
}

/** Overhead checkpoint banner. */
export function checkpointTexture() {
  const hit = cache.get('checkpoint')
  if (hit) return hit
  const { c, ctx } = canvas(768, 176)
  ctx.fillStyle = '#06182a'
  ctx.fillRect(0, 0, 768, 176)
  const bg = ctx.createLinearGradient(0, 0, 768, 0)
  bg.addColorStop(0, 'rgba(72,230,192,0.22)')
  bg.addColorStop(0.5, 'rgba(72,230,192,0.04)')
  bg.addColorStop(1, 'rgba(72,230,192,0.22)')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 768, 176)
  ctx.strokeStyle = '#48e6c0'
  ctx.lineWidth = 7
  ctx.strokeRect(9, 9, 750, 158)
  // Chevrons.
  ctx.strokeStyle = '#48e6c0'
  ctx.lineWidth = 10
  ctx.lineJoin = 'round'
  for (const side of [0, 1]) {
    for (let i = 0; i < 2; i++) {
      const x = side === 0 ? 56 + i * 34 : 712 - i * 34
      const dir = side === 0 ? -1 : 1
      ctx.beginPath()
      ctx.moveTo(x - dir * 14, 52)
      ctx.lineTo(x + dir * 14, 88)
      ctx.lineTo(x - dir * 14, 124)
      ctx.stroke()
    }
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = '#48e6c0'
  ctx.shadowBlur = 22
  ctx.fillStyle = '#f6ecd4'
  ctx.font = '700 104px "Lalezar", "Tahoma", sans-serif'
  ctx.fillText('نقطة تفتيش', 384, 96)
  ctx.shadowBlur = 0
  return finish('checkpoint', c)
}

/** Pale full moon with soft craters and a clean edge. */
export function moonTexture() {
  const hit = cache.get('moon')
  if (hit) return hit
  const { c, ctx } = canvas(256, 256)
  const halo = ctx.createRadialGradient(128, 128, 40, 128, 128, 128)
  halo.addColorStop(0, 'rgba(255,238,205,0.55)')
  halo.addColorStop(0.55, 'rgba(255,220,170,0.16)')
  halo.addColorStop(1, 'rgba(255,220,170,0)')
  ctx.fillStyle = halo
  ctx.fillRect(0, 0, 256, 256)
  const disc = ctx.createRadialGradient(112, 108, 6, 128, 128, 80)
  disc.addColorStop(0, '#fff7e4')
  disc.addColorStop(0.65, '#ffe9c4')
  disc.addColorStop(1, '#e9c697')
  ctx.fillStyle = disc
  ctx.beginPath()
  ctx.arc(128, 128, 76, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalCompositeOperation = 'source-atop'
  ctx.fillStyle = 'rgba(180,140,100,0.22)'
  for (const [x, y, r] of [
    [100, 104, 16],
    [146, 92, 10],
    [156, 142, 20],
    [108, 152, 12],
    [132, 122, 8],
    [76, 132, 8],
  ]) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalCompositeOperation = 'source-over'
  return finish('moon', c)
}
