import { describe, expect, test } from 'bun:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DoorNode } from '@pascal-app/core'
import { convertIfcToPascal } from '../src'
import { buildIfcExport } from '../src/export'
import { expectWellFormedStep } from './export-step-check'
import { IfcBuilder, rectangle } from './ifc-builder'

const wasmPath = `${dirname(fileURLToPath(import.meta.resolve('web-ifc')))}/`

async function doorsOf(builder: IfcBuilder) {
  const scene = await convertIfcToPascal(new TextEncoder().encode(builder.toString()), undefined, {
    wasmPath,
  })
  return Object.values(scene.nodes).filter((node): node is DoorNode => node.type === 'door')
}

// A door or window with no Pascal wall of its own is matched to the nearest
// wall. That search looked on every floor, so on a stacked plan an opening on
// one floor landed in the wall at the same spot on the floor below; and it
// moved openings the file cuts into an element kept as its exact shape.
describe('finding a wall for a door or window', () => {
  test('only a wall on the opening’s own floor can host it', async () => {
    const builder = new IfcBuilder()
    builder.outlineWall(rectangle(0, 0, 10, 0.15))
    const upper = builder.extraStorey('Upper', 3)
    builder.looseDoor(upper, [5, 0.075])

    expect(await doorsOf(builder)).toEqual([])
  })

  test('a wall on the same floor still hosts a door the file gives no wall', async () => {
    const builder = new IfcBuilder()
    const { wall } = builder.outlineWall(rectangle(0, 0, 10, 0.15))
    builder.looseDoor({ storey: builder.storey, placement: 32 }, [5, 0.075])
    const doors = await doorsOf(builder)

    expect(doors.length).toBe(1)
    expect(doors[0]!.position[0]).toBeCloseTo(5, 3)
    expect(wall).toBeGreaterThan(0)
  })

  test('an opening cut into a wall kept as its exact shape is not moved to a neighbour', async () => {
    const builder = new IfcBuilder()
    // A U-shaped parapet (kept as its exact shape) with a door cut into it…
    const parapet = builder.outlineWall(
      [
        [0, 0],
        [10, 0],
        [10, 6],
        [9.85, 6],
        [9.85, 0.15],
        [0.15, 0.15],
        [0.15, 6],
        [0, 6],
      ],
      1.1,
    )
    builder.door(parapet, 5)
    // …and an ordinary wall 0.6 m away on the same floor.
    builder.outlineWall(rectangle(3, 0.6, 7, 0.75))

    expect(await doorsOf(builder)).toEqual([])
  })

  test('a door kept as its exact shape is still written back as a door', async () => {
    const builder = new IfcBuilder()
    const parapet = builder.outlineWall(
      [
        [0, 0],
        [10, 0],
        [10, 6],
        [9.85, 6],
        [9.85, 0.15],
        [0.15, 0.15],
        [0.15, 6],
        [0, 6],
      ],
      1.1,
    )
    builder.door(parapet, 5, 0.9, 1.0, true)
    const scene = await convertIfcToPascal(
      new TextEncoder().encode(builder.toString()),
      undefined,
      {
        wasmPath,
      },
    )
    const { ifc } = buildIfcExport({ nodes: scene.nodes, collections: scene.collections })

    expectWellFormedStep(ifc)
    expect(ifc).toMatch(/IFCDOOR\('[^']{22}',#\d+,'Door',/)
    expect(ifc).not.toMatch(/IFCBUILDINGELEMENTPROXY\('[^']{22}',#\d+,'Door',/)
  })
})
