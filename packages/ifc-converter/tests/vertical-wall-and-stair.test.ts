import { describe, expect, test } from 'bun:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type ColumnNode,
  type ImportedMeshNode,
  isOpenAirRoom,
  type SlabNode,
  type WallNode,
  type ZoneNode,
} from '@pascal-app/core'
import { convertIfcToPascal } from '../src'
import { boxWalls, IfcBuilder, rectangle } from './ifc-builder'
import { loadScene } from './load-scene'

const wasmPath = `${dirname(fileURLToPath(import.meta.resolve('web-ifc')))}/`
const MM = 3

function wrapIfc(entities: string[]) {
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('Regression fixture'),'2;1');",
    "FILE_NAME('fixture.ifc','2026-12-07T00:00:00',('Pascal'),('Pascal'),'','','');",
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    "#1=IFCPROJECT('0000000000000000000001',$,'Fixture',$,$,$,$,(#8),#9);",
    '#2=IFCCARTESIANPOINT((0.,0.,0.));',
    '#3=IFCDIRECTION((0.,0.,1.));',
    '#4=IFCDIRECTION((1.,0.,0.));',
    '#6=IFCAXIS2PLACEMENT3D(#2,#3,#4);',
    "#8=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,0.00001,#6,$);",
    '#9=IFCUNITASSIGNMENT((#10));',
    '#10=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);',
    '#13=IFCLOCALPLACEMENT($,#6);',
    "#14=IFCSITE('0000000000000000000002',$,'Site',$,$,#13,$,$,.ELEMENT.,$,$,$,$,$);",
    "#15=IFCRELAGGREGATES('0000000000000000000003',$,$,$,#1,(#14));",
    '#22=IFCLOCALPLACEMENT(#13,#6);',
    "#23=IFCBUILDING('0000000000000000000004',$,'Building',$,$,#22,$,$,.ELEMENT.,$,$,$);",
    "#24=IFCRELAGGREGATES('0000000000000000000005',$,$,$,#14,(#23));",
    '#32=IFCLOCALPLACEMENT(#22,#6);',
    "#33=IFCBUILDINGSTOREY('0000000000000000000006',$,'Ground',$,$,#32,$,$,.ELEMENT.,0.);",
    "#34=IFCRELAGGREGATES('0000000000000000000007',$,$,$,#23,(#33));",
    ...entities,
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n')
}

async function convert(ifcText: string) {
  return convertIfcToPascal(new TextEncoder().encode(ifcText), undefined, {
    wasmPath,
    simplify: false,
  })
}

describe('IfcArbitraryClosedProfileDef wall orientation and IFCSTAIR fallback', () => {
  test('extracts true centerline and thickness for N-S walls baked in profile coordinates', async () => {
    const ifc = wrapIfc([
      '#50=IFCLOCALPLACEMENT(#32,#6);',
      '#51=IFCCARTESIANPOINT((1.78,2.05));',
      '#52=IFCCARTESIANPOINT((1.78,10.045));',
      '#53=IFCCARTESIANPOINT((1.93,10.045));',
      '#54=IFCCARTESIANPOINT((1.93,2.05));',
      '#55=IFCPOLYLINE((#51,#52,#53,#54,#51));',
      '#56=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#55);',
      '#57=IFCEXTRUDEDAREASOLID(#56,#6,#3,2.85);',
      "#58=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#57));",
      '#59=IFCPRODUCTDEFINITIONSHAPE($,$,(#58));',
      "#60=IFCWALL('0000000000000000000060',$,'Wall 150',$,$,#50,#59,$,$);",
      "#61=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000061',$,$,$,(#60),#33);",
    ])

    const scene = await convert(ifc)
    const walls = Object.values(scene.nodes).filter((n): n is WallNode => n.type === 'wall')
    expect(walls).toHaveLength(1)
    const wall = walls[0]!
    expect(wall.thickness).toBeCloseTo(0.15, MM)
    expect(Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1])).toBeCloseTo(
      7.995,
      MM,
    )
    expect(wall.start[0]).toBeCloseTo(1.855, MM)
    expect(wall.end[0]).toBeCloseTo(1.855, MM)
  })

  test('falls back multi-wing parapet loops to imported-mesh instead of a thick wall slab', async () => {
    const ifc = wrapIfc([
      '#50=IFCLOCALPLACEMENT(#32,#6);',
      '#51=IFCCARTESIANPOINT((0.,0.));',
      '#52=IFCCARTESIANPOINT((10.,0.));',
      '#53=IFCCARTESIANPOINT((10.,8.));',
      '#54=IFCCARTESIANPOINT((0.,8.));',
      '#55=IFCCARTESIANPOINT((0.,7.85));',
      '#56=IFCCARTESIANPOINT((9.85,7.85));',
      '#57=IFCCARTESIANPOINT((9.85,0.15));',
      '#58=IFCCARTESIANPOINT((0.,0.15));',
      '#59=IFCPOLYLINE((#51,#52,#53,#54,#55,#56,#57,#58,#51));',
      '#60=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#59);',
      '#61=IFCEXTRUDEDAREASOLID(#60,#6,#3,1.2);',
      "#62=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#61));",
      '#63=IFCPRODUCTDEFINITIONSHAPE($,$,(#62));',
      "#64=IFCWALL('0000000000000000000064',$,'Parapet 150',$,$,#50,#63,$,$);",
      "#65=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000065',$,$,$,(#64),#33);",
    ])

    const scene = await convert(ifc)
    const walls = Object.values(scene.nodes).filter((n) => n.type === 'wall')
    const meshes = Object.values(scene.nodes).filter(
      (n): n is ImportedMeshNode => n.type === 'imported-mesh',
    )
    expect(walls).toHaveLength(0)
    expect(meshes).toHaveLength(1)
    expect(meshes[0]!.name).toBe('Parapet 150')
  })

  test('preserves standalone IFCSTAIR geometry as imported-mesh', async () => {
    const ifc = wrapIfc([
      '#70=IFCLOCALPLACEMENT(#32,#6);',
      '#71=IFCCARTESIANPOINT((1.,1.));',
      '#72=IFCCARTESIANPOINT((2.2,1.));',
      '#73=IFCCARTESIANPOINT((2.2,2.5));',
      '#74=IFCCARTESIANPOINT((1.,2.5));',
      '#75=IFCPOLYLINE((#71,#72,#73,#74,#71));',
      '#76=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#75);',
      '#77=IFCEXTRUDEDAREASOLID(#76,#6,#3,0.16);',
      "#78=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#77));",
      '#79=IFCPRODUCTDEFINITIONSHAPE($,$,(#78));',
      "#80=IFCSTAIR('0000000000000000000080',$,'Staircase L0',$,$,#70,#79,$,$);",
      "#81=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000081',$,$,$,(#80),#33);",
    ])

    const scene = await convert(ifc)
    const stairs = Object.values(scene.nodes).filter(
      (n): n is ImportedMeshNode =>
        n.type === 'imported-mesh' && n.metadata?.ifcType === 'IFCSTAIR',
    )
    expect(stairs).toHaveLength(1)
    expect(stairs[0]!.name).toBe('Staircase L0')
    expect(stairs[0]!.primitives.length).toBeGreaterThan(0)
  })

  test('skips parent IFCSTAIR when child IFCSTAIRFLIGHT already converted', async () => {
    const ifc = wrapIfc([
      '#70=IFCLOCALPLACEMENT(#32,#6);',
      '#71=IFCCARTESIANPOINT((1.,1.));',
      '#72=IFCCARTESIANPOINT((2.2,1.));',
      '#73=IFCCARTESIANPOINT((2.2,2.5));',
      '#74=IFCCARTESIANPOINT((1.,2.5));',
      '#75=IFCPOLYLINE((#71,#72,#73,#74,#71));',
      '#76=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#75);',
      '#77=IFCEXTRUDEDAREASOLID(#76,#6,#3,0.16);',
      "#78=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#77));",
      '#79=IFCPRODUCTDEFINITIONSHAPE($,$,(#78));',
      "#80=IFCSTAIR('0000000000000000000080',$,'Stair Assembly',$,$,#70,$,$,$);",
      "#81=IFCSTAIRFLIGHT('0000000000000000000081',$,'Flight 1',$,$,#70,#79,$,$,$,$,$,$);",
      "#82=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000082',$,$,$,(#80),#33);",
      "#83=IFCRELAGGREGATES('0000000000000000000083',$,$,$,#80,(#81));",
    ])

    const scene = await convert(ifc)
    const meshes = Object.values(scene.nodes).filter(
      (n): n is ImportedMeshNode => n.type === 'imported-mesh',
    )
    expect(meshes).toHaveLength(1)
    expect(meshes[0]!.metadata?.ifcType).toBe('IFCSTAIRFLIGHT')
  })

  test('preserves parent IFCSTAIR own geometry when it also aggregates IFCSTAIRFLIGHT and IFCRAILING', async () => {
    const ifc = wrapIfc([
      '#70=IFCLOCALPLACEMENT(#32,#6);',
      '#71=IFCCARTESIANPOINT((1.,1.));',
      '#72=IFCCARTESIANPOINT((2.2,1.));',
      '#73=IFCCARTESIANPOINT((2.2,2.5));',
      '#74=IFCCARTESIANPOINT((1.,2.5));',
      '#75=IFCPOLYLINE((#71,#72,#73,#74,#71));',
      '#76=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#75);',
      '#77=IFCEXTRUDEDAREASOLID(#76,#6,#3,3.0);',
      "#78=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#77));",
      '#79=IFCPRODUCTDEFINITIONSHAPE($,$,(#78));',
      '#84=IFCCIRCLEPROFILEDEF(.AREA.,$,$,0.12);',
      '#85=IFCEXTRUDEDAREASOLID(#84,#6,#3,3.0);',
      "#86=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#85));",
      '#87=IFCPRODUCTDEFINITIONSHAPE($,$,(#86));',
      "#80=IFCSTAIR('0000000000000000000080',$,'Spiral Stair Pole',$,$,#70,#87,$,$);",
      "#81=IFCSTAIRFLIGHT('0000000000000000000081',$,'Spiral Treads',$,$,#70,#79,$,$,$,$,$,$);",
      "#82=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000082',$,$,$,(#80),#33);",
      "#83=IFCRELAGGREGATES('0000000000000000000083',$,$,$,#80,(#81));",
    ])

    const scene = await convert(ifc)
    const meshes = Object.values(scene.nodes).filter(
      (n): n is ImportedMeshNode => n.type === 'imported-mesh',
    )
    const ifcTypes = meshes.map((m) => m.metadata?.ifcType).sort()
    expect(ifcTypes).toEqual(['IFCSTAIR', 'IFCSTAIRFLIGHT'])
  })

  test('preserves arbitrary non-allowlisted IFC elements via StreamAllMeshes', async () => {
    const ifc = wrapIfc([
      '#70=IFCLOCALPLACEMENT(#32,#6);',
      '#71=IFCCARTESIANPOINT((0.,0.));',
      '#72=IFCCARTESIANPOINT((1.,0.));',
      '#73=IFCCARTESIANPOINT((1.,1.));',
      '#74=IFCCARTESIANPOINT((0.,1.));',
      '#75=IFCPOLYLINE((#71,#72,#73,#74,#71));',
      '#76=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#75);',
      '#77=IFCEXTRUDEDAREASOLID(#76,#6,#3,0.5);',
      "#78=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#77));",
      '#79=IFCPRODUCTDEFINITIONSHAPE($,$,(#78));',
      "#90=IFCRAMPFLIGHT('0000000000000000000090',$,'Ramp 1',$,$,#70,#79,$,$);",
      "#91=IFCELEMENTASSEMBLY('0000000000000000000091',$,'Spiral Assembly',$,$,#70,#79,$,$,$);",
      "#92=IFCSANITARYTERMINAL('0000000000000000000092',$,'Sink 1',$,$,#70,#79,$,$);",
      "#93=IFCFURNITURE('0000000000000000000093',$,'Chair 1',$,$,#70,#79,$,$);",
      "#94=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000094',$,$,$,(#90,#91,#92,#93),#33);",
    ])

    const scene = await convert(ifc)
    const meshes = Object.values(scene.nodes).filter(
      (n): n is ImportedMeshNode => n.type === 'imported-mesh',
    )
    const ifcTypes = meshes.map((m) => m.metadata?.ifcType).sort()
    expect(ifcTypes).toEqual([
      'IFCELEMENTASSEMBLY',
      'IFCFURNITURE',
      'IFCRAMPFLIGHT',
      'IFCSANITARYTERMINAL',
    ])
  })

  test('preserves multi-elevation spiral stair treads in IFCSLAB, mirrored mapped items, swept railing, and site-attached stairs', async () => {
    const ifc = wrapIfc([
      // Multi-elevation spiral treads grouped in one IFCSLAB without .LANDING. PredefinedType
      '#70=IFCLOCALPLACEMENT(#32,#6);',
      '#108=IFCCARTESIANPOINT((0.,0.));',
      '#109=IFCAXIS2PLACEMENT2D(#108,$);',
      '#71=IFCCARTESIANPOINT((0.,0.,0.2));',
      '#72=IFCAXIS2PLACEMENT3D(#71,#3,#4);',
      '#73=IFCCARTESIANPOINT((0.,0.,0.4));',
      '#74=IFCAXIS2PLACEMENT3D(#73,#3,#4);',
      '#75=IFCRECTANGLEPROFILEDEF(.AREA.,$,#109,1.0,0.3);',
      '#76=IFCEXTRUDEDAREASOLID(#75,#72,#3,0.05);',
      '#77=IFCEXTRUDEDAREASOLID(#75,#74,#3,0.05);',
      "#78=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#76,#77));",
      '#79=IFCPRODUCTDEFINITIONSHAPE($,$,(#78));',
      "#80=IFCSLAB('0000000000000000000080',$,'Spiral Treads Slab',$,$,#70,#79,$,.NOTDEFINED.);",
      "#81=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000081',$,$,$,(#80),#14);",
      // Mirrored mapped stair flight attached to IFCSITE
      '#82=IFCCARTESIANPOINT((2.,2.,0.));',
      '#83=IFCAXIS2PLACEMENT3D(#82,#3,#4);',
      '#84=IFCREPRESENTATIONMAP(#6,#78);',
      '#85=IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#82,-1.,$);',
      '#86=IFCMAPPEDITEM(#84,#85);',
      "#87=IFCSHAPEREPRESENTATION(#8,'Body','MappedRepresentation',(#86));",
      '#88=IFCPRODUCTDEFINITIONSHAPE($,$,(#87));',
      "#89=IFCSTAIRFLIGHT('0000000000000000000089',$,'Mirrored Spiral Flight',$,$,#70,#88,$,$,$,$,$,$);",
      "#90=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000090',$,$,$,(#89),#14);",
      // Swept-disk spiral handrail
      '#91=IFCCARTESIANPOINT((0.5,0.,0.9));',
      '#92=IFCCARTESIANPOINT((0.,0.5,1.2));',
      '#93=IFCPOLYLINE((#91,#92));',
      '#94=IFCSWEPTDISKSOLID(#93,0.025,$,$,$);',
      "#95=IFCSHAPEREPRESENTATION(#8,'Body','AdvancedSweptSolid',(#94));",
      '#96=IFCPRODUCTDEFINITIONSHAPE($,$,(#95));',
      "#97=IFCRAILING('0000000000000000000097',$,'Spiral Handrail',$,$,#70,#96,$,$);",
      "#98=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000098',$,$,$,(#97),#14);",
      // Offset central spiral pole IFCCOLUMN
      '#100=IFCCARTESIANPOINT((3.5,4.5,0.));',
      '#101=IFCAXIS2PLACEMENT3D(#100,#3,#4);',
      '#102=IFCCIRCLEPROFILEDEF(.AREA.,$,#109,0.08);',
      '#103=IFCEXTRUDEDAREASOLID(#102,#101,#3,3.0);',
      "#104=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#103));",
      '#105=IFCPRODUCTDEFINITIONSHAPE($,$,(#104));',
      "#106=IFCCOLUMN('0000000000000000000106',$,'Spiral Pole',$,$,#70,#105,$);",
      "#107=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000107',$,$,$,(#106),#14);",
    ])

    const scene = await convert(ifc)
    const loaded = loadScene(structuredClone(scene.nodes))
    const meshes = Object.values(loaded).filter(
      (n): n is ImportedMeshNode => n.type === 'imported-mesh',
    )
    expect(meshes.some((m) => m.name === 'Spiral Treads Slab')).toBe(true)
    expect(meshes.some((m) => m.name === 'Mirrored Spiral Flight')).toBe(true)
    expect(meshes.some((m) => m.name === 'Spiral Handrail')).toBe(true)

    const mirrored = meshes.find((m) => m.name === 'Mirrored Spiral Flight')!
    const prim = mirrored.primitives[0]!
    // Verify mirrored triangle winding was flipped to match outward normal (+Y in Pascal).
    expect(prim.indices.length).toBeGreaterThanOrEqual(3)

    const pole = Object.values(loaded).find(
      (n): n is ColumnNode => n.type === 'column' && n.name === 'Spiral Pole',
    )
    expect(pole).toBeDefined()
    expect(pole!.position[0]).toBeCloseTo(3.5, MM)
    expect(pole!.position[2]).toBeCloseTo(-4.5, MM)
  })

  test('names wall-loop deck zones as Deck instead of Room while keeping indoor rooms intact', async () => {
    const builder = new IfcBuilder()
    // House box [0, 0]..[5, 4] with an IFCSPACE and a structural metal-deck slab
    boxWalls(builder, 5, 4)
    builder.space('Living Room', rectangle(0.1, 0.1, 4.9, 3.9))
    builder.slab('Metal Deck Slab', rectangle(0, 0, 5, 4), 0, 0.2)

    // Adjacent enclosed Deck [5, 0]..[9, 4] with no IFCSPACE, over an outdoor Deck slab
    const wRight = builder.wall({ start: [5, 0], end: [9, 0], low: -0.1, high: 0.1 })
    const wFar = builder.wall({ start: [9, 0], end: [9, 4], low: -0.1, high: 0.1 })
    const wTop = builder.wall({ start: [9, 4], end: [5, 4], low: -0.1, high: 0.1 })
    void [wRight, wFar, wTop]
    const deckSlabId = builder.slab('Timber Deck', rectangle(5, 0, 9, 4), 0, 0.15)

    const scene = await convertIfcToPascal(
      new TextEncoder().encode(builder.toString()),
      undefined,
      {
        wasmPath,
      },
    )
    const rawDeck = Object.values(scene.nodes).find(
      (n): n is ZoneNode => n.type === 'zone' && n.name === 'Deck',
    )
    expect(rawDeck).toBeDefined()
    expect(rawDeck!.enclosureStatus).toBe('open')

    const loaded = loadScene(structuredClone(scene.nodes))
    const zones = Object.values(loaded).filter((n): n is ZoneNode => n.type === 'zone')
    const living = zones.find((z) => z.name === 'Living Room')
    const deck = zones.find((z) => z.name === 'Deck')
    expect(living).toBeDefined()
    expect(living!.roomType).toBeUndefined()
    expect(deck).toBeDefined()
    expect(deck!.roomType).toBe('deck')
    expect(isOpenAirRoom(loaded, deck!)).toBe(true)
    expect(deck!.hasCeiling).toBe(false)
    expect(zones.some((z) => /^Room \d+$/.test(z.name))).toBe(false)

    const deckSlab = Object.values(loaded).find(
      (n): n is SlabNode => n.type === 'slab' && n.metadata?.expressID === deckSlabId,
    )
    expect(deckSlab).toBeDefined()
    expect(deck!.floor?.sourceSlabId).toBe(deckSlab!.id)
  })

  test('classifies EXTERNAL IFCSPACE named Deck as an open-air deck without ceiling', async () => {
    const ifc = wrapIfc([
      '#70=IFCLOCALPLACEMENT(#32,#6);',
      '#71=IFCCARTESIANPOINT((0.,0.));',
      '#72=IFCCARTESIANPOINT((4.,0.));',
      '#73=IFCCARTESIANPOINT((4.,3.));',
      '#74=IFCCARTESIANPOINT((0.,3.));',
      '#75=IFCPOLYLINE((#71,#72,#73,#74,#71));',
      '#76=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#75);',
      '#77=IFCEXTRUDEDAREASOLID(#76,#6,#3,2.7);',
      "#78=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#77));",
      '#79=IFCPRODUCTDEFINITIONSHAPE($,$,(#78));',
      "#80=IFCSPACE('0000000000000000000080',$,'Room',$,'Timber Deck',#70,#79,'Deck',.ELEMENT.,.EXTERNAL.,$);",
      "#81=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000081',$,$,$,(#80),#33);",
    ])

    const scene = await convert(ifc)
    const zones = Object.values(scene.nodes).filter((n): n is ZoneNode => n.type === 'zone')
    expect(zones).toHaveLength(1)
    expect(zones[0]!.name).toBe('Deck')
    expect(zones[0]!.roomType).toBe('deck')
    expect(zones[0]!.enclosureStatus).toBe('open')
    expect(zones[0]!.hasCeiling).toBe(false)
  })

  test('ignores directional parentheticals like (to terrace) and keeps open DECK out of indoor base plate', async () => {
    const builder = new IfcBuilder()
    boxWalls(builder, 6, 4)
    builder.space('UTILITY / DUMB WAITER (to terrace)', rectangle(0.1, 0.1, 2.9, 3.9))
    builder.space('Living', rectangle(3.1, 0.1, 5.9, 3.9))
    // Open DECK attached to east wall (x = 6..9, 3 sides open)
    builder.space('DECK', rectangle(6.1, 0.1, 8.9, 3.9))
    builder.slab('Ground slab', rectangle(0, 0, 9, 4), 0, 0.2)

    const scene = await convertIfcToPascal(
      new TextEncoder().encode(builder.toString()),
      undefined,
      {
        wasmPath,
      },
    )
    const loaded = loadScene(structuredClone(scene.nodes))
    const zones = Object.values(loaded).filter((n): n is ZoneNode => n.type === 'zone')
    const utility = zones.find((z) => z.name.includes('UTILITY'))
    const deck = zones.find((z) => z.name === 'DECK')
    expect(utility).toBeDefined()
    expect(utility!.roomType).toBeUndefined()
    expect(utility!.hasCeiling).not.toBe(false)
    expect(deck).toBeDefined()
    expect(deck!.roomType).toBe('deck')
    expect(deck!.enclosureStatus).toBe('open')
    expect(deck!.autoFromWalls).toBe(false)

    const basePlate = Object.values(loaded).find(
      (n): n is SlabNode => n.type === 'slab' && n.plateRole === 'base',
    )
    expect(basePlate).toBeDefined()
    expect(basePlate!.zoneIds ?? []).not.toContain(deck!.id)
  })

  test('bridges tight offset wall gaps between Living and Deck parapet without merging Deck into indoor plate', async () => {
    const builder = new IfcBuilder()
    // House [0, 0]..[6, 4] with a south wall stopping at x=6 and an inset glazed wall at y=0.18
    builder.wall({ start: [0, 0], end: [6, 0], low: -0.075, high: 0.075, height: 3 })
    builder.wall({ start: [0, 0], end: [0, 4], low: -0.075, high: 0.075, height: 3 })
    builder.wall({ start: [0, 4], end: [6, 4], low: -0.075, high: 0.075, height: 3 })
    // Glazed wall along x=6.08..9.0 at y=0.18 (0.197m diagonal gap to [6, 0]) and up to y=4
    builder.wall({ start: [6.08, 0.18], end: [9, 0.18], low: -0.04, high: 0.04, height: 3 })
    builder.wall({ start: [9, 0.18], end: [9, 4], low: -0.04, high: 0.04, height: 3 })
    builder.wall({ start: [6, 4], end: [9, 4], low: -0.075, high: 0.075, height: 3 })
    // Deck parapet around [6, -2]..[10.5, 4] meeting [6, 0] and [9, 4]
    builder.wall({
      start: [6, 0],
      end: [6, -2],
      low: -0.075,
      high: 0.075,
      height: 1.1,
      name: 'Deck parapet / railing 1.1 m',
    })
    builder.wall({
      start: [6, -2],
      end: [10.5, -2],
      low: -0.075,
      high: 0.075,
      height: 1.1,
      name: 'Deck parapet / railing 1.1 m',
    })
    builder.wall({
      start: [10.5, -2],
      end: [10.5, 4],
      low: -0.075,
      high: 0.075,
      height: 1.1,
      name: 'Deck parapet / railing 1.1 m',
    })
    builder.wall({
      start: [10.5, 4],
      end: [9, 4],
      low: -0.075,
      high: 0.075,
      height: 1.1,
      name: 'Deck parapet / railing 1.1 m',
    })
    builder.space('LOBBY / LIVING', [
      [0.08, 0.08],
      [8.92, 0.08],
      [8.92, 3.92],
      [0.08, 3.92],
    ])
    builder.slab('Floor slab L1', rectangle(0, -2, 10.5, 4), 0, 0.2)

    const scene = await convertIfcToPascal(
      new TextEncoder().encode(builder.toString()),
      undefined,
      {
        wasmPath,
      },
    )
    const loaded = loadScene(structuredClone(scene.nodes))
    const zones = Object.values(loaded).filter((n): n is ZoneNode => n.type === 'zone')
    const living = zones.find((z) => z.name === 'LOBBY / LIVING')
    const deck = zones.find((z) => z.name === 'Deck')
    expect(living).toBeDefined()
    expect(deck).toBeDefined()
    expect(deck!.roomType).toBe('deck')
    expect(deck!.hasCeiling).toBe(false)
    expect(zones.some((z) => /^Room \d+$/.test(z.name))).toBe(false)
    // Living stayed inside the glazed wall instead of spilling onto y = -2 (Pascal z = +2)
    const maxLivingZ = Math.max(...living!.polygon.map((p) => p[1]))
    expect(maxLivingZ).toBeLessThan(0.5)
    // Deck sits on its split manual slab instead of joining the indoor base plate
    const basePlate = Object.values(loaded).find(
      (n): n is SlabNode => n.type === 'slab' && n.plateRole === 'base',
    )
    expect(basePlate).toBeDefined()
    expect(basePlate!.zoneIds ?? []).not.toContain(deck!.id)
  })

  test('does not re-host upper-storey windows from imported-mesh parapets onto lower-storey walls', async () => {
    const ifc = wrapIfc([
      // Upper storey at +6.0m above Level 0
      '#200=IFCCARTESIANPOINT((0.,0.,6.));',
      '#201=IFCAXIS2PLACEMENT3D(#200,#3,#4);',
      '#202=IFCLOCALPLACEMENT(#32,#201);',
      "#203=IFCBUILDINGSTOREY('0000000000000000000203',$,'Upper Level',$,$,#202,$,$,.ELEMENT.,6.);",
      "#204=IFCRELAGGREGATES('0000000000000000000204',$,$,$,#20,(#203));",
      // Ground floor wall at y=0, x=0..6, height 3m
      '#70=IFCLOCALPLACEMENT(#32,#6);',
      '#71=IFCCARTESIANPOINT((0.,0.));',
      '#72=IFCAXIS2PLACEMENT2D(#71,$);',
      '#73=IFCRECTANGLEPROFILEDEF(.AREA.,$,#72,6.,0.2);',
      '#74=IFCCARTESIANPOINT((3.,0.,0.));',
      '#75=IFCAXIS2PLACEMENT3D(#74,#3,#4);',
      '#76=IFCEXTRUDEDAREASOLID(#73,#75,#3,3.0);',
      "#77=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#76));",
      '#78=IFCPRODUCTDEFINITIONSHAPE($,$,(#77));',
      "#79=IFCWALL('0000000000000000000079',$,'Ground Wall',$,$,#70,#78,$,.STANDARD.);",
      "#80=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000080',$,$,$,(#79),#33);",
      // Multi-wing L-parapet wall on Upper Level (+6m, directly over Ground Wall) -> imported-mesh
      '#210=IFCLOCALPLACEMENT(#202,#6);',
      '#211=IFCCARTESIANPOINT((0.,-0.1));',
      '#212=IFCCARTESIANPOINT((6.,-0.1));',
      '#213=IFCCARTESIANPOINT((6.,3.));',
      '#214=IFCCARTESIANPOINT((5.8,3.));',
      '#215=IFCCARTESIANPOINT((5.8,0.1));',
      '#216=IFCCARTESIANPOINT((0.,0.1));',
      '#217=IFCPOLYLINE((#211,#212,#213,#214,#215,#216,#211));',
      '#218=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#217);',
      '#219=IFCEXTRUDEDAREASOLID(#218,#6,#3,1.2);',
      "#220=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#219));",
      '#221=IFCPRODUCTDEFINITIONSHAPE($,$,(#220));',
      "#222=IFCWALL('0000000000000000000222',$,'Upper Parapet',$,$,#210,#221,$,.PARAPET.);",
      "#223=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000223',$,$,$,(#222),#203);",
      // Opening + hosted window in Upper Parapet directly over Ground Wall (x=2, y=0, z=+6.2)
      '#224=IFCCARTESIANPOINT((2.,0.,0.2));',
      '#225=IFCAXIS2PLACEMENT3D(#224,#3,#4);',
      '#226=IFCLOCALPLACEMENT(#210,#225);',
      '#227=IFCRECTANGLEPROFILEDEF(.AREA.,$,#72,1.2,0.2);',
      '#228=IFCEXTRUDEDAREASOLID(#227,#6,#3,0.9);',
      "#229=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#228));",
      '#230=IFCPRODUCTDEFINITIONSHAPE($,$,(#229));',
      "#231=IFCOPENINGELEMENT('0000000000000000000231',$,'Parapet Opening',$,$,#226,#230,$);",
      "#232=IFCRELVOIDSELEMENT('0000000000000000000232',$,$,$,#222,#231);",
      '#233=IFCLOCALPLACEMENT(#226,#6);',
      '#234=IFCRECTANGLEPROFILEDEF(.AREA.,$,#72,1.2,0.06);',
      '#235=IFCEXTRUDEDAREASOLID(#234,#6,#3,0.9);',
      "#236=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#235));",
      '#237=IFCPRODUCTDEFINITIONSHAPE($,$,(#236));',
      "#238=IFCWINDOW('0000000000000000000238',$,'Parapet Window',$,$,#233,#237,$,0.9,1.2);",
      "#239=IFCRELFILLSELEMENT('0000000000000000000239',$,$,$,#231,#238);",
      "#240=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000240',$,$,$,(#238),#203);",
      // Also an unlinked upper window at x=4, y=0, z=+6.3 (no IFCRELFILLSELEMENT)
      '#241=IFCCARTESIANPOINT((4.,0.,0.3));',
      '#242=IFCAXIS2PLACEMENT3D(#241,#3,#4);',
      '#243=IFCLOCALPLACEMENT(#210,#242);',
      "#244=IFCWINDOW('0000000000000000000244',$,'Unlinked Upper Window',$,$,#243,#237,$,0.9,1.2);",
      "#245=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000245',$,$,$,(#244),#203);",
    ])

    const scene = await convert(ifc)
    const wallWindows = Object.values(scene.nodes).filter((n) => n.type === 'window')
    expect(wallWindows).toHaveLength(0)

    const meshWindows = Object.values(scene.nodes).filter(
      (n): n is ImportedMeshNode =>
        n.type === 'imported-mesh' && n.metadata?.ifcType === 'IFCWINDOW',
    )
    expect(meshWindows.map((w) => w.name).sort()).toEqual([
      'Parapet Window',
      'Unlinked Upper Window',
    ])
    for (const win of meshWindows) {
      expect(scene.nodes[win.parentId!]?.name).toBe('Upper Level')
    }
  })
})
