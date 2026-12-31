import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { applyNoise } from './fx'
import { buildPlayerCar, vehicleBase, vehicleMaterials, type PlayerCar } from './vehicles'

// Vehicle definitions from vehicles.json
export type VehicleId =
  | 'kenney_sedan'
  | 'kenney_hatchback_sports'
  | 'kenney_taxi'
  | 'dacia_logan_inspired_sedan'
  | 'classic_1970_sedan'
  | 'modern_sports_coupe'
  | 'jdm_hatchback'
  | 'luxury_sedan'
  | 'suv'
  | 'muscle_car'
  | 'pickup_truck'
  | 'city_hatchback'
  | 'classic_coupe'
  | 'tevy_five_door_hatchback'
  | 'kenney_sports_hatchback'
  | 'mint_realistic_modern_sedan'
  | 'mint_green_sports_car'
  | 'procedural_default'

export type VehicleSource = 'procedural' | 'glb' | 'glb-yup'

export interface VehicleDefinition {
  id: VehicleId
  displayName: string
  source: VehicleSource
  modelPath?: string
  accessoryPath?: string
  wheelPath?: string
  color?: string
}

/**
 * Vehicle catalogue based on vehicles.json.
 * Keeps procedural buildPlayerCar as the default fallback.
 */
const localAsset = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`

export const VEHICLE_CATALOGUE: VehicleDefinition[] = [
  {
    id: 'kenney_sedan',
    displayName: 'سيدان Kenney',
    source: 'glb-yup',
    modelPath: localAsset('assets/vehicles/models/kenney_sedan.glb'),
    wheelPath: localAsset('assets/vehicles/models/kenney_wheel_default.glb'),
    color: '#dce3e8',
  },
  {
    id: 'kenney_hatchback_sports',
    displayName: 'هاتشباك رياضية',
    source: 'glb-yup',
    modelPath: localAsset('assets/vehicles/models/kenney_hatchback_sports.glb'),
    accessoryPath: localAsset('assets/vehicles/models/kenney_spoiler_a.glb'),
    wheelPath: localAsset('assets/vehicles/models/kenney_wheel_racing.glb'),
    color: '#d65b46',
  },
  {
    id: 'kenney_taxi',
    displayName: 'طاكسي المدينة',
    source: 'glb-yup',
    modelPath: localAsset('assets/vehicles/models/kenney_taxi.glb'),
    wheelPath: localAsset('assets/vehicles/models/kenney_wheel_default.glb'),
    color: '#e5c34a',
  },
  {
    id: 'mint_realistic_modern_sedan',
    displayName: 'سيدان واقعية حديثة',
    source: 'glb-yup',
    modelPath: 'https://cdn.mint.gg/owned-artifacts/a60a5a2cef62fb81063937cdadca51d8dce06bd6f2336c466f22bbfd9282a922',
    color: '#dce3e8',
  },
  {
    id: 'mint_green_sports_car',
    displayName: 'كوبيه رياضية خضراء',
    source: 'glb-yup',
    modelPath: 'https://cdn.mint.gg/owned-artifacts/dd322a70526f19c1f472436d7f3bd9631d969debb5148809449bf6fc7a8a858e',
    color: '#218c65',
  },
  {
    id: 'dacia_logan_inspired_sedan',
    displayName: 'سيدان عائلية (لوجان ستايل)',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/dacia_logan_inspired_sedan.glb'),
    color: '#ff7326',
  },
  {
    id: 'classic_1970_sedan',
    displayName: 'سيدان كلاسيكية 1970',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/classic_1970_sedan.glb'),
    color: '#3b79b9',
  },
  {
    id: 'modern_sports_coupe',
    displayName: 'كوبيه رياضية عصرية',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/modern_sports_coupe.glb'),
    color: '#b8c2d0',
  },
  {
    id: 'jdm_hatchback',
    displayName: 'هاتشباك يابانية رياضية',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/jdm_hatchback.glb'),
    color: '#7457b4',
  },
  {
    id: 'luxury_sedan',
    displayName: 'سيدان فخمة',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/luxury_sedan.glb'),
    color: '#bf4a42',
  },
  {
    id: 'suv',
    displayName: 'سيارة SUV عائلية',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/suv.glb'),
    color: '#dfd1b3',
  },
  {
    id: 'muscle_car',
    displayName: 'عضلات كلاسيكية',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/muscle_car.glb'),
    color: '#2f9289',
  },
  {
    id: 'pickup_truck',
    displayName: 'بيكاب 4x4',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/pickup_truck.glb'),
    color: '#d6c198',
  },
  {
    id: 'city_hatchback',
    displayName: 'هاتشباك مدينة صغيرة',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/city_hatchback.glb'),
    color: '#337d8f',
  },
  {
    id: 'classic_coupe',
    displayName: 'كوبيه فينتاج',
    source: 'glb',
    modelPath: localAsset('assets/vehicles/models/classic_coupe.glb'),
    color: '#bf4a42',
  },
  {
    id: 'tevy_five_door_hatchback',
    displayName: '5-door city hatchback (CC0)',
    source: 'glb-yup',
    modelPath: 'https://tevy.dev/models/hatchback/v1/lod2.glb',
    color: '#d34c48',
  },
  {
    id: 'kenney_sports_hatchback',
    displayName: 'Sports hatchback (CC0)',
    source: 'glb-yup',
    modelPath: 'https://www.getcarve.app/assets/car-hatchback-sports.glb',
    color: '#4f879b',
  },
  {
    id: 'procedural_default',
    displayName: 'Default procedural car',
    source: 'procedural',
    color: '#ff7326',
  },
]

/* ------------------------------------------------------------------ */
/* GLB import                                                          */
/* ------------------------------------------------------------------ */

/**
 * The starter-pack GLB files are exported Z-up: +X is the front of the car,
 * +Y is the width and +Z is up. The game is Y-up with the front at -Z.
 * This basis maps: model +X -> game -Z, model +Z -> game +Y, model +Y -> game -X.
 */
const ORIENT = new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, -1),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0),
)

/** Length of the procedural player car (metres); GLB cars are scaled to match. */
const TARGET_LENGTH = 4.4
/** In model space the body is narrower than 0.95; the wheels stick out past it. */
const WHEEL_SPLIT_Y = 0.95
const WHEEL_SPLIT_Z = 0.85

interface PreparedWheel {
  geometry: THREE.BufferGeometry
  center: THREE.Vector3
  front: boolean
}

interface PreparedGlb {
  body: THREE.BufferGeometry
  /** Ordered front-left, front-right, rear-left, rear-right. */
  wheels: PreparedWheel[]
  /** Body + wheels baked into one mesh, used by the light traffic cars. */
  combined: THREE.BufferGeometry
}

interface Soup {
  pos: number[]
  col: number[]
}

function emptySoup(): Soup {
  return { pos: [], col: [] }
}

function colorScale(attr: THREE.BufferAttribute): number {
  if (!attr.normalized) return 1
  if (attr.array instanceof Uint8Array) return 1 / 255
  if (attr.array instanceof Uint16Array) return 1 / 65535
  return 1
}

function makeGeometry(soup: Soup): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(soup.pos, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(soup.col, 3))
  return geo
}

/**
 * Parse one GLB file, split the baked wheels from the body, orient the
 * geometry into game space, normalise its size and sit it on the road.
 * Geometry is converted to plain triangles with flat normals.
 */
async function prepareGlb(modelPath: string): Promise<PreparedGlb> {
  const gltf = await new GLTFLoader().loadAsync(modelPath)
  gltf.scene.updateMatrixWorld(true)

  const body = emptySoup()
  const buckets = new Map<string, Soup & { front: boolean }>()
  const v = new THREE.Vector3()

  gltf.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    const geo = mesh.geometry
    const posA = geo.getAttribute('position') as THREE.BufferAttribute | undefined
    if (!posA) return
    const colA = geo.getAttribute('color') as THREE.BufferAttribute | undefined
    const cScale = colA ? colorScale(colA) : 1
    const index = geo.getIndex()
    const triCount = Math.floor((index ? index.count : posA.count) / 3)
    const matrix = mesh.matrixWorld

    for (let t = 0; t < triCount; t++) {
      let isWheel = true
      const pts: THREE.Vector3[] = []
      const cols: number[] = []
      for (let k = 0; k < 3; k++) {
        const i = index ? index.getX(t * 3 + k) : t * 3 + k
        v.fromBufferAttribute(posA, i).applyMatrix4(matrix)
        pts.push(v.clone())
        if (colA) cols.push(colA.getX(i) * cScale, colA.getY(i) * cScale, colA.getZ(i) * cScale)
        else cols.push(1, 1, 1)
        if (Math.abs(v.y) <= WHEEL_SPLIT_Y || v.z >= WHEEL_SPLIT_Z) isWheel = false
      }

      if (isWheel) {
        const cx = (pts[0].x + pts[1].x + pts[2].x) / 3
        const cy = (pts[0].y + pts[1].y + pts[2].y) / 3
        const front = cx > 0
        const key = `${front ? 'f' : 'r'}${cy > 0 ? 'l' : 'r'}`
        let bucket = buckets.get(key)
        if (!bucket) {
          bucket = { ...emptySoup(), front }
          buckets.set(key, bucket)
        }
        for (const p of pts) bucket.pos.push(p.x, p.y, p.z)
        bucket.col.push(cols[0], cols[1], cols[2], cols[3], cols[4], cols[5], cols[6], cols[7], cols[8])
      } else {
        for (const p of pts) body.pos.push(p.x, p.y, p.z)
        body.col.push(cols[0], cols[1], cols[2], cols[3], cols[4], cols[5], cols[6], cols[7], cols[8])
      }
    }
  })

  const bodyGeo = makeGeometry(body)
  bodyGeo.applyMatrix4(ORIENT)

  const wheelGeos: PreparedWheel[] = []
  for (const bucket of buckets.values()) {
    const geo = makeGeometry(bucket)
    geo.applyMatrix4(ORIENT)
    geo.computeBoundingBox()
    const center = geo.boundingBox!.getCenter(new THREE.Vector3())
    geo.translate(-center.x, -center.y, -center.z)
    wheelGeos.push({ geometry: geo, center, front: bucket.front })
  }

  // Combined bounds decide the scale (length = TARGET_LENGTH) and grounding.
  const combined = new THREE.Box3()
  bodyGeo.computeBoundingBox()
  combined.copy(bodyGeo.boundingBox!)
  for (const w of wheelGeos) {
    w.geometry.computeBoundingBox()
    const wb = w.geometry.boundingBox!
    combined.expandByPoint(new THREE.Vector3(w.center.x + wb.min.x, w.center.y + wb.min.y, w.center.z + wb.min.z))
    combined.expandByPoint(new THREE.Vector3(w.center.x + wb.max.x, w.center.y + wb.max.y, w.center.z + wb.max.z))
  }
  const size = combined.getSize(new THREE.Vector3())
  const scale = TARGET_LENGTH / Math.max(0.1, size.z)
  const tx = -((combined.min.x + combined.max.x) / 2) * scale
  const ty = -combined.min.y * scale
  const tz = -((combined.min.z + combined.max.z) / 2) * scale

  bodyGeo.scale(scale, scale, scale)
  bodyGeo.translate(tx, ty, tz)
  bodyGeo.computeVertexNormals()

  for (const w of wheelGeos) {
    w.geometry.scale(scale, scale, scale)
    w.geometry.computeVertexNormals()
    w.center.set(w.center.x * scale + tx, w.center.y * scale + ty, w.center.z * scale + tz)
  }
  wheelGeos.sort((a, b) => Number(b.front) - Number(a.front))

  // Traffic cars do not need turning wheels, so bake body + wheels into one
  // mesh: every rival then costs a single draw call for its geometry.
  const combinedParts: THREE.BufferGeometry[] = [bodyGeo]
  for (const w of wheelGeos) {
    const g = w.geometry.clone()
    g.translate(w.center.x, w.center.y, w.center.z)
    combinedParts.push(g)
  }
  const combinedGeo = mergeGeometries(combinedParts, false)
  for (const g of combinedParts.slice(1)) g.dispose()
  if (!combinedGeo) throw new Error(`Could not merge vehicle geometry for ${modelPath}`)
  combinedGeo.computeBoundingSphere()

  return {
    body: bodyGeo,
    wheels: wheelGeos.map(({ geometry, center, front }) => ({ geometry, center, front })),
    combined: combinedGeo,
  }
}

const templateCache = new Map<string, Promise<PreparedGlb>>()

function getGlbTemplate(modelPath: string): Promise<PreparedGlb> {
  let hit = templateCache.get(modelPath)
  if (!hit) {
    hit = prepareGlb(modelPath)
    hit.catch(() => templateCache.delete(modelPath))
    templateCache.set(modelPath, hit)
  }
  return hit
}

let glbCarMaterial: THREE.MeshPhysicalMaterial | null = null

function glbPaint(): THREE.MeshPhysicalMaterial {
  if (!glbCarMaterial) {
    // High-poly GLB body with a full clear coat: glossy lacquer layer over the
    // baked colour, warm dusk reflections, plus subtle procedural colour noise.
    glbCarMaterial = applyNoise(
      new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.34,
        metalness: 0.42,
        clearcoat: 1.0,
        clearcoatRoughness: 0.045,
        envMapIntensity: 1.45,
      }),
      1.4,
      0.04,
    )
  }
  return glbCarMaterial
}

/**
 * Build a PlayerCar from a GLB vehicle. The GLB body keeps its baked vertex
 * colours; wheels are split out as real spinning/steering groups, and the
 * shared light pools, glows, flames and blob shadow come from the procedural
 * kit so the night look stays consistent. Loading errors are surfaced.
 */
export async function buildPlayerCarFromGLB(
  modelPath: string,
): Promise<PlayerCar> {
  let tpl: PreparedGlb
  try {
    tpl = await getGlbTemplate(modelPath)
  } catch (err) {
    console.error(`Could not load GLB vehicle ${modelPath}.`, err)
    throw new Error(`تعذر تحميل موديل السيارة: ${modelPath}`, { cause: err })
  }

  const m = vehicleMaterials()
  const b = vehicleBase()
  const root = new THREE.Group()
  const chassis = new THREE.Group()
  root.add(chassis)

  const paint = glbPaint()
  const body = new THREE.Mesh(tpl.body, paint)
  body.castShadow = true
  body.receiveShadow = true
  chassis.add(body)

  // Wheels: front-left, front-right, rear-left, rear-right.
  const wheels: PlayerCar['wheels'] = []
  for (const w of tpl.wheels) {
    const steer = new THREE.Group()
    steer.position.copy(w.center)
    const spin = new THREE.Group()
    const mesh = new THREE.Mesh(w.geometry, paint)
    mesh.castShadow = true
    spin.add(mesh)
    steer.add(spin)
    chassis.add(steer)
    wheels.push({ steer, spin })
  }

  const tailMat = m.tail.clone()
  const tailGlowMat = m.tailGlow.clone()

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

  // Nitro exhaust flames.
  const flames: THREE.Mesh[] = []
  for (const x of [-0.45, 0.45]) {
    const flame = new THREE.Mesh(b.cone, m.flame)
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

  // Blob shadow and road light pools stay flat under the car.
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

/**
 * Detach named GLB wheel meshes into steering and spin pivots without changing
 * their authored local transforms. Kenney vehicles export four separate wheels.
 */
async function separateAnimatedWheels(
  model: THREE.Object3D,
  wheelPath?: string,
): Promise<PlayerCar['wheels']> {
  const nodes: THREE.Object3D[] = []
  model.traverse((obj) => {
    if (obj !== model && /wheel/i.test(obj.name) && (obj as THREE.Mesh).isMesh) nodes.push(obj)
  })
  nodes.sort((a, b) => {
    const front = Number(/front/i.test(b.name)) - Number(/front/i.test(a.name))
    return front || a.name.localeCompare(b.name)
  })

  // Rebuild four independent wheel rigs from Kenney's swappable wheel parts.
  // If an optional part is unavailable, preserve the original wheel mesh.
  let wheelTemplate: THREE.Object3D | null = null
  if (wheelPath) {
    try {
      const loaded = await new GLTFLoader().loadAsync(wheelPath)
      wheelTemplate = loaded.scene
    } catch (error) {
      console.warn('[Corniche] Optional Kenney wheel kit could not be loaded; retaining authored wheels.', error)
    }
  }

  const wheels: PlayerCar['wheels'] = []
  for (const node of nodes) {
    const parent = node.parent
    if (!parent) continue
    const steer = new THREE.Group()
    const spin = new THREE.Group()
    steer.name = `${node.name}-steer`
    spin.name = `${node.name}-spin`
    steer.position.copy(node.position)
    steer.quaternion.copy(node.quaternion)
    steer.scale.copy(node.scale)

    parent.remove(node)
    if (wheelTemplate) {
      spin.add(wheelTemplate.clone(true))
    } else {
      node.position.set(0, 0, 0)
      node.quaternion.identity()
      node.scale.set(1, 1, 1)
      spin.add(node)
    }
    steer.add(spin)
    parent.add(steer)
    wheels.push({ steer, spin })
  }
  return wheels
}

/**
 * Load a native Y-up GLB, preserve its PBR materials, and extract real wheel pivots.
 * CC0 vehicle assets use +Z as their forward axis; Corniche drives toward -Z.
 */
export async function buildPlayerCarFromYUpGLB(
  modelPath: string,
  accessoryPath?: string,
  wheelPath?: string,
): Promise<PlayerCar> {
  let gltf: Awaited<ReturnType<GLTFLoader['loadAsync']>>
  try {
    gltf = await new GLTFLoader().loadAsync(modelPath)
  } catch (err) {
    console.error(`Could not load Y-up GLB vehicle ${modelPath}.`, err)
    throw new Error(`تعذر تحميل موديل السيارة: ${modelPath}`, { cause: err })
  }

  const root = new THREE.Group()
  const chassis = new THREE.Group()
  root.add(chassis)
  const model = gltf.scene
  model.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(model)
  const size = bounds.getSize(new THREE.Vector3())
  const center = bounds.getCenter(new THREE.Vector3())
  const scale = TARGET_LENGTH / Math.max(0.1, size.z)
  model.scale.setScalar(scale)
  model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale)
  const wheels = await separateAnimatedWheels(model, wheelPath)
  chassis.rotation.y = Math.PI
  chassis.add(model)

  if (accessoryPath) {
    try {
      const accessory = await new GLTFLoader().loadAsync(accessoryPath)
      const spoiler = accessory.scene
      spoiler.scale.setScalar(scale)
      spoiler.position.set(0, size.y * scale * 0.73, -size.z * scale * 0.43)
      spoiler.name = 'kitbash-rear-spoiler'
      spoiler.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true }
      })
      chassis.add(spoiler)
    } catch (error) {
      console.warn('[Corniche] Optional Kenney spoiler could not be loaded.', error)
    }
  }

  const m = vehicleMaterials()
  const b = vehicleBase()
  const tailMat = m.tail.clone()
  const tailGlowMat = m.tailGlow.clone()
  for (const x of [-0.68, 0.68]) {
    const glow = new THREE.Sprite(tailGlowMat)
    glow.position.set(x, 0.73, 2.42)
    glow.scale.set(0.78, 0.5, 1)
    chassis.add(glow)
  }
  for (const x of [-0.62, 0.62]) {
    const glow = new THREE.Sprite(m.headGlow)
    glow.position.set(x, 0.68, -2.34)
    glow.scale.set(1.1, 0.95, 1)
    chassis.add(glow)
  }
  const flames: THREE.Mesh[] = []
  for (const x of [-0.45, 0.45]) {
    const flame = new THREE.Mesh(b.cone, m.flame)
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

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (mesh.isMesh) {
      mesh.castShadow = true
      mesh.receiveShadow = true
    }
  })
  return { root, chassis, wheels, flames, flameGlow, tailMat, tailGlowMat }
}

let trafficShadowGeo: THREE.PlaneGeometry | null = null

/**
 * Light traffic car built from any bundled GLB vehicle definition: body and
 * wheels merged into one mesh, plus a shared blob shadow and tail glow.
 * External model failures are propagated; primitive box cars are never shown.
 */
export async function buildTrafficCarFromDefinition(vehicle: VehicleDefinition): Promise<THREE.Group> {
  const m = vehicleMaterials()
  if (vehicle.source === 'glb-yup' && vehicle.modelPath) {
    const car = await buildPlayerCarFromYUpGLB(vehicle.modelPath, vehicle.accessoryPath, vehicle.wheelPath)
    for (const flame of car.flames) flame.visible = false
    car.flameGlow.visible = false
    return car.root
  }
  if (vehicle.source === 'glb' && vehicle.modelPath) {
    try {
      const tpl = await getGlbTemplate(vehicle.modelPath)
      const group = new THREE.Group()
      const body = new THREE.Mesh(tpl.combined, glbPaint())
      body.castShadow = true
      body.receiveShadow = true
      group.add(body)
      if (!trafficShadowGeo) trafficShadowGeo = new THREE.PlaneGeometry(3.3, 5.8)
      const shadow = new THREE.Mesh(trafficShadowGeo, m.shadow)
      shadow.rotation.x = -Math.PI / 2
      shadow.position.y = 0.03
      shadow.renderOrder = 2
      group.add(shadow)
      const glow = new THREE.Sprite(m.tailGlow)
      glow.position.set(0, 0.72, 2.42)
      glow.scale.set(2.5, 1.0, 1)
      group.add(glow)
      return group
    } catch (err) {
      console.warn(`Could not load GLB traffic ${vehicle.modelPath}.`, err)
      throw new Error(`تعذر تحميل موديل مركبة المرور: ${vehicle.modelPath}`, { cause: err })
    }
  }
  throw new Error(`مركبة المرور بلا ملف GLB صالح: ${vehicle.id}`)
}

/**
 * Build a PlayerCar from a vehicle definition (GLB or procedural).
 */
export async function buildPlayerCarFromDefinition(vehicle: VehicleDefinition): Promise<PlayerCar> {
  if (vehicle.source === 'glb-yup' && vehicle.modelPath) {
    return await buildPlayerCarFromYUpGLB(vehicle.modelPath, vehicle.accessoryPath, vehicle.wheelPath)
  }
  if (vehicle.source === 'glb' && vehicle.modelPath) {
    return await buildPlayerCarFromGLB(vehicle.modelPath)
  }
  return buildPlayerCar(vehicle.color ?? '#ff7326')
}

/**
 * Get a vehicle definition by ID from the catalogue.
 */
export function getVehicleDefinition(id: VehicleId): VehicleDefinition | undefined {
  return VEHICLE_CATALOGUE.find((v) => v.id === id)
}

/**
 * Get the default bundled GLB vehicle definition.
 */
export function getDefaultVehicle(): VehicleDefinition {
  return VEHICLE_CATALOGUE.find((v) => v.id === 'kenney_sedan')!
}
