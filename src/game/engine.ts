import * as THREE from 'three'

import { GameAudio } from './audio'
import { glowTexture, nightEnvTexture, smokeTexture } from './textures'
import type { Control, EngineCallbacks, GameEventKind, Phase, RunResult, Stats, Tone } from './types'
import { buildPlayerCar, createTrafficVariants, type PlayerCar, type TrafficVariant } from './vehicles'
import { TOTAL, World } from './world'

const LANES = [-5.1, -1.7, 1.7, 5.1]
const LANE_SPEEDS = [16.5, 14.5, 17.5, 15.5]
const MAX_X = 5.95
const PLAYER_HALF_W = 0.96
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
  private traffic: TrafficCar[] = []
  private variants: TrafficVariant[] = []
  private coins: Coin[] = []
  private coinMesh!: THREE.InstancedMesh
  private coinGlow!: THREE.Points
  private sparks: Spark[] = []
  private sparkGeo!: THREE.BufferGeometry
  private dummy = new THREE.Object3D()

  private raf = 0
  private lastFrame = 0
  private elapsed = 0
  private statsAcc = 0
  private perfTime = 0
  private perfFrames = 0
  private qualityLevel = 0
  private baseDpr = 1
  private smokeAcc = 0
  private smoke: SmokePuff[] = []
  private width = 1
  private height = 1
  private disposed = false

  phase: Phase = 'menu'
  private controls: Record<Control, boolean> = { left: false, right: false, brake: false, boost: false }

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

  // Checkpoint gate.
  private gateActive = false
  private gatePassed = false
  private gateZ = 0

  // Wave spawning.
  private distanceSinceWave = 0
  private nextWaveGap = 76

  // Camera.
  private camPos = new THREE.Vector3(-2.8, 2.35, 8.0)
  private camLook = new THREE.Vector3(1.6, 1.05, -1.0)
  private curFov = 46

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container
    this.callbacks = callbacks
    this.lowPower = window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 620
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.initRenderer()
    this.initScene()
    this.initPools()
    this.enterMenu()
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
    // No post-processing chain: the scene renders straight to the canvas.
    // Phones skip MSAA; every device caps the pixel ratio to save fill rate.
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.lowPower,
      powerPreference: 'high-performance',
      stencil: false,
    })
    this.baseDpr = Math.min(window.devicePixelRatio || 1, this.lowPower ? 1 : 1.35)
    this.renderer.setPixelRatio(this.baseDpr)
    this.renderer.setSize(this.width, this.height)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.0
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    // Soft shadows for vehicles on the road (low-res for mobile performance).
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.shadowMap.autoUpdate = false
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

    // Night-city environment (baked once into a prefiltered map): neon and
    // lamp colours reflect in the car paint and glass at no per-frame cost.
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromEquirectangular(nightEnvTexture()).texture
    this.scene.environmentIntensity = 0.85
    pmrem.dispose()

    this.world = new World(this.scene)
    this.car = buildPlayerCar()
    // Enable shadow casting for the player car.
    this.car.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true
        obj.receiveShadow = true
      }
    })
    this.scene.add(this.car.root)
  }

  private initPools() {
    this.variants = createTrafficVariants()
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
    this.sparkGeo = sgeo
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
    if (playing && this.speed > 14) {
      this.smokeAcc += dt
      if (this.smokeAcc >= 0.06) {
        this.smokeAcc = 0
        if (this.controls.brake) {
          this.emitSmoke(this.playerX - 1.05, 0.3, 1.9, 0.55, 1.5, 0.5, 0.26, 1.2)
          this.emitSmoke(this.playerX + 1.05, 0.3, 1.9, 0.55, 1.5, 0.5, 0.26, 1.2)
        }
        if (this.boostAmount > 0.35) {
          this.emitSmoke(this.playerX - 0.45, 0.42, 2.75, 0.32, 1.05, 0.34, 0.2, 2.2)
          this.emitSmoke(this.playerX + 0.45, 0.42, 2.75, 0.32, 1.05, 0.34, 0.2, 2.2)
        }
        // Drift smoke when sliding sideways at speed.
        if (this.driftForce > 0.4 && this.speed > 30) {
          this.emitSmoke(this.playerX - 1.05, 0.3, 1.9, 0.45, 1.3, 0.4, 0.22, 1.2)
          this.emitSmoke(this.playerX + 1.05, 0.3, 1.9, 0.45, 1.3, 0.4, 0.22, 1.2)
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

  // Public state for multiplayer sync.
  getMultiplayerState() {
    return {
      x: this.playerX,
      z: 0,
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
      cloned.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true
          obj.receiveShadow = true
        }
      })
      // set initial position
      cloned.root.position.set(p.x, 0, p.z)
      const palette = ['#ff7326', '#4fe8c6', '#ffb347', '#ff6e55', '#6fd6ff', '#ff8fbf', '#b7ffef', '#d4a5ff']
      const color = p.color ?? palette[Math.floor(Math.random() * palette.length)]
      this.remoteCars.set(p.id, { car: cloned, targetX: p.x, targetZ: p.z, targetVx: p.vx, nitro: p.nitro, boosting: p.boosting, boostAmount: p.boostAmount, name: p.name, color })
      this.scene.add(cloned.root)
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
      const predictedX = entry.targetX + entry.targetVx * dt
      const lerpFactor = 1 - Math.exp(-dt * 12)
      entry.car.root.position.x += (predictedX - entry.car.root.position.x) * lerpFactor
      entry.car.root.position.z += (entry.targetZ - entry.car.root.position.z) * lerpFactor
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

  startRun() {
    this.audio.unlock()
    this.audio.play('start')
    this.phase = 'playing'
    this.controls = { left: false, right: false, brake: false, boost: false }
    this.resetRun()
    this.emitStats(true)
  }

  enterMenu() {
    this.phase = 'menu'
    this.controls = { left: false, right: false, brake: false, boost: false }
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
    this.clearTraffic()
    this.spawnMenuTraffic()
    this.clearSparks()
    this.clearSmoke()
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
    this.timeLeft = START_TIME
    this.distance = 0
    this.checkpoint = 0
    this.nextCheckpointAt = 600
    this.bonusScore = 0
    this.coinsCollected = 0
    this.combo = 0
    this.comboTimer = 0
    this.nearMisses = 0
    this.topSpeed = 18 * 3.6
    this.invuln = 0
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
    this.clearCoins()
    this.clearSparks()
    this.clearSmoke()
    this.car.root.position.set(0, 0, 0)
    this.distanceSinceWave = 0
    this.nextWaveGap = 74
    const starts = [-112, -180, -250, -322]
    for (const z of starts) this.spawnWave(z, 0)
  }

  private endRun() {
    if (this.phase === 'over') return
    this.phase = 'over'
    this.timeLeft = 0
    this.boosting = false
    this.boostEmpty = true
    this.invuln = 0
    this.gateActive = false
    this.gatePassed = false
    this.world.setGate(null)
    this.audio.play('over')
    const result: RunResult = {
      score: this.currentScore(),
      distance: Math.floor(this.distance),
      topSpeed: Math.round(this.topSpeed),
      checkpoints: this.checkpoint,
      coins: this.coinsCollected,
      nearMisses: this.nearMisses,
    }
    this.emitStats(true)
    this.callbacks.onEnd(result)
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

  private clearCoins() {
    for (const c of this.coins) c.active = false
  }

  private clearSparks() {
    for (const s of this.sparks) {
      s.life = 0
      s.y = -99
    }
  }

  private spawnMenuTraffic() {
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
      car.group.position.set(car.x, 0, car.z)
    }
  }

  private takeTrafficSlot(): TrafficCar | null {
    for (const car of this.traffic) if (!car.active) return car
    return null
  }

  private spawnWave(z: number, level: number) {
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
      car.group.visible = car.z > CULL_Z
      car.group.position.set(car.x, 0, car.z)
    }

    // A short trail of coins leads through the free lane.
    const coinCount = 3 + (Math.random() < 0.5 ? 1 : 0)
    let placed = 0
    for (let k = 0; k < coinCount && placed < coinCount; k++) {
      const coin = this.coins.find((c) => !c.active)
      if (!coin) break
      coin.active = true
      coin.x = LANES[freeLane]
      coin.z = z + 13 + k * 4.4
      placed++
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
    // Timer.
    this.timeLeft -= dt
    if (this.timeLeft <= 0) {
      this.endRun()
      return
    }
    if (this.timeLeft <= 5.5) {
      const sec = Math.ceil(this.timeLeft)
      if (sec !== this.lastTickSecond) {
        this.lastTickSecond = sec
        this.audio.play('click')
      }
    }

    // Boost / nitro.
    const wantBoost = this.controls.boost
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

    // Throttle. The car accelerates by itself; braking and nitro are the inputs.
    const cruise = CRUISE + Math.min(this.checkpoint, 8) * 1.0
    const targetSpeed = this.boosting ? BOOST_MAX + Math.min(this.checkpoint, 5) * 0.8 : cruise
    let accelForPitch = 0
    if (this.controls.brake) {
      this.speed = Math.max(13, this.speed - 31 * dt)
      accelForPitch = -1
    } else if (this.speed < targetSpeed) {
      const accel = this.boosting ? 25 : Math.max(5, 13.5 - (this.speed / CRUISE) * 4.2)
      this.speed = Math.min(targetSpeed, this.speed + accel * dt)
      accelForPitch = 1
    } else {
      this.speed = Math.max(targetSpeed, this.speed - 8 * dt)
      accelForPitch = -0.25
    }
    this.topSpeed = Math.max(this.topSpeed, this.speed * 3.6)

    // Steering.
    const steerInput = (this.controls.right ? 1 : 0) - (this.controls.left ? 1 : 0)
    const steerMax = this.boosting ? 11.2 : this.controls.brake ? 9.6 : 12.8
    const targetVx = steerInput * steerMax
    this.vx += (targetVx - this.vx) * (1 - Math.exp(-dt * 8.5))

    // Drift: when boosting + steering at high speed, build sideways momentum.
    const driftBuild = Math.abs(steerInput) * (this.boosting ? 1.0 : 0.3) * (this.speed / 40)
    this.driftForce += (driftBuild - this.driftForce) * (1 - Math.exp(-dt * 3.0))
    this.driftForce *= Math.exp(-dt * 1.2)
    // Apply drift as extra lateral velocity.
    const driftVx = steerInput * this.driftForce * 4.5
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
    if (this.phase !== 'playing') return
    this.stepCoins(dt)
    this.stepGate(dt)
    this.stepSparks(dt)

    // Waves keep coming.
    this.distanceSinceWave += this.speed * dt
    if (this.distanceSinceWave >= this.nextWaveGap) {
      this.distanceSinceWave -= this.nextWaveGap
      this.spawnWave(SPAWN_Z, this.checkpoint)
      this.nextWaveGap = Math.max(58, 86 - this.checkpoint * 5.2) + rand(0, 17)
    }

    if (this.timeLeft <= 0) this.endRun()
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
      car.group.position.set(car.x, 0, car.z)
      // Cars deep in the fog are hidden to save draw calls.
      car.group.visible = car.z > CULL_Z

      const dx = Math.abs(car.x - this.playerX)
      const dz = Math.abs(car.z)

      // Collision (with a short grace period after a hit).
      if (!car.collided && this.invuln <= 0 && dz < car.halfL + PLAYER_HALF_L - 0.18 && dx < car.halfW + PLAYER_HALF_W - 0.12) {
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
    const side = this.playerX < car.x ? -1 : 1
    // Shove the other car sideways so the two bodies do not sit inside each other.
    car.x = clamp(car.x + side * 0.7, -6.2, 6.2)
    car.group.position.x = car.x
    this.emitSparks(this.playerX + side * 0.7, 0.7, -1.8, 22)
    for (let i = 0; i < 10; i++) {
      this.emitSmoke(this.playerX + side * 0.7 + rand(-1.1, 1.1), rand(0.4, 1.1), rand(-2.6, -1.2), 0.7, 2.7, rand(0.5, 0.9), 0.4, rand(1.4, 2.8))
    }
    this.emitEvent('crash', 'طرطق!', `-${COLLISION_PENALTY} ثواني`, 'red')
    this.emitStats(true)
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
      if (Math.abs(coin.z) < 1.6 && Math.abs(coin.x - this.playerX) < 1.4) {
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
    this.timeLeft += CHECKPOINT_BONUS
    this.bonusScore += 500
    this.nitro = Math.min(100, this.nitro + 24)
    this.lastTickSecond = -1
    this.audio.play('checkpoint')
    this.emitEvent('checkpoint', 'نقطة تفتيش!', `+${CHECKPOINT_BONUS} ثواني · +500 نقطة`, 'mint')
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
    this.wheelSpin -= (MENU_SPEED * dt) / 0.37
    for (const car of this.traffic) {
      if (!car.active) continue
      car.z += (MENU_SPEED - car.speed) * dt
      if (car.z > 36) car.z -= TOTAL
      car.group.position.set(car.x, 0, car.z)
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
    for (const car of this.traffic) {
      if (!car.active) continue
      car.z += (this.speed - car.speed) * dt
      if (car.z > DESPAWN_Z) {
        car.active = false
        car.group.visible = false
        continue
      }
      car.group.position.set(car.x, 0, car.z)
    }
    for (const coin of this.coins) {
      if (coin.active) {
        coin.z += this.speed * dt
        if (coin.z > 14) coin.active = false
      }
    }
    this.stepSparks(dt)
  }

  /* ------------------------------------------------------------------ */
  /* visuals                                                            */
  /* ------------------------------------------------------------------ */

  private updateVisuals(dt: number) {
    const playing = this.phase === 'playing'
    const over = this.phase === 'over'
    this.car.root.position.x = this.playerX
    const vxNorm = clamp(this.vx / 12.5, -1.15, 1.15)
    const idleBob = this.reducedMotion ? 0 : Math.sin(this.elapsed * 2.2) * 0.008

    this.car.chassis.rotation.z = vxNorm * 0.062 + (over ? 0 : 0)
    this.car.chassis.rotation.y = -vxNorm * 0.05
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
      const y = 1.05 + Math.sin(this.elapsed * 3.2 + c.phase) * 0.12
      this.dummy.position.set(c.x, y, c.z)
      this.dummy.rotation.set(0, this.elapsed * 2.8 + c.phase, 0)
      this.dummy.scale.setScalar(1)
      this.dummy.updateMatrix()
      this.coinMesh.setMatrixAt(i, this.dummy.matrix)
      glowPos.setXYZ(i, c.x, y, c.z)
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
        px = -2.8 + Math.sin(t * 0.22) * 0.28
        py = 2.35 + Math.sin(t * 0.37) * 0.06
        pz = 8.0
        lx = 1.6 + Math.sin(t * 0.19) * 0.12
        ly = 1.05
        lz = -1.0
        fov = 46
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
      py = 3.15 + speedRatio * 0.08
      pz = 8.75 + speedRatio * 0.9 + this.boostAmount * 0.9
      lx = this.playerX * 0.88
      ly = 0.98
      lz = -7.4 - speedRatio * 4.4 - this.boostAmount * 2.0
      fov = 66 + speedRatio * 5 + this.boostAmount * 8
      stiff = 5.5
    } else {
      px = this.playerX * 0.62
      py = 3.02 + speedRatio * 0.08
      pz = 7.5 + speedRatio * 0.85 + this.boostAmount * 1.0
      lx = this.playerX * 0.9
      ly = 1.02
      lz = -7.2 - speedRatio * 4.6 - this.boostAmount * 2.2
      fov = 60 + speedRatio * 5 + this.boostAmount * 9
      stiff = 5.5
    }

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
      distance: Math.floor(this.distance),
      checkpoint: this.checkpoint,
      nextCheckpoint: Math.max(0, Math.ceil(this.nextCheckpointAt - this.distance)),
      nitro: Math.round(this.nitro),
      boosting: this.boosting,
      combo: this.combo,
      comboTime: this.combo > 0 ? clamp(this.comboTimer / COMBO_WINDOW, 0, 1) : 0,
      coins: this.coinsCollected,
      topSpeed: Math.round(this.topSpeed),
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
    if (this.elapsed > 2.0 && this.perfTime > 1.8) {
      const fps = this.perfFrames / this.perfTime
      this.perfTime = 0
      this.perfFrames = 0
      const prevLevel = this.qualityLevel
      if (fps < 40 && this.qualityLevel < 2) {
        this.qualityLevel++
      } else if (fps > 55 && this.qualityLevel > 0) {
        this.qualityLevel--
      }
      if (this.qualityLevel !== prevLevel) {
        const scales = [1, 0.85, 0.72]
        const scale = scales[this.qualityLevel]
        this.renderer.setPixelRatio(Math.max(0.5, this.baseDpr * scale))
      }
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
    this.updateCoinVisuals()

    this.updateCamera(dt)
    this.audio.update(this.speed / BOOST_MAX, this.boosting, this.phase === 'playing')

    this.statsAcc += dt
    if (this.statsAcc >= 0.1 && this.phase !== 'menu') {
      this.statsAcc = 0
      if (this.phase === 'playing') this.emitStats()
    }

    this.renderer.shadowMap.needsUpdate = true
    this.renderer.render(this.scene, this.camera)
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
    this.renderer.dispose()
    if (canvas.parentElement === this.container) this.container.removeChild(canvas)
    if (import.meta.env.DEV) {
      const w = window as unknown as Record<string, unknown>
      if (w.__corniche === this) delete w.__corniche
    }
  }
}
