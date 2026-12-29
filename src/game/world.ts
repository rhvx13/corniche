import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

import asphaltPhoto from '../assets/asphalt.webp'
import pavingPhoto from '../assets/paving.webp'
import {
  applyNoise,
  contactAOTexture,
  fireTexture,
  roadMaterial,
  sunShaftTexture,
  surfaceNormalTexture,
} from './fx'
import {
  checkpointTexture,
  facadeTexture,
  glowTexture,
  photoTexture,
  poolTexture,
  shaftTexture,
  signTexture,
} from './textures'
import { combine, type Part } from './vehicles'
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

/**
 * Box whose side faces use material 0 and top/bottom use material 1.
 * Two draw calls instead of six for the default six-material box.
 */
function roofedBox(w: number, h: number, d: number) {
  const geo = new THREE.BoxGeometry(w, h, d)
  geo.clearGroups()
  geo.addGroup(0, 6, 0) // +x
  geo.addGroup(6, 6, 0) // -x
  geo.addGroup(12, 6, 1) // +y
  geo.addGroup(18, 6, 1) // -y
  geo.addGroup(24, 6, 0) // +z
  geo.addGroup(30, 6, 0) // -z
  return geo
}

/**
 * Unlit facade material with parallax occlusion mapping: the window height
 * map lives in the texture alpha channel (wall high, glass recessed).
 */
function facadePomMaterial(tex: THREE.Texture) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex },
      uDepth: { value: 0.045 },
      uLift: { value: 1.12 },
      uFogColor: { value: new THREE.Color(FOG_COLOR) },
      uFogNear: { value: FOG_NEAR },
      uFogFar: { value: FOG_FAR },
      uSunDir: { value: SUN_DIR },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      void main() {
        vUv = uv;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uDepth;
      uniform float uLift;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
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
      void main() {
        vec3 N = normalize(vNormalW);
        vec3 viewW = normalize(cameraPosition - vWorldPos);
        vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
        vec3 B = vec3(0.0, 1.0, 0.0);
        vec3 V = vec3(dot(viewW, T), dot(viewW, B), dot(viewW, N));
        float dist = distance(cameraPosition, vWorldPos);
        vec2 uv = vUv;
        float layer = 0.0;
        vec4 tex = texture2D(uMap, uv);
        // Parallax only for nearby facades; distant ones sample once.
        if (dist < 170.0) {
          vec2 delta = (V.xy / max(V.z, 0.3)) * uDepth * 0.2;
          for (int i = 0; i < 5; i++) {
            if (1.0 - tex.a <= layer) break;
            uv = clamp(uv - delta, 0.002, 0.998);
            layer += 0.2;
            tex = texture2D(uMap, uv);
          }
        }
        vec3 col = tex.rgb * uLift * (1.0 - layer * 0.3);
        // Procedural noise over the flat wall colour.
        float n = fxNoise(vWorldPos * 0.42) * 0.6 + fxNoise(vWorldPos * 1.7) * 0.4;
        col *= 0.8 + 0.4 * n;
        // Ambient occlusion: dark creases at the ground line and at wall corners.
        float baseAO = mix(0.5, 1.0, smoothstep(0.0, 4.5, vWorldPos.y));
        float cornerAO = mix(0.74, 1.0, smoothstep(0.0, 0.06, min(vUv.x, 1.0 - vUv.x)));
        // Low warm sun raking across the facades.
        float sunLit = max(dot(N, normalize(uSunDir)), 0.0);
        col *= baseAO * cornerAO * (0.74 + 0.6 * sunLit);
        float fog = smoothstep(uFogNear, uFogFar, dist);
        gl_FragColor = vec4(mix(col, uFogColor, fog), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}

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
  mixer: THREE.AnimationMixer | null
  limbs: THREE.Group[]
  yawOffset: number
  groundOffset: number
}

interface TrafficSignal {
  lamps: THREE.MeshStandardMaterial[]
  phaseOffset: number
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
  private skyline: Mover[] = []
  private pedestrians: Pedestrian[] = []
  private trafficSignals: TrafficSignal[] = []
  private streetVehicles: StreetVehicle[] = []
  private lamps: { x: number; z: number; side: number; rotY: number }[] = []
  private lampPoles!: THREE.InstancedMesh
  private lampBulbs!: THREE.InstancedMesh
  private lampPools!: THREE.InstancedMesh
  private lampBeams!: THREE.InstancedMesh
  private lampGlow!: THREE.Points
  private rainPoints: THREE.Points | null = null
  private rainVelocities: Float32Array | null = null
  private palms: { x: number; z: number; rot: number; scale: number }[] = []
  private palmTrunks!: THREE.InstancedMesh
  private palmFronds!: THREE.InstancedMesh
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
    const postGeo = new THREE.BoxGeometry(0.07, 1.05, 0.07)
    const railGeo = new THREE.BoxGeometry(0.08, 0.08, SEG_LEN)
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
    const humpBaseGeo = new THREE.BoxGeometry(13.7, 0.12, 0.72)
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
    const signalPoleMat = new THREE.MeshStandardMaterial({ color: '#39414a', metalness: 0.62, roughness: 0.4 })
    const signalHousingMat = new THREE.MeshStandardMaterial({ color: '#111820', roughness: 0.55 })
    const signalPoleGeo = new THREE.CylinderGeometry(0.075, 0.12, 5.3, 8)
    const signalHousingGeo = new THREE.BoxGeometry(0.5, 1.42, 0.48)
    const signalBulbGeo = new THREE.SphereGeometry(0.145, 10, 8)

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
        const pole = new THREE.Mesh(signalPoleGeo, signalPoleMat)
        pole.position.set(10.7, 2.65, -SEG_LEN * 0.28)
        signal.add(pole)
        const housing = new THREE.Mesh(signalHousingGeo, signalHousingMat)
        housing.position.set(10.7, 5.7, -SEG_LEN * 0.28)
        signal.add(housing)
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
        this.trafficSignals.push({ lamps: lampMats, phaseOffset: i * 1.7 })
      }

      const z = 30 - i * SEG_LEN
      group.position.set(curveOffset(z), slopeHeight(z), z)
      group.rotation.y = Math.atan2(curveDerivative(z), 1)
      group.rotation.x = -Math.atan2(slopeDerivative(z), 1)
      this.scene.add(group)
      this.road.push({ obj: group, z })
    }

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
    const poleGeo = combine([
      { geo: new THREE.CylinderGeometry(0.18, 0.25, 0.5, 8), pos: [0, 0.25, 0] },
      { geo: new THREE.CylinderGeometry(0.085, 0.135, 6.3, 8), pos: [0, 3.15, 0] },
      { geo: new THREE.BoxGeometry(2.4, 0.1, 0.1), pos: [1.15, 6.32, 0] },
      { geo: new THREE.BoxGeometry(1.0, 0.16, 0.38), pos: [2.25, 6.24, 0] },
      { geo: new THREE.BoxGeometry(0.75, 0.06, 0.12), pos: [0.45, 5.75, 0], rot: [0, 0, 0.75] },
    ])
    const poleMat = applyNoise(
      new THREE.MeshStandardMaterial({
        color: '#3a4a66',
        roughness: 0.5,
        metalness: 0.55,
        normalMap: surfaceNormalTexture('metal', 1, 4),
        normalScale: new THREE.Vector2(0.4, 0.4),
      }),
      1.6,
      0.1,
    )
    // Emissive lamp bulbs: HDR colour, so only they bloom.
    const bulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffd49a').multiplyScalar(2.6),
      fog: false,
    })
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTexture(),
      color: '#ff9848',
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })

    const count = 20
    this.lampPoles = new THREE.InstancedMesh(poleGeo, poleMat, count)
    this.lampBulbs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 0.07, 0.28), bulbMat, count)
    const poolGeo = new THREE.PlaneGeometry(1, 1)
    poolGeo.rotateX(-Math.PI / 2)
    this.lampPools = new THREE.InstancedMesh(poolGeo, poolMat, count)
    this.lampPools.renderOrder = 1
    // Fake volumetric light shafts under every lamp head (one instanced draw call).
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
    for (const mesh of [this.lampPoles, this.lampBulbs, this.lampPools, this.lampBeams]) {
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

    // Rain particles (optional, toggled via setRain).
    this.createRain()

    for (let j = 0; j < 10; j++) {
      const baseZ = 40 - j * 24
      this.lamps.push({ x: -8.55, z: baseZ - 6, side: -1, rotY: 0 })
      this.lamps.push({ x: 8.55, z: baseZ + 6, side: 1, rotY: Math.PI })
    }
  }

  private updateLamps(dz: number) {
    const pos = this.lampGlow.geometry.getAttribute('position') as THREE.BufferAttribute
    this.lamps.forEach((lamp, i) => {
      lamp.z += dz
      if (lamp.z > SCENERY_WRAP) lamp.z -= TOTAL
      this.dummy.position.set(lamp.x + curveOffset(lamp.z), slopeHeight(lamp.z) + 0.14, lamp.z)
      this.dummy.rotation.set(0, lamp.rotY, 0)
      this.dummy.scale.setScalar(1)
      this.dummy.updateMatrix()
      this.lampPoles.setMatrixAt(i, this.dummy.matrix)

      const headX = lamp.x + (lamp.side === 1 ? -2.25 : 2.25) + curveOffset(lamp.z)
      this.dummy.position.set(headX, 6.31 + slopeHeight(lamp.z), lamp.z)
      this.dummy.rotation.set(0, 0, 0)
      this.dummy.scale.setScalar(1)
      this.dummy.updateMatrix()
      this.lampBulbs.setMatrixAt(i, this.dummy.matrix)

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
    this.lampPoles.instanceMatrix.needsUpdate = true
    this.lampBulbs.instanceMatrix.needsUpdate = true
    this.lampPools.instanceMatrix.needsUpdate = true
    this.lampBeams.instanceMatrix.needsUpdate = true
  }

  /* ---------------- palm trees ---------------- */

  private buildPalms() {
    const trunkParts = []
    for (let i = 0; i < 5; i++) {
      trunkParts.push({
        geo: new THREE.CylinderGeometry(0.2 - i * 0.022, 0.25 - i * 0.024, 1.18, 7),
        pos: [0.03 * i * i, 0.55 + i * 1.04, 0] as [number, number, number],
      })
    }
    const trunkGeo = combine(trunkParts)
    trunkParts.forEach((p) => p.geo.dispose())

    const blade = new THREE.ConeGeometry(0.5, 3.6, 5, 1)
    blade.translate(0, 1.8, 0)
    const frondParts: Part[] = []
    for (let i = 0; i < 9; i++) {
      const angle = (i / 9) * Math.PI * 2 + 0.3
      const tilt = -1.88 - (i % 2) * 0.2
      frondParts.push({
        geo: blade,
        scale: [1, 1, 0.14] as [number, number, number],
        rot: [0, angle, tilt] as [number, number, number],
        pos: [0.38, 5.22, 0] as [number, number, number],
      })
    }
    frondParts.push(
      { geo: blade, scale: [0.9, 0.85, 0.14], rot: [0, 0.6, -0.5], pos: [0.38, 5.2, 0] },
      { geo: blade, scale: [0.9, 0.8, 0.14], rot: [0, 3.6, -0.85], pos: [0.38, 5.2, 0] },
    )
    const frondGeo = combine(frondParts)
    blade.dispose()

    const trunkMat = applyNoise(
      new THREE.MeshStandardMaterial({
        color: '#5c4636',
        roughness: 0.88,
        metalness: 0.02,
        normalMap: surfaceNormalTexture('concrete', 1, 3),
        normalScale: new THREE.Vector2(0.9, 0.9),
      }),
      1.5,
      0.14,
    )
    // Unlit frond shader with a cheap translucency term: leaves glow when the
    // sun sits behind them from the camera's point of view.
    const frondMat = new THREE.ShaderMaterial({
      uniforms: {
        uLightDir: { value: SUN_DIR },
        uFogColor: { value: new THREE.Color(FOG_COLOR) },
        uFogNear: { value: FOG_NEAR },
        uFogFar: { value: FOG_FAR },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          vUv = uv;
          vec3 n = normal;
          vec4 wp = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            n = mat3(instanceMatrix) * n;
            wp = instanceMatrix * wp;
          #endif
          vNormalW = normalize(mat3(modelMatrix) * n);
          wp = modelMatrix * wp;
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uLightDir;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          vec3 N = normalize(vNormalW);
          float shade = 0.35 + 0.65 * abs(dot(N, normalize(vec3(0.35, 0.6, 0.35))));
          vec3 ray = normalize(vWorldPos - cameraPosition);
          float back = pow(max(dot(ray, uLightDir), 0.0), 4.0);
          float rib = 0.8 + 0.2 * abs(sin(vUv.x * 18.85));
          vec3 base = mix(vec3(0.004, 0.018, 0.016), vec3(0.016, 0.062, 0.048), clamp(vUv.y * 1.1, 0.0, 1.0));
          vec3 trans = vec3(0.16, 0.13, 0.045) * back * (0.25 + 0.75 * vUv.y);
          vec3 col = (base * shade + trans) * rib;
          float fog = smoothstep(uFogNear, uFogFar, distance(cameraPosition, vWorldPos));
          gl_FragColor = vec4(mix(col, uFogColor, fog), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    })

    const count = 20
    this.palmTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count)
    this.palmFronds = new THREE.InstancedMesh(frondGeo, frondMat, count)
    for (const mesh of [this.palmTrunks, this.palmFronds]) {
      mesh.frustumCulled = false
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      this.scene.add(mesh)
    }

    const rnd = mulberry(4411)
    for (let j = 0; j < 20; j++) {
      const side = j % 2 === 0 ? -1 : 1
      this.palms.push({
        x: side < 0 ? -11.55 : 11.85,
        z: 28 - j * 24,
        rot: rnd() * Math.PI * 2,
        scale: 0.9 + rnd() * 0.22,
      })
    }
  }

  private updatePalms(dz: number) {
    this.palms.forEach((p, i) => {
      p.z += dz
      if (p.z > SCENERY_WRAP) p.z -= TOTAL
      this.dummy.position.set(p.x + curveOffset(p.z), 0.14 + slopeHeight(p.z), p.z)
      this.dummy.rotation.set(0, p.rot, 0)
      this.dummy.scale.setScalar(p.scale)
      this.dummy.updateMatrix()
      this.palmTrunks.setMatrixAt(i, this.dummy.matrix)
      this.palmFronds.setMatrixAt(i, this.dummy.matrix)
    })
    this.palmTrunks.instanceMatrix.needsUpdate = true
    this.palmFronds.instanceMatrix.needsUpdate = true
  }

  /* ---------------- buildings ---------------- */

  private buildBuildings() {
    const rnd = mulberry(20261)
    const heights = [24, 36, 19, 43, 28, 39, 23, 47, 21, 33, 41, 27, 31, 52, 26, 45, 38, 22, 49, 35]
    const roofMat = applyNoise(
      new THREE.MeshStandardMaterial({
        color: '#3a3442',
        roughness: 0.9,
        metalness: 0.05,
        normalMap: surfaceNormalTexture('concrete', 1, 6),
        normalScale: new THREE.Vector2(0.6, 0.6),
      }),
      0.6,
      0.12,
    )
    // Contact AO strip: darkens the ground where every building meets it.
    const aoStripMat = new THREE.MeshBasicMaterial({
      map: contactAOTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
      fog: true,
    })
    const balconyMetalMat = new THREE.MeshStandardMaterial({
      color: '#53657a',
      roughness: 0.42,
      metalness: 0.72,
    })
    const balconyGlassMat = new THREE.MeshPhysicalMaterial({
      color: '#9ccbd4',
      roughness: 0.22,
      metalness: 0.28,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    })
    const balconyUnit = new THREE.BoxGeometry(1, 1, 1)
    const rooftopTankMat = new THREE.MeshStandardMaterial({
      color: '#596777',
      roughness: 0.56,
      metalness: 0.48,
    })
    const facadeMats = new Map<number, THREE.ShaderMaterial>()
    const facadeMat = (v: number) => {
      let mat = facadeMats.get(v)
      if (!mat) {
        mat = facadePomMaterial(facadeTexture(v))
        facadeMats.set(v, mat)
      }
      return mat
    }
    const neonColors = ['#4fe8c6', '#ffb347', '#ff6e55', '#6fd6ff', '#ff8fbf']
    const neonMats = neonColors.map((c) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.8) }))
    const signs: { text: string; accent: string }[] = [
      { text: 'فندق الأطلس', accent: '#4fe8c6' },
      { text: 'مقهى الليل', accent: '#ffb347' },
      { text: 'سينما النور', accent: '#ff6e55' },
      { text: 'مطعم البحر', accent: '#6fd6ff' },
      { text: 'لايت مارت', accent: '#ff8fbf' },
      { text: 'حلويات الأمل', accent: '#ffb347' },
    ]
    const signSlots = [1, 3, 5, 7, 9, 11]

    for (let i = 0; i < 20; i++) {
      const group = new THREE.Group()
      const h = heights[i % heights.length]
      const w = 13 + rnd() * 7
      const d = 22 + rnd() * 8
      const frontX = 15.6 + rnd() * 2.2
      const cx = frontX + w / 2
      const variant = i % 5
      const fm = facadeMat(variant)
      const mats = [fm, roofMat]
      const box = new THREE.Mesh(roofedBox(w, h, d), mats)
      box.position.set(cx, h / 2, 0)
      box.castShadow = true
      box.receiveShadow = true
      group.add(box)

      const tierH = 2.2 + rnd() * 1.8
      const tierW = w * 0.55
      const tierD = d * 0.55
      const tier = new THREE.Mesh(roofedBox(tierW, tierH, tierD), mats)
      tier.position.set(frontX + w * 0.28 + tierW / 2, h + tierH / 2, -d * 0.12)
      group.add(tier)

      // Recessed glass balconies and concrete slabs add real depth to the facade.
      const balconyParts: Part[] = []
      const glassParts: Part[] = []
      for (let level = 5.1; level < h - 2.5; level += 5.5) {
        balconyParts.push(
          { geo: balconyUnit, pos: [frontX - 0.42, level, 0], scale: [0.86, 0.16, d * 0.82] },
          { geo: balconyUnit, pos: [frontX - 0.88, level + 0.75, 0], scale: [0.09, 0.07, d * 0.82] },
        )
        glassParts.push({
          geo: balconyUnit,
          pos: [frontX - 0.88, level + 0.37, 0],
          scale: [0.035, 0.62, d * 0.76],
        })
        for (const zPost of [-d * 0.36, -d * 0.18, 0, d * 0.18, d * 0.36]) {
          balconyParts.push({
            geo: balconyUnit,
            pos: [frontX - 0.88, level + 0.37, zPost],
            scale: [0.09, 0.74, 0.09],
          })
        }
      }
      if (balconyParts.length) {
        const balconyFrame = new THREE.Mesh(combine(balconyParts), balconyMetalMat)
        balconyFrame.castShadow = true
        group.add(balconyFrame)
        const balconyGlass = new THREE.Mesh(combine(glassParts), balconyGlassMat)
        balconyGlass.renderOrder = 1
        group.add(balconyGlass)
      }

      // Rooftop water tank and antenna break up the flat roof silhouette.
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.72, 1.35, 12), rooftopTankMat)
      tank.position.set(frontX + w * 0.72, h + tierH + 0.7, -d * 0.12)
      group.add(tank)
      const antenna = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.045, 2.1, 6),
        balconyMetalMat,
      )
      antenna.position.set(frontX + w * 0.72, h + tierH + 2.35, -d * 0.12)
      group.add(antenna)

      // Vertical neon accent on the facade.
      const neonMat = neonMats[i % neonMats.length]
      const stripH = h * 0.5
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.14, stripH, 0.2), neonMat)
      strip.position.set(frontX - 0.08, 7 + stripH / 2, (i % 4 < 2 ? -1 : 1) * d * 0.34)
      group.add(strip)

      const slot = signSlots.indexOf(i)
      if (slot >= 0) {
        const sign = signs[slot]
        const signMat = new THREE.MeshBasicMaterial({ map: signTexture(sign.text, sign.accent) })
        signMat.color.setRGB(1.45, 1.45, 1.45)
        const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.0), signMat)
        signMesh.rotation.y = -Math.PI / 2
        signMesh.position.set(frontX - 0.1, 8.2 + rnd() * 3.5, 0)
        group.add(signMesh)
      }

      // Crease AO on the ground at the foot of the building.
      const aoStrip = new THREE.Mesh(new THREE.PlaneGeometry(1.5, d + 1.5), aoStripMat)
      aoStrip.rotation.x = -Math.PI / 2
      aoStrip.rotation.z = Math.PI
      aoStrip.position.set(frontX - 0.75, 0.006, 0)
      aoStrip.renderOrder = 1
      group.add(aoStrip)

      const z = 40 - i * (TOTAL / 20)
      const citySide = i % 2 === 0 ? 1 : -1
      group.scale.x = citySide
      group.position.set(curveOffset(z), 0.14 + slopeHeight(z), z)
      group.rotation.y = Math.atan2(curveDerivative(z), 1)
      group.rotation.x = -Math.atan2(slopeDerivative(z), 1)
      this.scene.add(group)
      this.blocks.push({ obj: group, z })
    }
    balconyUnit.dispose()
  }

  private buildSkyline() {
    const rnd = mulberry(77031)
    const heights = [44, 30, 62, 38, 52, 34, 72, 40, 56, 32, 48, 36, 64, 58, 42, 66]
    const roofMat = new THREE.MeshBasicMaterial({ color: '#0a1228' })
    const matCache = new Map<number, THREE.MeshBasicMaterial>()
    const basic = (v: number) => {
      let mat = matCache.get(v)
      if (!mat) {
        mat = new THREE.MeshBasicMaterial({ map: facadeTexture(v) })
        mat.color.setRGB(0.72, 0.74, 0.82)
        matCache.set(v, mat)
      }
      return mat
    }
    const crowns = ['#4fe8c6', '#ffb347', '#ff6e55']
    for (let i = 0; i < 24; i++) {
      const group = new THREE.Group()
      const h = heights[i % heights.length]
      const w = 10 + rnd() * 6
      const d = 13 + rnd() * 8
      const fm = basic((i + 2) % 5)
      const body = new THREE.Mesh(roofedBox(w, h, d), [fm, roofMat])
      body.position.y = h / 2
      group.add(body)
      if (i % 3 === 0) {
        const crown = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.7, 0.5, 0.5),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(crowns[i % crowns.length]).multiplyScalar(1.7) }),
        )
        crown.position.set(0, h - 2.5, d / 2 + 0.1)
        group.add(crown)
      }
      const z = 20 - i * (TOTAL / 24)
      // Skyline buildings must frame the road, never spawn on its driving lanes.
      // Alternate both sides and keep a clear buffer beyond the sidewalks.
      const side = i % 2 === 0 ? -1 : 1
      const xOffset = side * (30 + (i % 4) * 3.2)
      group.position.set(curveOffset(z) + xOffset, -0.5 + slopeHeight(z), z)
      group.rotation.y = Math.atan2(curveDerivative(z), 1)
      group.rotation.x = -Math.atan2(slopeDerivative(z), 1)
      this.scene.add(group)
      this.skyline.push({ obj: group, z: group.position.z, xOffset })
    }
  }

  /* ---------------- pedestrians & parked street vehicles ---------------- */

  private makePedestrian(index: number, x: number, z: number): Pedestrian {
    const root = new THREE.Group()
    const shirtColors = ['#315a78', '#8b5a3c', '#526b54', '#6b557c', '#a45c42', '#3d6670']
    const shirt = new THREE.MeshStandardMaterial({ color: shirtColors[index % shirtColors.length], roughness: 0.86 })
    const trousers = new THREE.MeshStandardMaterial({ color: index % 2 ? '#293344' : '#45413d', roughness: 0.9 })
    const skin = new THREE.MeshStandardMaterial({ color: '#bd8a65', roughness: 0.92 })
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.23, 0.62, 8), shirt)
    torso.position.y = 1.05
    root.add(torso)
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 8), skin)
    head.position.y = 1.48
    root.add(head)
    const limbs: THREE.Group[] = []
    const limb = (radius: number, length: number, mat: THREE.Material, px: number, py: number) => {
      const pivot = new THREE.Group()
      pivot.position.set(px, py, 0)
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.8, radius, length, 6), mat)
      mesh.position.y = -length * 0.48
      pivot.add(mesh)
      root.add(pivot)
      limbs.push(pivot)
    }
    limb(0.095, 0.66, trousers, -0.095, 0.73)
    limb(0.095, 0.66, trousers, 0.095, 0.73)
    limb(0.065, 0.55, shirt, -0.23, 1.23)
    limb(0.065, 0.55, shirt, 0.23, 1.23)
    const yawOffset = x > 0 ? -Math.PI / 2 : Math.PI / 2
    root.position.set(x + curveOffset(z), slopeHeight(z), z)
    root.rotation.y = Math.atan2(curveDerivative(z), 1) + yawOffset
    this.scene.add(root)
    return { root, x, z, phase: index * 1.7, mixer: null, limbs, yawOffset, groundOffset: 0 }
  }

  private buildPedestrians() {
    const placements = [
      { x: -10.7, z: -34 }, { x: 10.7, z: -86 },
      { x: -10.8, z: -158 }, { x: 10.8, z: -226 },
      { x: -10.7, z: -318 }, { x: 10.7, z: -406 },
    ]
    placements.forEach((p, i) => this.pedestrians.push(this.makePedestrian(i, p.x, p.z)))

    // CC0 animated walkers from Tevy. If a network request is blocked or the
    // device is offline, the lightweight animated procedural pedestrians remain.
    const loader = new GLTFLoader()
    const remote = [
      { index: 0, url: 'https://tevy.dev/models/casual-walker/v1/lod2.glb' },
      { index: 1, url: 'https://tevy.dev/models/hiker/v1/lod2.glb' },
    ]
    for (const item of remote) {
      void loader.loadAsync(item.url).then((gltf) => {
        const current = this.pedestrians[item.index]
        if (!current) return
        this.scene.remove(current.root)
        const root = gltf.scene
        root.updateMatrixWorld(true)
        const bounds = new THREE.Box3().setFromObject(root)
        const size = bounds.getSize(new THREE.Vector3())
        const modelScale = 1.72 / Math.max(0.1, size.y)
        const groundOffset = -bounds.min.y * modelScale
        root.scale.setScalar(modelScale)
        const walkOffset = current.yawOffset
        root.position.set(
          current.x + curveOffset(current.z),
          slopeHeight(current.z) + groundOffset,
          current.z,
        )
        root.rotation.y = Math.atan2(curveDerivative(current.z), 1) + walkOffset
        const mixer = new THREE.AnimationMixer(root)
        const walk = gltf.animations.find((clip) => /walk/i.test(clip.name)) ?? gltf.animations[0]
        if (walk) mixer.clipAction(walk).play()
        this.scene.add(root)
        this.pedestrians[item.index] = { ...current, root, mixer, limbs: [], groundOffset }
      }).catch(() => {
        // Keep the procedural walker; remote CC0 asset is an optional enhancement.
      })
    }
  }

  private makeParkedCar(x: number, z: number, index: number): StreetVehicle {
    const root = new THREE.Group()
    const paintColors = ['#b7c6ce', '#d9d2c2', '#637889', '#8e4d3d']
    const paint = new THREE.MeshStandardMaterial({ color: paintColors[index % paintColors.length], metalness: 0.45, roughness: 0.38 })
    const glass = new THREE.MeshStandardMaterial({ color: '#1a2b3a', metalness: 0.28, roughness: 0.24 })
    const rubber = new THREE.MeshStandardMaterial({ color: '#171a1f', roughness: 0.92 })
    const body = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.72, 1.7), paint)
    body.position.y = 0.66
    root.add(body)
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.72, 1.45), glass)
    cabin.position.set(-0.18, 1.28, 0)
    root.add(cabin)
    for (const wx of [-1.2, 1.2]) {
      for (const wz of [-0.88, 0.88]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.18, 12), rubber)
        wheel.rotation.x = Math.PI / 2
        wheel.position.set(wx, 0.37, wz)
        root.add(wheel)
      }
    }
    const yawOffset = x > 0 ? -Math.PI / 2 : Math.PI / 2
    root.position.set(x + curveOffset(z), slopeHeight(z), z)
    root.rotation.y = Math.atan2(curveDerivative(z), 1) + yawOffset
    this.scene.add(root)
    return { root, x, z, scale: 1, yawOffset }
  }

  private buildStreetVehicles() {
    const slots = [
      { x: 10.9, z: -150 }, { x: -10.9, z: -90 }, { x: 10.9, z: -270 },
    ]
    slots.forEach((p, i) => this.streetVehicles.push(this.makeParkedCar(p.x, p.z, i)))

    // Replace every temporary parked-car placeholder with a bundled local GLB.
    // Local files work offline and do not depend on third-party CORS or uptime.
    const localModels: { index: number; id: VehicleId }[] = [
      { index: 0, id: 'dacia_logan_inspired_sedan' },
      { index: 1, id: 'classic_1970_sedan' },
      { index: 2, id: 'modern_sports_coupe' },
    ]
    for (const item of localModels) {
      const definition = getVehicleDefinition(item.id)
      if (!definition) continue
      void buildTrafficCarFromDefinition(definition).then((root) => {
        const current = this.streetVehicles[item.index]
        if (!current) return
        this.scene.remove(current.root)
        const yawOffset = current.x > 0 ? -Math.PI / 2 : Math.PI / 2
        root.position.set(
          current.x + curveOffset(current.z),
          slopeHeight(current.z),
          current.z,
        )
        root.rotation.y = Math.atan2(curveDerivative(current.z), 1) + yawOffset
        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (mesh.isMesh) {
            mesh.castShadow = true
            mesh.receiveShadow = true
          }
        })
        this.scene.add(root)
        this.streetVehicles[item.index] = { ...current, root, scale: 1, yawOffset }
      }).catch((error) => {
        console.error(`Could not load parked vehicle ${item.id}`, error)
      })
    }
  }

  private updatePedestrians(dt: number, dz: number) {
    for (const person of this.pedestrians) {
      person.z += dz
      if (person.z > 34) person.z -= TOTAL
      person.phase += dt * 7
      if (person.mixer) {
        person.mixer.update(dt)
      } else if (person.limbs.length >= 4) {
        const stride = Math.sin(person.phase) * 0.48
        person.limbs[0].rotation.x = stride
        person.limbs[1].rotation.x = -stride
        person.limbs[2].rotation.x = -stride * 0.72
        person.limbs[3].rotation.x = stride * 0.72
      }
      person.root.position.set(
        person.x + curveOffset(person.z),
        slopeHeight(person.z) + person.groundOffset,
        person.z,
      )
      person.root.rotation.y = Math.atan2(curveDerivative(person.z), 1) + person.yawOffset
    }
  }

  private updateStreetVehicles(dz: number) {
    for (const vehicle of this.streetVehicles) {
      vehicle.z += dz
      if (vehicle.z > 38) vehicle.z -= TOTAL
      vehicle.root.position.set(vehicle.x + curveOffset(vehicle.z), slopeHeight(vehicle.z), vehicle.z)
      vehicle.root.rotation.y = Math.atan2(curveDerivative(vehicle.z), 1) + vehicle.yawOffset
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
      b.obj.position.set(curveOffset(b.z), slopeHeight(b.z), b.z)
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
