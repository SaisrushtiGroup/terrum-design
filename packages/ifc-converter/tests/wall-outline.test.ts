import { describe, expect, test } from 'bun:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WallNode } from '@pascal-app/core'
import { convertIfcToPascal } from '../src'
import { IfcBuilder, rectangle } from './ifc-builder'

const wasmPath = `${dirname(fileURLToPath(import.meta.resolve('web-ifc')))}/`
const MM = 3

async function wallsOf(builder: IfcBuilder, simplify = false) {
  const scene = await convertIfcToPascal(new TextEncoder().encode(builder.toString()), undefined, {
    wasmPath,
    simplify,
  })
  return Object.values(scene.nodes).filter((node): node is WallNode => node.type === 'wall')
}

const lengthOf = (wall: WallNode) =>
  Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1])

// A wall with no Axis curve whose outline is drawn straight in plan
// coordinates carries no direction of its own. Reading every such outline as
// running along x turned north–south walls sideways: their thickness became
// their length, thin ones were pruned as tiny, and their windows collapsed
// onto one spot.
describe('walls known only by their plan outline', () => {
  test('an east–west outline runs along x', async () => {
    const builder = new IfcBuilder()
    builder.outlineWall(rectangle(1, 2, 5, 2.15))
    const [wall] = await wallsOf(builder)

    expect(wall!.start[0]).toBeCloseTo(1, MM)
    expect(wall!.start[1]).toBeCloseTo(-2.075, MM)
    expect(wall!.end[0]).toBeCloseTo(5, MM)
    expect(wall!.end[1]).toBeCloseTo(-2.075, MM)
    expect(wall!.thickness).toBeCloseTo(0.15, MM)
  })

  test('a north–south outline runs along y, not sideways', async () => {
    const builder = new IfcBuilder()
    builder.outlineWall(rectangle(2, 1, 2.15, 5))
    const [wall] = await wallsOf(builder)

    expect(wall!.start[0]).toBeCloseTo(2.075, MM)
    expect(wall!.start[1]).toBeCloseTo(-1, MM)
    expect(wall!.end[0]).toBeCloseTo(2.075, MM)
    expect(wall!.end[1]).toBeCloseTo(-5, MM)
    expect(wall!.thickness).toBeCloseTo(0.15, MM)
  })

  test('a thin north–south glazed wall survives clean-up', async () => {
    const builder = new IfcBuilder()
    builder.outlineWall(rectangle(23.425, 9.15, 23.5, 14.114))
    const walls = await wallsOf(builder, true)

    expect(walls.length).toBe(1)
    expect(lengthOf(walls[0]!)).toBeCloseTo(4.964, MM)
    expect(walls[0]!.thickness).toBeCloseTo(0.075, MM)
  })

  test('a mitred north–south outline keeps its full length', async () => {
    const builder = new IfcBuilder()
    builder.outlineWall([
      [0, 0],
      [0.2, 0.2],
      [0.2, 3.8],
      [0, 4],
    ])
    const [wall] = await wallsOf(builder)

    expect(wall!.start[0]).toBeCloseTo(0.1, MM)
    expect(wall!.end[0]).toBeCloseTo(0.1, MM)
    expect(lengthOf(wall!)).toBeCloseTo(4, MM)
    expect(wall!.thickness).toBeCloseTo(0.2, MM)
  })

  test('an outline that bends round is kept as its exact shape, not one huge wall', async () => {
    const builder = new IfcBuilder()
    // A U-shaped parapet round three sides of a 10 × 6 m terrace, as one wall.
    builder.outlineWall(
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
    // An ordinary wall standing on the terrace, inside the parapet's extent.
    builder.outlineWall(rectangle(3, 2, 7, 2.15))
    const scene = await convertIfcToPascal(
      new TextEncoder().encode(builder.toString()),
      undefined,
      { wasmPath },
    )
    const walls = Object.values(scene.nodes).filter(
      (node): node is WallNode => node.type === 'wall',
    )
    const shapes = Object.values(scene.nodes).filter((node) => node.type === 'imported-mesh')

    expect(walls.length).toBe(1)
    expect(lengthOf(walls[0]!)).toBeCloseTo(4, MM)
    expect(walls[0]!.thickness).toBeCloseTo(0.15, MM)
    expect(shapes.map((node) => (node.metadata as { ifcType?: string }).ifcType)).toEqual([
      'IFCWALL',
    ])
  })

  test('a rotated outline runs along its own long side', async () => {
    const angle = Math.PI / 6
    const along: [number, number] = [Math.cos(angle), Math.sin(angle)]
    const across: [number, number] = [-along[1], along[0]]
    const corner = (u: number, v: number): [number, number] => [
      3 + u * along[0] + v * across[0],
      2 + u * along[1] + v * across[1],
    ]
    const builder = new IfcBuilder()
    builder.outlineWall([corner(0, -0.1), corner(4, -0.1), corner(4, 0.1), corner(0, 0.1)])
    const [wall] = await wallsOf(builder)

    expect(lengthOf(wall!)).toBeCloseTo(4, MM)
    expect(wall!.thickness).toBeCloseTo(0.2, MM)
    expect(wall!.start[0]).toBeCloseTo(3, MM)
    expect(wall!.start[1]).toBeCloseTo(-2, MM)
    expect(wall!.end[0]).toBeCloseTo(3 + 4 * along[0], MM)
    expect(wall!.end[1]).toBeCloseTo(-(2 + 4 * along[1]), MM)
  })
})
