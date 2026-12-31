import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

import asphaltPhoto from '../assets/asphalt.webp'
import pavingPhoto from '../assets/paving.webp'
import {
  applyNoise,
  fireTexture,
  roadMaterial,
  sunShaftTexture,
  surfaceNormalTexture,
} from './fx'
import {
  checkpointTexture,
  glowTexture,
  photoTexture,
  poolTexture,
  shaftTexture,
} from './textures'
import { combine } from './vehicles'
import { buildTrafficCarFromDefinition, getVehicleDefinition, type VehicleId } from './vehicleCatalogue'

export const TOTAL = 480
const SEG_LEN = 10
const SEG_COUNT = 48
const SCENERY_WRAP = 70
const ROAD_WRAP = 90

/** Sun elevation: 14 degrees above the horizon. */
const SUN_ELEVATION = THREE.MathUtils.degToRad(14)
/** Sun sits over the sea, ahead-left of the driver, so it rakes across the street. */
const SUN_AZIMUTH = THREE.MathUtils.degToRad(16)
/**
 * Circular-arc coastal road. The heading is a triangle wave, so every bend is
 * a true round arc (alternating right/left) and the loop closes every 480 m.
 * Wrapped scenery stays seamless and the bends are perfectly round.
 */
const ARC_LENGTH = 40
const ARC_ANGLE = 0.3
const CURVE_STEP = 0.25
const CURVE_SAMPLES = Math.round(TOTAL / CURVE_STEP)

function headingAt(z: number): number {
  const period = ARC_LENGTH * 4
  const u = ((z % period) + period) % period
  if (u <= ARC_LENGTH) return (ARC_ANGLE * u) / ARC_LENGTH
  if (u <= ARC_LENGTH * 3) return ARC_ANGLE * (2 - u / ARC_LENGTH)
  return ARC_ANGLE * (u / ARC_LENGTH - 4)
}

// Lateral offset x(z) = integral of tan(heading) dz, pre-integrated once.
const CURVE_TABLE = (() => {
  const table = new Float64Array(CURVE_SAMPLES + 1)
  const fine = 20
  const ds = CURVE_STEP / fine
  let x = 0
  table[0] = 0
  for (let i = 0; i < CURVE_SAMPLES; i++) {
    for (let k = 0; k < fine; k++) {
      x += Math.tan(headingAt(i * CURVE_STEP + (k + 0.5) * ds)) * ds
    }
    table[i + 1] = x
  }
  return table
})()

export function curveOffset(z: number): number {
  const t = ((z % TOTAL) + TOTAL) % TOTAL
  const f = t / CURVE_STEP
  const i = Math.floor(f)
  const a = CURVE_TABLE[i]
  const b = CURVE_TABLE[Math.min(CURVE_SAMPLES, i + 1)]
  return a + (b - a) * (f - i)
}
export function curveDerivative(z: number): number {
  return Math.tan(headingAt(z))
}

/** Rolling road height, periodic in TOTAL so wrapped scenery never jumps. */
const SLOPE_W = (Math.PI * 2) / TOTAL
export function slopeHeight(z: number): number {
  return Math.sin(z * SLOPE_W * 2) * 1.35 + Math.sin(z * SLOPE_W * 3) * 0.65
}
export function slopeDerivative(z: number): number {
  return 1.35 * SLOPE_W * 2 * Math.cos(z * SLOPE_W * 2) + 0.65 * SLOPE_W * 3 * Math.cos(z * SLOPE_W * 3)
}
export const SUN_DIR = new THREE.Vector3(
  -Math.cos(SUN_ELEVATION) * Math.cos(SUN_AZIMUTH),
  Math.sin(SUN_ELEVATION),
  -Math.cos(SUN_ELEVATION) * Math.sin(SUN_AZIMUTH),
).normalize()
const FOG_COLOR = 0xc9855c
const FOG_NEAR = 95
const FOG_FAR = 520




function mulberry(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Mover {
  obj: THREE.Object3D
  z: number
  /** Fixed lateral offset used by distant skyline scenery. */
  xOffset?: number
}

interface Pedestrian {
  root: THREE.Group
  x: number
  z: number
  phase: number
  yawOffset: number
  groundOffset: number
}

interface TrafficSignal {
  lamps: THREE.MeshStandardMaterial[]
  phaseOffset: number
  root: THREE.Group
}

interface StreetVehicle {
  root: THREE.Group
  x: number
  z: number
  scale: number
  yawOffset: number
}

export class World {
  readonly gate = new THREE.Group()
  private scene: THREE.Scene
  private road: Mover[] = []
  private blocks: Mover[] = []
  private buildingTemplatePromise: Promise<{
    models: Array<{ model: THREE.Group; size: THREE.Vector3 }>
    rooftopAc: THREE.Group
    rooftopAcBounds: THREE.Box3
  }> | null = null
  private worldTravel = 0
  private skyline: Mover[] = []
  private pedestrians: Pedestrian[] = []
  private trafficSignals: TrafficSignal[] = []
  private streetVehicles: StreetVehicle[] = []
  private lamps: { x: number; z: number; side: number; rotY: number; root: THREE.Group | null }[] = []
  private lampPools!: THREE.InstancedMesh
  private lampBeams!: THREE.InstancedMesh
  private lampGlow!: THREE.Points
  private rainPoints: THREE.Points | null = null
  private rainVelocities: Float32Array | null = null
  private palms: { root: THREE.Group; x: number; z: number; rot: number; scale: number }[] = []
  private seaMat!: THREE.ShaderMaterial
  private gateNeon: THREE.MeshBasicMaterial[] = []
  private gateBeacons: THREE.Sprite[] = []
  private speedMat!: THREE.LineBasicMaterial
  private speedGeo!: THREE.BufferGeometry
  private speedData: { x: number; y: number; z: number; len: number; f: number }[] = []
  private scroll = { value: 0 }
  private travel = 0
  private fires: { x: number; z: number; phase: number; scale: number }[] = []
  private fireBarrels!: THREE.InstancedMesh
  private fireFlames: THREE.Sprite[] = []
  private fireGlows: THREE.Sprite[] = []
  private firePools!: THREE.InstancedMesh
  private shafts: { obj: THREE.Mesh; x: number; z: number }[] = []
  private dummy = new THREE.Object3D()
  private time = 0
  private sun!: THREE.DirectionalLight
  private guide!: THREE.InstancedMesh
  private guideZ: number[] = []
  private guideEnabled = true

  constructor(scene: THREE.Scene) {
    this.scene = scene
    scene.fog = new THREE.Fog(FOG_COLOR, FOG_NEAR, FOG_FAR)
    this.buildSky()
    this.buildLights()
    this.buildSea()
    this.buildRoad()
    this.loadTrafficSignalModels()
    this.buildGuide()
    this.buildLamps()
    this.buildPalms()
    this.buildBuildings()
    this.buildSkyline()
    this.buildGate()
    this.buildSunShafts()
    this.buildFires()
    this.buildSpeedLines()
    this.buildPedestrians()
    this.buildStreetVehicles()
    this.update(0, 0, 0, 0)
  }

  /* ---------------- sky & light ---------------- */

  private buildSky() {
    const uniforms = {
      uTop: { value: new THREE.Color('#101c40') },
      uMid: { value: new THREE.Color('#4b3a63') },
      uHorizon: { value: new THREE.Color('#d98452') },
      uGlow: { value: new THREE.Color('#ffb266') },
      uSunDir: { value: SUN_DIR },
    }
    const mat = new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uGlow;
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
          col = mix(col, uTop, smoothstep(0.14, 0.66, h));
          float sun = max(dot(d, uSunDir), 0.0);
          // Warm haze hugging the horizon, strongest toward the sun.
          col += uGlow * exp(-max(h, 0.0) * 9.0) * (0.1 + 0.34 * pow(sun, 4.0));
          // HDR sun disc and halo: only these pass the bloom threshold.
          col += vec3(1.0, 0.84, 0.62) * pow(sun, 1200.0) * 10.0;
          col += vec3(1.0, 0.62, 0.34) * pow(sun, 18.0) * 0.55;
          if (h < 0.0) col = mix(col, uMid * 0.4, smoothstep(0.0, -0.25, h));
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    })
    const sky = new THREE.Mesh(new THREE.SphereGeometry(720, 32, 20), mat)
    sky.frustumCulled = false
    sky.renderOrder = -10
    this.scene.add(sky)

    // Stars.
    const rnd = mulberry(9182)
    const starPos: number[] = []
    for (let i = 0; i < 520; i++) {
      const az = rnd() * Math.PI * 2
      const el = 0.06 + rnd() * 1.25
      const r = 660
      starPos.push(Math.cos(az) * Math.cos(el) * r, Math.sin(el) * r, Math.sin(az) * Math.cos(el) * r)
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3))
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        color: '#ffe4c0',
        size: 2.2,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        fog: false,
      }),
    )
    stars.frustumCulled = false
    stars.renderOrder = -9
    this.scene.add(stars)

    // Low sun: bright core + big warm halo. HDR colours (above 1.0) so
    // only the sun and the lights pick up bloom.
    const sunPos = SUN_DIR.clone().multiplyScalar(640)
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: new THREE.Color(1.9, 1.25, 0.7),
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    )
    halo.position.copy(sunPos)
    halo.scale.set(300, 300, 1)
    halo.renderOrder = -9
    this.scene.add(halo)

    const core = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: new THREE.Color(3.4, 2.6, 1.7),
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    )
    core.position.copy(sunPos).multiplyScalar(0.985)
    core.scale.set(96, 96, 1)
    core.renderOrder = -8
    this.scene.add(core)
  }

  private buildLights() {
    // Dusk sky fill: warm from the sun side, cool violet from above.
    this.scene.add(new THREE.HemisphereLight('#ffb488', '#2a2238', 0.6))

    // One low, warm sun at 14 degrees with soft shadows.
    const sun = new THREE.DirectionalLight('#ffb066', 3.1)
    sun.position.copy(SUN_DIR).multiplyScalar(110)
    sun.target.position.set(0, 0, -18)
    this.scene.add(sun.target)
    sun.castShadow = true
    const shadowSize = window.matchMedia('(pointer: coarse)').matches ? 1024 : 2048
    sun.shadow.mapSize.set(shadowSize, shadowSize)
    sun.shadow.camera.near = 20
    sun.shadow.camera.far = 260
    sun.shadow.camera.left = -58
    sun.shadow.camera.right = 58
    sun.shadow.camera.top = 62
    sun.shadow.camera.bottom = -62
    sun.shadow.bias = -0.0006
    sun.shadow.normalBias = 0.045
    sun.shadow.radius = 3
    this.sun = sun
    this.scene.add(sun)

    // Small cool bounce from the city side so the shaded facades keep detail.
    const fill = new THREE.DirectionalLight('#8f9fe0', 0.35)
    fill.position.set(18, 20, 30)
    this.scene.add(fill)
  }

  private buildSea() {
    this.seaMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        void main() {
          float t = uTime * 0.22;
          vec3 deep = mix(vec3(0.03, 0.05, 0.11), vec3(0.05, 0.09, 0.16), smoothstep(0.35, 1.0, vUv.x));
          deep = mix(deep, vec3(0.42, 0.2, 0.14), smoothstep(0.72, 1.0, vUv.y) * 0.6);
          float band = exp(-pow((vUv.x - 0.73) / 0.075, 2.0));
          float ripple = sin(vUv.y * 640.0 - t * 5.2 + sin(vUv.x * 90.0 + t * 1.4) * 1.8);
          ripple = smoothstep(0.66, 0.98, ripple * 0.5 + 0.5);
          float glint = band * ripple * (0.5 + 0.35 * sin(t * 2.1 + vUv.y * 30.0));
          vec3 col = deep + vec3(1.0, 0.68, 0.4) * glint * 0.95;
          float horizon = smoothstep(0.9, 1.0, vUv.y);
          col = mix(col, vec3(0.78, 0.46, 0.3), horizon * 0.55);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    })
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(150, 780), this.seaMat)
    sea.rotation.x = -Math.PI / 2
    sea.position.set(-89, -0.42, -150)
    this.scene.add(sea)
  }

  /* ---------------- road ---------------- */

  private buildRoad() {
    // Photoscanned CC0 textures (Poly Haven) on PBR materials: normal maps,
    // a wet/puddle roughness map and procedural noise over the colour.
    const roadMat = roadMaterial(photoTexture(asphaltPhoto, 2, 16), this.scroll)
    const paveMat = applyNoise(
      new THREE.MeshStandardMaterial({
        map: photoTexture(pavingPhoto, 2, 28),
        color: '#c9b9ad',
        roughness: 0.82,
        metalness: 0.02,
        normalMap: surfaceNormalTexture('paving', 2, 28),
        normalScale: new THREE.Vector2(0.9, 0.9),
      }),
      0.9,
      0.08,
    )
    const curbMat = applyNoise(
      new THREE.MeshStandardMaterial({
        color: '#a99c92',
        roughness: 0.78,
        metalness: 0.02,
        normalMap: surfaceNormalTexture('concrete', 1, 36),
        normalScale: new THREE.Vector2(0.7, 0.7),
      }),
      1.4,
      0.1,
    )
    const railMat = applyNoise(
      new THREE.MeshStandardMaterial({
        color: '#3d4f72',
        roughness: 0.42,
        metalness: 0.65,
        normalMap: surfaceNormalTexture('metal', 1, 16),
        normalScale: new THREE.Vector2(0.35, 0.35),
      }),
      1.8,
      0.1,
    )
    const dashMat = applyNoise(
      new THREE.MeshStandardMaterial({
        color: '#f2dfb8',
        roughness: 0.62,
        metalness: 0.05,
        emissive: '#a37e45',
        emissiveIntensity: 0.25,
      }),
      2.2,
      0.12,
    )

    const roadGeo = new THREE.PlaneGeometry(14.4, SEG_LEN)
    roadGeo.rotateX(-Math.PI / 2)
    // Both sidewalks and both curbs are merged, so each road tile costs fewer draw calls.
    const walkLeft = new THREE.BoxGeometry(5.0, 0.28, SEG_LEN)
    const walkRight = new THREE.BoxGeometry(6.0, 0.28, SEG_LEN)
    const walkGeo = combine([
      { geo: walkLeft, pos: [-9.7, 0, 0] },
      { geo: walkRight, pos: [10.2, 0, 0] },
    ])
    walkLeft.dispose()
    walkRight.dispose()
    const curbGeo = new THREE.BoxGeometry(0.24, 0.32, SEG_LEN)
    const curbsGeo = combine([
      { geo: curbGeo, pos: [-7.32, 0.01, 0] },
      { geo: curbGeo, pos: [7.32, 0.01, 0] },
    ])
    curbGeo.dispose()

    // Railing along the sea edge: posts + two rails, merged once.
    const postGeo = new THREE.CylinderGeometry(0.045, 0.075, 1.05, 10)
    const railGeo = new THREE.CylinderGeometry(0.045, 0.045, SEG_LEN, 10)
    railGeo.rotateX(Math.PI / 2)
    const railParts = [
      { geo: railGeo, pos: [0, 1.18, 0] as [number, number, number] },
      { geo: railGeo, pos: [0, 0.84, 0] as [number, number, number] },
      { geo: railGeo, pos: [0, 0.5, 0] as [number, number, number] },
    ]
    const postCount = Math.max(2, Math.ceil(SEG_LEN / 4))
    for (let k = 0; k < postCount; k++) {
      const postZ = -SEG_LEN / 2 + ((k + 0.5) * SEG_LEN) / postCount
      railParts.push({ geo: postGeo, pos: [0, 0.66, postZ] as [number, number, number] })
    }
    const railingGeo = combine(railParts)

    // Markings: lane dashes + two solid edge lines, one instanced mesh per
    // segment so the whole road is marked.
    const markingGeo = new THREE.BoxGeometry(1, 1, 1)
    const dashCount = Math.round(SEG_LEN / 7.5)
    const makeMarkings = () => {
      const mesh = new THREE.InstancedMesh(markingGeo, dashMat, dashCount * 3 + 2)
      mesh.frustumCulled = false
      const dummy = new THREE.Object3D()
      let m = 0
      for (const x of [-3.4, 0, 3.4]) {
        for (let k = 0; k < dashCount; k++) {
          dummy.position.set(x, 0.014, -SEG_LEN / 2 + 3.75 + k * 7.5)
          dummy.scale.set(0.14, 0.022, 3.0)
          dummy.updateMatrix()
          mesh.setMatrixAt(m++, dummy.matrix)
        }
      }
      for (const x of [-6.78, 6.78]) {
        dummy.position.set(x, 0.012, 0)
        dummy.scale.set(0.11, 0.02, SEG_LEN - 0.2)
        dummy.updateMatrix()
        mesh.setMatrixAt(m++, dummy.matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
      return mesh
    }

    // Shared geometry and materials for humps, crosswalks and traffic lights:
    // built once instead of once per road tile.
    const humpBaseMat = new THREE.MeshStandardMaterial({ color: '#25272b', roughness: 0.88 })
    const humpStripeMat = new THREE.MeshStandardMaterial({
      color: '#ffd15a',
      roughness: 0.72,
      emissive: '#7a4a12',
      emissiveIntensity: 0.18,
    })
    const humpBaseGeo = new THREE.CylinderGeometry(0.11, 0.11, 13.7, 24)
    humpBaseGeo.rotateZ(Math.PI / 2)
    const humpStripeUnit = new THREE.BoxGeometry(1.45, 0.025, 0.74)
    const humpStripesGeo = combine(
      Array.from({ length: 7 }, (_, stripe) => ({
        geo: humpStripeUnit,
        pos: [-5.25 + stripe * 1.75, 0.132, 0] as [number, number, number],
      })),
    )
    humpStripeUnit.dispose()
    const crosswalkMat = new THREE.MeshStandardMaterial({ color: '#f5ead4', roughness: 0.8 })
    const cwUnit = new THREE.BoxGeometry(0.92, 0.025, 2.8)
    const crosswalkGeo = combine(
      Array.from({ length: 8 }, (_, stripe) => ({
        geo: cwUnit,
        pos: [-5.5 + stripe * 1.58, 0.018, -SEG_LEN * 0.28] as [number, number, number],
      })),
    )
    cwUnit.dispose()
    const signalBulbGeo = new THREE.SphereGeometry(0.145, 14, 12)

    for (let i = 0; i < SEG_COUNT; i++) {
      const group = new THREE.Group()
      const road = new THREE.Mesh(roadGeo, roadMat)
      road.position.y = 0.006
      road.receiveShadow = true
      const walk = new THREE.Mesh(walkGeo, paveMat)
      walk.receiveShadow = true
      const curbs = new THREE.Mesh(curbsGeo, curbMat)
      const railing = new THREE.Mesh(railingGeo, railMat)
      railing.position.set(-13.25, 0.14, 0)
      group.add(road, walk, curbs, railing, makeMarkings())

      // Raised speed humps every few blocks. They sit above the road surface
      // but stay low enough for player cars and traffic to pass safely.
      if (i % 5 === 2) {
        const hump = new THREE.Group()
        const base = new THREE.Mesh(humpBaseGeo, humpBaseMat)
        base.position.y = 0.06
        hump.add(base, new THREE.Mesh(humpStripesGeo, humpStripeMat))
        hump.position.set(0, 0.015, 0)
        group.add(hump)
      }

      // Crosswalk markings on selected city blocks.
      if (i % 6 === 1) {
        group.add(new THREE.Mesh(crosswalkGeo, crosswalkMat))
      }

      // Side-mounted Moroccan-style traffic lights; no signal hardware blocks a lane.
      if (i % 6 === 3) {
        const signal = new THREE.Group()
        signal.visible = false
        const lampMats = [
          new THREE.MeshStandardMaterial({ color: '#4b1515', emissive: '#ff2525', emissiveIntensity: 1.5, roughness: 0.3 }),
          new THREE.MeshStandardMaterial({ color: '#4a3512', emissive: '#ffbd32', emissiveIntensity: 0.05, roughness: 0.3 }),
          new THREE.MeshStandardMaterial({ color: '#123d27', emissive: '#22e678', emissiveIntensity: 0.05, roughness: 0.3 }),
        ]
        for (let lamp = 0; lamp < 3; lamp++) {
          const bulb = new THREE.Mesh(signalBulbGeo, lampMats[lamp])
          bulb.position.set(10.7, 6.18 - lamp * 0.45, -SEG_LEN * 0.28 + 0.26)
          signal.add(bulb)
        }
        group.add(signal)
        this.trafficSignals.push({ lamps: lampMats, phaseOffset: i * 1.7, root: signal })
      }

      const z = 30 - i * SEG_LEN
      group.position.set(curveOffset(z), slopeHeight(z), z)
      group.rotation.y = Math.atan2(curveDerivative(z), 1)
      group.rotation.x = -Math.atan2(slopeDerivative(z), 1)
      this.scene.add(group)
      this.road.push({ obj: group, z })
    }

  }

  private loadTrafficSignalModels() {
    const url = 'https://cdn.mint.gg/owned-artifacts/2dcada134240a1f62ace0fb69f7ab27b3aed9dde77cdc9d6d7a33939144a94f8'
    void new GLTFLoader().loadAsync(url).then((gltf) => {
      const source = gltf.scene
      source.updateMatrixWorld(true)
      const bounds = new THREE.Box3().setFromObject(source)
      const size = bounds.getSize(new THREE.Vector3())
      const center = bounds.getCenter(new THREE.Vector3())
      const scale = 5.3 / Math.max(0.1, size.y)
      this.trafficSignals.forEach((signal) => {
        const model = source.clone(true)
        model.scale.setScalar(scale)
        model.position.set(10.7 - center.x * scale, -bounds.min.y * scale, -SEG_LEN * 0.28 - center.z * scale)
        model.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (mesh.isMesh) {
            mesh.castShadow = true
            mesh.receiveShadow = true
          }
        })
        signal.root.add(model)
        signal.root.visible = true
      })
    }).catch((error) => {
      console.warn('[Corniche] Real traffic-light model could not be loaded.', error)
    })
  }

  /* ---------------- driving guide ---------------- */

  /** Soft neon chevrons along the road centre that show the bend ahead. */
  private buildGuide() {
    const bar = new THREE.BoxGeometry(0.15, 0.02, 0.9)
    const chevron = combine([
      { geo: bar, pos: [-0.22, 0, 0.02], rot: [0, -0.55, 0] },
      { geo: bar, pos: [0.22, 0, 0.02], rot: [0, 0.55, 0] },
    ])
    bar.dispose()
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#5ff5d8').multiplyScalar(1.9),
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
    const count = 16
    this.guide = new THREE.InstancedMesh(chevron, mat, count)
    this.guide.frustumCulled = false
    this.guide.renderOrder = 1
    this.guide.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(this.guide)
    for (let i = 0; i < count; i++) this.guideZ.push(2 - i * 9)
    this.updateGuide(0)
  }

  private updateGuide(dz: number) {
    this.guide.visible = this.guideEnabled
    if (!this.guideEnabled) return
    const count = this.guideZ.length
    for (let i = 0; i < count; i++) {
      let z = this.guideZ[i] + dz
      if (z > 6) z -= count * 9
      this.guideZ[i] = z
      this.dummy.position.set(curveOffset(z), 0.04 + slopeHeight(z), z)
      this.dummy.rotation.set(-Math.atan2(slopeDerivative(z), 1), Math.atan2(curveDerivative(z), 1), 0)
      const s = 0.92 + 0.14 * Math.sin(this.time * 4.6 - i * 0.7)
      this.dummy.scale.set(s, 1, s)
      this.dummy.updateMatrix()
      this.guide.setMatrixAt(i, this.dummy.matrix)
    }
    this.guide.instanceMatrix.needsUpdate = true
  }

  setGuideVisible(visible: boolean) {
    this.guideEnabled = visible
    this.guide.visible = visible
  }

  /* ---------------- street lights ---------------- */

  private buildLamps() {
    const count = 20
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTexture(),
      color: '#ff9848',
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const poolGeo = new THREE.PlaneGeometry(1, 1)
    poolGeo.rotateX(-Math.PI / 2)
    this.lampPools = new THREE.InstancedMesh(poolGeo, poolMat, count)
    this.lampPools.renderOrder = 1

    const beamGeo = new THREE.ConeGeometry(1, 1, 10, 1, true)
    beamGeo.translate(0, -0.5, 0)
    const beamMat = new THREE.MeshBasicMaterial({
      map: shaftTexture(),
      color: '#ffb066',
      transparent: true,
      opacity: 0.09,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
    this.lampBeams = new THREE.InstancedMesh(beamGeo, beamMat, count)
    this.lampBeams.renderOrder = 2
    for (const mesh of [this.lampPools, this.lampBeams]) {
      mesh.frustumCulled = false
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      this.scene.add(mesh)
    }

    const glowGeo = new THREE.BufferGeometry()
    glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3))
    this.lampGlow = new THREE.Points(
      glowGeo,
      new THREE.PointsMaterial({
        map: glowTexture(),
        color: new THREE.Color('#ffc27a').multiplyScalar(1.6),
        size: 4.8,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    )
    this.lampGlow.frustumCulled = false
    this.scene.add(this.lampGlow)

    this.createRain()
    for (let j = 0; j < 10; j++) {
      const baseZ = 40 - j * 24
      this.lamps.push({ x: -8.55, z: baseZ - 6, side: -1, rotY: 0, root: null })
      this.lamps.push({ x: 8.55, z: baseZ + 6, side: 1, rotY: Math.PI, root: null })
    }

    const url = 'https://cdn.mint.gg/owned-artifacts/703e16a74558afc89526d022c382d0874b5f8f32187a87169b01bb7d7943376d'
    void new GLTFLoader().loadAsync(url).then((gltf) => {
      const source = gltf.scene
      source.updateMatrixWorld(true)
      const bounds = new THREE.Box3().setFromObject(source)
      const size = bounds.getSize(new THREE.Vector3())
      const center = bounds.getCenter(new THREE.Vector3())
      this.lamps.forEach((lamp) => {
        const model = source.clone(true)
        model.position.set(-center.x, -bounds.min.y, -center.z)
        model.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (mesh.isMesh) {
            mesh.castShadow = true
            mesh.receiveShadow = true
          }
        })
        const root = new THREE.Group()
        root.add(model)
        root.scale.setScalar(7.1 / Math.max(0.1, size.y))
        this.scene.add(root)
        lamp.root = root
      })
    }).catch((error) => {
      console.warn('[Corniche] Real street-light model could not be loaded.', error)
    })
  }

  private updateLamps(dz: number) {
    const pos = this.lampGlow.geometry.getAttribute('position') as THREE.BufferAttribute
    this.lamps.forEach((lamp, i) => {
      lamp.z += dz
      if (lamp.z > SCENERY_WRAP) lamp.z -= TOTAL
      if (lamp.root) {
        lamp.root.position.set(lamp.x + curveOffset(lamp.z), slopeHeight(lamp.z) + 0.14, lamp.z)
        lamp.root.rotation.y = Math.atan2(curveDerivative(lamp.z), 1) + lamp.rotY
        lamp.root.rotation.x = -Math.atan2(slopeDerivative(lamp.z), 1)
      }

      const headX = lamp.x + (lamp.side === 1 ? -2.25 : 2.25) + curveOffset(lamp.z)
      this.dummy.position.set(headX * 0.9, 0.047 + slopeHeight(lamp.z), lamp.z + 1.5)
      this.dummy.scale.set(15, 1, 22)
      this.dummy.updateMatrix()
      this.lampPools.setMatrixAt(i, this.dummy.matrix)

      this.dummy.position.set(headX, 6.2 + slopeHeight(lamp.z), lamp.z)
      this.dummy.scale.set(2.6, 5.7, 3.4)
      this.dummy.updateMatrix()
      this.lampBeams.setMatrixAt(i, this.dummy.matrix)
      pos.setXYZ(i, headX, 6.15 + slopeHeight(lamp.z), lamp.z)
    })
    pos.needsUpdate = true
    this.lampPools.instanceMatrix.needsUpdate = true
    this.lampBeams.instanceMatrix.needsUpdate = true
  }

  /* ---------------- palm trees ---------------- */

  private buildPalms() {
    const rnd = mulberry(4411)
    for (let j = 0; j < 18; j++) {
      const side = j % 2 === 0 ? -1 : 1
      const root = new THREE.Group()
      root.visible = false
      this.scene.add(root)
      this.palms.push({
        root,
        x: side < 0 ? -11.55 : 11.85,
        z: 28 - j * 26,
        rot: rnd() * Math.PI * 2,
        scale: 1,
      })
    }
    const url = 'https://cdn.mint.gg/owned-artifacts/9881e7685349e0af5c7c9d5eb808b0cd4a83cd002b848be4e985b43588c6d857'
    void new GLTFLoader().loadAsync(url).then((gltf) => {
      const source = gltf.scene
      source.updateMatrixWorld(true)
      const bounds = new THREE.Box3().setFromObject(source)
      const size = bounds.getSize(new THREE.Vector3())
      const center = bounds.getCenter(new THREE.Vector3())
      this.palms.forEach((p) => {
        const model = source.clone(true)
        model.position.set(-center.x, -bounds.min.y, -center.z)
        model.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (mesh.isMesh) {
            mesh.castShadow = true
            mesh.receiveShadow = true
          }
        })
        p.root.add(model)
        p.scale = 7.6 / Math.max(0.1, size.y)
        p.root.visible = true
      })
    }).catch((error) => {
      console.warn('[Corniche] Real palm tree model could not be loaded.', error)
    })
  }

  private updatePalms(dz: number) {
    this.palms.forEach((p) => {
      p.z += dz
      if (p.z > SCENERY_WRAP) p.z -= TOTAL
      p.root.position.set(p.x + curveOffset(p.z), 0.14 + slopeHeight(p.z), p.z)
      p.root.rotation.set(0, p.rot, 0)
      p.root.scale.setScalar(p.scale)
    })
  }

  /* ---------------- buildings ---------------- */

  private loadBuildingTemplates(): Promise<{
    models: Array<{ model: THREE.Group; size: THREE.Vector3 }>
    rooftopAc: THREE.Group
    rooftopAcBounds: THREE.Box3
  }> {
    if (!this.buildingTemplatePromise) {
      const base = `${import.meta.env.BASE_URL}assets/environment/`
      const loader = new GLTFLoader()
      const paths = ['city_building_small.glb', 'city_building_medium.glb', 'city_building_large.glb']
      this.buildingTemplatePromise = Promise.all([
        ...paths.map((path) => loader.loadAsync(`${base}${path}`)),
        loader.loadAsync(`${base}rooftop_ac.glb`),
      ]).then((loaded) => {
        const models = loaded.slice(0, 3).map((gltf) => {
          const model = gltf.scene
          model.updateMatrixWorld(true)
          const bounds = new THREE.Box3().setFromObject(model)
          const size = bounds.getSize(new THREE.Vector3())
          const center = bounds.getCenter(new THREE.Vector3())
          model.position.set(-center.x, -bounds.min.y, -center.z)
          model.traverse((obj) => {
            const mesh = obj as THREE.Mesh
            if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true }
          })
          return { model, size }
        })
        const rooftopAc = loaded[3].scene
        rooftopAc.updateMatrixWorld(true)
        const rooftopAcBounds = new THREE.Box3().setFromObject(rooftopAc)
        rooftopAc.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true }
        })
        return { models, rooftopAc, rooftopAcBounds }
      })
      this.buildingTemplatePromise.catch(() => { this.buildingTemplatePromise = null })
    }
    return this.buildingTemplatePromise
  }

  /** Compose each building from a detailed city base and a separate rooftop asset. */
  private createBuilding(height: number, variant: number, distant = false): Promise<THREE.Group> {
    return this.loadBuildingTemplates().then(({ models, rooftopAc, rooftopAcBounds }) => {
      // Distant skyline uses the lighter small-building mesh as an LOD.
      const selected = models[distant ? 0 : variant % models.length]
      const scale = height / Math.max(0.1, selected.size.y)
      const root = new THREE.Group()
      const building = selected.model.clone(true)
      building.scale.setScalar(scale)
      root.add(building)

      if (!distant && variant % 2 === 0) {
        const rooftop = rooftopAc.clone(true)
        const propSize = rooftopAcBounds.getSize(new THREE.Vector3())
        const propScale = 1.2 / Math.max(0.1, propSize.x, propSize.z)
        rooftop.scale.setScalar(propScale)
        rooftop.position.set((variant % 3 - 1) * 1.8, height - rooftopAcBounds.min.y * propScale, 0)
        root.add(rooftop)
      }
      return root
    })
  }

  private currentSceneryZ(baseZ: number): number {
    let z = baseZ + this.worldTravel
    while (z > SCENERY_WRAP) z -= TOTAL
    while (z < SCENERY_WRAP - TOTAL) z += TOTAL
    return z
  }

  private buildBuildings() {
    const rnd = mulberry(20261)
    const count = 16
    for (let i = 0; i < count; i++) {
      const baseZ = 38 - i * (TOTAL / count)
      const side = i % 2 === 0 ? 1 : -1
      const xOffset = side * (26 + rnd() * 2)
      const height = 18 + rnd() * 8
      void this.createBuilding(height, i).then((root) => {
        const z = this.currentSceneryZ(baseZ)
        root.position.set(curveOffset(z) + xOffset, 0.14 + slopeHeight(z), z)
        root.rotation.y = Math.atan2(curveDerivative(z), 1)
        root.rotation.x = -Math.atan2(slopeDerivative(z), 1)
        this.scene.add(root)
        this.blocks.push({ obj: root, z, xOffset })
      }).catch((error) => {
        console.warn('[Corniche] Real city building model could not be loaded.', error)
      })
    }
  }

  private buildSkyline() {
    const rnd = mulberry(77031)
    const count = 10
    for (let i = 0; i < count; i++) {
      const baseZ = 20 - i * (TOTAL / count)
      const side = i % 2 === 0 ? -1 : 1
      const xOffset = side * (34 + rnd() * 9)
      const height = 22 + rnd() * 15
      void this.createBuilding(height, i + 1, true).then((root) => {
        const z = this.currentSceneryZ(baseZ)
        root.position.set(curveOffset(z) + xOffset, -0.5 + slopeHeight(z), z)
        root.rotation.y = Math.atan2(curveDerivative(z), 1)
        root.rotation.x = -Math.atan2(slopeDerivative(z), 1)
        this.scene.add(root)
        this.skyline.push({ obj: root, z, xOffset })
      }).catch((error) => {
        console.warn('[Corniche] Skyline building model could not be loaded.', error)
      })
    }
  }

  /* ---------------- pedestrians & parked street vehicles ---------------- */

  private makePedestrian(index: number, x: number, z: number): Pedestrian {
    const root = new THREE.Group()
    root.visible = false
    const yawOffset = x > 0 ? -Math.PI / 2 : Math.PI / 2
    root.position.set(x + curveOffset(z), slopeHeight(z), z)
    root.rotation.y = Math.atan2(curveDerivative(z), 1) + yawOffset
    this.scene.add(root)
    return { root, x, z, phase: index * 1.7, yawOffset, groundOffset: 0 }
  }

  private buildPedestrians() {
    const placements = [
      { x: -10.7, z: -34 }, { x: 10.7, z: -86 },
      { x: -10.8, z: -158 }, { x: 10.8, z: -226 },
      { x: -10.7, z: -318 }, { x: 10.7, z: -406 },
    ]
    placements.forEach((p, i) => this.pedestrians.push(this.makePedestrian(i, p.x, p.z)))
    const urls = [
      'https://cdn.mint.gg/owned-artifacts/2c43441b5f006e9135f6d543a525de9a526974ab46730abe3f29d250473092ed',
      'https://cdn.mint.gg/owned-artifacts/345db537d9511721361ece8f359731975285020afc400473d4a92256a73449f1',
    ]
    const loader = new GLTFLoader()
    void Promise.all(urls.map((url) => loader.loadAsync(url))).then((models) => {
      this.pedestrians.forEach((person, index) => {
        const gltf = models[index % models.length]
        const root = gltf.scene.clone(true) as THREE.Group
        root.updateMatrixWorld(true)
        const bounds = new THREE.Box3().setFromObject(root)
        const size = bounds.getSize(new THREE.Vector3())
        const modelScale = 1.72 / Math.max(0.1, size.y)
        const groundOffset = -bounds.min.y * modelScale
        root.scale.setScalar(modelScale)
        root.position.set(
          person.x + curveOffset(person.z),
          slopeHeight(person.z) + groundOffset,
          person.z,
        )
        root.rotation.y = Math.atan2(curveDerivative(person.z), 1) + person.yawOffset
        root.visible = true
        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (mesh.isMesh) {
            mesh.castShadow = true
            mesh.receiveShadow = true
          }
        })
        this.scene.remove(person.root)
        this.scene.add(root)
        this.pedestrians[index] = { ...person, root, groundOffset }
      })
    }).catch((error) => {
      console.warn('[Corniche] Animated pedestrian models could not be loaded; placeholder people remain hidden.', error)
    })
  }

  private updatePedestrians(dt: number, dz: number) {
    for (const person of this.pedestrians) {
      person.z += dz
      if (person.z > 34) person.z -= TOTAL
      person.phase += dt * 7
      person.root.position.set(
        person.x + curveOffset(person.z),
        slopeHeight(person.z) + person.groundOffset,
        person.z,
      )
      person.root.rotation.y = Math.atan2(curveDerivative(person.z), 1) + person.yawOffset
    }
  }

  private makeParkedCar(x: number, z: number): StreetVehicle {
    const root = new THREE.Group()
    root.visible = false
    root.position.set(x + curveOffset(z), slopeHeight(z), z)
    this.scene.add(root)
    return { root, x, z, scale: 1, yawOffset: 0 }
  }

  private buildStreetVehicles() {
    const slots = [
      { x: 10.9, z: -150 }, { x: -10.9, z: -90 }, { x: 10.9, z: -270 },
    ]
    const definitions: VehicleId[] = [
      'kenney_sedan',
      'kenney_taxi',
      'kenney_hatchback_sports',
    ]
    slots.forEach((p) => this.streetVehicles.push(this.makeParkedCar(p.x, p.z)))
    definitions.forEach((id, index) => {
      const definition = getVehicleDefinition(id)
      if (!definition) return
      void buildTrafficCarFromDefinition(definition).then((root) => {
        const current = this.streetVehicles[index]
        if (!current) return
        this.scene.remove(current.root)
        root.position.set(
          current.x + curveOffset(current.z),
          slopeHeight(current.z),
          current.z,
        )
        root.rotation.y = Math.atan2(curveDerivative(current.z), 1)
        root.rotation.x = -Math.atan2(slopeDerivative(current.z), 1)
        root.visible = true
        this.scene.add(root)
        this.streetVehicles[index] = { ...current, root, scale: 1, yawOffset: 0 }
      }).catch((error) => {
        console.warn('[Corniche] Parked vehicle model could not be loaded.', error)
      })
    })
  }

  private updateStreetVehicles(dz: number) {
    for (const vehicle of this.streetVehicles) {
      vehicle.z += dz
      if (vehicle.z > 38) vehicle.z -= TOTAL
      vehicle.root.position.set(vehicle.x + curveOffset(vehicle.z), slopeHeight(vehicle.z), vehicle.z)
      vehicle.root.rotation.y = Math.atan2(curveDerivative(vehicle.z), 1) + vehicle.yawOffset
      vehicle.root.rotation.x = -Math.atan2(slopeDerivative(vehicle.z), 1)
    }
  }

  /* ---------------- checkpoint ---------------- */

  private buildGate() {
    const steel = applyNoise(
      new THREE.MeshStandardMaterial({
        color: '#22364f',
        roughness: 0.45,
        metalness: 0.6,
        normalMap: surfaceNormalTexture('metal', 1, 2),
        normalScale: new THREE.Vector2(0.4, 0.4),
      }),
      1.2,
      0.1,
    )
    const mint = new THREE.MeshBasicMaterial({ color: new THREE.Color('#52f2d0').multiplyScalar(1.9) })
    const mintSoft = new THREE.MeshBasicMaterial({ color: new THREE.Color('#b7ffef').multiplyScalar(1.5) })
    const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
      mesh.position.set(x, y, z)
      this.gate.add(mesh)
      return mesh
    }
    for (const side of [-1, 1]) {
      addBox(0.8, 6.6, 0.8, side * 7.95, 3.44, 0, steel)
      addBox(1.45, 0.65, 1.45, side * 7.95, 0.46, 0, steel)
      addBox(0.12, 6.1, 0.12, side * 7.52, 3.38, 0.42, mint)
      addBox(0.28, 0.28, 0.16, side * 7.52, 6.2, 0.5, mintSoft)
      addBox(0.28, 0.28, 0.16, side * 7.52, 0.9, 0.5, mintSoft)
    }
    addBox(17.3, 0.8, 0.9, 0, 6.78, 0, steel)
    addBox(17.9, 0.16, 1.08, 0, 7.25, 0, steel)
    addBox(16.6, 0.1, 0.12, 0, 6.42, 0.48, mint)
    addBox(16.6, 0.06, 0.12, 0, 7.14, 0.48, mintSoft)
    addBox(6.9, 0.25, 0.25, 0, 6.42, 0.35, steel)
    addBox(0.08, 0.62, 0.08, -2.9, 6.2, 0.25, steel)
    addBox(0.08, 0.62, 0.08, 2.9, 6.2, 0.25, steel)

    const bannerMat = new THREE.MeshBasicMaterial({ map: checkpointTexture() })
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.56), bannerMat)
    banner.position.set(0, 5.46, 0.48)
    this.gate.add(banner)

    this.gateNeon.push(mint, mintSoft)

    for (const side of [-1, 1]) {
      const mat = new THREE.SpriteMaterial({
        map: glowTexture(),
        color: '#4ff2cf',
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const glow = new THREE.Sprite(mat)
      glow.position.set(side * 7.95, 6.7, 0.5)
      glow.scale.set(3.6, 3.6, 1)
      this.gate.add(glow)
      this.gateBeacons.push(glow)

      const beamMat = new THREE.SpriteMaterial({
        map: glowTexture(),
        color: '#4ff2cf',
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const beam = new THREE.Sprite(beamMat)
      beam.position.set(side * 7.95, 11.5, 0.2)
      beam.scale.set(4.2, 13, 1)
      this.gate.add(beam)
      this.gateBeacons.push(beam)
    }

    this.gate.visible = false
    this.scene.add(this.gate)
  }

  private createRain() {
    // Fewer particles on phones to keep the frame rate smooth.
    const count = window.matchMedia('(pointer: coarse)').matches ? 320 : 640
    const positions = new Float32Array(count * 3)
    const velocities = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 120
      positions[i * 3 + 1] = Math.random() * 80 + 5
      positions[i * 3 + 2] = (Math.random() - 0.5) * 120
      velocities[i * 3] = 0
      velocities[i * 3 + 1] = -60 - Math.random() * 40
      velocities[i * 3 + 2] = 0
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const mat = new THREE.PointsMaterial({
      color: 0x88aaff,
      size: 0.35,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: true,
    })
    this.rainPoints = new THREE.Points(geo, mat)
    this.rainVelocities = velocities
    this.rainPoints.frustumCulled = false
    this.rainPoints.visible = true
    this.scene.add(this.rainPoints)
  }

  setRain(enabled: boolean) {
    if (this.rainPoints) this.rainPoints.visible = enabled
  }

  /** Shadow map size in px, or null to turn the sun shadow pass off. */
  setShadowQuality(size: number | null) {
    if (size === null) {
      this.sun.castShadow = false
      return
    }
    const shadow = this.sun.shadow
    if (!this.sun.castShadow || shadow.mapSize.x !== size) {
      shadow.mapSize.set(size, size)
      shadow.map?.dispose()
      shadow.map = null
    }
    this.sun.castShadow = true
  }

  setTimeOfDay(t: number) {
    // t in [0, 1]: 0 = golden hour dusk, 1 = clearer daytime haze
    const duskFog = new THREE.Color(FOG_COLOR)
    const dayFog = new THREE.Color(0x9fc3e0)
    const fogColor = duskFog.lerp(dayFog, t * 0.5)
    this.scene.fog = new THREE.Fog(fogColor.getHex(), FOG_NEAR, FOG_FAR)
  }

  setGate(z: number | null) {
    if (z === null) {
      this.gate.visible = false
      return
    }
    this.gate.visible = true
    // The gate must sit on the curved, sloped road like every other prop.
    this.gate.position.set(curveOffset(z), slopeHeight(z), z)
    this.gate.rotation.y = Math.atan2(curveDerivative(z), 1)
    this.gate.rotation.x = -Math.atan2(slopeDerivative(z), 1)
  }

  /* ---------------- sun shafts (volumetric fog) ---------------- */

  private buildSunShafts() {
    // Big additive cards aligned with the low sun. They slide with the street
    // and sit behind the buildings (depth test), so beams cut through the gaps.
    const mat = new THREE.MeshBasicMaterial({
      map: sunShaftTexture(),
      color: new THREE.Color(1.55, 1.14, 0.8),
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    })
    const geo = new THREE.PlaneGeometry(1, 1)
    geo.translate(0, 0.5, 0) // bottom edge at the street, top edge toward the sun
    // Rotate local +Y onto the sun direction projected on screen (X/Y plane).
    const angle = Math.atan2(-SUN_DIR.x, SUN_DIR.y)
    const rnd = mulberry(5507)
    for (let i = 0; i < 10; i++) {
      const mesh = new THREE.Mesh(geo, mat)
      const z = 30 - i * 48
      const x = 3 + rnd() * 11
      mesh.position.set(x + curveOffset(z), 0.2 + slopeHeight(z), z)
      mesh.rotation.z = angle
      mesh.scale.set(6 + rnd() * 7, 46 + rnd() * 24, 1)
      mesh.renderOrder = 4
      this.scene.add(mesh)
      this.shafts.push({ obj: mesh, x, z })
    }
  }

  /* ---------------- burning barrels (emissive fire) ---------------- */

  private buildFires() {
    const count = 8
    const barrelGeo = new THREE.CylinderGeometry(0.34, 0.3, 0.95, 14, 1, false)
    const barrelMat = applyNoise(
      new THREE.MeshStandardMaterial({
        color: '#4a3a34',
        roughness: 0.6,
        metalness: 0.55,
        normalMap: surfaceNormalTexture('metal', 1, 2),
        normalScale: new THREE.Vector2(0.7, 0.7),
      }),
      2.2,
      0.18,
    )
    this.fireBarrels = new THREE.InstancedMesh(barrelGeo, barrelMat, count)
    this.fireBarrels.frustumCulled = false
    this.fireBarrels.castShadow = true
    this.fireBarrels.receiveShadow = true
    this.scene.add(this.fireBarrels)

    const poolGeo = new THREE.PlaneGeometry(1, 1)
    poolGeo.rotateX(-Math.PI / 2)
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTexture(),
      color: new THREE.Color(1.6, 0.75, 0.32),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.firePools = new THREE.InstancedMesh(poolGeo, poolMat, count)
    this.firePools.frustumCulled = false
    this.firePools.renderOrder = 1
    this.scene.add(this.firePools)

    const flameMap = fireTexture()
    const rnd = mulberry(3319)
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1
      this.fires.push({
        x: side > 0 ? 9.5 : -9.3,
        z: 30 - i * 60 - rnd() * 10,
        phase: rnd() * 6.28,
        scale: 0.9 + rnd() * 0.3,
      })
      const flame = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: flameMap,
          color: new THREE.Color(2.8, 2.0, 1.25),
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
      )
      flame.renderOrder = 5
      this.scene.add(flame)
      this.fireFlames.push(flame)
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTexture(),
          color: new THREE.Color(2.1, 1.05, 0.48),
          transparent: true,
          opacity: 0.5,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
      )
      glow.renderOrder = 4
      this.scene.add(glow)
      this.fireGlows.push(glow)
    }
  }

  private updateFires(dz: number) {
    this.fires.forEach((f, i) => {
      f.z += dz
      if (f.z > SCENERY_WRAP) f.z -= TOTAL
      this.dummy.position.set(f.x + curveOffset(f.z), 0.14 + 0.475 * f.scale + slopeHeight(f.z), f.z)
      this.dummy.rotation.set(0, 0, 0)
      this.dummy.scale.setScalar(f.scale)
      this.dummy.updateMatrix()
      this.fireBarrels.setMatrixAt(i, this.dummy.matrix)
      this.dummy.position.set(f.x + curveOffset(f.z), 0.155 + slopeHeight(f.z), f.z)
      this.dummy.scale.set(4.8 * f.scale, 1, 4.8 * f.scale)
      this.dummy.updateMatrix()
      this.firePools.setMatrixAt(i, this.dummy.matrix)

      const t = this.time * 9 + f.phase
      const flick = 0.82 + 0.18 * Math.sin(t) * Math.sin(t * 0.37 + 1.3)
      const flame = this.fireFlames[i]
      flame.position.set(f.x + curveOffset(f.z), 0.14 + 0.92 * f.scale + 0.5 * flick * f.scale + slopeHeight(f.z), f.z)
      flame.scale.set(1.15 * f.scale * (0.9 + 0.1 * flick), 1.95 * f.scale * flick, 1)
      const glow = this.fireGlows[i]
      glow.position.set(f.x + curveOffset(f.z), 0.14 + 1.2 + slopeHeight(f.z), f.z)
      const gs = (5.2 + Math.sin(t * 0.8) * 0.5) * f.scale
      glow.scale.set(gs, gs, 1)
      ;(glow.material as THREE.SpriteMaterial).opacity = 0.42 + 0.16 * flick
    })
    this.fireBarrels.instanceMatrix.needsUpdate = true
    this.firePools.instanceMatrix.needsUpdate = true
  }

  /* ---------------- speed streaks ---------------- */

  private buildSpeedLines() {
    const count = 84
    const positions = new Float32Array(count * 6)
    const rnd = mulberry(8123)
    for (let i = 0; i < count; i++) {
      const side = rnd() > 0.5 ? 1 : -1
      const x = side * (2.6 + rnd() * 12)
      const y = 0.5 + rnd() * 9.5
      const z = -70 + rnd() * 90
      const len = 2.2 + rnd() * 3.5
      this.speedData.push({ x, y, z, len, f: 1.15 + rnd() * 1.3 })
    }
    this.speedGeo = new THREE.BufferGeometry()
    this.speedGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    this.speedMat = new THREE.LineBasicMaterial({
      color: '#ffe2c2',
      transparent: true,
      opacity: 0.06,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
    const lines = new THREE.LineSegments(this.speedGeo, this.speedMat)
    lines.frustumCulled = false
    lines.renderOrder = 5
    this.scene.add(lines)
  }

  private updateSpeedLines(dt: number, speed: number, boost: number) {
    const arr = (this.speedGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array
    const rnd = Math.random
    for (let i = 0; i < this.speedData.length; i++) {
      const s = this.speedData[i]
      s.z += speed * s.f * dt
      if (s.z > 24) {
        s.z = -70 - rnd() * 35
        const side = rnd() > 0.5 ? 1 : -1
        s.x = side * (2.6 + rnd() * 12)
        s.y = 0.5 + rnd() * 9.5
      }
      const spd = Math.max(0, Math.min(1, (speed - 26) / 28))
      const len = s.len * (0.6 + spd * 2.8 + boost * 4.2)
      const j = i * 6
      arr[j] = s.x
      arr[j + 1] = s.y
      arr[j + 2] = s.z
      arr[j + 3] = s.x
      arr[j + 4] = s.y
      arr[j + 5] = s.z - len
    }
    this.speedGeo.getAttribute('position').needsUpdate = true
    const spd = Math.max(0, Math.min(1, (speed - 26) / 28))
    this.speedMat.opacity = 0.03 + spd * 0.24 + boost * 0.4
  }

  private updateRain(dt: number, speed: number) {
    if (!this.rainPoints || !this.rainVelocities) return
    if (!this.rainPoints.visible) return
    const arr = (this.rainPoints.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array
    const count = arr.length / 3
    for (let i = 0; i < count; i++) {
      const ix = i * 3
      arr[ix] -= speed * dt * 0.05
      arr[ix + 1] += this.rainVelocities[ix + 1] * dt
      arr[ix + 2] -= speed * dt
      if (arr[ix + 1] < 0) {
        arr[ix] = (Math.random() - 0.5) * 120
        arr[ix + 1] = 60 + Math.random() * 40
        arr[ix + 2] = (Math.random() - 0.5) * 120
      }
    }
    this.rainPoints.geometry.getAttribute('position').needsUpdate = true
  }

  /* ---------------- per-frame ---------------- */

  update(dt: number, speed: number, _time: number, boost: number) {
    this.time += dt
    const dz = speed * dt

    this.worldTravel += dz
    for (const seg of this.road) {
      seg.z += dz
      if (seg.z > ROAD_WRAP) seg.z -= TOTAL
      seg.obj.position.set(curveOffset(seg.z), slopeHeight(seg.z), seg.z)
      seg.obj.rotation.y = Math.atan2(curveDerivative(seg.z), 1)
      seg.obj.rotation.x = -Math.atan2(slopeDerivative(seg.z), 1)
    }
    for (const b of this.blocks) {
      b.z += dz
      if (b.z > SCENERY_WRAP) b.z -= TOTAL
      b.obj.position.set(curveOffset(b.z) + (b.xOffset ?? 0), slopeHeight(b.z), b.z)
      b.obj.rotation.y = Math.atan2(curveDerivative(b.z), 1)
      b.obj.rotation.x = -Math.atan2(slopeDerivative(b.z), 1)
    }
    for (const s of this.skyline) {
      s.z += dz
      if (s.z > SCENERY_WRAP) s.z -= TOTAL
      s.obj.position.set(curveOffset(s.z) + (s.xOffset ?? 0), slopeHeight(s.z), s.z)
      s.obj.rotation.y = Math.atan2(curveDerivative(s.z), 1)
      s.obj.rotation.x = -Math.atan2(slopeDerivative(s.z), 1)
    }
    this.updateGuide(dz)
    this.updateLamps(dz)
    this.updatePalms(dz)
    this.updateFires(dz)
    this.updateSpeedLines(dt, speed, boost)
    this.updateRain(dt, speed)
    this.updatePedestrians(dt, dz)
    this.updateStreetVehicles(dz)

    for (const signal of this.trafficSignals) {
      const phase = (this.time + signal.phaseOffset) % 18
      const active = phase < 8 ? 2 : phase < 9.5 ? 1 : 0
      signal.lamps.forEach((mat, index) => {
        mat.emissiveIntensity = index === active ? 1.9 : 0.035
      })
    }

    // Puddle mask + reflection scroll with the road surface.
    this.travel = (this.travel + dz) % 12
    this.scroll.value = this.travel

    // Sun shafts drift with the scenery so they stay tied to the buildings.
    for (const s of this.shafts) {
      s.z += dz
      if (s.z > SCENERY_WRAP) s.z -= TOTAL
      s.obj.position.set(s.x + curveOffset(s.z), slopeHeight(s.z) + 0.2, s.z)
    }

    this.seaMat.uniforms.uTime.value = this.time
    if (this.gate.visible) {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 4.4)
      this.gateBeacons[0].scale.setScalar(3.3 + pulse * 0.7)
      this.gateBeacons[1].scale.setScalar(3.3 + pulse * 0.7)
      this.gateBeacons[0].material.opacity = 0.28 + pulse * 0.18
      this.gateBeacons[1].material.opacity = 0.28 + pulse * 0.18
      this.gateBeacons[2].material.opacity = 0.12 + pulse * 0.07
      this.gateBeacons[3].material.opacity = 0.12 + pulse * 0.07
      this.gateNeon[1].color.setHSL(0.46, 0.75, 0.78 + pulse * 0.12).multiplyScalar(1.5)
    }
  }
}
