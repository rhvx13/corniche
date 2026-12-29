import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import { applyNoise } from './fx'
import { flakeNormalTexture, glowTexture, poolTexture, shadowTexture } from './textures'

type Vec3 = [number, number, number]
export type Part = { geo: THREE.BufferGeometry; pos?: Vec3; rot?: Vec3; scale?: Vec3 }

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const E = (x: number, y: number, z: number) => new THREE.Euler(x, y, z)

function matrixOf(part: Part) {
  return new THREE.Matrix4().compose(
    V(...(part.pos ?? [0, 0, 0])),
    new THREE.Quaternion().setFromEuler(E(...(part.rot ?? [0, 0, 0]))),
    V(...(part.scale ?? [1, 1, 1])),
  )
}

export function combine(parts: Part[]): THREE.BufferGeometry {
  const geos = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone()
    g.applyMatrix4(matrixOf(p))
    return g
  })
  const merged = mergeGeometries(geos, false)
  geos.forEach((g) => g.dispose())
  if (!merged) throw new Error('Could not merge vehicle geometry')
  merged.computeBoundingSphere()
  return merged
}

/** Side profile (s = forward metres, y = up) extruded across the car width. */
function profile(points: [number, number][], width: number, bevel: number, segments = 2) {
  const shape = new THREE.Shape()
  points.forEach(([s, y], i) => (i === 0 ? shape.moveTo(s, y) : shape.lineTo(s, y)))
  shape.closePath()
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.85,
    bevelSegments: segments,
    steps: 1,
    curveSegments: 4,
  })
  geo.translate(0, 0, -width / 2)
  geo.rotateY(Math.PI / 2)
  geo.computeVertexNormals()
  return geo
}

/* ---------- shared base geometries ---------- */

let base: {
  lower: THREE.BufferGeometry
  cabin: THREE.BufferGeometry
  roof: THREE.BufferGeometry
  vanBody: THREE.BufferGeometry
  tire: THREE.BufferGeometry
  tireVan: THREE.BufferGeometry
  rim: THREE.BufferGeometry
  box: THREE.BoxGeometry
  cone: THREE.ConeGeometry
} | null = null

function G() {
  if (base) return base
  const lower = profile(
    [
      [-2.12, 0.32],
      [2.06, 0.32],
      [2.2, 0.46],
      [2.16, 0.62],
      [1.95, 0.76],
      [1.05, 0.86],
      [-1.45, 0.9],
      [-2.1, 0.86],
      [-2.18, 0.68],
      [-2.18, 0.46],
    ],
    1.82,
    0.1,
    3,
  )
  const cabin = profile(
    [
      [-1.62, 0.84],
      [-0.96, 1.32],
      [0.16, 1.36],
      [1.04, 0.84],
    ],
    1.44,
    0.07,
    2,
  )
  const roof = profile(
    [
      [-1.02, 1.27],
      [-0.94, 1.355],
      [0.12, 1.395],
      [0.22, 1.33],
    ],
    1.5,
    0.055,
    2,
  )
  const vanBody = profile(
    [
      [-2.38, 0.36],
      [2.31, 0.36],
      [2.46, 0.52],
      [2.42, 0.82],
      [2.3, 1.02],
      [1.72, 1.12],
      [1.3, 1.62],
      [1.12, 1.68],
      [-2.3, 1.68],
      [-2.42, 1.5],
      [-2.42, 0.58],
    ],
    1.92,
    0.085,
    3,
  )
  const tire = new THREE.CylinderGeometry(0.37, 0.37, 0.3, 20)
  tire.rotateZ(Math.PI / 2)
  const tireVan = new THREE.CylinderGeometry(0.41, 0.41, 0.32, 20)
  tireVan.rotateZ(Math.PI / 2)

  // Wheel face: hub + five light spokes (viewed from the side of the car).
  const hubParts: Part[] = [{ geo: new THREE.CylinderGeometry(0.1, 0.1, 0.34, 12), rot: [0, 0, Math.PI / 2] }]
  for (let i = 0; i < 5; i++) {
    hubParts.push({
      geo: new THREE.BoxGeometry(0.33, 0.065, 0.37),
      rot: [i * (Math.PI / 5), 0, 0],
    })
  }
  const rim = combine(hubParts)
  hubParts.forEach((p) => p.geo.dispose())

  const cone = new THREE.ConeGeometry(0.12, 1.15, 10, 1, true)
  cone.translate(0, 0.575, 0)
  cone.rotateX(Math.PI / 2)

  base = {
    lower,
    cabin,
    roof,
    vanBody,
    tire,
    tireVan,
    rim,
    box: new THREE.BoxGeometry(1, 1, 1),
    cone,
  }
  return base
}

/* ---------- shared materials ---------- */

const materials: {
  trim?: THREE.MeshStandardMaterial
  rubber?: THREE.MeshStandardMaterial
  glass?: THREE.MeshPhysicalMaterial
  rim?: THREE.MeshStandardMaterial
  head?: THREE.MeshStandardMaterial
  tail?: THREE.MeshStandardMaterial
  shadow?: THREE.MeshBasicMaterial
  tailGlow?: THREE.SpriteMaterial
  headGlow?: THREE.SpriteMaterial
  flame?: THREE.MeshBasicMaterial
  flameGlow?: THREE.SpriteMaterial
  headPool?: THREE.MeshBasicMaterial
  tailPool?: THREE.MeshBasicMaterial
  stripes?: THREE.MeshStandardMaterial
  paintCache: Map<string, THREE.MeshStandardMaterial>
} = { paintCache: new Map() }

function M() {
  if (materials.trim) {
    return {
      trim: materials.trim,
      rubber: materials.rubber!,
      glass: materials.glass!,
      rim: materials.rim!,
      head: materials.head!,
      tail: materials.tail!,
      shadow: materials.shadow!,
      tailGlow: materials.tailGlow!,
      headGlow: materials.headGlow!,
      flame: materials.flame!,
      flameGlow: materials.flameGlow!,
      headPool: materials.headPool!,
      tailPool: materials.tailPool!,
      stripes: materials.stripes!,
      paintCache: materials.paintCache,
    }
  }
  materials.trim = new THREE.MeshStandardMaterial({ color: '#0d1119', roughness: 0.58, metalness: 0.45 })
  materials.rubber = new THREE.MeshStandardMaterial({ color: '#090b11', roughness: 0.92, metalness: 0.05 })
  materials.glass = new THREE.MeshPhysicalMaterial({
    color: '#061321',
    roughness: 0.07,
    metalness: 0.72,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.8,
  })
  materials.rim = new THREE.MeshStandardMaterial({ color: '#c7d0da', roughness: 0.28, metalness: 0.9 })
  materials.head = new THREE.MeshStandardMaterial({
    color: '#fff3d2',
    emissive: '#ffe1a6',
    emissiveIntensity: 2.1,
    roughness: 0.35,
  })
  // Tail lights are emissive above the bloom threshold, so they glow red.
  materials.tail = new THREE.MeshStandardMaterial({
    color: '#2e0303',
    emissive: '#ff1a0c',
    emissiveIntensity: 2.1,
    roughness: 0.45,
  })
  materials.shadow = new THREE.MeshBasicMaterial({
    map: shadowTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.85,
  })
  materials.tailGlow = new THREE.SpriteMaterial({
    map: glowTexture(),
    color: '#ff2a1f',
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  materials.headGlow = new THREE.SpriteMaterial({
    map: glowTexture(),
    color: '#ffe2a8',
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  // Nitro exhaust fire: HDR (above 1.0) so the bloom pass picks it up.
  materials.flame = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#9dfff0').multiplyScalar(2.4),
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  materials.flameGlow = new THREE.SpriteMaterial({
    map: glowTexture(),
    color: new THREE.Color('#5cf0cf').multiplyScalar(2.0),
    transparent: true,
    opacity: 0.6,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  materials.headPool = new THREE.MeshBasicMaterial({
    map: poolTexture(),
    color: '#ffd397',
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  materials.tailPool = new THREE.MeshBasicMaterial({
    map: poolTexture(),
    color: '#ff412f',
    transparent: true,
    opacity: 0.06,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  materials.stripes = new THREE.MeshStandardMaterial({ color: '#f7e6c8', roughness: 0.45, metalness: 0.25 })
  return M()
}

function paint(hex: string, hero = false): THREE.MeshStandardMaterial {
  const { paintCache } = M()
  const key = `${hex}-${hero ? 'hero' : 'std'}`
  const hit = paintCache.get(key)
  if (hit) return hit
  // Hero car: clearcoat paint with a metallic flake layer and glossy reflections.
  // Traffic keeps a plain standard material so the extra clearcoat layer stays cheap.
  const mat: THREE.MeshStandardMaterial = hero
    ? new THREE.MeshPhysicalMaterial({
        color: hex,
        roughness: 0.3,
        metalness: 0.5,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.4,
        normalMap: flakeNormalTexture(),
        normalScale: new THREE.Vector2(0.12, 0.12),
      })
    : new THREE.MeshStandardMaterial({
        color: hex,
        roughness: 0.34,
        metalness: 0.55,
        envMapIntensity: 1.0,
      })
  // Procedural noise over the flat paint colour.
  applyNoise(mat, 1.4, 0.045)
  paintCache.set(key, mat)
  return mat
}

/* ---------- player car ---------- */

/** Shared base geometries, reused by imported GLB vehicles (flame cone, etc.). */
export function vehicleBase() {
  return G()
}

/** Shared materials, reused by imported GLB vehicles (glows, pools, shadow, flames). */
export function vehicleMaterials() {
  return M()
}

export interface PlayerCar {
  root: THREE.Group
  chassis: THREE.Group
  wheels: { steer: THREE.Group; spin: THREE.Group }[]
  flames: THREE.Mesh[]
  flameGlow: THREE.Sprite
  tailMat: THREE.MeshStandardMaterial
  tailGlowMat: THREE.SpriteMaterial
}

export function buildPlayerCar(color?: string): PlayerCar {
  const g = G()
  const m = M()
  const root = new THREE.Group()
  const chassis = new THREE.Group()
  root.add(chassis)

  const heroPaint = paint(color ?? '#ff7326', true)

  // Body shell, glass canopy and painted roof.
  const body = new THREE.Mesh(g.lower, heroPaint)
  const canopy = new THREE.Mesh(g.cabin, m.glass)
  const roofSkin = new THREE.Mesh(g.roof, heroPaint)
  chassis.add(body, canopy, roofSkin)

  // Painted extras merged into one mesh: mirrors, spoiler, pillars.
  const extras = combine([
    { geo: g.box, pos: [0, 1.17, 1.9], scale: [1.64, 0.065, 0.34] },
    { geo: g.box, pos: [-0.62, 1.04, 1.82], scale: [0.07, 0.24, 0.12] },
    { geo: g.box, pos: [0.62, 1.04, 1.82], scale: [0.07, 0.24, 0.12] },
    { geo: g.box, pos: [-0.84, 1.16, 1.9], scale: [0.05, 0.13, 0.4] },
    { geo: g.box, pos: [0.84, 1.16, 1.9], scale: [0.05, 0.13, 0.4] },
    { geo: g.box, pos: [-1.0, 0.98, -0.5], scale: [0.2, 0.085, 0.22] },
    { geo: g.box, pos: [1.0, 0.98, -0.5], scale: [0.2, 0.085, 0.22] },
    { geo: g.box, pos: [-0.795, 1.07, 0.34], scale: [0.045, 0.42, 0.09] },
    { geo: g.box, pos: [0.795, 1.07, 0.34], scale: [0.045, 0.42, 0.09] },
    { geo: g.box, pos: [0, 1.02, -0.05], scale: [1.5, 0.055, 0.08] },
  ])
  chassis.add(new THREE.Mesh(extras, heroPaint))

  // Twin cream racing stripes over the hood and roof.
  const stripe = combine([
    { geo: g.box, pos: [-0.2, 0.91, -1.56], rot: [-0.11, 0, 0], scale: [0.16, 0.018, 1.02] },
    { geo: g.box, pos: [0.2, 0.91, -1.56], rot: [-0.11, 0, 0], scale: [0.16, 0.018, 1.02] },
    { geo: g.box, pos: [-0.2, 1.448, 0.41], rot: [0.05, 0, 0], scale: [0.16, 0.02, 0.92] },
    { geo: g.box, pos: [0.2, 1.448, 0.41], rot: [0.05, 0, 0], scale: [0.16, 0.02, 0.92] },
  ])
  chassis.add(new THREE.Mesh(stripe, m.stripes))

  // Dark trim: splitter, diffuser, grille, side skirts, exhausts.
  const trim = combine([
    { geo: g.box, pos: [0, 0.29, -2.18], scale: [1.72, 0.075, 0.18] },
    { geo: g.box, pos: [0, 0.3, 2.16], scale: [1.6, 0.1, 0.18] },
    { geo: g.box, pos: [0, 0.47, -2.24], scale: [1.05, 0.17, 0.07] },
    { geo: g.box, pos: [-1.0, 0.28, 0.02], scale: [0.1, 0.1, 2.3] },
    { geo: g.box, pos: [1.0, 0.28, 0.02], scale: [0.1, 0.1, 2.3] },
  ])
  chassis.add(new THREE.Mesh(trim, m.trim))

  // Lights.
  const heads = combine([
    { geo: g.box, pos: [-0.62, 0.665, -2.2], scale: [0.44, 0.115, 0.08] },
    { geo: g.box, pos: [0.62, 0.665, -2.2], scale: [0.44, 0.115, 0.08] },
    { geo: g.box, pos: [-0.66, 0.45, -2.24], scale: [0.26, 0.065, 0.06] },
    { geo: g.box, pos: [0.66, 0.45, -2.24], scale: [0.26, 0.065, 0.06] },
  ])
  chassis.add(new THREE.Mesh(heads, m.head))
  // Deep boxes reach back into the body so the whole light bar stands clear
  // of the sloped rear panel at every height.
  const tails = combine([
    { geo: g.box, pos: [0, 0.72, 2.29], scale: [1.56, 0.105, 0.24] },
    { geo: g.box, pos: [-0.71, 0.7, 2.29], scale: [0.17, 0.2, 0.22] },
    { geo: g.box, pos: [0.71, 0.7, 2.29], scale: [0.17, 0.2, 0.22] },
  ])
  const tailMat = m.tail.clone()
  const tailGlowMat = m.tailGlow.clone()
  chassis.add(new THREE.Mesh(tails, tailMat))
  const plate = combine([{ geo: g.box, pos: [0, 0.52, 2.31], scale: [0.46, 0.13, 0.05] }])
  chassis.add(new THREE.Mesh(plate, m.stripes))

  for (const x of [-0.68, 0.68]) {
    const s = new THREE.Sprite(tailGlowMat)
    s.position.set(x, 0.73, 2.42)
    s.scale.set(0.78, 0.5, 1)
    chassis.add(s)
  }
  for (const x of [-0.62, 0.62]) {
    const s = new THREE.Sprite(m.headGlow)
    s.position.set(x, 0.68, -2.34)
    s.scale.set(1.1, 0.95, 1)
    chassis.add(s)
  }

  // Wheels.
  const wheels: PlayerCar['wheels'] = []
  for (const [x, z] of [
    [-0.92, -1.38],
    [0.92, -1.38],
    [-0.92, 1.38],
    [0.92, 1.38],
  ] as [number, number][]) {
    const steer = new THREE.Group()
    steer.position.set(x, 0.37, z)
    const spin = new THREE.Group()
    spin.add(new THREE.Mesh(g.tire, m.rubber), new THREE.Mesh(g.rim, m.rim))
    steer.add(spin)
    chassis.add(steer)
    wheels.push({ steer, spin })
  }

  // Nitro exhaust flames.
  const flames: THREE.Mesh[] = []
  for (const x of [-0.45, 0.45]) {
    const flame = new THREE.Mesh(g.cone, m.flame)
    flame.position.set(x, 0.35, 2.32)
    flame.visible = false
    chassis.add(flame)
    flames.push(flame)
  }
  const flameGlow = new THREE.Sprite(m.flameGlow)
  flameGlow.position.set(0, 0.58, 2.95)
  flameGlow.scale.set(4.6, 2.2, 1)
  flameGlow.visible = false
  chassis.add(flameGlow)

  // Soft blob shadow and light pools stay flat under the car, so body roll
  // does not tilt them off the road.
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 5.8), m.shadow)
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.03
  shadow.renderOrder = 2
  root.add(shadow)

  const headPool = new THREE.Mesh(new THREE.PlaneGeometry(6.8, 13), m.headPool)
  headPool.rotation.x = -Math.PI / 2
  headPool.position.set(0, 0.045, -6.1)
  headPool.renderOrder = 1
  root.add(headPool)

  const tailPool = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 2.8), m.tailPool)
  tailPool.rotation.x = -Math.PI / 2
  tailPool.position.set(0, 0.04, 3.25)
  tailPool.renderOrder = 1
  root.add(tailPool)

  return { root, chassis, wheels, flames, flameGlow, tailMat, tailGlowMat }
}

/* ---------- traffic ---------- */

export type TrafficKind = 'sedan' | 'van'

export interface TrafficVariant {
  kind: TrafficKind
  hex: string
  halfW: number
  halfL: number
  make: () => THREE.Group
}

type BucketName = 'paint' | 'trim' | 'rubber' | 'glass' | 'rim' | 'head' | 'tail'
type Buckets = Record<BucketName, Part[]>

function emptyBuckets(): Buckets {
  return { paint: [], trim: [], rubber: [], glass: [], rim: [], head: [], tail: [] }
}

function addWheels(b: Buckets, g: ReturnType<typeof G>, xs: number, zs: [number, number], radius: number, tireGeo: THREE.BufferGeometry) {
  const r = radius / 0.37
  for (const z of zs) {
    for (const side of [-1, 1]) {
      const x = side * xs
      b.rubber.push({ geo: tireGeo, pos: [x, radius, z] })
      b.rim.push({ geo: g.rim, pos: [x + side * 0.005, radius, z], scale: [radius === 0.41 ? 1.02 : 1, r, r] })
    }
  }
}

function buildBuckets(kind: TrafficKind, g: ReturnType<typeof G>): Record<BucketName, THREE.BufferGeometry> {
  const b = emptyBuckets()
  if (kind === 'sedan') {
    b.paint.push({ geo: g.lower }, { geo: g.roof })
    b.glass.push({ geo: g.cabin })
    b.paint.push(
      { geo: g.box, pos: [-1.0, 0.97, -0.5], scale: [0.2, 0.085, 0.22] },
      { geo: g.box, pos: [1.0, 0.97, -0.5], scale: [0.2, 0.085, 0.22] },
    )
    b.trim.push(
      { geo: g.box, pos: [0, 0.3, -2.18], scale: [1.72, 0.08, 0.16] },
      { geo: g.box, pos: [0, 0.31, 2.16], scale: [1.6, 0.1, 0.16] },
      { geo: g.box, pos: [0, 0.47, -2.24], scale: [1.05, 0.16, 0.07] },
    )
    addWheels(b, g, 0.92, [-1.38, 1.38], 0.37, g.tire)
    b.head.push(
      { geo: g.box, pos: [-0.62, 0.665, -2.2], scale: [0.42, 0.11, 0.08] },
      { geo: g.box, pos: [0.62, 0.665, -2.2], scale: [0.42, 0.11, 0.08] },
    )
    b.tail.push(
      { geo: g.box, pos: [0, 0.72, 2.29], scale: [1.5, 0.11, 0.24] },
      { geo: g.box, pos: [-0.7, 0.7, 2.29], scale: [0.17, 0.2, 0.22] },
      { geo: g.box, pos: [0.7, 0.7, 2.29], scale: [0.17, 0.2, 0.22] },
      { geo: g.box, pos: [0, 0.52, 2.31], scale: [0.44, 0.13, 0.05] },
    )
  } else {
    b.paint.push({ geo: g.vanBody })
    // Painted bumpers.
    b.trim.push(
      { geo: g.box, pos: [0, 0.43, -2.43], scale: [1.86, 0.2, 0.16] },
      { geo: g.box, pos: [0, 0.43, 2.43], scale: [1.86, 0.2, 0.16] },
      { geo: g.box, pos: [0, 0.84, -2.4], scale: [1.0, 0.2, 0.07] },
      { geo: g.box, pos: [0, 0.32, 0], scale: [1.84, 0.12, 3.2] },
    )
    // Windshield follows the sloped cab front.
    b.glass.push(
      { geo: g.box, pos: [0, 1.37, -1.51], rot: [0.87, 0, 0], scale: [1.56, 0.07, 0.68] },
      { geo: g.box, pos: [-1.055, 1.38, -0.42], scale: [0.05, 0.42, 0.98] },
      { geo: g.box, pos: [1.055, 1.38, -0.42], scale: [0.05, 0.42, 0.98] },
      { geo: g.box, pos: [0, 1.38, 2.5], scale: [1.36, 0.52, 0.06] },
    )
    // Small painted mirrors.
    b.paint.push(
      { geo: g.box, pos: [-1.1, 1.32, -1.16], scale: [0.22, 0.1, 0.16] },
      { geo: g.box, pos: [1.1, 1.32, -1.16], scale: [0.22, 0.1, 0.16] },
    )
    addWheels(b, g, 0.93, [-1.62, 1.55], 0.41, g.tireVan)
    b.head.push(
      { geo: g.box, pos: [-0.68, 0.86, -2.46], scale: [0.36, 0.15, 0.08] },
      { geo: g.box, pos: [0.68, 0.86, -2.46], scale: [0.36, 0.15, 0.08] },
    )
    b.tail.push(
      { geo: g.box, pos: [-0.82, 1.06, 2.52], scale: [0.18, 0.42, 0.06] },
      { geo: g.box, pos: [0.82, 1.06, 2.52], scale: [0.18, 0.42, 0.06] },
      { geo: g.box, pos: [0, 1.46, 2.515], scale: [1.5, 0.07, 0.06] },
      { geo: g.box, pos: [0, 0.84, 2.53], scale: [0.46, 0.13, 0.03] },
    )
  }
  const out = {} as Record<BucketName, THREE.BufferGeometry>
  ;(Object.keys(b) as BucketName[]).forEach((key) => {
    out[key] = combine(b[key])
  })
  return out
}

const SEDAN_COLORS = ['#3b79b9', '#b8c2d0', '#7457b4', '#bf4a42', '#2f9289', '#dfd1b3']
const VAN_COLORS = ['#d6c198', '#337d8f']

export function createTrafficVariants(): TrafficVariant[] {
  const g = G()
  const m = M()
  const geoCache = new Map<TrafficKind, Record<BucketName, THREE.BufferGeometry>>()
  const getGeos = (kind: TrafficKind) => {
    let hit = geoCache.get(kind)
    if (!hit) {
      hit = buildBuckets(kind, g)
      geoCache.set(kind, hit)
    }
    return hit
  }

  const specs: { kind: TrafficKind; hex: string; halfW: number; halfL: number }[] = [
    ...SEDAN_COLORS.map((hex) => ({ kind: 'sedan' as const, hex, halfW: 1.02, halfL: 2.26 })),
    ...VAN_COLORS.map((hex) => ({ kind: 'van' as const, hex, halfW: 1.05, halfL: 2.56 })),
  ]

  return specs.map((spec) => ({
    kind: spec.kind,
    hex: spec.hex,
    halfW: spec.halfW,
    halfL: spec.halfL,
    make: () => {
      const geos = getGeos(spec.kind)
      const group = new THREE.Group()
      const paintMat = paint(spec.hex)
      const mats: Record<BucketName, THREE.Material> = {
        paint: paintMat,
        trim: m.trim,
        rubber: m.rubber,
        glass: m.glass,
        rim: m.rim,
        head: m.head,
        tail: m.tail,
      }
      for (const key of ['paint', 'trim', 'rubber', 'glass', 'rim', 'head', 'tail'] as BucketName[]) {
        group.add(new THREE.Mesh(geos[key], mats[key]))
      }
      const isVan = spec.kind === 'van'
      const shadow = new THREE.Mesh(new THREE.PlaneGeometry(isVan ? 3.5 : 3.3, isVan ? 6.4 : 5.8), m.shadow)
      shadow.rotation.x = -Math.PI / 2
      shadow.position.y = 0.028
      shadow.renderOrder = 2
      group.add(shadow)

      const glow = new THREE.Sprite(m.tailGlow)
      glow.position.set(0, isVan ? 1.06 : 0.72, isVan ? 2.64 : 2.42)
      glow.scale.set(isVan ? 2.9 : 2.5, isVan ? 1.45 : 1.0, 1)
      group.add(glow)
      return group
    },
  }))
}

let trafficVariantCache: TrafficVariant[] | null = null

/** Cached procedural traffic variants (fallback for the 3D GLB traffic). */
export function getTrafficVariants(): TrafficVariant[] {
  if (!trafficVariantCache) trafficVariantCache = createTrafficVariants()
  return trafficVariantCache
}

