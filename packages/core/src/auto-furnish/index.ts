import {
  area,
  containsPoint,
  difference,
  intersection,
  type MultiPolygon,
  type Ring,
  union,
} from '../lib/polygon-boolean'
import { generateId } from '../schema/base'

export interface AutoFurnishOptions {
  /** Only furnish levels that currently have zero `item` children (default `true`). */
  onlyIfEmpty?: boolean
}

export interface AutoFurnishResult {
  placedCount: number
  furnishedLevels: number
  countsByLevel: Record<string, number>
}

type NodeRecord = Record<string, Record<string, unknown>>

type FurnSpec = {
  type: string
  fallbacks?: string[]
  wallPref:
    | 'longest_solid'
    | 'longest_solid_living'
    | 'away_from_door_solid'
    | 'near_entry_side'
    | 'corner_pack_solid'
    | 'free_solid'
    | 'window_or_solid'
    | 'window_wall'
    | 'opposite_door'
    | 'opposite_sofa'
    | 'perpendicular_wall'
    | 'beside_bed'
    | 'in_front_of_sofa'
    | 'centroid'
  sideClear?: number
  frontClear?: number
  blocksWindow?: boolean
  scale?: [number, number, number]
  label?: string
}

type EdgeInfo = {
  p1: [number, number]
  p2: [number, number]
  mid: [number, number]
  length: number
  tx: number
  tz: number
  nx: number
  nz: number
  rotY: number
  hasWallBack: boolean
  hasDoor: boolean
  hasWindow: boolean
  isSolid: boolean
}

type PlacedItem = {
  type: string
  label: string
  x: number
  y: number
  z: number
  rotY: number
  w: number
  d: number
  scale: [number, number, number]
}

const ASSET_MAP: Record<
  string,
  { id: string; label: string; w: number; h: number; d: number; category: string }
> = {
  bed_queen: {
    id: 'terrum-bed-queen',
    label: 'Queen Bed',
    w: 1.8,
    h: 1.36,
    d: 2.0,
    category: 'furniture',
  },
  bed_double: {
    id: 'terrum-bed-double',
    label: 'Double Bed',
    w: 1.5,
    h: 1.36,
    d: 2.0,
    category: 'furniture',
  },
  side_table: {
    id: 'terrum-side-table',
    label: 'Side Table',
    w: 0.45,
    h: 0.85,
    d: 0.45,
    category: 'furniture',
  },
  wardrobe: {
    id: 'terrum-wardrobe',
    label: 'Wardrobe',
    w: 1.8,
    h: 2.2,
    d: 0.6,
    category: 'furniture',
  },
  wardrobe_compact: {
    id: 'terrum-wardrobe-compact',
    label: 'Compact Wardrobe',
    w: 1.2,
    h: 2.2,
    d: 0.6,
    category: 'furniture',
  },
  sofa_l: {
    id: 'terrum-sofa-l',
    label: 'L-Shape Sofa',
    w: 2.5,
    h: 0.88,
    d: 1.8,
    category: 'furniture',
  },
  sofa_3: {
    id: 'terrum-sofa-3',
    label: '3-Seater Sofa',
    w: 2.1,
    h: 0.88,
    d: 0.9,
    category: 'furniture',
  },
  sofa_2: {
    id: 'terrum-sofa-2',
    label: '2-Seater Sofa',
    w: 1.5,
    h: 0.88,
    d: 0.85,
    category: 'furniture',
  },
  single_chair: {
    id: 'terrum-single-chair',
    label: 'Single Chair',
    w: 0.75,
    h: 0.88,
    d: 0.75,
    category: 'furniture',
  },
  centre_table: {
    id: 'terrum-centre-table',
    label: 'Centre Table',
    w: 1.1,
    h: 0.62,
    d: 0.65,
    category: 'furniture',
  },
  tv_unit: {
    id: 'terrum-tv-unit',
    label: 'TV Unit',
    w: 1.6,
    h: 1.4,
    d: 0.4,
    category: 'furniture',
  },
  dining_6: {
    id: 'terrum-dining-6',
    label: '6-Seater Dining',
    w: 1.8,
    h: 1.0,
    d: 0.9,
    category: 'furniture',
  },
  dining_4: {
    id: 'terrum-dining-4',
    label: '4-Seater Dining',
    w: 1.2,
    h: 1.0,
    d: 0.8,
    category: 'furniture',
  },
  dining_chair: {
    id: 'terrum-dining-chair',
    label: 'Dining Chair',
    w: 0.46,
    h: 0.9,
    d: 0.48,
    category: 'furniture',
  },
  kitchen_counter_l: {
    id: 'terrum-kitchen-counter-l',
    label: 'L Kitchen Counter',
    w: 2.4,
    h: 2.18,
    d: 0.6,
    category: 'kitchen',
  },
  kitchen_counter: {
    id: 'terrum-kitchen-counter',
    label: 'Kitchen Counter',
    w: 2.2,
    h: 2.18,
    d: 0.6,
    category: 'kitchen',
  },
  kitchen_sink: {
    id: 'terrum-kitchen-sink',
    label: 'Kitchen Sink',
    w: 1.1,
    h: 1.25,
    d: 0.6,
    category: 'kitchen',
  },
  fridge: {
    id: 'terrum-fridge',
    label: 'Refrigerator',
    w: 0.7,
    h: 1.85,
    d: 0.7,
    category: 'kitchen',
  },
  wc: { id: 'terrum-wc', label: 'WC', w: 0.5, h: 0.82, d: 0.7, category: 'bathroom' },
  basin: {
    id: 'terrum-basin',
    label: 'Wash Basin',
    w: 0.55,
    h: 1.56,
    d: 0.45,
    category: 'bathroom',
  },
  washing_machine: {
    id: 'terrum-washing-machine',
    label: 'Washing Machine',
    w: 0.65,
    h: 0.85,
    d: 0.65,
    category: 'utility',
  },
  rug_royal: {
    id: 'terrum-rug-royal',
    label: 'Persian Area Rug',
    w: 2.8,
    h: 0.02,
    d: 2.0,
    category: 'decor',
  },
  bed_bench: {
    id: 'terrum-bed-bench',
    label: 'Tufted Bed Bench',
    w: 1.4,
    h: 0.46,
    d: 0.42,
    category: 'furniture',
  },
  console: {
    id: 'terrum-console',
    label: 'Marble Console',
    w: 1.4,
    h: 1.25,
    d: 0.38,
    category: 'furniture',
  },
  planter: {
    id: 'terrum-planter',
    label: 'Royal Palm Planter',
    w: 0.48,
    h: 1.25,
    d: 0.48,
    category: 'decor',
  },
  study_desk: {
    id: 'terrum-study-desk',
    label: 'Executive Study Desk',
    w: 1.5,
    h: 1.15,
    d: 0.7,
    category: 'furniture',
  },
  bar_counter: {
    id: 'terrum-bar-counter',
    label: 'Marble Bar Counter',
    w: 1.8,
    h: 1.25,
    d: 0.65,
    category: 'furniture',
  },
  terrace_armchair: {
    id: 'terrum-terrace-armchair',
    label: 'Terrace Lounge Chair',
    w: 0.8,
    h: 0.72,
    d: 0.8,
    category: 'outdoor',
  },
  bar_stool: {
    id: 'terrum-bar-stool',
    label: 'Bar Stool',
    w: 0.44,
    h: 0.9,
    d: 0.44,
    category: 'outdoor',
  },
  firepit_table: {
    id: 'terrum-firepit-table',
    label: 'Stone Firepit Table',
    w: 1.2,
    h: 0.54,
    d: 1.2,
    category: 'outdoor',
  },
  garden_bench: {
    id: 'terrum-garden-bench',
    label: 'Teak Terrace Bench',
    w: 1.6,
    h: 0.8,
    d: 0.55,
    category: 'outdoor',
  },
  terrace_swing: {
    id: 'terrum-terrace-swing',
    label: 'Teak Terrace Swing',
    w: 1.65,
    h: 2.02,
    d: 0.95,
    category: 'outdoor',
  },
  bistro_table: {
    id: 'terrum-bistro-table',
    label: 'Round Bistro Table',
    w: 0.85,
    h: 0.9,
    d: 0.85,
    category: 'outdoor',
  },
}

const ROOM_RULES: Record<string, FurnSpec[]> = {
  bedroom: [
    {
      type: 'bed_queen',
      fallbacks: ['bed_double'],
      wallPref: 'away_from_door_solid',
      sideClear: 0.5,
      frontClear: 0.85,
      blocksWindow: false,
    },
    {
      type: 'side_table',
      wallPref: 'beside_bed',
      sideClear: 0.05,
      frontClear: 0.4,
      blocksWindow: false,
    },
    {
      type: 'wardrobe',
      fallbacks: ['wardrobe_compact'],
      wallPref: 'free_solid',
      sideClear: 0.08,
      frontClear: 0.7,
      blocksWindow: true,
    },
    {
      type: 'sofa_2',
      fallbacks: ['single_chair'],
      wallPref: 'near_entry_side',
      sideClear: 0.15,
      frontClear: 0.55,
      blocksWindow: false,
    },
  ],
  living_dining: [
    {
      type: 'sofa_l',
      fallbacks: ['sofa_3', 'sofa_2'],
      wallPref: 'longest_solid_living',
      sideClear: 0.15,
      frontClear: 0.75,
      blocksWindow: false,
    },
    {
      type: 'tv_unit',
      wallPref: 'opposite_sofa',
      sideClear: 0.15,
      frontClear: 0.6,
      blocksWindow: true,
    },
    {
      type: 'centre_table',
      wallPref: 'in_front_of_sofa',
      sideClear: 0.25,
      frontClear: 0.35,
      blocksWindow: false,
    },
    {
      type: 'dining_6',
      fallbacks: ['dining_4'],
      wallPref: 'centroid',
      sideClear: 0.55,
      frontClear: 0.55,
      blocksWindow: false,
    },
    {
      type: 'single_chair',
      wallPref: 'perpendicular_wall',
      sideClear: 0.15,
      frontClear: 0.5,
      blocksWindow: false,
    },
  ],
  living: [
    {
      type: 'sofa_l',
      fallbacks: ['sofa_3', 'sofa_2'],
      wallPref: 'longest_solid_living',
      sideClear: 0.15,
      frontClear: 0.75,
      blocksWindow: false,
    },
    {
      type: 'tv_unit',
      wallPref: 'opposite_sofa',
      sideClear: 0.15,
      frontClear: 0.6,
      blocksWindow: true,
    },
    {
      type: 'centre_table',
      wallPref: 'in_front_of_sofa',
      sideClear: 0.25,
      frontClear: 0.35,
      blocksWindow: false,
    },
    {
      type: 'sofa_2',
      fallbacks: ['single_chair'],
      wallPref: 'perpendicular_wall',
      sideClear: 0.15,
      frontClear: 0.55,
      blocksWindow: false,
    },
  ],
  dining: [
    {
      type: 'dining_6',
      fallbacks: ['dining_4'],
      wallPref: 'centroid',
      sideClear: 0.65,
      frontClear: 0.65,
      blocksWindow: false,
    },
  ],
  kitchen: [
    {
      type: 'kitchen_counter_l',
      fallbacks: ['kitchen_counter'],
      wallPref: 'corner_pack_solid',
      sideClear: 0,
      frontClear: 0.65,
      blocksWindow: false,
    },
    {
      type: 'fridge',
      wallPref: 'corner_pack_solid',
      sideClear: 0.04,
      frontClear: 0.55,
      blocksWindow: true,
    },
    {
      type: 'kitchen_sink',
      wallPref: 'window_or_solid',
      sideClear: 0.04,
      frontClear: 0.55,
      blocksWindow: false,
    },
  ],
  toilet: [
    {
      type: 'wc',
      wallPref: 'opposite_door',
      sideClear: 0.15,
      frontClear: 0.55,
      blocksWindow: false,
    },
    {
      type: 'basin',
      wallPref: 'perpendicular_wall',
      sideClear: 0.1,
      frontClear: 0.5,
      blocksWindow: false,
    },
  ],
  study: [
    {
      type: 'study_desk',
      wallPref: 'window_or_solid',
      sideClear: 0.15,
      frontClear: 0.75,
      blocksWindow: false,
    },
    {
      type: 'wardrobe_compact',
      wallPref: 'free_solid',
      sideClear: 0.08,
      frontClear: 0.6,
      blocksWindow: true,
    },
    {
      type: 'single_chair',
      wallPref: 'perpendicular_wall',
      sideClear: 0.12,
      frontClear: 0.5,
      blocksWindow: false,
    },
  ],
  foyer: [
    {
      type: 'console',
      wallPref: 'longest_solid',
      sideClear: 0.1,
      frontClear: 0.5,
      blocksWindow: false,
    },
    {
      type: 'single_chair',
      wallPref: 'perpendicular_wall',
      sideClear: 0.12,
      frontClear: 0.45,
      blocksWindow: false,
    },
  ],
  dresser: [
    {
      type: 'wardrobe',
      fallbacks: ['wardrobe_compact'],
      wallPref: 'longest_solid',
      sideClear: 0.05,
      frontClear: 0.6,
      blocksWindow: true,
    },
    {
      type: 'console',
      wallPref: 'opposite_door',
      sideClear: 0.05,
      frontClear: 0.5,
      blocksWindow: false,
    },
  ],
  utility: [
    {
      type: 'washing_machine',
      wallPref: 'longest_solid',
      sideClear: 0.05,
      frontClear: 0.45,
      blocksWindow: false,
    },
    {
      type: 'kitchen_sink',
      label: 'Utility Sink',
      scale: [0.78, 1, 0.85],
      wallPref: 'window_or_solid',
      sideClear: 0.04,
      frontClear: 0.4,
      blocksWindow: false,
    },
  ],
  store: [
    {
      type: 'wardrobe_compact',
      label: 'Storage Cabinet',
      wallPref: 'longest_solid',
      sideClear: 0.05,
      frontClear: 0.45,
      blocksWindow: false,
    },
  ],
}

// --- 2D Geometry Helpers (XZ Plane) ---

function rectRingXZ(
  cx: number,
  cz: number,
  w: number,
  d: number,
  rotY: number,
  sidePad = 0,
  frontPad = 0,
): Ring {
  const hw = w / 2 + sidePad
  const hdBack = d / 2
  const hdFront = d / 2 + frontPad
  // Three.js Y rotation: +Z forward -> (sin(rotY), cos(rotY)), +X right -> (cos(rotY), -sin(rotY))
  const cos = Math.cos(rotY)
  const sin = Math.sin(rotY)
  const corners: [number, number][] = [
    [-hw, -hdBack],
    [hw, -hdBack],
    [hw, hdFront],
    [-hw, hdFront],
  ]
  return corners.map(([lx, lz]) => [cx + lx * cos + lz * sin, cz - lx * sin + lz * cos])
}

function segmentBoxRing(ax: number, az: number, bx: number, bz: number, pad: number): Ring {
  const dx = bx - ax
  const dz = bz - az
  const L = Math.hypot(dx, dz)
  if (L < 1e-4) return rectRingXZ(ax, az, pad * 2, pad * 2, 0)
  const ux = dx / L
  const uz = dz / L
  const nx = -uz
  const nz = ux
  return [
    [ax - ux * pad + nx * pad, az - uz * pad + nz * pad],
    [bx + ux * pad + nx * pad, bz + uz * pad + nz * pad],
    [bx + ux * pad - nx * pad, bz + uz * pad - nz * pad],
    [ax - ux * pad - nx * pad, az - uz * pad - nz * pad],
  ]
}

function octagonRing(cx: number, cz: number, r: number): Ring {
  const pts: Ring = []
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r])
  }
  return pts
}

function multiBounds(m: MultiPolygon): [number, number, number, number] {
  let minX = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxZ = -Infinity
  for (const p of m) {
    for (const [x, z] of p.outer) {
      if (x < minX) minX = x
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (z > maxZ) maxZ = z
    }
  }
  return [minX, minZ, maxX, maxZ]
}

function boundsOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return a[0] <= b[2] + 1e-4 && a[2] >= b[0] - 1e-4 && a[1] <= b[3] + 1e-4 && a[3] >= b[1] - 1e-4
}

function multiIntersects(a: MultiPolygon, b: MultiPolygon): boolean {
  if (!a.length || !b.length) return false
  if (!boundsOverlap(multiBounds(a), multiBounds(b))) return false
  return area(intersection(a, b)) > 1e-4
}

function polyWithinMulti(ring: Ring, container: MultiPolygon): boolean {
  const m: MultiPolygon = [{ outer: ring, holes: [] }]
  if (!boundsOverlap(multiBounds(m), multiBounds(container))) return false
  for (const pt of ring) {
    if (!containsPoint(container, pt)) return false
  }
  return area(difference(m, container)) <= 2e-3
}

function ringCentroid(ring: Ring): [number, number] {
  let sx = 0,
    sz = 0
  for (const [x, z] of ring) {
    sx += x
    sz += z
  }
  return [sx / ring.length, sz / ring.length]
}

function pointToSegmentDist(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax
  const dz = bz - az
  const l2 = dx * dx + dz * dz
  if (l2 < 1e-9) return Math.hypot(px - ax, pz - az)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2))
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

function distToRingSegments(px: number, pz: number, ring: Ring): number {
  let best = Infinity
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    best = Math.min(best, pointToSegmentDist(px, pz, a[0], a[1], b[0], b[1]))
  }
  return best
}

function pointToSegClosest(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): [number, number] {
  const dx = bx - ax
  const dz = bz - az
  const l2 = dx * dx + dz * dz
  if (l2 < 1e-9) return [ax, az]
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2))
  return [ax + t * dx, az + t * dz]
}

// --- Room Classification (Multilingual + Generic) ---

type DetectedCategory =
  | 'shaft'
  | 'outdoor'
  | 'toilet'
  | 'kitchen'
  | 'utility'
  | 'dresser'
  | 'store'
  | 'study'
  | 'bedroom'
  | 'foyer'
  | 'living_dining'
  | 'living'
  | 'dining'

function hasAny(low: string, words: string[]): boolean {
  return words.some((w) => low.includes(w))
}

function detectRoomFunctions(name: string): {
  isShaft: boolean
  primary: DetectedCategory | null
  isOutdoor: boolean
} {
  // Strip parenthetical annotations like "(to terrace)" or "(stair / lift of typical floor)"
  // so destination notes don't override the room's actual function.
  const cleaned = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const low = cleaned || name.toLowerCase().trim()
  if (
    hasAny(low, ['staircase', 'stairwell', 'treppe', 'escalier']) ||
    /^lift(\s|$)/.test(low) ||
    /^elevator(\s|$)/.test(low) ||
    /^dumb\s?waiter/.test(low)
  ) {
    return { isShaft: true, primary: 'shaft', isOutdoor: false }
  }

  if (
    hasAny(low, [
      'toilet',
      'bath',
      'wc',
      'p.r',
      'washroom',
      'restroom',
      'powder',
      'ensuite',
      'bad',
      'badezimmer',
      'salle de bain',
      'bano',
    ])
  ) {
    return { isShaft: false, primary: 'toilet', isOutdoor: false }
  }
  if (hasAny(low, ['utility', 'laundry', 'waschküche', 'waschkuche', 'hauswirtschaft'])) {
    return { isShaft: false, primary: 'utility', isOutdoor: false }
  }
  if (
    hasAny(low, ['store', 'storage', 'box room', 'abstellraum', 'abstell']) &&
    !hasAny(low, ['staff room'])
  ) {
    return { isShaft: false, primary: 'store', isOutdoor: false }
  }

  const isOutdoor = hasAny(low, [
    'terrace',
    'roof lawn',
    'open roof',
    'deck',
    'balcony',
    'patio',
    'veranda',
    'terrasse',
    'balkon',
  ])
  if (isOutdoor) {
    return { isShaft: false, primary: 'outdoor', isOutdoor: true }
  }

  const hasBed = hasAny(low, [
    'bedroom',
    'bed room',
    'master bed',
    'guest bed',
    'suite',
    'schlafzimmer',
    'schlaf',
    'chambre',
    'dormitorio',
    'single bed',
    'staff room',
  ])
  const hasLiv = hasAny(low, [
    'living',
    'lounge',
    'family room',
    'sitting room',
    'drawing room',
    'wohnen',
    'wohnzimmer',
    'salon',
    'salón',
    'galerie',
    'multipurpose',
  ])
  const hasDin = hasAny(low, ['dining', 'essen', 'esszimmer', 'salle a manger', 'comedor'])
  const hasKit = hasAny(low, [
    'kitchen',
    'pantry',
    'kitchenette',
    'küche',
    'kuche',
    'cuisine',
    'cocina',
  ])
  const hasStudy = hasAny(low, [
    'study',
    'wfh',
    'office',
    'buero',
    'büro',
    'arbeitszimmer',
    'bureau',
    'workspace',
  ])

  if (hasStudy) {
    return { isShaft: false, primary: 'study', isOutdoor: false }
  }
  if (hasBed && !hasLiv) {
    return { isShaft: false, primary: 'bedroom', isOutdoor: false }
  }
  if (hasLiv && hasDin) {
    return { isShaft: false, primary: 'living_dining', isOutdoor: false }
  }
  if (hasKit && !hasLiv && !hasDin) {
    return { isShaft: false, primary: 'kitchen', isOutdoor: false }
  }
  if (hasLiv) {
    return { isShaft: false, primary: 'living', isOutdoor: false }
  }
  if (hasDin) {
    return { isShaft: false, primary: 'dining', isOutdoor: false }
  }
  if (hasAny(low, ['w/w', 'walk-in', 'dresser', 'dressing', 'ankleide'])) {
    return { isShaft: false, primary: 'dresser', isOutdoor: false }
  }
  if (
    hasAny(low, [
      'foyer',
      'lobby',
      'entry',
      'entrance',
      'corridor',
      'passage',
      'flur',
      'diele',
      'hallway',
    ])
  ) {
    return { isShaft: false, primary: 'foyer', isOutdoor: false }
  }
  return { isShaft: false, primary: null, isOutdoor: false }
}

// --- Level Obstacles Extraction ---

type LevelGeom = {
  wallFlush: MultiPolygon
  doorUnion: MultiPolygon
  doorCorridorUnion: MultiPolygon
  doorCenters: [number, number][]
  windowUnion: MultiPolygon
  nibPassages: MultiPolygon
  edgesForRing: (poly: MultiPolygon) => EdgeInfo[]
}

function buildLevelGeom(nodes: NodeRecord, levelId: string): LevelGeom {
  const levelNodes = Object.values(nodes)
  const walls = levelNodes.filter((n) => n.type === 'wall' && n.parentId === levelId)
  const openings = levelNodes.filter((n) => n.type === 'door' || n.type === 'window')

  const openingsByWall = new Map<string, Record<string, unknown>[]>()
  for (const w of walls) openingsByWall.set(String(w.id), [])
  for (const op of openings) {
    const wid = String(op.wallId ?? op.parentId ?? '')
    if (openingsByWall.has(wid)) {
      openingsByWall.get(wid)!.push(op)
    }
  }
  for (const w of walls) {
    const list = openingsByWall.get(String(w.id))!
    const ch = Array.isArray(w.children) ? (w.children as string[]) : []
    for (const cid of ch) {
      const node = nodes[cid]
      if (node && (node.type === 'door' || node.type === 'window') && !list.includes(node)) {
        list.push(node)
      }
    }
  }

  const wallOnlyPolys: MultiPolygon = []
  const wallFlushPolys: MultiPolygon = []
  const doorPolys: MultiPolygon = []
  const doorCorridorPolys: MultiPolygon = []
  const doorCenters: [number, number][] = []
  const winPolys: MultiPolygon = []
  const nibPolys: MultiPolygon = []

  const segs: { id: string; sx: number; sz: number; ex: number; ez: number }[] = []
  for (const w of walls) {
    const st = w.start as [number, number] | undefined
    const en = w.end as [number, number] | undefined
    if (!st || !en) continue
    if (Math.hypot(en[0] - st[0], en[1] - st[1]) >= 0.05) {
      segs.push({ id: String(w.id), sx: st[0], sz: st[1], ex: en[0], ez: en[1] })
    }
  }

  for (const s of segs) {
    for (const [px, pz] of [
      [s.sx, s.sz],
      [s.ex, s.ez],
    ] as const) {
      const touchesOther = segs.some(
        (o) => o.id !== s.id && pointToSegmentDist(px, pz, o.sx, o.sz, o.ex, o.ez) < 0.22,
      )
      if (!touchesOther) {
        nibPolys.push({ outer: octagonRing(px, pz, 0.92), holes: [] })
      }
    }
  }

  for (const w of walls) {
    const st = w.start as [number, number] | undefined
    const en = w.end as [number, number] | undefined
    if (!st || !en) continue
    const L = Math.hypot(en[0] - st[0], en[1] - st[1])
    if (L < 0.05) continue
    const t = Math.max(Number(w.thickness ?? 0.2), 0.15)
    const flushRing = segmentBoxRing(st[0], st[1], en[0], en[1], t / 2 + 0.08)
    wallOnlyPolys.push({ outer: flushRing, holes: [] })
    wallFlushPolys.push({ outer: flushRing, holes: [] })

    const ux = (en[0] - st[0]) / L
    const uz = (en[1] - st[1]) / L
    for (const op of openingsByWall.get(String(w.id)) ?? []) {
      const posArr = op.position as number[] | undefined
      const pos = Number(posArr?.[0] ?? 0)
      const ow = Number(op.width ?? (op.size as number[] | undefined)?.[0] ?? 0.9)
      const cx = st[0] + ux * pos
      const cz = st[1] + uz * pos
      if (op.type === 'door') {
        doorCenters.push([cx, cz])
        doorPolys.push({ outer: octagonRing(cx, cz, Math.max(ow * 0.82, 0.82)), holes: [] })
        doorCorridorPolys.push({
          outer: rectRingXZ(cx, cz, Math.max(ow + 0.35, 1.05), 3.1, Math.atan2(-uz, ux)),
          holes: [],
        })
      } else {
        const half = ow / 2
        const nx = -uz
        const nz = ux
        winPolys.push({
          outer: [
            [cx - ux * half + nx * 0.62, cz - uz * half + nz * 0.62],
            [cx + ux * half + nx * 0.62, cz + uz * half + nz * 0.62],
            [cx + ux * half - nx * 0.62, cz + uz * half - nz * 0.62],
            [cx - ux * half - nx * 0.62, cz - uz * half - nz * 0.62],
          ],
          holes: [],
        })
      }
    }
  }

  for (const fo of levelNodes) {
    if (fo.type === 'floor-opening' && fo.parentId === levelId && Array.isArray(fo.polygon)) {
      const ring = fo.polygon as Ring
      if (ring.length >= 3) {
        wallFlushPolys.push({ outer: ring, holes: [] })
      }
    }
  }

  const wallOnly = union(wallOnlyPolys)
  const wallFlush = union(wallFlushPolys)
  const doorUnion = union(doorPolys)
  const doorCorridorUnion = union(doorCorridorPolys)
  const windowUnion = union(winPolys)
  const nibPassages = union(nibPolys)

  const edgesForRing = (polyMulti: MultiPolygon): EdgeInfo[] => {
    const outer = polyMulti[0]?.outer
    if (!outer || outer.length < 3) return []
    const edges: EdgeInfo[] = []
    for (let i = 0; i < outer.length; i++) {
      const p1 = outer[i]!
      const p2 = outer[(i + 1) % outer.length]!
      const dx = p2[0] - p1[0]
      const dz = p2[1] - p1[1]
      const length = Math.hypot(dx, dz)
      if (length < 0.4) continue
      const tx = dx / length
      const tz = dz / length
      let nx = -tz
      let nz = tx
      const mid: [number, number] = [(p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5]
      if (!containsPoint(polyMulti, [mid[0] + nx * 0.05, mid[1] + nz * 0.05])) {
        nx = -nx
        nz = -nz
      }
      const segPoly: MultiPolygon = [
        { outer: segmentBoxRing(p1[0], p1[1], p2[0], p2[1], 0.16), holes: [] },
      ]
      // Verify an actual physical wall backs this edge (not an imaginary cut line or open doorway seam)
      const backProbe: MultiPolygon = [
        {
          outer: rectRingXZ(
            mid[0] - nx * 0.14,
            mid[1] - nz * 0.14,
            Math.min(length * 0.5, 0.8),
            0.24,
            Math.atan2(nx, nz),
          ),
          holes: [],
        },
      ]
      const hasWallBack = multiIntersects(backProbe, wallOnly)
      const hasDoor = multiIntersects(segPoly, doorUnion)
      const hasWindow = multiIntersects(segPoly, windowUnion)
      edges.push({
        p1,
        p2,
        mid,
        length,
        tx,
        tz,
        nx,
        nz,
        rotY: Math.atan2(nx, nz),
        hasWallBack,
        hasDoor,
        hasWindow,
        isSolid: !hasDoor && !hasWindow,
      })
    }
    return edges
  }

  return {
    wallFlush,
    doorUnion,
    doorCorridorUnion,
    doorCenters,
    windowUnion,
    nibPassages,
    edgesForRing,
  }
}

// --- Core Single-Subroom Placer ---

function placeInSubroom(
  ruleKey: string,
  polyMulti: MultiPolygon,
  geom: LevelGeom,
  specs: FurnSpec[],
  options: {
    livingAnchor?: [number, number]
    diningAnchor?: [number, number]
    kitchenAnchor?: [number, number]
    addRoyalAccents?: boolean
    outdoorAccentMode?: boolean
  } = {},
): PlacedItem[] {
  const allEdges = geom.edgesForRing(polyMulti)
  const wallEdges = allEdges.filter((e) => e.hasWallBack)
  const edges = wallEdges.length > 0 ? wallEdges : allEdges
  if (!edges.length) return []

  const polyArea = area(polyMulti)
  const [rMinX, rMinZ, rMaxX, rMaxZ] = multiBounds(polyMulti)
  const roomW = rMaxX - rMinX
  const roomD = rMaxZ - rMinZ
  const shortSide = Math.min(roomW, roomD)
  const longSide = Math.max(roomW, roomD)
  const outer = polyMulti[0]!.outer
  const roomDoors = geom.doorCenters.filter(([dx, dz]) => distToRingSegments(dx, dz, outer) < 1.2)
  const nearestDoorDist = (px: number, pz: number): number => {
    if (!roomDoors.length) return 0
    let best = Infinity
    for (const [dx, dz] of roomDoors) {
      best = Math.min(best, Math.hypot(px - dx, pz - dz))
    }
    return best
  }
  const placed: PlacedItem[] = []
  const placedPolys: MultiPolygon[] = []
  const placedClears: { type: string; poly: MultiPolygon }[] = []

  const WALKWAY_BLOCKING_TYPES = new Set([
    'fridge',
    'wardrobe',
    'wardrobe_compact',
    'kitchen_counter',
    'kitchen_counter_l',
    'bed_queen',
    'bed_double',
    'sofa_l',
    'sofa_3',
  ])

  const canPlace = (
    cx: number,
    cz: number,
    w: number,
    d: number,
    rotY: number,
    blocksWindow: boolean,
    sideClear: number,
    frontClear: number,
    allowPassage: boolean,
    ignoreClearPrefixes: string[],
    checkDoorCorridor = false,
  ): { fp: MultiPolygon; cp: MultiPolygon } | null => {
    const fpRing = rectRingXZ(cx, cz, w, d, rotY)
    if (!polyWithinMulti(fpRing, polyMulti)) return null
    const fp: MultiPolygon = [{ outer: fpRing, holes: [] }]
    if (multiIntersects(fp, geom.wallFlush)) return null
    if (multiIntersects(fp, geom.doorUnion)) return null
    if (checkDoorCorridor && multiIntersects(fp, geom.doorCorridorUnion)) return null
    if (!allowPassage && multiIntersects(fp, geom.nibPassages)) return null
    if (blocksWindow && multiIntersects(fp, geom.windowUnion)) return null
    for (const pg of placedPolys) {
      if (multiIntersects(fp, pg)) return null
    }
    for (const c of placedClears) {
      if (ignoreClearPrefixes.some((p) => c.type.startsWith(p))) continue
      if (multiIntersects(fp, c.poly)) return null
    }
    const cp: MultiPolygon = [
      { outer: rectRingXZ(cx, cz, w, d, rotY, sideClear, frontClear), holes: [] },
    ]
    for (let i = 0; i < placed.length; i++) {
      const pt = placed[i]!.type
      if (ignoreClearPrefixes.some((p) => pt.startsWith(p))) continue
      if (multiIntersects(cp, placedPolys[i]!)) return null
    }
    return { fp, cp }
  }

  const record = (
    type: string,
    cx: number,
    cz: number,
    rotY: number,
    fp: MultiPolygon,
    cp: MultiPolygon,
    scale: [number, number, number] = [1, 1, 1],
    labelOverride?: string,
  ) => {
    const asset = ASSET_MAP[type]!
    placed.push({
      type,
      label: labelOverride ?? asset.label,
      x: cx,
      y: 0,
      z: cz,
      rotY,
      w: asset.w * scale[0],
      d: asset.d * scale[2],
      scale,
    })
    placedPolys.push(fp)
    placedClears.push({ type, poly: cp })
  }

  const orderEdges = (pref: FurnSpec['wallPref']): EdgeInfo[] => {
    const list = [...edges]
    if (pref === 'longest_solid_living' && options.livingAnchor) {
      const [lx, lz] = options.livingAnchor
      return list.sort((a, b) => {
        if (a.hasDoor !== b.hasDoor) return Number(a.hasDoor) - Number(b.hasDoor)
        const ca = pointToSegClosest(lx, lz, a.p1[0], a.p1[1], a.p2[0], a.p2[1])
        const cb = pointToSegClosest(lx, lz, b.p1[0], b.p1[1], b.p2[0], b.p2[1])
        const da = Math.round(Math.hypot(ca[0] - lx, ca[1] - lz) * 10)
        const db = Math.round(Math.hypot(cb[0] - lx, cb[1] - lz) * 10)
        if (da !== db) return da - db
        if (a.isSolid !== b.isSolid) return Number(!a.isSolid) - Number(!b.isSolid)
        return b.length - a.length
      })
    }
    if (pref === 'away_from_door_solid' && roomDoors.length > 0) {
      // Keep beds in the deeper sleeping zone away from room entry doors so sofa/wardrobe stay reachable first
      return list.sort((a, b) => {
        if (a.hasDoor !== b.hasDoor) return Number(a.hasDoor) - Number(b.hasDoor)
        if (a.isSolid !== b.isSolid) return Number(!a.isSolid) - Number(!b.isSolid)
        const da = Math.round(nearestDoorDist(a.mid[0], a.mid[1]) * 2) // 0.5m buckets
        const db = Math.round(nearestDoorDist(b.mid[0], b.mid[1]) * 2)
        if (da !== db) return db - da
        return b.length - a.length
      })
    }
    if (pref === 'near_entry_side') {
      if (roomDoors.length > 0) {
        return list.sort((a, b) => {
          if (a.hasDoor !== b.hasDoor) return Number(a.hasDoor) - Number(b.hasDoor)
          const da = Math.round(nearestDoorDist(a.mid[0], a.mid[1]) * 2)
          const db = Math.round(nearestDoorDist(b.mid[0], b.mid[1]) * 2)
          if (da !== db) return da - db
          return Number(a.hasWindow) - Number(b.hasWindow) || b.length - a.length
        })
      }
      return list.sort(
        (a, b) =>
          Number(a.hasDoor) - Number(b.hasDoor) ||
          Number(!a.hasWindow) - Number(!b.hasWindow) ||
          b.length - a.length,
      )
    }
    if (pref === 'corner_pack_solid') {
      return list.sort(
        (a, b) =>
          Number(a.hasDoor) - Number(b.hasDoor) ||
          Number(!a.isSolid) - Number(!b.isSolid) ||
          b.length - a.length,
      )
    }
    if (pref === 'free_solid') {
      return list.sort(
        (a, b) =>
          Number(a.hasDoor) - Number(b.hasDoor) ||
          Number(a.hasWindow) - Number(b.hasWindow) ||
          b.length - a.length,
      )
    }
    if (pref === 'window_or_solid') {
      return list.sort(
        (a, b) =>
          Number(a.hasDoor) - Number(b.hasDoor) ||
          Number(!a.hasWindow) - Number(!b.hasWindow) ||
          b.length - a.length,
      )
    }
    if (pref === 'opposite_door') {
      const de = list.find((e) => e.hasDoor)
      if (de) {
        return list.sort(
          (a, b) =>
            Number(a.hasDoor) - Number(b.hasDoor) ||
            Math.hypot(b.mid[0] - de.mid[0], b.mid[1] - de.mid[1]) -
              Math.hypot(a.mid[0] - de.mid[0], a.mid[1] - de.mid[1]),
        )
      }
    }
    if (pref === 'opposite_sofa') {
      const sofa = placed.find((p) => p.type.includes('sofa'))
      if (sofa) {
        const sfx = Math.sin(sofa.rotY)
        const sfz = Math.cos(sofa.rotY)
        const ix = sofa.x + sfx * 3.2
        const iz = sofa.z + sfz * 3.2
        const score = (e: EdgeInfo) => {
          const dot = e.nx * sfx + e.nz * sfz
          const cp = pointToSegClosest(ix, iz, e.p1[0], e.p1[1], e.p2[0], e.p2[1])
          const fwd = (cp[0] - sofa.x) * sfx + (cp[1] - sofa.z) * sfz
          const perp = Math.abs((cp[0] - sofa.x) * -sfz + (cp[1] - sofa.z) * sfx)
          const directlyOpp = dot < -0.5 && fwd >= 1.7 && fwd <= 6.5 && perp <= 2.6
          if (directlyOpp) return Math.round((Math.abs(fwd - 3.2) + perp * 0.5) * 10)
          // Prefer perpendicular walls over the same wall behind the sofa
          if (Math.abs(dot) < 0.5)
            return 500 + Math.round(Math.hypot(cp[0] - sofa.x, cp[1] - sofa.z) * 10)
          return 1000
        }
        return list.sort(
          (a, b) =>
            score(a) - score(b) || Number(a.hasDoor) - Number(b.hasDoor) || b.length - a.length,
        )
      }
    }
    if (pref === 'perpendicular_wall') {
      const anchor = placed[0]
      if (anchor) {
        return list.sort((a, b) => {
          const da = Math.abs(
            ((((((a.rotY - anchor.rotY) * 180) / Math.PI) % 180) + 180) % 180) - 90,
          )
          const db = Math.abs(
            ((((((b.rotY - anchor.rotY) * 180) / Math.PI) % 180) + 180) % 180) - 90,
          )
          return Number(a.hasDoor) - Number(b.hasDoor) || da - db || b.length - a.length
        })
      }
    }
    return list.sort(
      (a, b) =>
        Number(a.hasDoor) - Number(b.hasDoor) ||
        Number(!a.isSolid) - Number(!b.isSolid) ||
        b.length - a.length,
    )
  }

  const sweepAlongEdge = (
    edge: EdgeInfo,
    w: number,
    anchor?: [number, number],
    cornerPack = false,
  ): number[] => {
    const lo = w / 2 + 0.02
    const hi = edge.length - w / 2 - 0.02
    if (lo > hi + 1e-6) return []
    let start: number
    if (anchor) {
      start = Math.max(
        lo,
        Math.min(hi, (anchor[0] - edge.p1[0]) * edge.tx + (anchor[1] - edge.p1[1]) * edge.tz),
      )
    } else if (cornerPack) {
      // Pack from the end farther from doors so adjacent appliances (e.g. counter + fridge) share the wall cleanly
      start =
        nearestDoorDist(edge.p1[0], edge.p1[1]) >= nearestDoorDist(edge.p2[0], edge.p2[1]) ? lo : hi
    } else {
      start = edge.length * 0.5
    }
    const cands = [start]
    const step = 0.16
    for (let k = 1; start - k * step >= lo || start + k * step <= hi; k++) {
      if (start - k * step >= lo) cands.push(start - k * step)
      if (start + k * step <= hi) cands.push(start + k * step)
    }
    cands.push(lo, hi)
    return cands
  }

  const adaptVariantAndScale = (
    rawType: string,
    baseScale: [number, number, number],
  ): [number, number, number] | null => {
    if (rawType === 'sofa_l') {
      if (polyArea < 19.0 || shortSide < 3.3 || longSide < 3.7) return null
      if (shortSide < 3.85) return [baseScale[0] * 0.88, baseScale[1], baseScale[2] * 0.88]
    } else if (rawType === 'sofa_3') {
      if (shortSide < 2.45) return null
      if (shortSide < 3.0) return [baseScale[0] * 0.85, baseScale[1], baseScale[2] * 0.9]
    } else if (rawType === 'sofa_2') {
      if (ruleKey === 'bedroom' && polyArea < 14.5) return null
      if (shortSide < 1.9) return null
      if (shortSide < 2.45) return [baseScale[0] * 0.82, baseScale[1], baseScale[2] * 0.88]
    } else if (rawType === 'dining_6') {
      if (polyArea < 15.5 || shortSide < 3.05 || longSide < 3.3) return null
    } else if (rawType === 'dining_4') {
      if (polyArea < 9.5 || shortSide < 2.25) return null
      if (shortSide < 2.7) return [baseScale[0] * 0.85, baseScale[1], baseScale[2] * 0.88]
    } else if (rawType === 'bed_queen') {
      if (polyArea < 10.5 || shortSide < 3.0 || longSide < 3.25) return null
      if (shortSide < 3.35) return [baseScale[0] * 0.92, baseScale[1], baseScale[2] * 0.95]
    } else if (rawType === 'bed_double') {
      if (shortSide < 2.35) return null
      if (shortSide < 2.8) return [baseScale[0] * 0.85, baseScale[1], baseScale[2] * 0.92]
    }
    return baseScale
  }

  for (const spec of specs) {
    const rawVariants = [spec.type, ...(spec.fallbacks ?? [])]
    const blocksWin = spec.blocksWindow ?? false
    const sideClear = spec.sideClear ?? 0.1
    const frontClear = spec.frontClear ?? 0.5
    const baseScale: [number, number, number] = spec.scale ?? [1, 1, 1]
    const adaptedList = rawVariants
      .map((vt) => {
        const s = adaptVariantAndScale(vt, baseScale)
        return s ? { type: vt, scale: s } : null
      })
      .filter((x): x is { type: string; scale: [number, number, number] } => x !== null)
    if (!adaptedList.length) continue
    const variants = adaptedList.map((a) => a.type)
    const scale = adaptedList[0]!.scale

    if (spec.wallPref === 'beside_bed') {
      const bed = placed.find((p) => p.type.includes('bed'))
      if (bed) {
        const asset = ASSET_MAP[spec.type]!
        const w = asset.w * scale[0]
        const d = asset.d * scale[2]
        const fx = Math.sin(bed.rotY)
        const fz = Math.cos(bed.rotY)
        const rx = Math.cos(bed.rotY)
        const rz = -Math.sin(bed.rotY)
        for (const sgn of [-1, 1]) {
          const cx = bed.x + sgn * rx * (bed.w / 2 + w / 2 + 0.06) - fx * (bed.d / 2 - d / 2)
          const cz = bed.z + sgn * rz * (bed.w / 2 + w / 2 + 0.06) - fz * (bed.d / 2 - d / 2)
          const res = canPlace(cx, cz, w, d, bed.rotY, blocksWin, sideClear, frontClear, false, [
            'bed_',
          ])
          if (res) record(spec.type, cx, cz, bed.rotY, res.fp, res.cp, scale, spec.label)
        }
      }
      continue
    }

    if (spec.wallPref === 'in_front_of_sofa') {
      const sofa = placed.find((p) => p.type.includes('sofa'))
      if (sofa) {
        const asset = ASSET_MAP[spec.type]!
        const w = asset.w * scale[0]
        const d = asset.d * scale[2]
        const fx = Math.sin(sofa.rotY)
        const fz = Math.cos(sofa.rotY)
        for (const mult of [1.0, 1.2, 0.85, 1.4]) {
          const dist = (sofa.d / 2 + d / 2 + 0.45) * mult
          const cx = sofa.x + fx * dist
          const cz = sofa.z + fz * dist
          const res = canPlace(cx, cz, w, d, sofa.rotY, blocksWin, sideClear, frontClear, false, [
            'sofa_',
          ])
          if (res) {
            record(spec.type, cx, cz, sofa.rotY, res.fp, res.cp, scale, spec.label)
            break
          }
        }
      }
      continue
    }

    if (spec.wallPref === 'centroid') {
      const centroid = options.diningAnchor ?? ringCentroid(outer)
      const [ax, az] = centroid
      const offsets: [number, number][] = [[0, 0]]
      for (const r of [0.4, 0.8, 1.2, 1.6, 2.2, 3.0]) {
        for (const [ox, oz] of [
          [r, 0],
          [-r, 0],
          [0, r],
          [0, -r],
          [r, r],
          [-r, r],
          [r, -r],
          [-r, -r],
        ] as const) {
          offsets.push([ox, oz])
        }
      }
      let done = false
      for (const vt of variants) {
        const asset = ASSET_MAP[vt]!
        const w = asset.w * scale[0]
        const d = asset.d * scale[2]
        for (const pad of [0.45, 0.2, 0.0]) {
          for (const rotY of [0, Math.PI / 2]) {
            for (const [ox, oz] of offsets) {
              const res = canPlace(
                ax + ox,
                az + oz,
                w + pad,
                d + pad,
                rotY,
                blocksWin,
                sideClear * 0.4,
                frontClear * 0.4,
                false,
                [],
              )
              if (res) {
                const fp: MultiPolygon = [
                  { outer: rectRingXZ(ax + ox, az + oz, w, d, rotY), holes: [] },
                ]
                const cp: MultiPolygon = [
                  {
                    outer: rectRingXZ(ax + ox, az + oz, w + 0.25, d + 0.25, rotY, 0.15, 0.15),
                    holes: [],
                  },
                ]
                record(vt, ax + ox, az + oz, rotY, fp, cp, scale, spec.label)
                done = true
                break
              }
            }
            if (done) break
          }
          if (done) break
        }
        if (done) break
      }
      continue
    }

    let anchor: [number, number] | undefined
    if (spec.wallPref === 'longest_solid_living') anchor = options.livingAnchor
    else if (spec.wallPref === 'opposite_sofa') {
      const s = placed.find((p) => p.type.includes('sofa'))
      if (s) anchor = [s.x + Math.sin(s.rotY) * 3.2, s.z + Math.cos(s.rotY) * 3.2]
    }

    const ordered = orderEdges(spec.wallPref)
    const clearLevels: [number, number][] = [[sideClear, frontClear]]
    if (ruleKey === 'toilet' || spec.type === 'kitchen_sink') {
      clearLevels.push([Math.min(sideClear, 0.04), Math.min(frontClear, 0.3)], [0.02, 0.2])
    }

    // Helper: measure clear interior span perpendicular inward from an edge's midpoint
    const measureInwardDepth = (edge: EdgeInfo): number => {
      let dist = 0
      for (let dStep = 0.25; dStep <= 5.0; dStep += 0.25) {
        if (
          !containsPoint(polyMulti, [edge.mid[0] + edge.nx * dStep, edge.mid[1] + edge.nz * dStep])
        )
          break
        dist = dStep
      }
      return dist
    }

    let done = false
    for (const [sc, fc] of clearLevels) {
      if (done) break
      const ig = ruleKey === 'toilet' && (sc < sideClear || polyArea < 4.5) ? ['wc', 'basin'] : []
      const scales: [number, number, number][] = [scale]
      if ((ruleKey === 'toilet' || spec.type === 'kitchen_sink') && sc <= 0.04) {
        scales.push([0.76, 1, 0.85])
      }
      for (const scl of scales) {
        if (done) break
        for (const itemCand of adaptedList) {
          const vt = itemCand.type
          const effScl: [number, number, number] = [
            itemCand.scale[0] * (scl[0] / scale[0]),
            itemCand.scale[1],
            itemCand.scale[2] * (scl[2] / scale[2]),
          ]
          const asset = ASSET_MAP[vt]!
          const w = asset.w * effScl[0]
          const d = asset.d * effScl[2]
          for (const edge of ordered) {
            // Skip placing bulky sofas/beds on an edge whose local perpendicular wing depth is too tight
            const localDepth = measureInwardDepth(edge)
            if (vt === 'sofa_l' && localDepth < 3.1) continue
            if (vt === 'sofa_3' && localDepth < 2.2) continue
            if ((vt === 'bed_queen' || vt === 'bed_double') && localDepth < d + 0.65) continue
            for (const s of sweepAlongEdge(
              edge,
              w,
              anchor,
              spec.wallPref === 'corner_pack_solid',
            )) {
              const ax = edge.p1[0] + edge.tx * s
              const az = edge.p1[1] + edge.tz * s
              const cx = ax + edge.nx * (d / 2 + 0.04)
              const cz = az + edge.nz * (d / 2 + 0.04)
              const res = canPlace(
                cx,
                cz,
                w,
                d,
                edge.rotY,
                blocksWin,
                sc,
                fc,
                ruleKey === 'toilet',
                ig,
                WALKWAY_BLOCKING_TYPES.has(vt),
              )
              if (res) {
                record(vt, cx, cz, edge.rotY, res.fp, res.cp, effScl, spec.label)
                done = true
                break
              }
            }
            if (done) break
          }
          if (done) break
        }
      }
    }
  }

  // Add dining chairs cleanly
  for (const it of [...placed]) {
    if (it.type !== 'dining_6' && it.type !== 'dining_4') continue
    const fx = Math.sin(it.rotY)
    const fz = Math.cos(it.rotY)
    const rx = Math.cos(it.rotY)
    const rz = -Math.sin(it.rotY)
    const xs = it.type === 'dining_6' ? [-it.w * 0.28, 0, it.w * 0.28] : [-it.w * 0.22, it.w * 0.22]
    for (const xo of xs) {
      for (const sgn of [1, -1]) {
        const cx = it.x + rx * xo + fx * sgn * (it.d / 2 + 0.28)
        const cz = it.z + rz * xo + fz * sgn * (it.d / 2 + 0.28)
        const crot = it.rotY + (sgn > 0 ? Math.PI : 0)
        const cRing = rectRingXZ(cx, cz, 0.46, 0.48, crot)
        const cMulti: MultiPolygon = [{ outer: cRing, holes: [] }]
        if (
          polyWithinMulti(cRing, polyMulti) &&
          !multiIntersects(cMulti, geom.wallFlush) &&
          !multiIntersects(cMulti, geom.doorUnion)
        ) {
          placed.push({
            type: 'dining_chair',
            label: 'Dining Chair',
            x: cx,
            y: 0,
            z: cz,
            rotY: crot,
            w: 0.46,
            d: 0.48,
            scale: [1, 1, 1],
          })
          placedPolys.push(cMulti)
        }
      }
    }
  }

  // Outdoor radials: bar stools around Marble Bar Counter & Terrace Lounge Chairs around Firepit/Bistro Table
  if (options.outdoorAccentMode) {
    const bar = placed.find((p) => p.type === 'bar_counter')
    if (bar) {
      const fx = Math.sin(bar.rotY)
      const fz = Math.cos(bar.rotY)
      const rx = Math.cos(bar.rotY)
      const rz = -Math.sin(bar.rotY)
      for (const xo of [-0.52, 0, 0.52]) {
        const sx = bar.x + rx * xo + fx * (bar.d / 2 + 0.36)
        const sz = bar.z + rz * xo + fz * (bar.d / 2 + 0.36)
        const sRing = rectRingXZ(sx, sz, 0.44, 0.44, bar.rotY + Math.PI)
        const sMulti: MultiPolygon = [{ outer: sRing, holes: [] }]
        if (
          polyWithinMulti(sRing, polyMulti) &&
          !multiIntersects(sMulti, geom.wallFlush) &&
          !multiIntersects(sMulti, geom.doorUnion) &&
          !placedPolys.some((pg) => multiIntersects(sMulti, pg))
        ) {
          placed.push({
            type: 'bar_stool',
            label: 'Bar Stool',
            x: sx,
            y: 0,
            z: sz,
            rotY: bar.rotY + Math.PI,
            w: 0.44,
            d: 0.44,
            scale: [1, 1, 1],
          })
          placedPolys.push(sMulti)
        }
      }
    }
    const centerTbl = placed.find((p) => p.type === 'firepit_table' || p.type === 'bistro_table')
    if (centerTbl) {
      const radDist = centerTbl.type === 'firepit_table' ? 1.25 : 0.96
      const maxChairs = centerTbl.type === 'firepit_table' ? 4 : 2
      let added = 0
      for (const ang of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        if (added >= maxChairs) break
        const cx = centerTbl.x + Math.sin(ang) * radDist
        const cz = centerTbl.z + Math.cos(ang) * radDist
        const crot = ang + Math.PI
        const cRing = rectRingXZ(cx, cz, 0.8, 0.8, crot)
        const cMulti: MultiPolygon = [{ outer: cRing, holes: [] }]
        if (
          polyWithinMulti(cRing, polyMulti) &&
          !multiIntersects(cMulti, geom.wallFlush) &&
          !multiIntersects(cMulti, geom.doorUnion) &&
          !placedPolys.some((pg) => multiIntersects(cMulti, pg))
        ) {
          placed.push({
            type: 'terrace_armchair',
            label: 'Terrace Lounge Chair',
            x: cx,
            y: 0,
            z: cz,
            rotY: crot,
            w: 0.8,
            d: 0.8,
            scale: [1, 1, 1],
          })
          placedPolys.push(cMulti)
          added++
        }
      }
    }
    // Corner architectural planters outdoors (no indoor rug!)
    const [bMinX, bMinZ, bMaxX, bMaxZ] = multiBounds(polyMulti)
    let pCount = 0
    for (const [px, pz] of [
      [bMinX + 0.36, bMinZ + 0.36],
      [bMaxX - 0.36, bMinZ + 0.36],
      [bMinX + 0.36, bMaxZ - 0.36],
      [bMaxX - 0.36, bMaxZ - 0.36],
    ] as const) {
      if (pCount >= (polyArea > 35 ? 3 : 2)) break
      const pRing = rectRingXZ(px, pz, 0.48, 0.48, 0)
      const pMulti: MultiPolygon = [{ outer: pRing, holes: [] }]
      if (
        polyWithinMulti(pRing, polyMulti) &&
        !multiIntersects(pMulti, geom.wallFlush) &&
        !multiIntersects(pMulti, geom.doorUnion) &&
        !placedPolys.some((pg) => multiIntersects(pMulti, pg))
      ) {
        placed.push({
          type: 'planter',
          label: 'Royal Palm Planter',
          x: px,
          y: 0,
          z: pz,
          rotY: 0,
          w: 0.48,
          d: 0.48,
          scale: [1, 1, 1],
        })
        placedPolys.push(pMulti)
        pCount++
      }
    }
    return placed
  }

  // Interior Royal Accents (Tufted Bed Bench, Persian Area Rug, Corner Palm Planter)
  if (
    (options.addRoyalAccents ?? true) &&
    polyArea >= 9.0 &&
    !['kitchen', 'toilet', 'utility', 'store', 'dresser'].includes(ruleKey)
  ) {
    const bed = placed.find((p) => p.type.includes('bed'))
    if (
      bed &&
      (ruleKey === 'bedroom' || ruleKey === 'study') &&
      polyArea >= 12.0 &&
      shortSide >= 3.3
    ) {
      const fx = Math.sin(bed.rotY)
      const fz = Math.cos(bed.rotY)
      const dist = bed.d / 2 + 0.42 / 2 + 0.14
      const bx = bed.x + fx * dist
      const bz = bed.z + fz * dist
      const bRing = rectRingXZ(bx, bz, 1.4, 0.42, bed.rotY)
      const bMulti: MultiPolygon = [{ outer: bRing, holes: [] }]
      if (
        polyWithinMulti(bRing, polyMulti) &&
        !multiIntersects(bMulti, geom.wallFlush) &&
        !multiIntersects(bMulti, geom.doorUnion) &&
        !placedPolys.some((pg) => multiIntersects(bMulti, pg))
      ) {
        placed.push({
          type: 'bed_bench',
          label: 'Tufted Bed Bench',
          x: bx,
          y: 0,
          z: bz,
          rotY: bed.rotY,
          w: 1.4,
          d: 0.42,
          scale: [1, 1, 1],
        })
        placedPolys.push(bMulti)
      }
    }

    const rugAnchor = placed.find((p) =>
      ['bed_queen', 'bed_double', 'sofa_l', 'sofa_3', 'dining_6'].includes(p.type),
    )
    if (rugAnchor) {
      const fx = Math.sin(rugAnchor.rotY)
      const fz = Math.cos(rugAnchor.rotY)
      const off = rugAnchor.type.includes('sofa') ? 0.75 : rugAnchor.type.includes('bed') ? 0.25 : 0
      const rw = polyArea >= 14 ? 2.8 : 2.2
      const rd = polyArea >= 14 ? 2.0 : 1.5
      const rcx = rugAnchor.x + fx * off
      const rcz = rugAnchor.z + fz * off
      const rRing = rectRingXZ(rcx, rcz, rw, rd, rugAnchor.rotY)
      const rMulti: MultiPolygon = [{ outer: rRing, holes: [] }]
      if (polyWithinMulti(rRing, polyMulti) && !multiIntersects(rMulti, geom.wallFlush)) {
        placed.push({
          type: 'rug_royal',
          label: 'Persian Area Rug',
          x: rcx,
          y: 0.002,
          z: rcz,
          rotY: rugAnchor.rotY,
          w: rw,
          d: rd,
          scale: [rw / 2.8, 1, rd / 2.0],
        })
      }
    }

    const [bMinX, bMinZ, bMaxX, bMaxZ] = multiBounds(polyMulti)
    let pCount = 0
    for (const [px, pz] of [
      [bMinX + 0.36, bMinZ + 0.36],
      [bMaxX - 0.36, bMinZ + 0.36],
      [bMinX + 0.36, bMaxZ - 0.36],
      [bMaxX - 0.36, bMaxZ - 0.36],
    ] as const) {
      if (pCount >= (polyArea > 35 ? 2 : 1)) break
      const pRing = rectRingXZ(px, pz, 0.48, 0.48, 0)
      const pMulti: MultiPolygon = [{ outer: pRing, holes: [] }]
      if (
        polyWithinMulti(pRing, polyMulti) &&
        !multiIntersects(pMulti, geom.wallFlush) &&
        !multiIntersects(pMulti, geom.doorUnion) &&
        !multiIntersects(pMulti, geom.nibPassages) &&
        !placedPolys.some((pg) => multiIntersects(pMulti, pg))
      ) {
        placed.push({
          type: 'planter',
          label: 'Royal Palm Planter',
          x: px,
          y: 0,
          z: pz,
          rotY: 0,
          w: 0.48,
          d: 0.48,
          scale: [1, 1, 1],
        })
        placedPolys.push(pMulti)
        pCount++
      }
    }
  }

  return placed
}

// --- Universal Compound-Zone Band Splitting (Coordinate-Free) ---

function splitAlongMajorAxis(poly: MultiPolygon, fractions: number[]): MultiPolygon[] {
  const [minX, minZ, maxX, maxZ] = multiBounds(poly)
  const w = maxX - minX
  const d = maxZ - minZ
  const horiz = w >= d
  const out: MultiPolygon[] = []
  let acc = 0
  for (let i = 0; i < fractions.length; i++) {
    const f = fractions[i]!
    const bandRing: Ring = horiz
      ? rectRingXZ(minX + w * (acc + f / 2), (minZ + maxZ) / 2, w * f + 0.02, d + 0.2, 0)
      : rectRingXZ((minX + maxX) / 2, minZ + d * (acc + f / 2), w + 0.2, d * f + 0.02, 0)
    const slice = intersection(poly, [{ outer: bandRing, holes: [] }])
    if (slice.length && area(slice) >= 4.0) {
      // Keep largest connected piece of the band
      const best = [...slice].sort((a, b) => area([b]) - area([a]))[0]!
      out.push([best])
    } else {
      out.push([])
    }
    acc += f
  }
  return out
}

export interface SplitZonesResult {
  splitCount: number
  createdZones: number
  createdSeparators: number
}

const ZONE_ROLE_STYLE: Record<string, { name: string; color: string }> = {
  kitchen: { name: 'Kitchen', color: '#10b981' },
  living: { name: 'Living Room', color: '#f59e0b' },
  dining: { name: 'Dining', color: '#ec4899' },
  lounge: { name: 'Lounge', color: '#8b5cf6' },
  bedroom: { name: 'Bedroom', color: '#3b82f6' },
}

function largestPolygon(multi: MultiPolygon): MultiPolygon {
  if (!multi.length) return []
  const best = [...multi].sort((a, b) => area([b]) - area([a]))[0]!
  return [best]
}

function cutPolyAlongCoord(
  poly: MultiPolygon,
  axis: 'x' | 'z',
  coord: number,
): [MultiPolygon, MultiPolygon] {
  const [minX, minZ, maxX, maxZ] = multiBounds(poly)
  const pad = 0.5
  const rA: Ring =
    axis === 'x'
      ? [
          [minX - pad, minZ - pad],
          [coord, minZ - pad],
          [coord, maxZ + pad],
          [minX - pad, maxZ + pad],
        ]
      : [
          [minX - pad, minZ - pad],
          [maxX + pad, minZ - pad],
          [maxX + pad, coord],
          [minX - pad, coord],
        ]
  const rB: Ring =
    axis === 'x'
      ? [
          [coord, minZ - pad],
          [maxX + pad, minZ - pad],
          [maxX + pad, maxZ + pad],
          [coord, maxZ + pad],
        ]
      : [
          [minX - pad, coord],
          [maxX + pad, coord],
          [maxX + pad, maxZ + pad],
          [minX - pad, maxZ + pad],
        ]
  return [
    largestPolygon(intersection(poly, [{ outer: rA, holes: [] }])),
    largestPolygon(intersection(poly, [{ outer: rB, holes: [] }])),
  ]
}

function findCoordForTargetArea(poly: MultiPolygon, axis: 'x' | 'z', targetAreaM2: number): number {
  const [minX, minZ, maxX, maxZ] = multiBounds(poly)
  let lo = axis === 'x' ? minX : minZ
  let hi = axis === 'x' ? maxX : maxZ
  const pad = 0.5
  for (let iter = 0; iter < 22; iter++) {
    const mid = (lo + hi) * 0.5
    const bandRing: Ring =
      axis === 'x'
        ? [
            [minX - pad, minZ - pad],
            [mid, minZ - pad],
            [mid, maxZ + pad],
            [minX - pad, maxZ + pad],
          ]
        : [
            [minX - pad, minZ - pad],
            [maxX + pad, minZ - pad],
            [maxX + pad, mid],
            [minX - pad, mid],
          ]
    const sliceArea = area(intersection(poly, [{ outer: bandRing, holes: [] }]))
    if (sliceArea < targetAreaM2) lo = mid
    else hi = mid
  }
  return Number(((lo + hi) * 0.5).toFixed(3))
}

function separatorSegmentsForCut(
  poly: MultiPolygon,
  axis: 'x' | 'z',
  coord: number,
): [[number, number], [number, number]][] {
  const [minX, minZ, maxX, maxZ] = multiBounds(poly)
  const bandRing: Ring =
    axis === 'x'
      ? rectRingXZ(coord, (minZ + maxZ) / 2, 0.04, maxZ - minZ + 0.2, 0)
      : rectRingXZ((minX + maxX) / 2, coord, maxX - minX + 0.2, 0.04, 0)
  const clipped = intersection(poly, [{ outer: bandRing, holes: [] }])
  const segs: [[number, number], [number, number]][] = []
  for (const p of clipped) {
    if (area([p]) < 0.01) continue
    const [b0, b1, b2, b3] = multiBounds([p])
    if (axis === 'x') {
      if (b3 - b1 >= 0.35)
        segs.push([
          [coord, b1],
          [coord, b3],
        ])
    } else {
      if (b2 - b0 >= 0.35)
        segs.push([
          [b0, coord],
          [b2, coord],
        ])
    }
  }
  return segs
}

/**
 * Splits large combined open-plan `ZoneNode`s (such as `"Living / Dining / Kitchen"`) into
 * individually selectable `ZoneNode` polygons separated by invisible `SeparatorNode` lines,
 * adding zero physical walls. Safe to run idempotently on any scene.
 */
export function splitCompoundZones(nodes: NodeRecord): SplitZonesResult {
  const allNodes = Object.values(nodes)
  const levels = allNodes.filter((n) => n.type === 'level')

  let splitCount = 0
  let createdZones = 0
  let createdSeparators = 0

  for (const lvl of levels) {
    const levelId = String(lvl.id)
    const zones = allNodes.filter(
      (n) => n.type === 'zone' && n.parentId === levelId && Array.isArray(n.polygon),
    )
    const walls = allNodes.filter((n) => n.type === 'wall' && n.parentId === levelId)

    for (const z of zones) {
      const zName = String(z.name ?? '')
      const meta = (z.metadata ?? {}) as Record<string, unknown>
      if (meta.source === 'terrum_auto_split') continue
      if (detectRoomFunctions(zName).isOutdoor || detectRoomFunctions(zName).isShaft) continue

      const zRing = z.polygon as Ring
      if (zRing.length < 3) continue
      const zMulti: MultiPolygon = [{ outer: zRing, holes: [] }]
      const zArea = area(zMulti)
      if (zArea < 22.0) continue

      const low = zName.toLowerCase().replace(/\([^)]*\)/g, ' ')
      const hasBed = hasAny(low, ['bedroom', 'bed room', '1 bed', 'bed-1', 'schlafzimmer'])
      const hasKit = hasAny(low, ['kitchen', 'pantry', 'kitchenette', 'küche', 'kuche'])
      const hasLiv = hasAny(low, ['living', 'wohnen', 'wohnzimmer', 'family room'])
      const hasDin = hasAny(low, ['dining', 'essen', 'esszimmer'])
      const hasLge = hasAny(low, ['lounge'])

      const roleCount = [hasBed, hasKit, hasLiv || hasLge, hasDin].filter(Boolean).length
      if (roleCount < 2) continue

      const pieces: { role: string; poly: MultiPolygon; customName?: string }[] = []
      const cutSegs: [[number, number], [number, number]][] = []

      // Step 1: Detect partial interior wall lines that cleanly partition an alcove (e.g., Kitchen neck or Bed nib)
      let workingPoly = zMulti
      const [zMinX, zMinZ, zMaxX, zMaxZ] = multiBounds(workingPoly)

      // Check axis-aligned walls whose span crosses or enters the compound zone
      let carvedAlcove: { role: string; poly: MultiPolygon } | null = null
      if (hasBed || hasKit) {
        let bestWallCut: {
          axis: 'x' | 'z'
          coord: number
          small: MultiPolygon
          large: MultiPolygon
          score: number
        } | null = null

        for (const w of walls) {
          const st = w.start as [number, number] | undefined
          const en = w.end as [number, number] | undefined
          if (!st || !en) continue
          const isH = Math.abs(st[1] - en[1]) < 0.08
          const isV = Math.abs(st[0] - en[0]) < 0.08
          if (!isH && !isV) continue
          const axis: 'x' | 'z' = isV ? 'x' : 'z'
          const coord = axis === 'x' ? st[0] : st[1]
          const margin = 1.8
          if (axis === 'x' && (coord <= zMinX + margin || coord >= zMaxX - margin)) continue
          if (axis === 'z' && (coord <= zMinZ + margin || coord >= zMaxZ - margin)) continue

          const [pA, pB] = cutPolyAlongCoord(workingPoly, axis, coord)
          const areaA = area(pA)
          const areaB = area(pB)
          if (areaA < 8.0 || areaB < 10.0) continue

          const small = areaA <= areaB ? pA : pB
          const large = areaA <= areaB ? pB : pA
          const wallLen = Math.hypot(en[0] - st[0], en[1] - st[1])
          if (wallLen < 1.2) continue
          const [s0, s1, s2, s3] = multiBounds(small)
          const [l0, l1, l2, l3] = multiBounds(large)
          const smallOrth = axis === 'z' ? s2 - s0 : s3 - s1
          const largeOrth = axis === 'z' ? l2 - l0 : l3 - l1
          // Prefer cuts separating a narrower arm (Kitchen) or long actual dividing wall (Bedroom)
          const neckBonus = largeOrth > smallOrth * 1.45 && smallOrth <= 4.35 ? 12 : 0
          const score = neckBonus + wallLen * 5
          if (!bestWallCut || score > bestWallCut.score) {
            bestWallCut = { axis, coord, small, large, score }
          }
        }

        if (bestWallCut) {
          const [b0, b1, b2, b3] = multiBounds(bestWallCut.small)
          const [l0, l1, l2, l3] = multiBounds(bestWallCut.large)
          const smallWidth = bestWallCut.axis === 'z' ? b2 - b0 : b3 - b1
          const largeWidth = bestWallCut.axis === 'z' ? l2 - l0 : l3 - l1
          const isNeckArm = largeWidth > smallWidth * 1.45
          // Narrower neck arm is Kitchen alcove; balanced split with Bedroom puts Bedroom on smaller side
          const alcoveRole = hasBed
            ? 'bedroom'
            : hasKit && isNeckArm
              ? 'kitchen'
              : hasKit && area(bestWallCut.small) <= 22
                ? 'kitchen'
                : null
          if (alcoveRole) {
            carvedAlcove = { role: alcoveRole, poly: bestWallCut.small }
            cutSegs.push(
              ...separatorSegmentsForCut(workingPoly, bestWallCut.axis, bestWallCut.coord),
            )
            workingPoly = bestWallCut.large
          }
        }
      }

      if (carvedAlcove) pieces.push(carvedAlcove)

      // Step 2: Slice remaining open area into its remaining named roles along the longer axis
      const remRoles: { role: string; weight: number }[] = []
      if (hasBed && carvedAlcove?.role !== 'bedroom')
        remRoles.push({ role: 'bedroom', weight: 0.36 })
      if (hasKit && carvedAlcove?.role !== 'kitchen')
        remRoles.push({ role: 'kitchen', weight: 0.28 })
      if (hasLiv) remRoles.push({ role: 'living', weight: 0.42 })
      if (hasDin) remRoles.push({ role: 'dining', weight: 0.3 })
      if (hasLge && area(workingPoly) >= 52 && remRoles.length >= 2)
        remRoles.push({ role: 'lounge', weight: 0.28 })

      if (remRoles.length === 1) {
        pieces.push({ role: remRoles[0]!.role, poly: workingPoly })
      } else if (remRoles.length >= 2) {
        const totalW = remRoles.reduce((s, r) => s + r.weight, 0)
        const totalArea = area(workingPoly)
        const [w0, w1, w2, w3] = multiBounds(workingPoly)
        const axis: 'x' | 'z' = w2 - w0 >= w3 - w1 ? 'x' : 'z'
        let remPoly = workingPoly
        for (let i = 0; i < remRoles.length; i++) {
          const item = remRoles[i]!
          if (i === remRoles.length - 1) {
            if (area(remPoly) >= 3.5) pieces.push({ role: item.role, poly: remPoly })
          } else {
            const targetSliceArea = totalArea * (item.weight / totalW)
            const cutCoord = findCoordForTargetArea(remPoly, axis, targetSliceArea)
            const [leftP, rightP] = cutPolyAlongCoord(remPoly, axis, cutCoord)
            if (leftP.length && area(leftP) >= 3.5) {
              pieces.push({ role: item.role, poly: leftP })
            }
            cutSegs.push(...separatorSegmentsForCut(remPoly, axis, cutCoord))
            remPoly = rightP
          }
        }
      }

      if (pieces.length < 2) continue

      // Replace single combined parent ZoneNode cleanly with separate selectable ZoneNodes + SeparatorNodes
      const oldZoneId = String(z.id)
      const levelChildren = Array.isArray(lvl.children) ? (lvl.children as string[]) : []
      lvl.children = levelChildren.filter((cid) => cid !== oldZoneId)
      delete nodes[oldZoneId]

      const newSepIds: string[] = []
      for (const [s0, s1] of cutSegs) {
        const sepId = generateId('separator')
        nodes[sepId] = {
          object: 'node',
          id: sepId,
          type: 'separator',
          name: 'Space divider',
          parentId: levelId,
          visible: true,
          start: [Number(s0[0].toFixed(4)), Number(s0[1].toFixed(4))],
          end: [Number(s1[0].toFixed(4)), Number(s1[1].toFixed(4))],
          children: [],
          metadata: { source: 'terrum_auto_split', fromZone: zName },
        }
        ;(lvl.children as string[]).push(sepId)
        newSepIds.push(sepId)
        createdSeparators++
      }

      const usedNames = new Set<string>()
      for (const piece of pieces) {
        const outer = piece.poly[0]?.outer
        if (!outer || outer.length < 3) continue
        const style = ZONE_ROLE_STYLE[piece.role] ?? { name: 'Living Room', color: '#f59e0b' }
        let label = piece.customName ?? style.name
        if (usedNames.has(label)) {
          let n = 2
          while (usedNames.has(`${label} ${n}`)) n++
          label = `${label} ${n}`
        }
        usedNames.add(label)

        const subZoneId = generateId('zone')
        const clonedBase = { ...z }
        delete clonedBase.id
        delete clonedBase.boundaryWallIds
        nodes[subZoneId] = {
          ...clonedBase,
          object: 'node',
          id: subZoneId,
          type: 'zone',
          name: label,
          parentId: levelId,
          visible: z.visible ?? true,
          polygon: outer.map(([x, zz]) => [Number(x.toFixed(4)), Number(zz.toFixed(4))]),
          holes: [],
          autoFromWalls: false,
          enclosureStatus: 'open',
          spaceRole: 'room',
          boundaryWallIds: [],
          boundarySeparatorIds: newSepIds,
          color: style.color,
          children: [],
          metadata: {
            ...((z.metadata as Record<string, unknown> | undefined) ?? {}),
            source: 'terrum_auto_split',
            splitFrom: zName,
            role: piece.role,
          },
        }
        ;(lvl.children as string[]).push(subZoneId)
        createdZones++
      }

      splitCount++
    }
  }

  return { splitCount, createdZones, createdSeparators }
}

// --- Public Entry Point ---

export function autoFurnishScene(
  nodes: NodeRecord,
  options: AutoFurnishOptions = {},
): AutoFurnishResult {
  splitCompoundZones(nodes)
  const onlyIfEmpty = options.onlyIfEmpty ?? true
  const allNodes = Object.values(nodes)
  const levels = allNodes
    .filter((n) => n.type === 'level')
    .sort((a, b) => Number(a.level ?? 0) - Number(b.level ?? 0))

  let placedCount = 0
  let furnishedLevels = 0
  const countsByLevel: Record<string, number> = {}

  for (const lvl of levels) {
    const levelId = String(lvl.id)
    const lvlNameLow = String(lvl.name ?? '').toLowerCase()
    const existingItems = allNodes.filter((n) => n.type === 'item' && n.parentId === levelId)
    if (onlyIfEmpty && existingItems.length > 0) continue

    const zones = allNodes.filter(
      (n) => n.type === 'zone' && n.parentId === levelId && Array.isArray(n.polygon),
    )
    if (!zones.length) continue

    // Skip non-habitable structural/foundation levels (e.g. T/FDN footings, blank Roof unless outdoor terrace zones exist)
    const hasOutdoorZones = zones.some((z) => detectRoomFunctions(String(z.name ?? '')).isOutdoor)
    if (
      /\b(t\/?fdn|fdn|foundation|footing|plinth)\b/i.test(lvlNameLow) ||
      (/^\s*roof\s*$/i.test(lvlNameLow) && !hasOutdoorZones)
    ) {
      continue
    }

    // Skip levels that already contain baked-in IFC furniture meshes (e.g. Revit M_Sofa / M_Bed / M_Base Cabinet)
    const hasImportedFurniture = allNodes.some(
      (n) =>
        n.type === 'imported-mesh' &&
        n.parentId === levelId &&
        /(sofa|bed|table|chair|cabinet|vanity|desk|toilet|wc|furnishing|kitchen|sink)/i.test(
          String(n.name ?? ''),
        ),
    )
    if (onlyIfEmpty && hasImportedFurniture) continue

    const geom = buildLevelGeom(nodes, levelId)

    // Pre-collect specific named zone coverage so generic container zones like 'Room 1' don't double-furnish
    const namedMultiPolys: MultiPolygon = []
    for (const z of zones) {
      const nm = String(z.name ?? '')
      if (!/^room\s*\d*$/i.test(nm.trim()) && nm.trim().length > 0) {
        namedMultiPolys.push({ outer: z.polygon as Ring, holes: [] })
      }
    }
    const namedUnion = union(namedMultiPolys)

    // Pre-collect all zone polygons on this level so giant overlapping generic boxes carve around sibling rooms cleanly
    const zonePolysById = new Map<string, MultiPolygon>()
    for (const z of zones) {
      const r = z.polygon as Ring
      if (r.length >= 3) zonePolysById.set(String(z.id), [{ outer: r, holes: [] }])
    }

    const levelPlaced: PlacedItem[] = []
    let unnamedSmallCounter = 0

    for (const z of zones) {
      const zName = String(z.name ?? '')
      const zRing = z.polygon as Ring
      if (zRing.length < 3) continue
      const zMulti: MultiPolygon = [{ outer: zRing, holes: [] }]
      const zArea = area(zMulti)
      if (zArea < 1.2) continue

      const isGenericName = /^room\s*\d*$/i.test(zName.trim()) || zName.trim().length === 0
      const isGenericWrapper =
        isGenericName || Boolean((z.metadata as Record<string, unknown> | undefined)?.ifcDerived)
      if (isGenericWrapper && namedUnion.length) {
        const covered = area(intersection(zMulti, namedUnion))
        if (covered > zArea * 0.45) continue
      }

      const cls = detectRoomFunctions(zName)
      if (cls.isShaft) continue
      if (!cls.primary && !isGenericName) continue

      // Subtract walls + any smaller overlapping sibling zones if this is a generic outer box
      let effectiveZone = zMulti
      if (!cls.primary) {
        const smallerSiblings: MultiPolygon = []
        for (const [oid, om] of zonePolysById.entries()) {
          if (oid === String(z.id)) continue
          const oa = area(om)
          if (oa < zArea * 0.85 && multiIntersects(zMulti, om)) {
            smallerSiblings.push(...om)
          }
        }
        if (smallerSiblings.length) {
          effectiveZone = difference(effectiveZone, union(smallerSiblings))
        }
      }

      const rawSubs = difference(effectiveZone, geom.wallFlush).filter((p) => area([p]) >= 1.2)
      if (!rawSubs.length) continue
      const sortedSubs = [...rawSubs].sort((a, b) => area([b]) - area([a]))
      const mainPoly: MultiPolygon = [sortedSubs[0]!]
      const subArea = area(mainPoly)

      // Infer architectural room category cleanly by area when room is unnamed ('Room 1', etc.)
      let effectivePrimary = cls.primary
      if (!effectivePrimary) {
        if (subArea < 2.5) continue
        if (subArea < 5.2) {
          effectivePrimary = 'toilet'
        } else if (subArea < 7.8) {
          effectivePrimary = unnamedSmallCounter % 2 === 0 ? 'kitchen' : 'toilet'
          unnamedSmallCounter++
        } else if (subArea < 9.8) {
          effectivePrimary = 'study'
        } else if (subArea < 15.5) {
          effectivePrimary = 'bedroom'
        } else {
          effectivePrimary = 'living_dining'
        }
      }

      // Case A: Outdoor Roof Terrace or Balcony/Deck
      if (cls.isOutdoor) {
        const isLargeTerrace = area(mainPoly) >= 38
        const specs: FurnSpec[] = isLargeTerrace
          ? [
              {
                type: 'bar_counter',
                wallPref: 'longest_solid',
                sideClear: 0.15,
                frontClear: 0.75,
                blocksWindow: false,
              },
              {
                type: 'kitchen_sink',
                label: 'Terrace Bar Sink',
                wallPref: 'perpendicular_wall',
                sideClear: 0.1,
                frontClear: 0.65,
                blocksWindow: false,
              },
              {
                type: 'terrace_swing',
                wallPref: 'perpendicular_wall',
                sideClear: 0.25,
                frontClear: 0.7,
                blocksWindow: false,
              },
              {
                type: 'garden_bench',
                wallPref: 'longest_solid',
                sideClear: 0.2,
                frontClear: 0.6,
                blocksWindow: false,
              },
              {
                type: 'firepit_table',
                wallPref: 'centroid',
                sideClear: 0.9,
                frontClear: 0.9,
                blocksWindow: false,
              },
            ]
          : [
              {
                type: 'garden_bench',
                wallPref: 'longest_solid',
                sideClear: 0.15,
                frontClear: 0.55,
                blocksWindow: false,
              },
              ...(area(mainPoly) >= 28
                ? [
                    {
                      type: 'terrace_swing',
                      wallPref: 'perpendicular_wall',
                      sideClear: 0.2,
                      frontClear: 0.65,
                      blocksWindow: false,
                    } as FurnSpec,
                  ]
                : []),
              {
                type: 'bistro_table',
                wallPref: 'centroid',
                sideClear: 0.45,
                frontClear: 0.45,
                blocksWindow: false,
              },
            ]
        levelPlaced.push(
          ...placeInSubroom('outdoor', mainPoly, geom, specs, {
            addRoyalAccents: false,
            outdoorAccentMode: true,
          }),
        )
        continue
      }

      // Case B: Studio / 1-Bed Compound Zone combining bedroom + living/dining/kitchen cleanly along major axis
      const low = zName.toLowerCase()
      const hasBed = hasAny(low, ['bedroom', 'bed room', '1 bed', 'bed-1'])
      const hasLiv = hasAny(low, ['living', 'lounge', 'wohnen'])
      const hasKit = hasAny(low, ['kitchen', 'pantry', 'küche', 'kuche'])
      if (hasBed && hasLiv && area(mainPoly) >= 24) {
        const [bedSlice, livSlice] = splitAlongMajorAxis(mainPoly, [0.42, 0.58])
        if (bedSlice?.length)
          levelPlaced.push(...placeInSubroom('bedroom', bedSlice, geom, ROOM_RULES.bedroom!))
        if (livSlice?.length) {
          const livSpecs = hasKit
            ? [...ROOM_RULES.living_dining!, ...ROOM_RULES.kitchen!]
            : ROOM_RULES.living_dining!
          levelPlaced.push(...placeInSubroom('living_dining', livSlice, geom, livSpecs))
        }
        continue
      }

      // Case C: Giant Open-Plan Hall (>= 55 m²) combining Living + Dining + Lounge / Kitchen (zero hardcoded coords!)
      if (
        (effectivePrimary === 'living_dining' || effectivePrimary === 'living') &&
        subArea >= 55
      ) {
        // Place secondary enclosed alcove (if e.g. kitchen >= 5 m² exists separately in sortedSubs) as kitchen
        for (let k = 1; k < sortedSubs.length; k++) {
          const alcove: MultiPolygon = [sortedSubs[k]!]
          if (hasKit && area(alcove) >= 5.0) {
            levelPlaced.push(
              ...placeInSubroom('kitchen', alcove, geom, ROOM_RULES.kitchen!, {
                addRoyalAccents: false,
              }),
            )
          }
        }
        const [sLiving, sDining, sLounge] = splitAlongMajorAxis(mainPoly, [0.4, 0.3, 0.3])
        if (sLiving?.length) {
          const b = multiBounds(sLiving)
          levelPlaced.push(
            ...placeInSubroom('living', sLiving, geom, ROOM_RULES.living!, {
              livingAnchor: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
            }),
          )
        }
        if (sDining?.length) {
          levelPlaced.push(...placeInSubroom('dining', sDining, geom, ROOM_RULES.dining!))
        }
        if (sLounge?.length) {
          const loungeSpecs: FurnSpec[] = [
            {
              type: 'sofa_3',
              fallbacks: ['sofa_2'],
              wallPref: 'longest_solid',
              sideClear: 0.15,
              frontClear: 0.7,
              blocksWindow: false,
            },
            {
              type: 'centre_table',
              wallPref: 'in_front_of_sofa',
              sideClear: 0.15,
              frontClear: 0.25,
              blocksWindow: false,
            },
            {
              type: 'bar_counter',
              fallbacks: ['console'],
              wallPref: 'opposite_sofa',
              sideClear: 0.1,
              frontClear: 0.65,
              blocksWindow: false,
            },
            {
              type: 'single_chair',
              wallPref: 'perpendicular_wall',
              sideClear: 0.12,
              frontClear: 0.45,
              blocksWindow: false,
            },
          ]
          levelPlaced.push(...placeInSubroom('living', sLounge, geom, loungeSpecs))
        }
        continue
      }

      // Case D: Study / WFH + Single Bed (dual purpose room!)
      if (effectivePrimary === 'study' && hasAny(low, ['single bed', 'bed'])) {
        const wfhSpecs: FurnSpec[] = [
          {
            type: 'bed_double',
            label: 'Single Bed',
            scale: [0.85, 1, 0.95],
            wallPref: 'longest_solid',
            sideClear: 0.35,
            frontClear: 0.75,
            blocksWindow: false,
          },
          {
            type: 'side_table',
            wallPref: 'beside_bed',
            sideClear: 0.05,
            frontClear: 0.45,
            blocksWindow: false,
          },
          {
            type: 'study_desk',
            wallPref: 'opposite_door',
            sideClear: 0.15,
            frontClear: 0.75,
            blocksWindow: false,
          },
          {
            type: 'wardrobe_compact',
            wallPref: 'free_solid',
            sideClear: 0.08,
            frontClear: 0.6,
            blocksWindow: true,
          },
          {
            type: 'single_chair',
            wallPref: 'perpendicular_wall',
            sideClear: 0.1,
            frontClear: 0.5,
            blocksWindow: false,
          },
        ]
        levelPlaced.push(...placeInSubroom('bedroom', mainPoly, geom, wfhSpecs))
        continue
      }

      // Case E: Standard Enclosed Room (Bedrooms, Toilets/Bath, Kitchen/Küche, Study/Buero, Wohnen, Galerie, Flur/Foyer, Utility, W/W, Store)
      let ruleSpecs = ROOM_RULES[effectivePrimary]
      if (!ruleSpecs) continue
      // Spacious enclosed Kitchen (>= 13 m², e.g. FZK-Haus Küche 16.3 m²) comfortably fits a 4-Seater Dining breakfast table!
      if (effectivePrimary === 'kitchen' && subArea >= 13.0) {
        ruleSpecs = [
          ...ruleSpecs,
          {
            type: 'dining_4',
            wallPref: 'centroid',
            sideClear: 0.5,
            frontClear: 0.5,
            blocksWindow: false,
          },
        ]
      }
      // Small staff room without 'study' stays compact bedroom
      if (low.includes('staff room')) {
        ruleSpecs = [
          {
            type: 'bed_double',
            label: 'Single Bed',
            scale: [0.75, 1, 0.92],
            wallPref: 'longest_solid',
            sideClear: 0.1,
            frontClear: 0.4,
            blocksWindow: false,
          },
          {
            type: 'wardrobe_compact',
            wallPref: 'longest_solid',
            sideClear: 0.05,
            frontClear: 0.4,
            blocksWindow: true,
          },
        ]
      }
      levelPlaced.push(...placeInSubroom(effectivePrimary, mainPoly, geom, ruleSpecs))
    }

    if (levelPlaced.length > 0) {
      furnishedLevels++
      countsByLevel[levelId] = levelPlaced.length
      if (!Array.isArray(lvl.children)) lvl.children = []
      const children = lvl.children as string[]

      for (const it of levelPlaced) {
        const asset = ASSET_MAP[it.type]!
        const id = generateId('item')
        nodes[id] = {
          object: 'node',
          id,
          type: 'item',
          name: it.label,
          parentId: levelId,
          visible: true,
          metadata: { source: 'terrum_auto_furnish', ruleType: it.type },
          position: [Number(it.x.toFixed(4)), Number(it.y.toFixed(4)), Number(it.z.toFixed(4))],
          rotation: [0, Number(it.rotY.toFixed(5)), 0],
          scale: it.scale.map((v) => Number(v.toFixed(3))),
          children: [],
          asset: {
            id: asset.id,
            category: asset.category,
            name: it.label,
            thumbnail: '/items/double-bed/thumbnail.webp',
            source: 'library',
            src: `/items/${asset.id}/model.glb`,
            dimensions: [asset.w, asset.h, asset.d],
            offset: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
        }
        children.push(id)
        placedCount++
      }
    }
  }

  return { placedCount, furnishedLevels, countsByLevel }
}
