import * as THREE from 'three'

import asphaltPhoto from '../assets/asphalt.webp'
import pavingPhoto from '../assets/paving.webp'
import {
  checkpointTexture,
  facadeTexture,
  glowTexture,
  moonTexture,
  photoTexture,
  poolTexture,
  shaftTexture,
  signTexture,
} from './textures'
import { combine, type Part } from './vehicles'

export const TOTAL = 480
const SEG_LEN = 120
const SEG_COUNT = 4
const SCENERY_WRAP = 70
const ROAD_WRAP = 90
const MOON_DIR = new THREE.Vector3(-30, 58, -46).normalize()
const FOG_COLOR = 0x0b1630
const FOG_NEAR = 95
const FOG_FAR = 390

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
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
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
}

export class World {
  readonly gate = new THREE.Group()
  private scene: THREE.Scene
  private road: Mover[] = []
  private blocks: Mover[] = []
  private skyline: Mover[] = []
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
  private dummy = new THREE.Object3D()
  private time = 0

  constructor(scene: THREE.Scene) {
    this.scene = scene
    scene.fog = new THREE.Fog(FOG_COLOR, FOG_NEAR, FOG_FAR)
    this.buildSky()
    this.buildLights()
    this.buildSea()
    this.buildRoad()
    this.buildLamps()
    this.buildPalms()
    this.buildBuildings()
    this.buildSkyline()
    this.buildGate()
    this.buildSpeedLines()
    this.update(0, 0, 0, 0)
  }

  /* ---------------- sky & light ---------------- */

  private buildSky() {
    const uniforms = {
      uTop: { value: new THREE.Color('#02040d') },
      uMid: { value: new THREE.Color('#071128') },
      uHorizon: { value: new THREE.Color('#3a2040') },
      uGlow: { value: new THREE.Color('#b34f3f') },
      uMoonDir: { value: new THREE.Vector3(-0.22, 0.28, -0.93).normalize() },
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
        uniform vec3 uMoonDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.24, h));
          col = mix(col, uTop, smoothstep(0.16, 0.72, h));
          float band = exp(-max(h, 0.0) * 16.0);
          col += uGlow * band * 0.34;
          float m = max(dot(d, uMoonDir), 0.0);
          col += vec3(0.42, 0.33, 0.36) * pow(m, 22.0) * 0.55;
          if (h < 0.0) col = mix(col, uMid * 0.45, smoothstep(0.0, -0.25, h));
          gl_FragColor = vec4(col, 1.0);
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
        size: 2.4,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        fog: false,
      }),
    )
    stars.frustumCulled = false
    stars.renderOrder = -9
    this.scene.add(stars)

    // Moon + halo.
    const moon = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: moonTexture(), transparent: true, depthWrite: false, fog: false, toneMapped: false }),
    )
    moon.position.set(-145, 185, -612)
    moon.scale.set(74, 74, 1)
    moon.renderOrder = -8
    this.scene.add(moon)

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: '#ffd9a0',
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    )
    halo.position.set(-147, 185, -618)
    halo.scale.set(260, 260, 1)
    halo.renderOrder = -9
    this.scene.add(halo)
  }

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight('#7f9ae0', '#1c1426', 0.5))

    const moonLight = new THREE.DirectionalLight('#a9c3ff', 1.15)
    moonLight.position.copy(MOON_DIR).multiplyScalar(100)
    moonLight.castShadow = true
    moonLight.shadow.mapSize.set(512, 512)
    moonLight.shadow.camera.near = 10
    moonLight.shadow.camera.far = 200
    moonLight.shadow.camera.left = -40
    moonLight.shadow.camera.right = 40
    moonLight.shadow.camera.top = 40
    moonLight.shadow.camera.bottom = -40
    moonLight.shadow.bias = -0.0005
    moonLight.shadow.normalBias = 0.02
    this.scene.add(moonLight)

    // One warm light from the city side: enough to light roofs and cars,
    // without the cost of a third directional light.
    const warmLight = new THREE.DirectionalLight('#ffab6d', 0.52)
    warmLight.position.set(9, 13, 28)
    this.scene.add(warmLight)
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
          vec3 deep = mix(vec3(0.012, 0.03, 0.075), vec3(0.008, 0.05, 0.12), smoothstep(0.35, 1.0, vUv.x));
          deep = mix(deep, vec3(0.18, 0.085, 0.11), smoothstep(0.72, 1.0, vUv.y) * 0.55);
          float band = exp(-pow((vUv.x - 0.73) / 0.075, 2.0));
          float ripple = sin(vUv.y * 640.0 - t * 5.2 + sin(vUv.x * 90.0 + t * 1.4) * 1.8);
          ripple = smoothstep(0.66, 0.98, ripple * 0.5 + 0.5);
          float glint = band * ripple * (0.5 + 0.35 * sin(t * 2.1 + vUv.y * 30.0));
          vec3 col = deep + vec3(1.0, 0.64, 0.36) * glint * 0.42;
          float horizon = smoothstep(0.9, 1.0, vUv.y);
          col = mix(col, vec3(0.24, 0.12, 0.16), horizon * 0.45);
          gl_FragColor = vec4(col, 1.0);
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
    // Photoscanned CC0 textures (Poly Haven) with a cool night tint.
    const roadMat = new THREE.MeshLambertMaterial({
      map: photoTexture(asphaltPhoto, 2, 16),
      color: '#e6eeff',
    })
    const paveMat = new THREE.MeshLambertMaterial({
      map: photoTexture(pavingPhoto, 2, 28),
      color: '#93a2c4',
    })
    const curbMat = new THREE.MeshLambertMaterial({ color: '#6b788c' })
    const railMat = new THREE.MeshLambertMaterial({ color: '#2a3e5a' })
    const dashMat = new THREE.MeshLambertMaterial({
      color: '#e9d6ad',
      emissive: '#a37e45',
      emissiveIntensity: 0.42,
    })

    const roadGeo = new THREE.BoxGeometry(14.4, 0.2, SEG_LEN)
    const walkLeft = new THREE.BoxGeometry(5.0, 0.28, SEG_LEN)
    const walkRight = new THREE.BoxGeometry(6.0, 0.28, SEG_LEN)
    const curbGeo = new THREE.BoxGeometry(0.24, 0.32, SEG_LEN)

    // Railing along the sea edge: posts + two rails, merged once.
    const postGeo = new THREE.BoxGeometry(0.07, 1.05, 0.07)
    const railGeo = new THREE.BoxGeometry(0.08, 0.08, SEG_LEN)
    const railParts = [
      { geo: railGeo, pos: [0, 1.18, 0] as [number, number, number] },
      { geo: railGeo, pos: [0, 0.84, 0] as [number, number, number] },
      { geo: railGeo, pos: [0, 0.5, 0] as [number, number, number] },
    ]
    for (let k = 0; k < 30; k++) {
      railParts.push({ geo: postGeo, pos: [0, 0.66, -58 + k * 4] as [number, number, number] })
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

    for (let i = 0; i < SEG_COUNT; i++) {
      const group = new THREE.Group()
      const road = new THREE.Mesh(roadGeo, roadMat)
      road.position.y = -0.1
      road.receiveShadow = true
      const left = new THREE.Mesh(walkLeft, paveMat)
      left.position.set(-9.7, 0, 0)
      const right = new THREE.Mesh(walkRight, paveMat)
      right.position.set(10.2, 0, 0)
      const curbL = new THREE.Mesh(curbGeo, curbMat)
      curbL.position.set(-7.32, 0.01, 0)
      const curbR = new THREE.Mesh(curbGeo, curbMat)
      curbR.position.set(7.32, 0.01, 0)
      const railing = new THREE.Mesh(railingGeo, railMat)
      railing.position.set(-13.25, 0.14, 0)
      group.add(road, left, right, curbL, curbR, railing, makeMarkings())
      const z = 30 - i * SEG_LEN
      group.position.z = z
      this.scene.add(group)
      this.road.push({ obj: group, z })
    }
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
    const poleMat = new THREE.MeshLambertMaterial({ color: '#30425e' })
    const bulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffd49a').multiplyScalar(2.1),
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
      this.dummy.position.set(lamp.x, 0.14, lamp.z)
      this.dummy.rotation.set(0, lamp.rotY, 0)
      this.dummy.scale.setScalar(1)
      this.dummy.updateMatrix()
      this.lampPoles.setMatrixAt(i, this.dummy.matrix)

      const headX = lamp.x + (lamp.side === 1 ? -2.25 : 2.25)
      this.dummy.position.set(headX, 6.31, lamp.z)
      this.dummy.rotation.set(0, 0, 0)
      this.dummy.scale.setScalar(1)
      this.dummy.updateMatrix()
      this.lampBulbs.setMatrixAt(i, this.dummy.matrix)

      this.dummy.position.set(headX * 0.9, 0.047, lamp.z + 1.5)
      this.dummy.scale.set(15, 1, 22)
      this.dummy.updateMatrix()
      this.lampPools.setMatrixAt(i, this.dummy.matrix)

      this.dummy.position.set(headX, 6.2, lamp.z)
      this.dummy.scale.set(2.6, 5.7, 3.4)
      this.dummy.updateMatrix()
      this.lampBeams.setMatrixAt(i, this.dummy.matrix)

      pos.setXYZ(i, headX, 6.15, lamp.z)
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

    const trunkMat = new THREE.MeshLambertMaterial({ color: '#4b3a2e' })
    // Unlit frond shader with a cheap translucency term: leaves glow when the
    // moon sits behind them from the camera's point of view.
    const frondMat = new THREE.ShaderMaterial({
      uniforms: {
        uLightDir: { value: MOON_DIR },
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
      this.dummy.position.set(p.x, 0.14, p.z)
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
    const heights = [24, 36, 19, 43, 28, 39, 23, 47, 21, 33, 41, 27]
    const roofMat = new THREE.MeshLambertMaterial({ color: '#0d1a30' })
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

    for (let i = 0; i < 12; i++) {
      const group = new THREE.Group()
      const h = heights[i]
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

      const z = 40 - i * 40
      group.position.set(0, 0.14, z)
      this.scene.add(group)
      this.blocks.push({ obj: group, z })
    }
  }

  private buildSkyline() {
    const rnd = mulberry(77031)
    const heights = [44, 30, 62, 38, 52, 34, 72, 40, 56, 32, 48, 36, 64]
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
    for (let i = 0; i < 13; i++) {
      const group = new THREE.Group()
      const h = heights[i]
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
      group.position.set(-102 - rnd() * 34, -0.5, 20 - i * 40)
      this.scene.add(group)
      this.skyline.push({ obj: group, z: group.position.z })
    }
  }

  /* ---------------- checkpoint ---------------- */

  private buildGate() {
    const steel = new THREE.MeshLambertMaterial({ color: '#12293f' })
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
    const count = 1200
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

  setTimeOfDay(t: number) {
    // t in [0, 1]: 0 = night, 0.5 = dawn/dusk, 1 = day
    const nightFog = new THREE.Color(0x0b1630)
    const dayFog = new THREE.Color(0x87ceeb)
    const fogColor = nightFog.clone().lerp(dayFog, t * 0.6)
    this.scene.fog = new THREE.Fog(fogColor.getHex(), FOG_NEAR, FOG_FAR)
  }

  setGate(z: number | null) {
    if (z === null) {
      this.gate.visible = false
      return
    }
    this.gate.visible = true
    this.gate.position.z = z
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
      color: '#c4f6ff',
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
      const len = s.len * (1 + boost * 4.2)
      const j = i * 6
      arr[j] = s.x
      arr[j + 1] = s.y
      arr[j + 2] = s.z
      arr[j + 3] = s.x
      arr[j + 4] = s.y
      arr[j + 5] = s.z - len
    }
    this.speedGeo.getAttribute('position').needsUpdate = true
    this.speedMat.opacity = 0.05 + boost * 0.5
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
      seg.obj.position.z = seg.z
    }
    for (const b of this.blocks) {
      b.z += dz
      if (b.z > SCENERY_WRAP) b.z -= TOTAL
      b.obj.position.z = b.z
    }
    for (const s of this.skyline) {
      s.z += dz
      if (s.z > SCENERY_WRAP) s.z -= TOTAL
      s.obj.position.z = s.z
    }
    this.updateLamps(dz)
    this.updatePalms(dz)
    this.updateSpeedLines(dt, speed, boost)
    this.updateRain(dt, speed)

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
