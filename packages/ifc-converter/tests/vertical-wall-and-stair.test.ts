import { describe, expect, test } from 'bun:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ImportedMeshNode, WallNode } from '@pascal-app/core'
import { convertIfcToPascal } from '../src'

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
})
