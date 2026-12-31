import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'

import { GameAudio } from './audio'
import { SpeedBlurShader, duskEnvTexture, setSurfaceAnisotropy } from './fx'
import { glowTexture, setTextureAnisotropy, smokeTexture } from './textures'
import type { Control, EngineCallbacks, GameEventKind, Phase, RunResult, Stats, Tone } from './types'
import {
  RACE,
  dailyChallenge,
  getChallenge,
  type ChallengeDef,
  type ControlScheme,
  type GraphicsPreset,
  type GameMode,
} from './modes'
import { buildPlayerCar, combine, getTrafficVariants, type PlayerCar, type TrafficVariant } from './vehicles'
import {
  VEHICLE_CATALOGUE,
  buildPlayerCarFromDefinition,
  buildTrafficCarFromDefinition,
  getVehicleDefinition,
  type VehicleId,
} from './vehicleCatalogue'
import { SUN_DIR, TOTAL, World, curveOffset, curveDerivative, slopeHeight, slopeDerivative } from './world'

const LANES = [-5.1, -1.7, 1.7, 5.1]
const LANE_SPEEDS = [16.5, 14.5, 17.5, 15.5]
const MAX_X = 5.95
const PLAYER_HALF_W = 0.82
const START_COLLISION_GRACE = 2.2
const PLAYER_HALF_L = 2.02
const START_TIME = 42
const CHECKPOINT_BONUS = 10
const COLLISION_PENALTY = 4
const CRUISE = 46
const BOOST_MAX = 63
const MENU_SPEED = 21
const TRAFFIC_POOL = 18
const COIN_POOL = 44
const SPARK_POOL = 40
const SMOKE_POOL = 20
const CULL_Z = -330
const COMBO_WINDOW = 6
const NEAR_MISS_DX = 3.58
const SPAWN_Z = -356
const DESPAWN_Z = 36
const GUIDE_POOL = 15

// Adaptive resolution steps: 8K-class presets scale down smoothly if the GPU
// cannot hold the frame rate.
const QUALITY_SCALES = [1, 0.88, 0.76, 0.64, 0.52, 0.42]
const MAX_QUALITY_LEVEL = QUALITY_SCALES.length - 1
const MAX_POST_PIXELS = 9e6

interface PresetConfig {
  maxDpr: number
  maxWidth: number
  maxHeight: number
  maxPixels: number
  shadowMap: number | null
  anisotropy: number
  post: boolean
}

const PRESET_CONFIG: Record<GraphicsPreset, { desktop: PresetConfig; mobile: PresetConfig }> = {
  performance: {
    desktop: { maxDpr: 1.0, maxWidth: 1600, maxHeight: 900, maxPixels: 1.05e6, shadowMap: null, anisotropy: 1, post: false },
    mobile: { maxDpr: 1.0, maxWidth: 1280, maxHeight: 720, maxPixels: 0.42e6, shadowMap: null, anisotropy: 1, post: false },
  },
  balanced: {
    desktop: { maxDpr: 1.5, maxWidth: 2560, maxHeight: 1440, maxPixels: 2.1e6, shadowMap: 1024, anisotropy: 4, post: true },
    mobile: { maxDpr: 1.25, maxWidth: 1920, maxHeight: 1080, maxPixels: 0.9e6, shadowMap: 512, anisotropy: 4, post: false },
  },
  high: {
    desktop: { maxDpr: 2.0, maxWidth: 3840, maxHeight: 2160, maxPixels: 8.3e6, shadowMap: 2048, anisotropy: 8, post: true },
    mobile: { maxDpr: 1.75, maxWidth: 2560, maxHeight: 1440, maxPixels: 2.0e6, shadowMap: 1024, anisotropy: 8, post: false },
  },
  // 8K: up to 7680x4320 on desktop (3840x2160 on phones) with the best
  // shadows, filtering and effects the device can handle.
  ultra: {
    desktop: { maxDpr: 8.0, maxWidth: 7680, maxHeight: 4320, maxPixels: 7680 * 4320, shadowMap: 4096, anisotropy: 16, post: true },
    mobile: { maxDpr: 4.0, maxWidth: 3840, maxHeight: 2160, maxPixels: 4.15e6, shadowMap: 2048, anisotropy: 16, post: false },
  },
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const rand = (min: number, max: number) => min + Math.random() * (max - min)

interface TrafficCar {
  group: THREE.Group
  variant: TrafficVariant
  active: boolean
  lane: number
  x: number
  z: number
  speed: number
  halfW: number
  halfL: number
  passed: boolean
  collided: boolean
}

interface Coin {
  active: boolean
  x: number
  z: number
  phase: number
}

interface Spark {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  max: number
}

interface SmokePuff {
  sprite: THREE.Sprite
  mat: THREE.SpriteMaterial
  active: boolean
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  rot: number
  spin: number
  life: number
  max: number
  size0: number
  size1: number
  alpha: number
}

export class GameEngine {
  private container: HTMLElement
  private callbacks: EngineCallbacks
  private renderer!: THREE.WebGLRenderer
  private scene!: THREE.Scene
  private camera!: THREE.PerspectiveCamera
  private world!: World
  private readonly audio = new GameAudio()
  private readonly lowPower: boolean
  private readonly reducedMotion: boolean

  private car!: PlayerCar
  private remoteCars = new Map<string, { car: PlayerCar; targetX: number; targetZ: number; targetVx: number; nitro: number; boosting: boolean; boostAmount: number; name: string; color: string }>()
  private selectedVehicleId: string = 'kenney_sedan'
  private loadedVehicleId: string = 'procedural_default'
  private vehicleRequest = 0

  // Game mode, challenge and control scheme.
  private mode: GameMode = 'free'
  private challenge: ChallengeDef | null = null
  private controlScheme: ControlScheme = 'manual'
  private analogSteer: number | null = null
  private countdown = 0
  private raceTime = 0
  private rivalDistance = 0
  private rival: PlayerCar | null = null
  private challengeDone = false
  private challengeProgress = 0
  private shadowTimer = 1
  private traffic: TrafficCar[] = []
  private variants: TrafficVariant[] = []
  private coins: Coin[] = []
  private coinMesh!: THREE.InstancedMesh
  private coinGlow!: THREE.Points
  private sparks: Spark[] = []
  private sparkGeo!: THREE.BufferGeometry
  private obstacleMesh!: THREE.InstancedMesh
  private obstacleStripeMesh!: THREE.InstancedMesh
  private obstacles: Array<{ x: number; z: number; active: boolean }> = []
  private dummy = new THREE.Object3D()

  private raf = 0
  private lastFrame = 0
  private elapsed = 0
  private statsAcc = 0
  private perfTime = 0
  private perfFrames = 0
  private qualityLevel = 0
  private basePr = 1
  private currentPr = 1
  private hardwareMaxDim = 4096
  private hardwareMaxPr = 8
  private preset: GraphicsPreset = 'high'
  private presetApplied = false
  private shadowEvery = 0.033
  private cameraHeightOffset = 0.35
  private smokeAcc = 0
  private smoke: SmokePuff[] = []
  private guideMesh!: THREE.InstancedMesh
  private guideArrows: Array<{ active: boolean; x: number; z: number; phase: number }> = []
  private guideEnabled = true
  private width = 1
  private height = 1
  private disposed = false
  // Post-processing: speed blur -> selective bloom -> ACES filmic output.
  private composer: EffectComposer | null = null
  private bloomPass: UnrealBloomPass | null = null
  private speedBlurPass: ShaderPass | null = null
  private rivalToken = 0
  private rivalModelReady = false

  phase: Phase = 'menu'
  private controls: Record<Control, boolean> = { left: false, right: false, brake: false, boost: false, gas: false }

  // Run state (public so tooling can inspect a run; treat as read-only).
  speed = 0
  private playerX = 0
  private vx = 0
  private steerVis = 0
  private chassisPitch = 0
  private wheelSpin = 0
  private nitro = 40
  private boosting = false
  private boostAmount = 0
  private boostEmpty = false
  private timeLeft = START_TIME
  private distance = 0
  private checkpoint = 0
  private nextCheckpointAt = 600
  private bonusScore = 0
  private coinsCollected = 0
  private combo = 0
  private comboTimer = 0
  private nearMisses = 0
  private topSpeed = 0
  private invuln = 0
  private collisionShake = 0
  private coinChain = 0
  private coinChainTimer = 0
  private lastNearMissEventAt = -10
  private lastTickSecond = -1
  private eventId = 0

  // Drift: accumulated sideways momentum when steering at speed with boost.
  private driftForce = 0
  private headingAngle = 0
  private trafficModelsReady = false

  // Checkpoint gate.
  private gateActive = false
  private gatePassed = false
  private gateZ = 0

  // Wave spawning.
  private distanceSinceWave = 0
  private nextWaveGap = 76

  // Camera.
  private camPos = new THREE.Vector3(-2.8, 3.9, 9.4)
  private camLook = new THREE.Vector3(1.0, 1.35, -2.8)
  private curFov = 46

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container
    this.callbacks = callbacks
    this.lowPower = window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 620
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.initRenderer()
    this.initScene()
    this.initPools()
    this.setGraphicsPreset('high')
    void this.upgradeTrafficModels()
    this.enterMenu()
    void this.setVehicle('kenney_sedan').catch((error) => {
      console.warn('[Corniche] Bundled player vehicle could not be loaded.', error)
    })
    window.addEventListener('resize', this.onResize)
    this.lastFrame = performance.now()
    this.raf = requestAnimationFrame(this.frame)
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__corniche = this
    this.callbacks.onReady()
  }

  /* ------------------------------------------------------------------ */
  /* setup                                                              */
  /* ------------------------------------------------------------------ */

  private initRenderer() {
    this.width = Math.max(1, this.container.clientWidth || window.innerWidth)
    this.height = Math.max(1, this.container.clientHeight || window.innerHeight)
    // Phones skip MSAA on the default framebuffer; the resolution presets and
    // the post chain handle sharpness and anti-aliasing where it is affordable.
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.lowPower,
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    })
    this.renderer.setSize(this.width, this.height)
    // ACES filmic tone mapping keeps highlight detail in the sky; the final
    // OutputPass applies it after bloom in the post chain.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    // Soft shadows from the low sun; the quality preset picks the map size.
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    // Hardware ceiling for the render buffer (8K needs a large viewport limit).
    const gl = this.renderer.getContext()
    const maxTex = this.renderer.capabilities.maxTextureSize || 4096
    const maxRb = (gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number) || maxTex
    const vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | null
    const maxVp = vp ? Math.min(vp[0], vp[1]) : maxTex
    this.hardwareMaxDim = Math.max(1024, Math.min(maxTex, maxRb, maxVp))
    this.hardwareMaxPr = Math.max(1, this.hardwareMaxDim / Math.max(this.width, this.height))
    const canvas = this.renderer.domElement
    canvas.className = 'game-canvas__el'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.addEventListener('webglcontextlost', this.onContextLost, false)
    this.container.appendChild(canvas)
  }

  private initScene() {
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(this.curFov, this.width / this.height, 0.1, 1000)
    this.camera.position.copy(this.camPos)
    this.camera.lookAt(this.camLook)

    // Dusk environment (baked once into a prefiltered map): the warm sun and
    // sky reflect in the clear-coat car paint and glass at no per-frame cost.
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromEquirectangular(duskEnvTexture(SUN_DIR)).texture
    this.scene.environmentIntensity = 1.0
    pmrem.dispose()

    // Curved circular-arc road, wet PBR asphalt with env reflections.
    this.world = new World(this.scene)
    this.car = buildPlayerCar()
    this.car.root.visible = false
    // Enable shadow casting for the player car.
    this.car.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true
        obj.receiveShadow = true
      }
    })
    this.scene.add(this.car.root)

    // Rival car for race mode (hidden in other modes); swapped to a high-poly
    // GLB coupe as soon as the model is ready.
    this.rival = buildPlayerCar('#4fe8c6')
    this.rival.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true
        obj.receiveShadow = true
      }
    })
    this.rival.root.visible = false
    this.scene.add(this.rival.root)
    void this.upgradeRival()
  }

  /** Swap the boxy rival placeholder for a high-poly GLB model. */
  private async upgradeRival() {
    const token = ++this.rivalToken
    let car: PlayerCar
    try {
      const definition = getVehicleDefinition('kenney_hatchback_sports')
      if (!definition) return
      car = await buildPlayerCarFromDefinition(definition)
    } catch {
      return
    }
    if (this.disposed || token !== this.rivalToken) return
    car.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true
        obj.receiveShadow = true
      }
    })
    const visible = this.mode === 'race' && this.phase !== 'menu'
    const old = this.rival
    if (old) this.scene.remove(old.root)
    this.rival = car
    this.rivalModelReady = true
    const rz = this.distance - this.rivalDistance
    this.rival.root.position.set(1.7 + curveOffset(rz), slopeHeight(rz), rz)
    this.rival.root.rotation.y = Math.atan2(curveDerivative(rz), 1)
    this.rival.root.rotation.x = -Math.atan2(slopeDerivative(rz), 1)
    this.rival.root.visible = visible
    this.scene.add(this.rival.root)
  }

  /** Post chain: speed blur, selective bloom on HDR lights, ACES output. */
  private createComposer() {
    if (this.composer) return
    const pr = this.renderer.getPixelRatio()
    const rtW = Math.max(1, Math.round(this.width * pr))
    const rtH = Math.max(1, Math.round(this.height * pr))
    // MSAA on a half-float target is expensive; only use it on smaller buffers.
    const rt = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: THREE.HalfFloatType,
      samples: rtW * rtH <= 3e6 ? 4 : 0,
    })
    const composer = new EffectComposer(this.renderer, rt)
    // The composer keeps a pixel ratio of 1 and receives integer pixel sizes.
    // Fractional render-target sizes give a black frame on some mobile GPUs.
    composer.setPixelRatio(1)
    composer.addPass(new RenderPass(this.scene, this.camera))
    this.speedBlurPass = new ShaderPass(SpeedBlurShader)
    composer.addPass(this.speedBlurPass)
    // Threshold 1.0: only HDR emissive pixels (lamps, neon, fire, sun, nitro)
    // glow; lit surfaces stay below the threshold.
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(rtW, rtH), 0.4, 0.6, 1.0)
    composer.addPass(this.bloomPass)
    composer.addPass(new OutputPass())
    composer.setSize(rtW, rtH)
    this.composer = composer
  }

  private disposeComposer() {
    if (!this.composer) return
    this.composer.dispose()
    this.composer = null
    this.speedBlurPass = null
    this.bloomPass = null
  }

  /** Resize the post-processing chain with integer render-target pixels. */
  private syncComposerSize() {
    if (!this.composer) return
    const pr = this.renderer.getPixelRatio()
    const w = Math.max(1, Math.round(this.width * pr))
    const h = Math.max(1, Math.round(this.height * pr))
    this.composer.setPixelRatio(1)
    this.composer.setSize(w, h)
  }

  /** Replace the temporary traffic meshes with all bundled 3D vehicle models. */
  private async upgradeTrafficModels() {
    const definitions = VEHICLE_CATALOGUE.filter((v) => v.id.startsWith('kenney_') && v.id !== 'kenney_sports_hatchback' && v.source === 'glb-yup' && v.modelPath)
    const built = await Promise.all(definitions.map(async (definition) => {
      try {
        return await buildTrafficCarFromDefinition(definition)
      } catch {
        return null
      }
    }))
    const prototypes = built.filter((group): group is THREE.Group => group !== null)
    if (this.disposed || prototypes.length === 0) {
      console.warn('[Corniche] Real traffic models could not be loaded; traffic spawning is disabled instead of showing placeholder cars.')
      return
    }

    for (let i = 0; i < this.traffic.length; i++) {
      const trafficCar = this.traffic[i]
      const previous = trafficCar.group
      const model = prototypes[i % prototypes.length].clone(true)
      model.position.copy(previous.position)
      model.rotation.copy(previous.rotation)
      model.scale.copy(previous.scale)
      model.visible = previous.visible
      model.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (mesh.isMesh) {
          mesh.castShadow = true
          mesh.receiveShadow = true
        }
      })
      this.scene.remove(previous)
      this.scene.add(model)
      trafficCar.group = model
    }
    this.trafficModelsReady = true
    if (this.mode === 'free' && (this.phase === 'menu' || this.phase === 'playing')) {
      this.clearTraffic()
      this.spawnMenuTraffic()
    }
  }

  private initPools() {
    this.variants = getTrafficVariants()
    for (let i = 0; i < TRAFFIC_POOL; i++) {
      const variant = this.variants[i % this.variants.length]
      const group = variant.make()
      group.visible = false
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true
          obj.receiveShadow = true
        }
      })
      this.scene.add(group)
      this.traffic.push({
        group,
        variant,
        active: false,
        lane: 0,
        x: 0,
        z: 0,
        speed: 0,
        halfW: variant.halfW,
        halfL: variant.halfL,
        passed: false,
        collided: false,
      })
    }

    // Coins: one instanced mesh + one additive point cloud for the glow.
    const coinGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.1, 18)
    coinGeo.rotateX(Math.PI / 2)
    const coinMat = new THREE.MeshStandardMaterial({
      color: '#ffc552',
      emissive: '#ff9b2e',
      emissiveIntensity: 1.55,
      metalness: 0.75,
      roughness: 0.25,
    })
    this.coinMesh = new THREE.InstancedMesh(coinGeo, coinMat, COIN_POOL)
    this.coinMesh.frustumCulled = false
    this.coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(this.coinMesh)

    const glowGeo = new THREE.BufferGeometry()
    glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(COIN_POOL * 3), 3))
    this.coinGlow = new THREE.Points(
      glowGeo,
      new THREE.PointsMaterial({
        map: glowTexture(),
        color: '#ffc25a',
        size: 2.9,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    )
    this.coinGlow.frustumCulled = false
    this.scene.add(this.coinGlow)
    for (let i = 0; i < COIN_POOL; i++) this.coins.push({ active: false, x: 0, z: 0, phase: i * 1.31 })

    // Collision sparks.
    const sgeo = new THREE.BufferGeometry()
    sgeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SPARK_POOL * 3), 3))
    // Keep a direct reference: updateCoinVisuals writes spark positions every frame.
    this.sparkGeo = sgeo
    // Reflective orange road cones replace the old featureless grey cubes.
    const obsGeo = new THREE.ConeGeometry(0.34, 0.95, 12, 2)
    const obsMat = new THREE.MeshStandardMaterial({
      color: '#f27628',
      roughness: 0.68,
      metalness: 0.06,
      emissive: '#8a2d08',
      emissiveIntensity: 0.16,
    })
    const stripeGeo = new THREE.CylinderGeometry(0.15, 0.19, 0.11, 12)
    const stripeMat = new THREE.MeshStandardMaterial({
      color: '#fff0d2',
      roughness: 0.38,
      metalness: 0.08,
      emissive: '#8e8064',
      emissiveIntensity: 0.08,
    })
    this.obstacleMesh = new THREE.InstancedMesh(obsGeo, obsMat, 15)
    this.obstacleStripeMesh = new THREE.InstancedMesh(stripeGeo, stripeMat, 15)
    for (const mesh of [this.obstacleMesh, this.obstacleStripeMesh]) {
      mesh.frustumCulled = false
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      this.scene.add(mesh)
    }
    for (let i = 0; i < 15; i++) this.obstacles.push({ x: 0, z: 0, active: false })

    const sparkPoints = new THREE.Points(
      sgeo,
      new THREE.PointsMaterial({
        map: glowTexture(),
        color: '#ffb055',
        size: 1.5,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    )
    sparkPoints.frustumCulled = false
    sparkPoints.name = 'sparks'
    this.scene.add(sparkPoints)
    for (let i = 0; i < SPARK_POOL; i++) this.sparks.push({ x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1 })

    // Tyre / crash smoke: a small pool of soft camera-facing puffs.
    const smokeMap = smokeTexture()
    for (let i = 0; i < SMOKE_POOL; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeMap,
        color: '#d5dbe8',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
      const sprite = new THREE.Sprite(mat)
      sprite.visible = false
      sprite.renderOrder = 3
      this.scene.add(sprite)
      this.smoke.push({ sprite, mat, active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rot: 0, spin: 0, life: 0, max: 1, size0: 1, size1: 2, alpha: 0 })
    }

    // Safe-lane guide arrows: glowing chevrons that lead through each wave.
    const guideBar = new THREE.BoxGeometry(0.15, 0.02, 0.9)
    const guideGeo = combine([
      { geo: guideBar, pos: [-0.22, 0.02, 0], rot: [0, -0.55, 0] },
      { geo: guideBar, pos: [0.22, 0.02, 0], rot: [0, 0.55, 0] },
    ])
    guideBar.dispose()
    const guideMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#67ffe0').multiplyScalar(1.9),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    })
    this.guideMesh = new THREE.InstancedMesh(guideGeo, guideMat, GUIDE_POOL)
    this.guideMesh.frustumCulled = false
    this.guideMesh.renderOrder = 1
    this.guideMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(this.guideMesh)
    for (let i = 0; i < GUIDE_POOL; i++) {
      this.guideArrows.push({ active: false, x: 0, z: 0, phase: 0 })
      this.dummy.position.set(0, -60, 0)
      this.dummy.rotation.set(0, 0, 0)
      this.dummy.scale.setScalar(0.0001)
      this.dummy.updateMatrix()
      this.guideMesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.guideMesh.instanceMatrix.needsUpdate = true
  }

  private emitSmoke(x: number, y: number, z: number, size0: number, size1: number, life: number, alpha: number, back = 1.6) {
    const p = this.smoke.find((s) => !s.active)
    if (!p) return
    p.active = true
    p.x = x + rand(-0.18, 0.18)
    p.y = y
    p.z = z + rand(-0.15, 0.15)
    p.vx = rand(-0.9, 0.9)
    p.vy = rand(0.35, 1.15)
    p.vz = back + rand(-0.4, 0.7)
    p.rot = rand(0, Math.PI * 2)
    p.spin = rand(-0.9, 0.9)
    p.life = life
    p.max = life
    p.size0 = size0
    p.size1 = size1
    p.alpha = alpha
    p.sprite.visible = true
    p.sprite.position.set(p.x, p.y, p.z)
    p.sprite.scale.setScalar(size0)
    p.mat.opacity = 0
  }

  private clearSmoke() {
    for (const p of this.smoke) {
      p.active = false
      p.sprite.visible = false
      p.mat.opacity = 0
    }
  }

  private updateSmoke(dt: number) {
    const playing = this.phase === 'playing'
    // Smoke particles live in world space, so offset them onto the curved road.
    const wx = curveOffset(0)
    const wy = slopeHeight(0)
    if (playing && this.speed > 14) {
      this.smokeAcc += dt
      if (this.smokeAcc >= 0.06) {
        this.smokeAcc = 0
        if (this.controls.brake) {
          this.emitSmoke(wx + this.playerX - 1.05, wy + 0.3, 1.9, 0.55, 1.5, 0.5, 0.26, 1.2)
          this.emitSmoke(wx + this.playerX + 1.05, wy + 0.3, 1.9, 0.55, 1.5, 0.5, 0.26, 1.2)
        }
        if (this.boostAmount > 0.35) {
          this.emitSmoke(wx + this.playerX - 0.45, wy + 0.42, 2.75, 0.32, 1.05, 0.34, 0.2, 2.2)
          this.emitSmoke(wx + this.playerX + 0.45, wy + 0.42, 2.75, 0.32, 1.05, 0.34, 0.2, 2.2)
        }
        // Drift smoke when sliding sideways at speed.
        if (this.driftForce > 0.4 && this.speed > 30) {
          this.emitSmoke(wx + this.playerX - 1.05, wy + 0.3, 1.9, 0.45, 1.3, 0.4, 0.22, 1.2)
          this.emitSmoke(wx + this.playerX + 1.05, wy + 0.3, 1.9, 0.45, 1.3, 0.4, 0.22, 1.2)
        }
      }
    } else {
      this.smokeAcc = 0
    }
    for (const p of this.smoke) {
      if (!p.active) continue
      p.life -= dt
      if (p.life <= 0) {
        p.active = false
        p.sprite.visible = false
        continue
      }
      const t = 1 - p.life / p.max
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.z += p.vz * dt
      p.sprite.position.set(p.x, p.y, p.z)
      p.sprite.scale.setScalar(p.size0 + (p.size1 - p.size0) * Math.sqrt(t))
      p.mat.opacity = p.alpha * Math.min(1, t * 7) * (1 - t) * (1 - t)
      p.mat.rotation = p.rot + p.spin * t
    }
  }

  /* ------------------------------------------------------------------ */
  /* public control                                                     */
  /* ------------------------------------------------------------------ */

  setControl(control: Control, pressed: boolean) {
    this.controls[control] = pressed
  }

  /** Analog steering from the drag pad (-1 left .. 1 right). Pass null to release it. */
  setAnalogSteer(value: number | null) {
    this.analogSteer = value === null ? null : clamp(value, -1, 1)
  }

  setControlScheme(scheme: ControlScheme) {
    this.controlScheme = scheme
    if (scheme !== 'drag') this.analogSteer = null
  }

  getControlScheme() {
    return this.controlScheme
  }

  getMode() {
    return this.mode
  }

  // Public state for multiplayer sync. z is -distance so peers can place the
  // car relative to their own position on the shared road.
  getMultiplayerState() {
    return {
      x: this.playerX,
      z: -this.distance,
      speed: this.speed,
      vx: this.vx,
      nitro: this.nitro,
      boosting: this.boosting,
      phase: this.phase,
      distance: this.distance,
      score: this.currentScore(),
    }
  }

  setRemotePlayers(players: Array<{ id: string; name: string; color?: string; x: number; z: number; vx: number; nitro: number; boosting: boolean; boostAmount: number }>) {
    for (const p of players) {
      if (this.remoteCars.has(p.id)) {
        const existing = this.remoteCars.get(p.id)!
        existing.targetX = p.x
        existing.targetZ = p.z
        existing.targetVx = p.vx
        existing.nitro = p.nitro
        existing.boosting = p.boosting
        existing.boostAmount = p.boostAmount
        existing.name = p.name
        if (p.color) existing.color = p.color
        continue
      }
      const cloned = this.clonePlayerCar(p.name, p.color)
      cloned.root.visible = false
      cloned.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true
          obj.receiveShadow = true
        }
      })
      // Remote z is sent as -distance; place it relative to the local run.
      const startZ = p.z + this.distance
      cloned.root.position.set(p.x + curveOffset(startZ), slopeHeight(startZ), startZ)
      cloned.root.rotation.y = Math.atan2(curveDerivative(startZ), 1)
      cloned.root.rotation.x = -Math.atan2(slopeDerivative(startZ), 1)
      const palette = ['#ff7326', '#4fe8c6', '#ffb347', '#ff6e55', '#6fd6ff', '#ff8fbf', '#b7ffef', '#d4a5ff']
      const color = p.color ?? palette[Math.floor(Math.random() * palette.length)]
      this.remoteCars.set(p.id, { car: cloned, targetX: p.x, targetZ: p.z, targetVx: p.vx, nitro: p.nitro, boosting: p.boosting, boostAmount: p.boostAmount, name: p.name, color })
      this.scene.add(cloned.root)
      void this.upgradeRemoteCar(p.id, p.color)
    }
    // remove cars no longer in list
    const activeIds = new Set(players.map((p) => p.id))
    for (const [id, entry] of this.remoteCars) {
      if (!activeIds.has(id)) {
        this.scene.remove(entry.car.root)
        entry.car.root.visible = false
        this.remoteCars.delete(id)
      }
    }
  }

  /** Swap a remote player's placeholder for one of the bundled 3D models. */
  private async upgradeRemoteCar(id: string, color?: string) {
    const entry = this.remoteCars.get(id)
    if (!entry) return
    const models = VEHICLE_CATALOGUE.filter((v) => v.id.startsWith('kenney_') && v.id !== 'kenney_sports_hatchback' && v.source === 'glb-yup' && v.modelPath)
    if (models.length === 0) return
    const def = models[Math.floor(Math.random() * models.length)]
    let car: PlayerCar
    try {
      car = await buildPlayerCarFromDefinition(def)
    } catch {
      return
    }
    if (this.disposed) return
    const current = this.remoteCars.get(id)
    if (!current) return
    const old = current.car
    car.root.position.copy(old.root.position)
    car.root.rotation.copy(old.root.rotation)
    car.root.visible = true
    car.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true
        obj.receiveShadow = true
      }
    })
    if (color) current.color = color
    this.scene.remove(old.root)
    current.car = car
    this.scene.add(car.root)
  }

  private clonePlayerCar(_name: string, color?: string): PlayerCar {
    // Reuse the standard player car builder with a per-player color.
    const palette = ['#ff7326', '#4fe8c6', '#ffb347', '#ff6e55', '#6fd6ff', '#ff8fbf', '#b7ffef', '#d4a5ff']
    const chosen = color ?? palette[Math.floor(Math.random() * palette.length)]
    const pc = buildPlayerCar(chosen)
    return pc
  }

  /* ------------------------------------------------------------------ */
  /* sync remote player states (called from App each frame)                             */
  /* ------------------------------------------------------------------ */
  syncRemotePlayers(dt: number) {
    for (const [, entry] of this.remoteCars) {
      // Velocity-based prediction + smooth lerp for smooth movement.
      const lerpFactor = 1 - Math.exp(-dt * 12)
      const goalZ = entry.targetZ + this.distance
      const tz = entry.car.root.position.z + (goalZ - entry.car.root.position.z) * lerpFactor
      entry.car.root.position.z = tz
      const tx = entry.targetX + entry.targetVx * dt
      entry.car.root.position.x += (tx + curveOffset(tz) - entry.car.root.position.x) * lerpFactor
      entry.car.root.position.y = slopeHeight(tz)
      entry.car.root.rotation.y = Math.atan2(curveDerivative(tz), 1)
      entry.car.root.rotation.x = -Math.atan2(slopeDerivative(tz), 1)
      // Rotate car based on velocity.
      const vxNorm = Math.max(-1, Math.min(1, entry.targetVx / 12.5))
      entry.car.chassis.rotation.y = -vxNorm * 0.05
      entry.car.chassis.rotation.z = vxNorm * 0.062
      // Wheel spin based on speed.
      // (simplified - remote cars don't have full wheel animation)
    }
  }

  setMuted(muted: boolean) {
    this.audio.setMuted(muted)
  }

  private presetConfig(preset: GraphicsPreset): PresetConfig {
    return PRESET_CONFIG[preset][this.lowPower ? 'mobile' : 'desktop']
  }

  private computeBasePr(cfg: PresetConfig): number {
    const pixels = Math.max(1, this.width * this.height)
    const byPixels = Math.sqrt(cfg.maxPixels / pixels)
    const byBox = Math.min(cfg.maxWidth / this.width, cfg.maxHeight / this.height)
    return Math.max(0.5, Math.min(cfg.maxDpr, byPixels, byBox, this.hardwareMaxPr))
  }

  private applyRenderScale() {
    const scale = QUALITY_SCALES[this.qualityLevel] ?? 1
    this.currentPr = Math.max(0.5, Math.min(this.hardwareMaxPr, this.basePr * scale))
    this.renderer.setPixelRatio(this.currentPr)
    this.syncComposerSize()
  }

  /** Quality preset; 'ultra' targets 8K UHD. Adaptive FPS scaling stays on. */
  setGraphicsPreset(preset: GraphicsPreset) {
    if (this.disposed || !this.world) return
    if (this.presetApplied && this.preset === preset) return
    const cfg = this.presetConfig(preset)
    this.preset = preset
    this.presetApplied = true
    this.qualityLevel = 0
    this.shadowEvery =
      cfg.shadowMap === null ? 0.1 : preset === 'balanced' ? 0.1 : this.lowPower ? 0.05 : 0.033
    this.basePr = this.computeBasePr(cfg)
    this.applyRenderScale()
    this.world.setShadowQuality(cfg.shadowMap)
    if (cfg.shadowMap !== null) this.renderer.shadowMap.needsUpdate = true
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy()
    const aniso = Math.max(1, Math.min(cfg.anisotropy, maxAniso))
    setTextureAnisotropy(aniso)
    setSurfaceAnisotropy(aniso)
    // Post chain (bloom + speed blur) stays off on phones. On 8K-class render
    // targets it would need too much VRAM, so big buffers render direct.
    const pixels = this.currentPr * this.currentPr * this.width * this.height
    if (cfg.post && !this.lowPower && pixels <= MAX_POST_PIXELS) this.createComposer()
    else this.disposeComposer()
    this.syncComposerSize()
  }

  /** Show or hide the driving guide (road chevrons + safe-lane arrows). */
  setGuideEnabled(enabled: boolean) {
    this.guideEnabled = enabled
    this.world.setGuideVisible(enabled)
  }

  /** Adjust the follow camera height from the in-game settings panel. */
  setCameraHeight(value: number) {
    this.cameraHeightOffset = clamp(value, 0, 1.5)
  }

  // Swap the player car to the selected vehicle. GLB models are cached;
  // if loading fails the builder returns the procedural car instead.
  async setVehicle(vehicleId: string) {
    if (this.disposed || vehicleId === this.loadedVehicleId) return
    const def = getVehicleDefinition(vehicleId as VehicleId)
    if (!def) return
    const request = ++this.vehicleRequest
    this.selectedVehicleId = vehicleId
    const newCar = await buildPlayerCarFromDefinition(def)
    // A newer selection arrived while this model was loading: drop this one.
    if (this.disposed || request !== this.vehicleRequest) return
    this.scene.remove(this.car.root)
    this.car = newCar
    this.car.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true
        obj.receiveShadow = true
      }
    })
    this.car.root.position.set(this.playerX + curveOffset(0), slopeHeight(0), 0)
    this.scene.add(this.car.root)
    this.loadedVehicleId = vehicleId
  }

  getSelectedVehicleId() {
    return this.selectedVehicleId
  }

  uiClick() {
    this.audio.play('click')
  }

  setPaused(paused: boolean) {
    if (paused && this.phase === 'playing') {
      this.phase = 'paused'
      this.boosting = false
    } else if (!paused && this.phase === 'paused') {
      this.phase = 'playing'
    }
    this.emitStats(true)
  }

  startRun(mode: GameMode = 'endless', challengeId?: string) {
    this.audio.unlock()
    this.audio.play('start')
    this.phase = 'playing'
    this.controls = { left: false, right: false, brake: false, boost: false, gas: false }
    this.analogSteer = null
    this.mode = mode
    this.challenge = mode === 'challenge' ? (getChallenge(challengeId) ?? dailyChallenge()) : null
    this.resetRun()
    this.emitStats(true)
  }

  enterMenu() {
    this.phase = 'menu'
    this.controls = { left: false, right: false, brake: false, boost: false, gas: false }
    this.analogSteer = null
    this.countdown = 0
    if (this.rival) this.rival.root.visible = false
    this.boosting = false
    this.boostAmount = 0
    this.driftForce = 0
    this.speed = MENU_SPEED
    this.playerX = 0
    this.vx = 0
    this.steerVis = 0
    this.invuln = 0
    this.combo = 0
    this.timeLeft = START_TIME
    this.bonusScore = 0
    this.distance = 0
    this.nitro = 40
    this.gateActive = false
    this.gatePassed = false
    this.world.setGate(null)
    this.clearCoins()
    this.clearObstacles()
    this.clearTraffic()
    this.spawnMenuTraffic()
    this.clearSparks()
    this.clearSmoke()
    this.clearGuide()
    this.emitStats(true)
  }

  /* ------------------------------------------------------------------ */
  /* run lifecycle                                                      */
  /* ------------------------------------------------------------------ */

  private resetRun() {
    this.speed = 18
    this.playerX = 0
    this.vx = 0
    this.steerVis = 0
    this.chassisPitch = 0
    this.wheelSpin = 0
    this.nitro = 42
    this.boosting = false
    this.boostAmount = 0
    this.boostEmpty = false
    this.driftForce = 0
    this.headingAngle = 0
    this.countdown = this.mode === 'race' ? RACE.countdown : 3
    this.raceTime = 0
    this.rivalDistance = 0
    this.challengeDone = false
    this.challengeProgress = 0
    this.timeLeft = this.mode === 'endless' ? START_TIME : this.mode === 'challenge' && this.challenge ? this.challenge.time : 0
    this.distance = 0
    this.checkpoint = 0
    this.nextCheckpointAt = 600
    this.bonusScore = 0
    this.coinsCollected = 0
    this.combo = 0
    this.comboTimer = 0
    this.nearMisses = 0
    this.topSpeed = 18 * 3.6
    // Give the player a short safe launch window and prevent overlapping
    // adjacent centre-lane traffic from causing an unavoidable first crash.
    this.invuln = START_COLLISION_GRACE
    this.collisionShake = 0
    this.coinChain = 0
    this.coinChainTimer = 0
    this.lastNearMissEventAt = -10
    this.lastTickSecond = -1
    this.gateActive = false
    this.gatePassed = false
    this.gateZ = 0
    this.world.setGate(null)
    this.clearTraffic()
    this.clearObstacles()
    this.clearCoins()
    this.clearSparks()
    this.clearSmoke()
    this.clearGuide()
    this.car.root.position.set(curveOffset(0), slopeHeight(0), 0)
    this.distanceSinceWave = 0
    this.nextWaveGap = 74
    if (this.mode === 'free') this.spawnMenuTraffic()
    else {
      const starts = [-112, -180, -250, -322]
      for (const z of starts) this.spawnWave(z, 0)
    }
  }

  private endRun(won = false) {
    if (this.phase === 'over') return
    this.phase = 'over'
    if (this.mode !== 'race') this.timeLeft = Math.max(0, this.timeLeft)
    this.boosting = false
    this.boostEmpty = true
    this.invuln = 0
    this.gateActive = false
    this.gatePassed = false
    this.world.setGate(null)
    this.audio.play(won && this.mode !== 'endless' ? 'checkpoint' : 'over')
    const result: RunResult = {
      score: this.currentScore(),
      distance: Math.floor(this.distance),
      topSpeed: Math.round(this.topSpeed),
      checkpoints: this.checkpoint,
      coins: this.coinsCollected,
      nearMisses: this.nearMisses,
      mode: this.mode,
      won,
      raceTime: this.raceTime,
      challengeId: this.challenge?.id,
      challengeTitle: this.challenge?.title,
      challengeDone: this.challengeDone,
      challengeProgress: Math.round(this.challengeProgress * 10) / 10,
      challengeGoal: this.challenge?.goal ?? 0,
    }
    this.emitStats(true)
    this.callbacks.onEnd(result)
  }

  /** Current challenge progress. Returns true when the goal is reached. */
  private updateChallenge(): boolean {
    const c = this.challenge
    if (!c) return false
    if (this.challengeDone) return true
    let value = 0
    switch (c.kind) {
      case 'coins':
        value = this.coinsCollected
        break
      case 'nearMiss':
        value = this.nearMisses
        break
      case 'topSpeed':
        value = this.topSpeed
        break
      case 'noCrash':
        value = c.time - Math.max(0, this.timeLeft)
        break
      case 'checkpoints':
        value = this.checkpoint
        break
    }
    this.challengeProgress = Math.min(c.goal, Math.max(0, value))
    if (value >= c.goal - 0.001) {
      this.challengeDone = true
      return true
    }
    return false
  }

  /** Position the rival car and return the gap (positive = player ahead). */
  private updateRival() {
    const raceOn = this.mode === 'race' && this.phase !== 'menu'
    if (this.rival) {
      this.rival.root.visible = raceOn && this.rivalModelReady
      if (raceOn) {
        const z = clamp(this.distance - this.rivalDistance, -220, 30)
        this.rival.root.position.set(1.7 + curveOffset(z), slopeHeight(z), z)
        this.rival.root.rotation.y = Math.atan2(curveDerivative(z), 1)
        this.rival.root.rotation.x = -Math.atan2(slopeDerivative(z), 1)
      }
    }
  }

  private currentScore() {
    return this.bonusScore + Math.floor(this.distance * 0.5)
  }

  /* ------------------------------------------------------------------ */
  /* traffic & coins                                                    */
  /* ------------------------------------------------------------------ */

  private clearTraffic() {
    for (const car of this.traffic) {
      car.active = false
      car.group.visible = false
    }
  }

  private clearObstacles() {
    for (const o of this.obstacles) o.active = false
  }

  private stepObstacles(dt: number) {
    const dummy = this.dummy
    let i = 0
    for (const o of this.obstacles) {
      if (!o.active) {
        dummy.position.set(0, -60, 0)
        dummy.scale.setScalar(0.0001)
        dummy.updateMatrix()
        this.obstacleMesh.setMatrixAt(i, dummy.matrix)
        this.obstacleStripeMesh.setMatrixAt(i, dummy.matrix)
        i++
        continue
      }
      o.z += this.speed * dt
      if (o.z > DESPAWN_Z) {
        o.active = false
        continue
      }
      const worldX = o.x + curveOffset(o.z)
      const baseY = 0.475 + slopeHeight(o.z)
      dummy.position.set(worldX, baseY, o.z)
      dummy.rotation.set(-Math.atan2(slopeDerivative(o.z), 1), Math.atan2(curveDerivative(o.z), 1), 0)
      dummy.scale.setScalar(1)
      dummy.updateMatrix()
      this.obstacleMesh.setMatrixAt(i, dummy.matrix)
      dummy.position.y = baseY + 0.62
      dummy.updateMatrix()
      this.obstacleStripeMesh.setMatrixAt(i, dummy.matrix)
      i++
      if (this.phase === 'playing' && this.invuln <= 0) {
        const dx = Math.abs(o.x - this.playerX)
        const dz = Math.abs(o.z)
        if (dz < 2.2 && dx < 1.2) {
          o.active = false
          this.invuln = 0.6
          this.collisionShake = 0.6
          this.speed = Math.max(this.speed * 0.5, 12)
          this.timeLeft = Math.max(0, this.timeLeft - 2)
          this.audio.play('crash')
          this.emitEvent('crash', 'عقبة!', '-2 ثواني', 'red')
        }
      }
    }
    this.obstacleMesh.instanceMatrix.needsUpdate = true
    this.obstacleStripeMesh.instanceMatrix.needsUpdate = true
  }

  private clearCoins() {
    for (const c of this.coins) c.active = false
  }

  private clearSparks() {
    for (const s of this.sparks) {
      s.life = 0
      s.y = -99
    }
  }

  private clearGuide() {
    for (const g of this.guideArrows) g.active = false
  }

  private stepGuide(dt: number) {
    for (const g of this.guideArrows) {
      if (!g.active) continue
      g.z += this.speed * dt
      g.phase += dt
      if (g.z > 12) g.active = false
    }
  }

  private spawnMenuTraffic() {
    if (!this.trafficModelsReady) return
    let slot = 0
    for (let i = 0; i < 8 && slot < this.traffic.length; i++) {
      const car = this.traffic[slot++]
      const lane = i % 2 === 0 ? 0 : 3
      car.active = true
      car.lane = lane
      car.x = LANES[lane]
      car.z = 12 - i * 54 - Math.random() * 10
      car.speed = LANE_SPEEDS[lane]
      car.passed = true
      car.collided = true
      car.group.visible = true
      car.group.position.set(car.x + curveOffset(car.z), slopeHeight(car.z), car.z)
      car.group.rotation.y = Math.atan2(curveDerivative(car.z), 1)
      car.group.rotation.x = -Math.atan2(slopeDerivative(car.z), 1)
    }
  }

  private takeTrafficSlot(): TrafficCar | null {
    for (const car of this.traffic) if (!car.active) return car
    return null
  }

  private spawnWave(z: number, level: number) {
    if (!this.trafficModelsReady) return
    const freeLane = Math.floor(Math.random() * 4)
    const others = [0, 1, 2, 3].filter((l) => l !== freeLane)
    // Shuffle the occupied candidates.
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[others[i], others[j]] = [others[j], others[i]]
    }
    let count: number
    if (level <= 0) count = Math.random() < 0.5 ? 1 : 2
    else if (level <= 2) count = Math.random() < 0.65 ? 2 : Math.random() < 0.5 ? 3 : 1
    else count = Math.random() < 0.72 ? 2 : Math.random() < 0.55 ? 3 : 1
    count = Math.min(count, 3, others.length)

    for (let i = 0; i < count; i++) {
      const car = this.takeTrafficSlot()
      if (!car) break
      const lane = others[i]
      car.active = true
      car.lane = lane
      car.x = LANES[lane]
      car.z = z + rand(-3.5, 3.5)
      car.speed = LANE_SPEEDS[lane]
      car.passed = false
      car.collided = false
      car.group.visible = this.trafficModelsReady && car.z > CULL_Z
      car.group.position.set(car.x + curveOffset(car.z), slopeHeight(car.z), car.z)
      car.group.rotation.y = Math.atan2(curveDerivative(car.z), 1)
      car.group.rotation.x = -Math.atan2(slopeDerivative(car.z), 1)
    }

    // A short trail of coins leads through the free lane.
    const coinCount = 3 + (Math.random() < 0.5 ? 1 : 0)

    // Occasionally drop an obstacle in one of the occupied lanes.
    if (Math.random() < 0.45) {
      const obs = this.obstacles.find((o) => !o.active)
      if (obs) {
        obs.active = true
        obs.x = LANES[freeLane]
        obs.z = z + 5
      }
    }
    let placed = 0
    for (let k = 0; k < coinCount && placed < coinCount; k++) {
      const coin = this.coins.find((c) => !c.active)
      if (!coin) break
      coin.active = true
      coin.x = LANES[freeLane]
      coin.z = z + 13 + k * 4.4
      placed++
    }

    // Guide arrows lead into the safe lane, just before the coin trail.
    for (let k = 0; k < 3; k++) {
      const g = this.guideArrows.find((a) => !a.active)
      if (!g) break
      g.active = true
      g.x = LANES[freeLane]
      g.z = z + 7.5 + k * 2.5
      g.phase = Math.random() * 6.28
    }
  }

  private emitSparks(x: number, y: number, z: number, count: number) {
    let made = 0
    for (const s of this.sparks) {
      if (made >= count) break
      if (s.life > 0) continue
      const a = Math.random() * Math.PI * 2
      const up = rand(1.5, 6.2)
      s.x = x + rand(-0.5, 0.5)
      s.y = y + rand(-0.2, 0.4)
      s.z = z + rand(-0.4, 0.4)
      s.vx = Math.cos(a) * rand(1.5, 6.5)
      s.vy = up
      s.vz = Math.sin(a) * rand(1.5, 5.5) + 2.0
      s.life = rand(0.3, 0.65)
      s.max = s.life
      made++
    }
  }

  /* ------------------------------------------------------------------ */
  /* simulation                                                         */
  /* ------------------------------------------------------------------ */

  private stepPlaying(dt: number) {
    // Race start countdown: the car waits while the world idles.
    if (this.countdown > 0) {
      const before = Math.ceil(this.countdown)
      this.countdown -= dt
      const after = Math.ceil(this.countdown)
      if (after !== before && after > 0) {
        this.audio.play('click')
        this.emitEvent('countdown', String(after), 'وجد روحك...', 'cream')
      }
      if (this.countdown <= 0) {
        this.countdown = 0
        this.audio.play('boost')
        this.emitEvent('countdown', 'انطلق!', undefined, 'mint')
      }
      this.speed = 0
      this.vx = 0
      this.boostAmount = 0
      this.world.update(dt, 0, this.elapsed, 0)
      this.stepSparks(dt)
      return
    }

    // Timer (race mode uses its own clock that counts up).
    if (this.mode !== 'race' && this.mode !== 'free') {
      this.timeLeft -= dt
      if (this.timeLeft <= 0) {
        if (this.mode === 'challenge' && this.challenge && this.updateChallenge()) {
          this.endRun(true)
        } else {
          this.endRun(false)
        }
        return
      }
      if (this.timeLeft <= 5.5) {
        const sec = Math.ceil(this.timeLeft)
        if (sec !== this.lastTickSecond) {
          this.lastTickSecond = sec
          this.audio.play('click')
        }
      }
    }

    // Boost / nitro. Manual control needs the gas pedal held for nitro too.
    const manual = this.controlScheme === 'manual'
    const gas = !manual || this.controls.gas || this.boosting
    const wantBoost = this.controls.boost
    if (!this.boosting && this.nitro > 5) this.boostEmpty = false
    if (!wantBoost) this.boostEmpty = false
    if (wantBoost && !this.boosting && !this.boostEmpty && this.nitro > 3) {
      this.boosting = true
      this.audio.play('boost')
    }
    if (this.boosting) {
      if (!wantBoost) {
        this.boosting = false
      } else {
        this.nitro -= 25 * dt
        if (this.nitro <= 0) {
          this.nitro = 0
          this.boosting = false
          this.boostEmpty = true
        }
      }
    }
    const boostTarget = this.boosting ? 1 : 0
    this.boostAmount += (boostTarget - this.boostAmount) * (1 - Math.exp(-dt * 4.2))

    // Throttle. Auto and drag modes accelerate by themselves; manual mode needs the gas input.
    const cruise = CRUISE + Math.min(this.checkpoint, 8) * 1.0
    const targetSpeed = this.boosting ? BOOST_MAX + Math.min(this.checkpoint, 5) * 0.8 : cruise
    let accelForPitch = 0
    if (this.controls.brake) {
      this.speed = Math.max(13, this.speed - 31 * dt)
      accelForPitch = -1
    } else if (!gas) {
      // Gas released: the car coasts down.
      this.speed = Math.max(14, this.speed - 16 * dt)
      accelForPitch = -0.4
    } else if (this.speed < targetSpeed) {
      const accel = this.boosting ? 25 : Math.max(5, 13.5 - (this.speed / CRUISE) * 4.2)
      this.speed = Math.min(targetSpeed, this.speed + accel * dt)
      accelForPitch = 1
    } else {
      this.speed = Math.max(targetSpeed, this.speed - 8 * dt)
      accelForPitch = -0.25
    }
    this.topSpeed = Math.max(this.topSpeed, this.speed * 3.6)

    // Steering. Buttons/keys, or the drag pad's analog value.
    const keySteer = (this.controls.right ? 1 : 0) - (this.controls.left ? 1 : 0)
    const steerInput = this.analogSteer !== null ? clamp(this.analogSteer + keySteer, -1, 1) : keySteer
    const steerMax = this.boosting ? 7.4 : this.controls.brake ? 6.0 : 7.0
    const targetVx = steerInput * steerMax
    this.vx += (targetVx - this.vx) * (1 - Math.exp(-dt * 8.5))

    // Drift: when boosting + steering at high speed, build sideways momentum.
    const handbrakeDrift = this.controls.brake && Math.abs(steerInput) > 0.08 && this.speed > 18
    const driftBuild = Math.abs(steerInput) * (handbrakeDrift ? 1.65 : this.boosting ? 1.0 : 0.52) * (this.speed / 38)
    this.driftForce += (driftBuild - this.driftForce) * (1 - Math.exp(-dt * (handbrakeDrift ? 5.4 : 3.4)))
    this.driftForce *= Math.exp(-dt * (handbrakeDrift ? 0.48 : 0.9))
    // Lateral slip builds naturally when steering at speed; handbrake makes it stronger.
    const driftVx = steerInput * this.driftForce * (handbrakeDrift ? 4.1 : 2.3)
    this.headingAngle += (steerInput * (0.08 + this.speed / BOOST_MAX * 0.2) - this.headingAngle) * (1 - Math.exp(-dt * (handbrakeDrift ? 3.8 : 5.6)))
    this.playerX += (this.vx + driftVx) * dt
    if (this.playerX > MAX_X) {
      this.playerX = MAX_X
      this.vx = Math.min(0, this.vx)
    } else if (this.playerX < -MAX_X) {
      this.playerX = -MAX_X
      this.vx = Math.max(0, this.vx)
    }
    this.steerVis += (steerInput - this.steerVis) * (1 - Math.exp(-dt * 9))

    // Pitch animation target (smoothed here, applied in updateVisuals).
    const pitchTarget = this.controls.brake ? -0.04 : accelForPitch > 0 ? 0.016 : 0.002
    this.chassisPitch += (pitchTarget - this.chassisPitch) * (1 - Math.exp(-dt * 7))

    // Distance and world scroll.
    this.distance += this.speed * dt
    this.wheelSpin -= (this.speed * dt) / 0.37
    this.world.update(dt, this.speed, this.elapsed, this.boostAmount)

    // Combo decay.
    if (this.combo > 0) {
      this.comboTimer -= dt
      if (this.comboTimer <= 0) {
        this.combo = 0
        this.comboTimer = 0
      }
    }
    if (this.coinChainTimer > 0) {
      this.coinChainTimer -= dt
      if (this.coinChainTimer <= 0) this.coinChain = 0
    }
    if (this.invuln > 0) this.invuln = Math.max(0, this.invuln - dt)

    this.stepTraffic(dt)
    this.stepObstacles(dt)
    if (this.phase !== 'playing') return
    this.stepCoins(dt)
    this.stepGate(dt)
    this.stepSparks(dt)
    this.stepGuide(dt)

    // Waves keep coming.
    this.distanceSinceWave += this.speed * dt
    if (this.mode !== 'free' && this.distanceSinceWave >= this.nextWaveGap) {
      this.distanceSinceWave -= this.nextWaveGap
      this.spawnWave(SPAWN_Z, this.checkpoint)
      this.nextWaveGap = Math.max(58, 86 - this.checkpoint * 5.2) + rand(0, 17)
    }

    // Race: the rival drives at a steady pace; first to the goal wins.
    if (this.mode === 'race') {
      this.raceTime += dt
      const pace = RACE.rivalPace + Math.sin(this.raceTime * 0.55) * 2.4
      this.rivalDistance += pace * dt
      // Bump the rival if you drive into it (not in the first second: both cars
      // start on the same line, and the rival pulls ahead on its own there).
      const rivalZ = this.distance - this.rivalDistance
      if (this.raceTime > 1 && this.invuln <= 0 && Math.abs(rivalZ) < 4.2 && Math.abs(this.playerX - 1.7) < 1.9) {
        this.invuln = 0.8
        this.collisionShake = 1
        this.speed = Math.max(this.speed * 0.5, 13)
        this.vx = (this.playerX < 1.7 ? -1 : 1) * 7
        this.audio.play('crash')
        this.emitEvent('crash', 'طرطق!', 'خبطتي فالخصم', 'red')
      }
      if (this.distance >= RACE.goal) {
        this.endRun(true)
        return
      }
      if (this.rivalDistance >= RACE.goal) {
        this.endRun(false)
        return
      }
    }

    // Challenge: check the goal on every step.
    if (this.mode === 'challenge' && this.challenge && !this.challengeDone) {
      if (this.updateChallenge()) {
        this.audio.play('checkpoint')
        this.emitEvent('mode', 'التحدي كمل!', this.challenge.title, 'mint')
        this.endRun(true)
        return
      }
    }
  }

  private stepTraffic(dt: number) {
    for (const car of this.traffic) {
      if (!car.active) continue
      const prevZ = car.z
      car.z += (this.speed - car.speed) * dt

      if (car.z > DESPAWN_Z) {
        car.active = false
        car.group.visible = false
        continue
      }
      car.group.position.set(car.x + curveOffset(car.z), slopeHeight(car.z), car.z)
      car.group.rotation.y = Math.atan2(curveDerivative(car.z), 1)
      car.group.rotation.x = -Math.atan2(slopeDerivative(car.z), 1)
      // Cars deep in the fog are hidden to save draw calls.
      car.group.visible = car.z > CULL_Z

      // Lane coordinates are measured against each local road cross-section.
      // Comparing global X at different Z positions causes false collisions on bends.
      const dx = Math.abs(car.x - this.playerX)
      const dz = Math.abs(car.z)

      // Collision (with a short grace period after a hit).
      if (!car.collided && this.invuln <= 0 && dz < car.halfL + PLAYER_HALF_L - 0.18 && dx < Math.max(1.15, car.halfW + PLAYER_HALF_W - 0.24)) {
        car.collided = true
        this.onCollision(car)
        if (this.phase !== 'playing') return
      }

      // Near miss when the car drops behind the player.
      if (!car.passed && prevZ < 0 && car.z >= 0) {
        car.passed = true
        if (!car.collided && dx < NEAR_MISS_DX) this.onNearMiss(car)
      }
    }
  }

  private onCollision(car: TrafficCar) {
    this.invuln = 0.95
    this.collisionShake = 1
    this.timeLeft = Math.max(0, this.timeLeft - COLLISION_PENALTY)
    this.speed = Math.max(this.speed * 0.36, 13)
    this.boosting = false
    this.combo = 0
    this.comboTimer = 0
    this.audio.play('crash')
    // Push the other car away from the player so the two bodies do not sit
    // inside each other. Positions are world space on the curved road.
    const dir = car.x >= this.playerX ? 1 : -1
    car.x = clamp(car.x + dir * 0.7, -6.2, 6.2)
    const roadX = curveOffset(0)
    const roadY = slopeHeight(0)
    car.group.position.set(car.x + curveOffset(car.z), slopeHeight(car.z), car.z)
    this.emitSparks(this.playerX + dir * 0.7 + roadX, roadY + 0.7, -1.8, 22)
    for (let i = 0; i < 10; i++) {
      this.emitSmoke(
        roadX + this.playerX + dir * 0.7 + rand(-1.1, 1.1),
        roadY + rand(0.4, 1.1),
        rand(-2.6, -1.2),
        0.7,
        2.7,
        rand(0.5, 0.9),
        0.4,
        rand(1.4, 2.8),
      )
    }
    this.emitEvent('crash', 'طرطق!', this.mode === 'free' ? 'رجّع السيارة للمسار' : this.mode === 'race' ? 'خسرتي الوقت' : `-${COLLISION_PENALTY} ثواني`, 'red')
    this.emitStats(true)
    // The "no crash" challenge ends on the first hit.
    if (this.mode === 'challenge' && this.challenge?.kind === 'noCrash') {
      this.endRun(false)
    }
  }

  private onNearMiss(_car: TrafficCar) {
    this.combo = Math.min(this.combo + 1, 5)
    this.comboTimer = COMBO_WINDOW
    const gain = 100 * this.combo
    this.bonusScore += gain
    this.nearMisses++
    this.nitro = Math.min(100, this.nitro + 14)
    this.audio.play('nearmiss')

    if (this.elapsed - this.lastNearMissEventAt > 0.6) {
      this.lastNearMissEventAt = this.elapsed
      const titles = ['تجاوز نظيف!', 'قريب بزاف!', 'زوينة!', 'خطير!', 'أسطورة!']
      const title = this.combo >= 2 ? `${titles[this.combo - 1]} ×${this.combo}` : titles[0]
      this.emitEvent('nearmiss', title, `+${gain} نقطة`, 'amber')
    }
  }

  private stepCoins(dt: number) {
    for (const coin of this.coins) {
      if (!coin.active) continue
      coin.z += this.speed * dt
      if (coin.z > 14) {
        coin.active = false
        continue
      }
      const lateralDistance = Math.abs(coin.x - this.playerX)
      if (Math.abs(coin.z) < 1.6 && lateralDistance < 1.4) {
        coin.active = false
        this.coinsCollected++
        this.bonusScore += 50
        this.nitro = Math.min(100, this.nitro + 7)
        this.coinChain = Math.min(this.coinChain + 1, 8)
        this.coinChainTimer = 1.1
        this.audio.play('coin', this.coinChain - 1)
      }
    }
  }

  private stepGate(dt: number) {
    if (!this.gateActive) {
      const remaining = this.nextCheckpointAt - this.distance
      if (remaining <= 330) {
        this.gateActive = true
        this.gatePassed = false
        this.gateZ = -remaining
        this.world.setGate(this.gateZ)
      }
      return
    }
    this.gateZ += this.speed * dt
    this.world.setGate(this.gateZ)
    if (!this.gatePassed && this.gateZ >= 0) {
      this.gatePassed = true
      this.onCheckpoint()
    }
    if (this.gateZ > 28) {
      this.gateActive = false
      this.gatePassed = false
      this.world.setGate(null)
    }
  }

  private onCheckpoint() {
    this.checkpoint++
    if (this.mode !== 'race' && this.mode !== 'free') this.timeLeft += CHECKPOINT_BONUS
    this.bonusScore += 500
    this.nitro = Math.min(100, this.nitro + 24)
    this.lastTickSecond = -1
    this.audio.play('checkpoint')
    const bonus = this.mode === 'race' || this.mode === 'free' ? '+500 نقطة' : `+${CHECKPOINT_BONUS} ثواني · +500 نقطة`
    this.emitEvent('checkpoint', 'نقطة تفتيش!', bonus, 'mint')
    this.nextCheckpointAt += 600 + this.checkpoint * 28
    this.emitStats(true)
  }

  private stepSparks(dt: number) {
    for (const s of this.sparks) {
      if (s.life <= 0) continue
      s.life -= dt
      if (s.life <= 0) {
        s.y = -99
        continue
      }
      s.vy -= 15 * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.z += (s.vz + this.speed * 0.55) * dt
    }
  }

  private advanceMenu(dt: number) {
    this.speed = MENU_SPEED
    this.playerX += (0 - this.playerX) * (1 - Math.exp(-dt * 4))
    this.vx = 0
    this.steerVis += (0 - this.steerVis) * (1 - Math.exp(-dt * 6))
    this.boostAmount += (0 - this.boostAmount) * (1 - Math.exp(-dt * 5))
    this.world.update(dt, MENU_SPEED, this.elapsed, 0.02)
    this.stepObstacles(dt)
    this.wheelSpin -= (MENU_SPEED * dt) / 0.37
    for (const car of this.traffic) {
      if (!car.active) continue
      car.z += (MENU_SPEED - car.speed) * dt
      if (car.z > 36) car.z -= TOTAL
      car.group.position.set(car.x + curveOffset(car.z), slopeHeight(car.z), car.z)
      car.group.rotation.y = Math.atan2(curveDerivative(car.z), 1)
      car.group.rotation.x = -Math.atan2(slopeDerivative(car.z), 1)
      car.group.visible = car.z > CULL_Z
    }
    this.stepSparks(dt)
  }

  private advanceOver(dt: number) {
    this.speed = Math.max(0, this.speed - (18 + this.speed * 0.25) * dt)
    this.vx += (0 - this.vx) * (1 - Math.exp(-dt * 3))
    this.playerX = clamp(this.playerX + this.vx * dt, -MAX_X, MAX_X)
    this.steerVis += (0 - this.steerVis) * (1 - Math.exp(-dt * 6))
    this.chassisPitch += (0 - this.chassisPitch) * (1 - Math.exp(-dt * 5))
    this.boostAmount += (0 - this.boostAmount) * (1 - Math.exp(-dt * 5))
    this.wheelSpin -= (this.speed * dt) / 0.37
    this.distance += this.speed * dt
    this.world.update(dt, this.speed, this.elapsed, 0.02)
    this.stepObstacles(dt)
    for (const car of this.traffic) {
      if (!car.active) continue
      car.z += (this.speed - car.speed) * dt
      if (car.z > DESPAWN_Z) {
        car.active = false
        car.group.visible = false
        continue
      }
      car.group.position.set(car.x + curveOffset(car.z), slopeHeight(car.z), car.z)
      car.group.rotation.y = Math.atan2(curveDerivative(car.z), 1)
      car.group.rotation.x = -Math.atan2(slopeDerivative(car.z), 1)
    }
    for (const coin of this.coins) {
      if (coin.active) {
        coin.z += this.speed * dt
        if (coin.z > 14) coin.active = false
      }
    }
    this.stepSparks(dt)
    this.stepGuide(dt)
  }

  /* ------------------------------------------------------------------ */
  /* visuals                                                            */
  /* ------------------------------------------------------------------ */

  private updateVisuals(dt: number) {
    const playing = this.phase === 'playing'
    this.car.root.position.x = this.playerX + curveOffset(0)
    this.car.root.position.y = slopeHeight(0)
    this.car.root.position.z = 0
    // Align the car with the road tangent at the player's position.
    this.car.root.rotation.y = Math.atan2(curveDerivative(0), 1) + this.headingAngle
    this.car.root.rotation.x = -Math.atan2(slopeDerivative(0), 1)
    const vxNorm = clamp(this.vx / 12.5, -1.15, 1.15)
    const idleBob = this.reducedMotion ? 0 : Math.sin(this.elapsed * 2.2) * 0.008

    const slide = clamp(this.driftForce / 1.2, 0, 1)
    this.car.chassis.rotation.z = vxNorm * (0.075 + slide * 0.12)
    this.car.chassis.rotation.y = -vxNorm * (0.08 + slide * 0.24)
    this.car.chassis.rotation.x = this.chassisPitch
    this.car.chassis.position.y = idleBob * (playing ? 1.6 : 1)

    for (let i = 0; i < this.car.wheels.length; i++) {
      const w = this.car.wheels[i]
      w.spin.rotation.x = this.wheelSpin
      if (i < 2) w.steer.rotation.y = -this.steerVis * 0.34
    }

    // Nitro jets.
    const flameOn = this.boostAmount > 0.12
    for (let i = 0; i < this.car.flames.length; i++) {
      const f = this.car.flames[i]
      f.visible = flameOn
      if (flameOn) {
        const flicker = 0.78 + Math.sin(this.elapsed * 58 + i * 2.2) * 0.16 + Math.random() * 0.12
        f.scale.set(0.85 + this.boostAmount * 0.2, 0.85 + this.boostAmount * 0.2, (0.55 + this.boostAmount * 0.95) * flicker)
      }
    }
    this.car.flameGlow.visible = flameOn
    if (flameOn) {
      const mat = this.car.flameGlow.material as THREE.SpriteMaterial
      mat.opacity = 0.34 + this.boostAmount * 0.34
      this.car.flameGlow.scale.set(4.2 + this.boostAmount * 1.0, 2.0 + this.boostAmount * 0.6, 1)
    }

    // Brake lights.
    this.car.tailMat.emissiveIntensity = this.controls.brake && playing ? 1.15 : 0.58
    this.car.tailGlowMat.opacity = this.controls.brake && playing ? 0.36 : 0.17
    void dt
  }

  private updateCoinVisuals() {
    const glowPos = this.coinGlow.geometry.getAttribute('position') as THREE.BufferAttribute
    for (let i = 0; i < this.coins.length; i++) {
      const c = this.coins[i]
      if (!c.active) {
        this.dummy.position.set(0, -60, 0)
        this.dummy.rotation.set(0, 0, 0)
        this.dummy.scale.setScalar(0.0001)
        this.dummy.updateMatrix()
        this.coinMesh.setMatrixAt(i, this.dummy.matrix)
        glowPos.setXYZ(i, 0, -60, 0)
        continue
      }
      const y = slopeHeight(c.z) + 1.05 + Math.sin(this.elapsed * 3.2 + c.phase) * 0.12
      const cx = c.x + curveOffset(c.z)
      this.dummy.position.set(cx, y, c.z)
      this.dummy.rotation.set(0, this.elapsed * 2.8 + c.phase, 0)
      this.dummy.scale.setScalar(1)
      this.dummy.updateMatrix()
      this.coinMesh.setMatrixAt(i, this.dummy.matrix)
      glowPos.setXYZ(i, cx, y, c.z)
    }
    this.coinMesh.instanceMatrix.needsUpdate = true
    glowPos.needsUpdate = true

    const sparkPos = this.sparkGeo.getAttribute('position') as THREE.BufferAttribute
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i]
      sparkPos.setXYZ(i, s.x, s.life > 0 ? s.y : -99, s.z)
    }
    sparkPos.needsUpdate = true
  }

  private updateGuideVisuals() {
    const dummy = this.dummy
    const show = this.guideEnabled && (this.phase === 'playing' || this.phase === 'over')
    for (let i = 0; i < this.guideArrows.length; i++) {
      const g = this.guideArrows[i]
      if (!show || !g.active) {
        dummy.position.set(0, -60, 0)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.setScalar(0.0001)
        dummy.updateMatrix()
        this.guideMesh.setMatrixAt(i, dummy.matrix)
        continue
      }
      const pulse = 0.94 + 0.22 * Math.sin(this.elapsed * 7 + g.phase * 3)
      dummy.position.set(g.x + curveOffset(g.z), 0.05 + slopeHeight(g.z), g.z)
      dummy.rotation.set(-Math.atan2(slopeDerivative(g.z), 1), Math.atan2(curveDerivative(g.z), 1), 0)
      dummy.scale.set(pulse, 1, pulse)
      dummy.updateMatrix()
      this.guideMesh.setMatrixAt(i, dummy.matrix)
    }
    this.guideMesh.instanceMatrix.needsUpdate = true
  }

  private updateCamera(dt: number) {
    if (this.phase === 'paused') return
    const playing = this.phase === 'playing'
    const over = this.phase === 'over'
    const narrow = this.width / this.height < 0.82
    const speedRatio = clamp(this.speed / BOOST_MAX, 0, 1.1)

    let px: number
    let py: number
    let pz: number
    let lx: number
    let ly: number
    let lz: number
    let fov: number
    let stiff = 4.2

    if (this.phase === 'menu') {
      const t = this.elapsed
      if (narrow) {
        px = -1.35 + Math.sin(t * 0.22) * 0.22
        py = 2.55 + Math.sin(t * 0.37) * 0.05
        pz = 8.9
        lx = 0.25 + Math.sin(t * 0.19) * 0.1
        ly = 1.62
        lz = -1.2
        fov = 50
      } else {
        // Raised cinematic menu camera: show the full car, road and coastal skyline.
        px = -2.8 + Math.sin(t * 0.18) * 0.22
        py = 3.9 + Math.sin(t * 0.25) * 0.05
        pz = 9.4
        lx = 1.0 + Math.sin(t * 0.16) * 0.1
        ly = 1.35
        lz = -2.8
        fov = 48
      }
      stiff = 2.2
    } else if (over) {
      px = this.playerX * (narrow ? 0.55 : 0.5)
      py = 3.85
      pz = narrow ? 10.6 : 9.8
      lx = this.playerX * (narrow ? 0.88 : 0.62)
      ly = 0.95
      lz = -3.0
      fov = narrow ? 60 : 54
      stiff = 2.6
    } else if (narrow) {
      // Portrait phones: pull back and keep the car fully in frame in every lane.
      px = this.playerX * 0.55
      py = 4.05 + speedRatio * 0.08
      pz = 9.4 + speedRatio * 0.85 + this.boostAmount * 0.85
      lx = this.playerX * 0.88
      ly = 1.3
      lz = -7.8 - speedRatio * 4.1 - this.boostAmount * 1.8
      fov = 62 + speedRatio * 4 + this.boostAmount * 6
      stiff = 5.5
    } else {
      px = this.playerX * 0.62
      py = 3.85 + speedRatio * 0.08
      pz = 8.4 + speedRatio * 0.82 + this.boostAmount * 0.9
      lx = this.playerX * 0.9
      ly = 1.28
      lz = -7.6 - speedRatio * 4.2 - this.boostAmount * 2.0
      fov = 58 + speedRatio * 4 + this.boostAmount * 7
      stiff = 5.5
    }

    py += this.cameraHeightOffset

    const roadCenter = curveOffset(0)
    px += roadCenter
    lx += roadCenter
    const k = 1 - Math.exp(-dt * stiff)
    this.camPos.x += (px - this.camPos.x) * k
    this.camPos.y += (py - this.camPos.y) * k
    this.camPos.z += (pz - this.camPos.z) * k
    this.camLook.x += (lx - this.camLook.x) * k
    this.camLook.y += (ly - this.camLook.y) * k
    this.camLook.z += (lz - this.camLook.z) * k
    this.curFov += (fov - this.curFov) * (1 - Math.exp(-dt * 4.5))

    // Shake from hits and a small high-speed vibration.
    let sx = 0
    let sy = 0
    const shakeScale = this.reducedMotion ? 0.22 : 1
    if (this.collisionShake > 0.002) {
      sx += (Math.random() - 0.5) * this.collisionShake * 0.55 * shakeScale
      sy += (Math.random() - 0.5) * this.collisionShake * 0.4 * shakeScale
      this.collisionShake *= Math.exp(-dt * 5.2)
    } else {
      this.collisionShake = 0
    }
    if (playing && !this.reducedMotion) {
      sx += Math.sin(this.elapsed * 43) * 0.006 * this.boostAmount
      sy += Math.sin(this.elapsed * 51) * 0.007 * this.boostAmount
    }

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z)
    this.camera.lookAt(this.camLook.x + sx * 0.35, this.camLook.y + sy * 0.3, this.camLook.z)
    const roll = playing ? -this.steerVis * 0.016 : 0
    this.camera.rotateZ(roll + sx * 0.08)
    if (Math.abs(this.camera.fov - this.curFov) > 0.01) {
      this.camera.fov = this.curFov
      this.camera.updateProjectionMatrix()
    }
  }

  /* ------------------------------------------------------------------ */
  /* events, stats, loop                                                */
  /* ------------------------------------------------------------------ */

  private emitEvent(kind: GameEventKind, title: string, detail: string | undefined, tone: Tone) {
    this.callbacks.onEvent({ id: ++this.eventId, kind, title, detail, tone })
  }

  emitStats(force = false) {
    this.statsAcc = 0
    void force
    const stats: Stats = {
      score: this.phase === 'menu' ? 0 : this.currentScore(),
      speed: Math.round(this.speed * 3.6),
      time: Math.max(0, this.timeLeft),
      timeTotal: this.mode === 'endless' ? START_TIME : this.mode === 'challenge' && this.challenge ? this.challenge.time : 0,
      distance: Math.floor(this.distance),
      checkpoint: this.checkpoint,
      nextCheckpoint: Math.max(0, Math.ceil(this.nextCheckpointAt - this.distance)),
      nitro: Math.round(this.nitro),
      boosting: this.boosting,
      combo: this.combo,
      comboTime: this.combo > 0 ? clamp(this.comboTimer / COMBO_WINDOW, 0, 1) : 0,
      coins: this.coinsCollected,
      topSpeed: Math.round(this.topSpeed),
      mode: this.mode,
      countdown: Math.max(0, this.countdown),
      raceTime: this.raceTime,
      raceProgress: this.mode === 'race' ? clamp(this.distance / RACE.goal, 0, 1) : 0,
      rivalGap: this.mode === 'race' ? Math.round(this.distance - this.rivalDistance) : 0,
      challengeTitle: this.challenge?.title ?? '',
      challengeProgress: Math.round(this.challengeProgress * 10) / 10,
      challengeGoal: this.challenge?.goal ?? 0,
      challengeDone: this.challengeDone,
    }
    this.callbacks.onStats(stats)
  }

  private frame = (now: number) => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.frame)
    const rawDt = (now - this.lastFrame) / 1000 || 0.016
    const dt = Math.min(0.1, Math.max(0.0001, rawDt))
    this.lastFrame = now
    this.elapsed += dt

    // Adaptive quality: step the render resolution down on slow devices.
    if (rawDt > 0 && rawDt < 0.6) {
      this.perfTime += rawDt
      this.perfFrames++
    }
    if (this.presetApplied && this.elapsed > 2.0 && this.perfTime > 1.8) {
      const fps = this.perfFrames / this.perfTime
      this.perfTime = 0
      this.perfFrames = 0
      const prevLevel = this.qualityLevel
      // Adaptive quality with hysteresis: drop fast when the frame rate is
      // very low (8K on a weak GPU), recover one step at a time on headroom.
      if (fps < 30) this.qualityLevel = Math.min(MAX_QUALITY_LEVEL, this.qualityLevel + 3)
      else if (fps < 42) this.qualityLevel = Math.min(MAX_QUALITY_LEVEL, this.qualityLevel + 2)
      else if (fps < 52) this.qualityLevel = Math.min(MAX_QUALITY_LEVEL, this.qualityLevel + 1)
      else if (fps > 58 && this.qualityLevel > 0) this.qualityLevel--
      if (this.qualityLevel !== prevLevel) this.applyRenderScale()
    }

    if (this.phase === 'playing') {
      let remaining = dt
      let guard = 0
      while (remaining > 0.0001 && this.phase === 'playing' && guard++ < 8) {
        const step = Math.min(remaining, 1 / 60)
        this.stepPlaying(step)
        remaining -= step
      }
      this.updateVisuals(dt)
      this.syncRemotePlayers(dt)
    } else if (this.phase === 'menu') {
      this.advanceMenu(dt)
      this.updateVisuals(dt)
      this.syncRemotePlayers(dt)
    } else if (this.phase === 'over') {
      this.advanceOver(dt)
      this.updateVisuals(dt)
      this.syncRemotePlayers(dt)
    }
    this.updateSmoke(dt)
    if (this.phase !== 'menu') this.updateCoinVisuals()
    this.updateGuideVisuals()
    this.updateRival()

    this.updateCamera(dt)
    this.audio.update(this.speed / BOOST_MAX, this.boosting, this.phase === 'playing')

    this.statsAcc += dt
    if (this.statsAcc >= 0.1 && this.phase !== 'menu') {
      this.statsAcc = 0
      if (this.phase === 'playing') this.emitStats()
    }

    // Shadow maps are refreshed at a lower rate than the render loop to save GPU time.
    this.shadowTimer += dt
    if (this.presetApplied && this.shadowTimer >= this.shadowEvery) {
      this.shadowTimer = 0
      this.renderer.shadowMap.needsUpdate = true
    }
    // Post chain (speed blur, selective bloom, ACES output). The lowest quality
    // level renders straight to the canvas so very slow devices stay playable.
    if (this.composer) {
      if (this.speedBlurPass) {
        const blur =
          this.phase === 'menu' || this.phase === 'paused' || this.reducedMotion
            ? 0
            : clamp((this.speed - 40) / 50, 0, 1)
        this.speedBlurPass.uniforms.uStrength.value = blur
      }
      try {
        this.composer.render(dt)
      } catch (error) {
        // Recover to the direct renderer if a post-processing target is unsupported.
        console.warn('[Corniche] Post-processing failed; switching to direct rendering.', error)
        this.composer.dispose()
        this.composer = null
        this.speedBlurPass = null
        this.bloomPass = null
        this.renderer.render(this.scene, this.camera)
      }
    } else {
      this.renderer.render(this.scene, this.camera)
    }
  }

  private onResize = () => {
    if (this.disposed) return
    const w = Math.max(1, this.container.clientWidth || window.innerWidth)
    const h = Math.max(1, this.container.clientHeight || window.innerHeight)
    if (w === this.width && h === this.height) return
    this.width = w
    this.height = h
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h)
    if (this.presetApplied) {
      this.hardwareMaxPr = Math.max(1, this.hardwareMaxDim / Math.max(w, h))
      this.basePr = this.computeBasePr(this.presetConfig(this.preset))
      this.applyRenderScale()
    }
    this.syncComposerSize()
  }

  private onContextLost = (e: Event) => {
    e.preventDefault()
    this.callbacks.onError('ضاع الاتصال بكارت الشاشة. عاود حمّل الصفحة باش تكمل اللعب.')
  }

  destroy() {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.onResize)
    const canvas = this.renderer.domElement
    canvas.removeEventListener('webglcontextlost', this.onContextLost)
    this.audio.dispose()
    this.composer?.dispose()
    this.renderer.dispose()
    if (canvas.parentElement === this.container) this.container.removeChild(canvas)
    if (import.meta.env.DEV) {
      const w = window as unknown as Record<string, unknown>
      if (w.__corniche === this) delete w.__corniche
    }
  }
}
