import { describe, expect, test } from 'bun:test'
import { validateBuildJson } from '../validation/validate-build-json'
import { autoFurnishScene, splitCompoundZones } from './index'

function makeMultiLangScene() {
  return {
    nodes: {
      site_1: {
        object: 'node',
        id: 'site_1',
        type: 'site',
        name: 'Site',
        parentId: null,
        visible: true,
        children: ['building_1'],
        polygon: {
          type: 'polygon',
          points: [
            [0, 0],
            [16, 0],
            [16, -12],
            [0, -12],
          ],
        },
      },
      building_1: {
        object: 'node',
        id: 'building_1',
        type: 'building',
        name: 'House',
        parentId: 'site_1',
        visible: true,
        children: ['level_0', 'level_1'],
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      level_0: {
        object: 'node',
        id: 'level_0',
        type: 'level',
        name: 'Erdgeschoss',
        parentId: 'building_1',
        visible: true,
        level: 0,
        children: [
          'wall_1',
          'wall_2',
          'wall_3',
          'wall_4',
          'wall_5',
          'wall_6',
          'zone_bed',
          'zone_bath',
          'zone_kitchen',
          'zone_study',
          'zone_wrap',
        ],
      },
      level_1: {
        object: 'node',
        id: 'level_1',
        type: 'level',
        name: 'Terrace',
        parentId: 'building_1',
        visible: true,
        level: 1,
        children: ['wall_t1', 'wall_t2', 'wall_t3', 'wall_t4', 'zone_terrace'],
      },
      wall_1: {
        object: 'node',
        id: 'wall_1',
        type: 'wall',
        parentId: 'level_0',
        visible: true,
        children: [],
        thickness: 0.2,
        height: 2.8,
        start: [0, 0],
        end: [12, 0],
      },
      wall_2: {
        object: 'node',
        id: 'wall_2',
        type: 'wall',
        parentId: 'level_0',
        visible: true,
        children: [],
        thickness: 0.2,
        height: 2.8,
        start: [12, 0],
        end: [12, -10],
      },
      wall_3: {
        object: 'node',
        id: 'wall_3',
        type: 'wall',
        parentId: 'level_0',
        visible: true,
        children: [],
        thickness: 0.2,
        height: 2.8,
        start: [12, -10],
        end: [0, -10],
      },
      wall_4: {
        object: 'node',
        id: 'wall_4',
        type: 'wall',
        parentId: 'level_0',
        visible: true,
        children: [],
        thickness: 0.2,
        height: 2.8,
        start: [0, -10],
        end: [0, 0],
      },
      wall_5: {
        object: 'node',
        id: 'wall_5',
        type: 'wall',
        parentId: 'level_0',
        visible: true,
        children: [],
        thickness: 0.15,
        height: 2.8,
        start: [6, 0],
        end: [6, -10],
      },
      wall_6: {
        object: 'node',
        id: 'wall_6',
        type: 'wall',
        parentId: 'level_0',
        visible: true,
        children: [],
        thickness: 0.15,
        height: 2.8,
        start: [0, -5],
        end: [12, -5],
      },
      zone_bed: {
        object: 'node',
        id: 'zone_bed',
        type: 'zone',
        name: 'Schlafzimmer',
        parentId: 'level_0',
        visible: true,
        children: [],
        color: '#3b82f6',
        polygon: [
          [6.1, -0.15],
          [11.85, -0.15],
          [11.85, -4.85],
          [6.1, -4.85],
        ],
      },
      zone_bath: {
        object: 'node',
        id: 'zone_bath',
        type: 'zone',
        name: 'Bad',
        parentId: 'level_0',
        visible: true,
        children: [],
        color: '#06b6d4',
        polygon: [
          [0.15, -0.15],
          [5.85, -0.15],
          [5.85, -4.85],
          [0.15, -4.85],
        ],
      },
      zone_kitchen: {
        object: 'node',
        id: 'zone_kitchen',
        type: 'zone',
        name: 'Küche',
        parentId: 'level_0',
        visible: true,
        children: [],
        color: '#f59e0b',
        polygon: [
          [0.15, -5.15],
          [5.85, -5.15],
          [5.85, -9.85],
          [0.15, -9.85],
        ],
      },
      zone_study: {
        object: 'node',
        id: 'zone_study',
        type: 'zone',
        name: 'Buero',
        parentId: 'level_0',
        visible: true,
        children: [],
        color: '#8b5cf6',
        polygon: [
          [6.1, -5.15],
          [11.85, -5.15],
          [11.85, -9.85],
          [6.1, -9.85],
        ],
      },
      // Generic wrapper zone covering named rooms should be skipped automatically
      zone_wrap: {
        object: 'node',
        id: 'zone_wrap',
        type: 'zone',
        name: 'Room 1',
        parentId: 'level_0',
        visible: true,
        children: [],
        color: '#64748b',
        polygon: [
          [0, 0],
          [12, 0],
          [12, -10],
          [0, -10],
        ],
      },
      wall_t1: {
        object: 'node',
        id: 'wall_t1',
        type: 'wall',
        parentId: 'level_1',
        visible: true,
        children: [],
        thickness: 0.15,
        height: 1.1,
        start: [0, 0],
        end: [12, 0],
      },
      wall_t2: {
        object: 'node',
        id: 'wall_t2',
        type: 'wall',
        parentId: 'level_1',
        visible: true,
        children: [],
        thickness: 0.15,
        height: 1.1,
        start: [12, 0],
        end: [12, -10],
      },
      wall_t3: {
        object: 'node',
        id: 'wall_t3',
        type: 'wall',
        parentId: 'level_1',
        visible: true,
        children: [],
        thickness: 0.15,
        height: 1.1,
        start: [12, -10],
        end: [0, -10],
      },
      wall_t4: {
        object: 'node',
        id: 'wall_t4',
        type: 'wall',
        parentId: 'level_1',
        visible: true,
        children: [],
        thickness: 0.15,
        height: 1.1,
        start: [0, -10],
        end: [0, 0],
      },
      zone_terrace: {
        object: 'node',
        id: 'zone_terrace',
        type: 'zone',
        name: 'Open Roof Terrace',
        parentId: 'level_1',
        visible: true,
        children: [],
        color: '#22c55e',
        polygon: [
          [0.1, -0.1],
          [11.9, -0.1],
          [11.9, -9.9],
          [0.1, -9.9],
        ],
      },
    },
    rootNodeIds: ['site_1'],
  }
}

describe('autoFurnishScene', () => {
  test('furnishes multilingual rooms with sinks and proper urban terrace pieces', () => {
    const scene = makeMultiLangScene()
    const res = autoFurnishScene(scene.nodes as Record<string, Record<string, unknown>>)

    expect(res.furnishedLevels).toBe(2)
    expect(res.placedCount).toBeGreaterThan(20)

    const groundItems = Object.values(scene.nodes).filter(
      (n: any) => n.type === 'item' && n.parentId === 'level_0',
    ) as any[]
    const terraceItems = Object.values(scene.nodes).filter(
      (n: any) => n.type === 'item' && n.parentId === 'level_1',
    ) as any[]

    // Bathroom gets WC + Wash Basin, Kitchen gets Kitchen Sink + Refrigerator + Counter
    const groundNames = groundItems.map((i) => i.name)
    expect(groundNames).toContain('Queen Bed')
    expect(groundNames).toContain('WC')
    expect(groundNames).toContain('Wash Basin')
    expect(groundNames).toContain('Kitchen Sink')
    expect(groundNames).toContain('Executive Study Desk')

    // Terrace has urban architectural lounge pieces & bar sink, NO dining table or sofas
    const terraceNames = terraceItems.map((i) => i.name)
    expect(terraceNames).toContain('Stone Firepit Table')
    expect(terraceNames).toContain('Terrace Lounge Chair')
    expect(terraceNames).toContain('Marble Bar Counter')
    expect(terraceNames).toContain('Terrace Bar Sink')
    expect(terraceNames).not.toContain('6-Seater Dining')
    expect(terraceNames).not.toContain('L-Shape Sofa')

    // Second run with onlyIfEmpty skips already furnished levels cleanly
    const second = autoFurnishScene(scene.nodes as Record<string, Record<string, unknown>>)
    expect(second.placedCount).toBe(0)

    const validation = validateBuildJson(scene)
    expect(validation.ok).toBe(true)
  })

  test('splitCompoundZones divides open-plan Living / Dining / Kitchen into separate selectable zones without walls', () => {
    const openScene = {
      nodes: {
        site_1: {
          object: 'node',
          id: 'site_1',
          type: 'site',
          name: 'Site',
          parentId: null,
          visible: true,
          children: ['building_1'],
          polygon: {
            type: 'polygon',
            points: [
              [0, 0],
              [16, 0],
              [16, -12],
              [0, -12],
            ],
          },
        },
        building_1: {
          object: 'node',
          id: 'building_1',
          type: 'building',
          name: 'House',
          parentId: 'site_1',
          visible: true,
          children: ['level_0'],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        level_0: {
          object: 'node',
          id: 'level_0',
          type: 'level',
          name: 'Floor 1',
          parentId: 'building_1',
          visible: true,
          level: 0,
          children: ['wall_a', 'wall_b', 'wall_c', 'wall_d', 'zone_combo'],
        },
        wall_a: {
          object: 'node',
          id: 'wall_a',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [0, 0],
          end: [12, 0],
        },
        wall_b: {
          object: 'node',
          id: 'wall_b',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [12, 0],
          end: [12, -6],
        },
        wall_c: {
          object: 'node',
          id: 'wall_c',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [12, -6],
          end: [0, -6],
        },
        wall_d: {
          object: 'node',
          id: 'wall_d',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [0, -6],
          end: [0, 0],
        },
        zone_combo: {
          object: 'node',
          id: 'zone_combo',
          type: 'zone',
          name: 'LIVING / DINING / KITCHEN',
          parentId: 'level_0',
          visible: true,
          children: [],
          color: '#f59e0b',
          polygon: [
            [0.1, -0.1],
            [11.9, -0.1],
            [11.9, -5.9],
            [0.1, -5.9],
          ],
        },
      },
      rootNodeIds: ['site_1'],
    }

    const res = splitCompoundZones(openScene.nodes as Record<string, Record<string, unknown>>)
    expect(res.splitCount).toBe(1)
    expect(res.createdZones).toBe(3)
    expect(res.createdSeparators).toBeGreaterThanOrEqual(2)

    const zones = Object.values(openScene.nodes).filter((n: any) => n.type === 'zone') as any[]
    const walls = Object.values(openScene.nodes).filter((n: any) => n.type === 'wall')
    expect(zones.map((z) => z.name).sort()).toEqual(['Dining', 'Kitchen', 'Living Room'])
    // Zero physical walls added
    expect(walls).toHaveLength(4)
    // Verify each zone received its exact proportional floor area share (~69.6 m2 total -> ~19.9 / ~29.8 / ~19.9)
    const areaOf = (poly: [number, number][]) =>
      Math.abs(
        poly.reduce((sum, p, i) => {
          const q = poly[(i + 1) % poly.length]!
          return sum + p[0] * q[1] - q[0] * p[1]
        }, 0) / 2,
      )
    const kitchenZone = zones.find((z) => z.name === 'Kitchen')!
    const livingZone = zones.find((z) => z.name === 'Living Room')!
    const diningZone = zones.find((z) => z.name === 'Dining')!
    expect(Math.abs(areaOf(kitchenZone.polygon) - 69.6 * 0.28)).toBeLessThan(0.5)
    expect(Math.abs(areaOf(livingZone.polygon) - 69.6 * 0.42)).toBeLessThan(0.5)
    expect(Math.abs(areaOf(diningZone.polygon) - 69.6 * 0.3)).toBeLessThan(0.5)
    expect(validateBuildJson(openScene).ok).toBe(true)
  })

  test('keeps kitchen/pantry entry door corridors clear of refrigerators and bulky items', () => {
    const pantryScene = {
      nodes: {
        site_1: {
          object: 'node',
          id: 'site_1',
          type: 'site',
          name: 'Site',
          parentId: null,
          visible: true,
          children: ['building_1'],
          polygon: {
            type: 'polygon',
            points: [
              [0, 0],
              [10, 0],
              [10, -10],
              [0, -10],
            ],
          },
        },
        building_1: {
          object: 'node',
          id: 'building_1',
          type: 'building',
          name: 'House',
          parentId: 'site_1',
          visible: true,
          children: ['level_0'],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        level_0: {
          object: 'node',
          id: 'level_0',
          type: 'level',
          name: 'Terrace',
          parentId: 'building_1',
          visible: true,
          level: 0,
          children: ['wall_n', 'wall_e', 'wall_s', 'wall_w', 'zone_pantry'],
        },
        wall_n: {
          object: 'node',
          id: 'wall_n',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [0, 0],
          end: [2.8, 0],
        },
        wall_e: {
          object: 'node',
          id: 'wall_e',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [2.8, 0],
          end: [2.8, -4.6],
        },
        wall_s: {
          object: 'node',
          id: 'wall_s',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: ['door_s'],
          thickness: 0.15,
          height: 2.8,
          start: [2.8, -4.6],
          end: [0, -4.6],
        },
        wall_w: {
          object: 'node',
          id: 'wall_w',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [0, -4.6],
          end: [0, 0],
        },
        door_s: {
          object: 'node',
          id: 'door_s',
          type: 'door',
          name: 'Door 700',
          parentId: 'wall_s',
          visible: true,
          wallId: 'wall_s',
          position: [0.65, 1.05, 0], // world (2.15, -4.6)
          width: 0.7,
          height: 2.1,
        },
        zone_pantry: {
          object: 'node',
          id: 'zone_pantry',
          type: 'zone',
          name: 'PANTRY',
          parentId: 'level_0',
          visible: true,
          children: [],
          color: '#f59e0b',
          polygon: [
            [0.1, -0.1],
            [2.7, -0.1],
            [2.7, -4.5],
            [0.1, -4.5],
          ],
        },
      },
      rootNodeIds: ['site_1'],
    }

    autoFurnishScene(pantryScene.nodes as Record<string, Record<string, unknown>>)
    const items = Object.values(pantryScene.nodes).filter((n: any) => n.type === 'item') as any[]
    const fridge = items.find((it) => it.asset?.id === 'terrum-fridge')
    expect(fridge).toBeDefined()
    // Door is at (2.15, -4.6): ensure the fridge maintains >1.3m clearance from the entry doorway
    const distToDoor = Math.hypot(fridge.position[0] - 2.15, fridge.position[2] - -4.6)
    expect(distToDoor).toBeGreaterThan(1.3)
  })

  test('places bedroom bed away from entry door and sofa/wardrobe accessible from entry', () => {
    const bedScene = {
      nodes: {
        site_1: {
          object: 'node',
          id: 'site_1',
          type: 'site',
          name: 'Site',
          parentId: null,
          visible: true,
          children: ['building_1'],
          polygon: {
            type: 'polygon',
            points: [
              [0, 0],
              [10, 0],
              [10, -10],
              [0, -10],
            ],
          },
        },
        building_1: {
          object: 'node',
          id: 'building_1',
          type: 'building',
          name: 'House',
          parentId: 'site_1',
          visible: true,
          children: ['level_0'],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        level_0: {
          object: 'node',
          id: 'level_0',
          type: 'level',
          name: 'Floor 1',
          parentId: 'building_1',
          visible: true,
          level: 0,
          children: ['wall_n', 'wall_e', 'wall_s', 'wall_w', 'zone_bed'],
        },
        wall_n: {
          object: 'node',
          id: 'wall_n',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [0, 0],
          end: [4.8, 0],
        },
        wall_e: {
          object: 'node',
          id: 'wall_e',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [4.8, 0],
          end: [4.8, -5.8],
        },
        wall_s: {
          object: 'node',
          id: 'wall_s',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: ['door_s'],
          thickness: 0.15,
          height: 2.8,
          start: [4.8, -5.8],
          end: [0, -5.8],
        },
        wall_w: {
          object: 'node',
          id: 'wall_w',
          type: 'wall',
          parentId: 'level_0',
          visible: true,
          children: [],
          thickness: 0.15,
          height: 2.8,
          start: [0, -5.8],
          end: [0, 0],
        },
        door_s: {
          object: 'node',
          id: 'door_s',
          type: 'door',
          name: 'Door 900',
          parentId: 'wall_s',
          visible: true,
          wallId: 'wall_s',
          position: [0.8, 1.05, 0], // world (4.0, -5.8) on south-east entry corner
          width: 0.9,
          height: 2.1,
        },
        zone_bed: {
          object: 'node',
          id: 'zone_bed',
          type: 'zone',
          name: 'BEDROOM 1',
          parentId: 'level_0',
          visible: true,
          children: [],
          color: '#6366f1',
          polygon: [
            [0.1, -0.1],
            [4.7, -0.1],
            [4.7, -5.7],
            [0.1, -5.7],
          ],
        },
      },
      rootNodeIds: ['site_1'],
    }

    autoFurnishScene(bedScene.nodes as Record<string, Record<string, unknown>>)
    const items = Object.values(bedScene.nodes).filter((n: any) => n.type === 'item') as any[]
    const bed = items.find(
      (it) => it.asset?.id === 'terrum-bed-queen' || it.asset?.id === 'terrum-bed-double',
    )
    const sofa = items.find(
      (it) => it.asset?.id === 'terrum-sofa-2' || it.asset?.id === 'terrum-single-chair',
    )
    expect(bed).toBeDefined()
    expect(sofa).toBeDefined()
    const bedDoorDist = Math.hypot(bed.position[0] - 4.0, bed.position[2] - -5.8)
    const sofaDoorDist = Math.hypot(sofa.position[0] - 4.0, sofa.position[2] - -5.8)
    expect(bedDoorDist).toBeGreaterThan(sofaDoorDist)
  })
})
