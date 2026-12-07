import { describe, expect, test } from 'bun:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ImportedMeshNode } from '@pascal-app/core'
import { convertIfcToPascal, type PascalSceneGraph } from '../src'
import { buildIfcExport } from '../src/export'
import { IfcBuilder, rectangle } from './ifc-builder'

const wasmPath = `${dirname(fileURLToPath(import.meta.resolve('web-ifc')))}/`
const RISE = 0.16
const STEPS = 10
const MM = 3

/** Ten 1.2 m wide treads, 0.3 m deep, climbing towards −y. */
const treads = Array.from({ length: STEPS }, (_, step) =>
  rectangle(2, 5 - 0.3 * (step + 1), 3.2, 5 - 0.3 * step),
)

async function convert(builder: IfcBuilder) {
  return convertIfcToPascal(new TextEncoder().encode(builder.toString()), undefined, { wasmPath })
}

function meshes(scene: PascalSceneGraph) {
  return Object.values(scene.nodes).filter(
    (node): node is ImportedMeshNode => node.type === 'imported-mesh',
  )
}

const ifcTypeOf = (node: ImportedMeshNode) => (node.metadata as { ifcType?: string }).ifcType

// IfcOpenShell scripts write a staircase as one IfcStair whose body holds every
// step. The importer only fell back on IfcStairFlight, so such staircases
// vanished, from the scene and from any IFC written back out of it.
describe('staircases drawn as one stepped body', () => {
  test('come through as their exact shape, on their storey', async () => {
    const builder = new IfcBuilder()
    builder.steppedStair(treads, RISE)
    const scene = await convert(builder)
    const stairs = meshes(scene).filter((node) => ifcTypeOf(node) === 'IFCSTAIR')

    expect(stairs.length).toBe(1)
    const stair = stairs[0]!
    expect(stair.name).toBe('Stair')
    expect(scene.nodes[stair.parentId as string]?.type).toBe('level')

    let top = Number.NEGATIVE_INFINITY
    let bottom = Number.POSITIVE_INFINITY
    for (const primitive of stair.primitives)
      for (let index = 1; index < primitive.positions.length; index += 3) {
        top = Math.max(top, primitive.positions[index]!)
        bottom = Math.min(bottom, primitive.positions[index]!)
      }
    expect(bottom).toBeCloseTo(0, MM)
    expect(top).toBeCloseTo(RISE * STEPS, MM)
  })

  test('are written back out as an IfcStair', async () => {
    const builder = new IfcBuilder()
    builder.steppedStair(treads, RISE)
    const scene = await convert(builder)
    const { ifc } = buildIfcExport({ nodes: scene.nodes, collections: scene.collections })

    expect(ifc).toMatch(/IFCSTAIR\('[^']{22}',#\d+,'Stair',/)
  })

  test('a staircase whose flight came through is not drawn a second time', async () => {
    const builder = new IfcBuilder()
    builder.steppedStair(treads, RISE, { flight: true })
    const scene = await convert(builder)
    const kinds = meshes(scene).map(ifcTypeOf)

    expect(kinds).toEqual(['IFCSTAIRFLIGHT'])
  })
})
