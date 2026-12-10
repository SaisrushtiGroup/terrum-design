import { describe, expect, test } from 'bun:test'
import { extractDxfFloorPlan, parseDxfFloorPlan, queryDxfFloorPlan } from './dxf-extractor'

function makeAsciiDxf(opts: {
  insunits?: number
  entities: string
  headerPaddingBytes?: number
}): string {
  const paddingCount = Math.max(0, Math.ceil((opts.headerPaddingBytes ?? 0) / 40))
  const paddingLines = Array.from(
    { length: paddingCount },
    (_, i) => `  0\nLAYER\n  2\nPAD_${i}\n 70\n0\n 62\n7\n  6\nCONTINUOUS`,
  ).join('\n')

  const insunitsBlock = opts.insunits !== undefined ? `  9\n$INSUNITS\n 70\n${opts.insunits}\n` : ''

  return [
    '  0',
    'SECTION',
    '  2',
    'HEADER',
    insunitsBlock ? insunitsBlock.trimEnd() : '  9\n$ACADVER\n  1\nAC1027',
    '  0',
    'ENDSEC',
    '  0',
    'SECTION',
    '  2',
    'TABLES',
    '  0',
    'TABLE',
    '  2',
    'LAYER',
    paddingLines,
    '  0',
    'ENDTAB',
    '  0',
    'ENDSEC',
    '  0',
    'SECTION',
    '  2',
    'ENTITIES',
    opts.entities.trim(),
    '  0',
    'ENDSEC',
    '  0',
    'EOF',
  ]
    .filter(Boolean)
    .join('\n')
}

describe('extractDxfFloorPlan', () => {
  test('extracts LINE and LWPOLYLINE entities past >48k chars of header/table boilerplate', () => {
    const dxf = makeAsciiDxf({
      insunits: 6,
      headerPaddingBytes: 55_000,
      entities: [
        '  0\nLINE\n  8\nA-WALL\n 10\n0\n 20\n0\n 11\n5\n 21\n0',
        '  0\nLWPOLYLINE\n  8\nROOM-BOUNDARY\n 90\n4\n 70\n1\n 10\n0\n 20\n0\n 10\n5\n 20\n0\n 10\n5\n 20\n4\n 10\n0\n 20\n4',
      ].join('\n'),
    })

    expect(dxf.length).toBeGreaterThan(48_000)

    const result = extractDxfFloorPlan(dxf, { filename: '3bhk.dxf' })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.summary).toContain('A-WALL')
    expect(result.summary).toContain('ROOM-BOUNDARY')
    expect(result.summary).toContain('"lines"')
    expect(result.summary).toContain('"polylines"')
    expect(result.summary).toContain('[5,4]')
    expect(result.summary).toContain('[5,0]')
  })

  test('converts $INSUNITS (mm, feet) to meters and maps DXF top-left to [0, 0] (+x right, +z down)', () => {
    const mmDxf = makeAsciiDxf({
      insunits: 4, // millimeters
      entities: [
        '  0\nLINE\n  8\nWALL\n 10\n100000\n 20\n200000\n 11\n104500\n 21\n203200',
        '  0\nTEXT\n  8\nLABEL\n 10\n100000\n 20\n203200\n  1\nMaster Bedroom',
        '  0\nTEXT\n  8\nLABEL\n 10\n104500\n 20\n200000\n  1\nCar Garage',
      ].join('\n'),
    })
    const mmRes = extractDxfFloorPlan(mmDxf, { filename: 'mm-plan.dxf' })
    expect(mmRes.ok).toBe(true)
    if (!mmRes.ok) return

    expect(mmRes.summary).toContain('"units":"millimeters"')
    // Bottom-left (100000, 200000) -> [0, 3.2]; Top-right (104500, 203200) -> [4.5, 0]
    expect(mmRes.summary).toContain('[[0,3.2],[4.5,0]]')
    // Master Bedroom (top-left) at [0, 0], Car Garage (bottom-right) at [4.5, 3.2]
    expect(mmRes.summary).toContain('{"text":"Master Bedroom","position":[0,0]}')
    expect(mmRes.summary).toContain('{"text":"Car Garage","position":[4.5,3.2]}')

    const ftDxf = makeAsciiDxf({
      insunits: 2, // feet
      entities: '  0\nLINE\n  8\nWALL\n 10\n10\n 20\n10\n 11\n20\n 21\n10',
    })
    const ftRes = extractDxfFloorPlan(ftDxf, { filename: 'ft-plan.dxf' })
    expect(ftRes.ok).toBe(true)
    if (!ftRes.ok) return

    expect(ftRes.summary).toContain('"units":"feet"')
    expect(ftRes.summary).toContain('[[0,0],[3.048,0]]')
  })

  test('extracts TEXT/MTEXT labels, INSERT blocks, and ARC/CIRCLE entities in normalized meters', () => {
    const dxf = makeAsciiDxf({
      insunits: 6,
      entities: [
        '  0\nLINE\n  8\nA-WALL\n 10\n0\n 20\n0\n 11\n4\n 21\n0',
        '  0\nTEXT\n  8\nROOM-LABEL\n 10\n2\n 20\n2\n  1\nMaster Bedroom',
        '  0\nMTEXT\n  8\nROOM-LABEL\n 10\n1\n 20\n3\n  1\n{\\fArial|b0|i0;Living Room\\P12x14}',
        '  0\nINSERT\n  8\nA-DOOR\n  2\nDOOR_900\n 10\n1.5\n 20\n0\n 41\n1\n 42\n1\n 50\n90',
        '  0\nARC\n  8\nA-DOOR\n 10\n1.5\n 20\n0\n 40\n0.9\n 50\n0\n 51\n90',
        '  0\nCIRCLE\n  8\nS-COL\n 10\n3\n 20\n3\n 40\n0.25',
      ].join('\n'),
    })

    const res = extractDxfFloorPlan(dxf, { filename: 'rich.dxf' })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.summary).toContain('Master Bedroom')
    expect(res.summary).toContain('Living Room')
    expect(res.summary).toContain('DOOR_900')
    expect(res.summary).toContain('"rotation":-90')
    expect(res.summary).toContain('"arcs"')
    expect(res.summary).toContain('"circles"')
    expect(res.summary).toContain('"radius":0.25')
  })

  test('rejects AutoCAD Binary DXF and malformed DXF with actionable error messages', () => {
    const binRes = extractDxfFloorPlan('AutoCAD Binary DXF\r\n\x1a\x00...', {
      filename: 'binary.dxf',
    })
    expect(binRes.ok).toBe(false)
    if (!binRes.ok) {
      expect(binRes.error).toContain('Binary DXF')
    }

    const badRes = extractDxfFloorPlan('not a dxf at all', { filename: 'bad.dxf' })
    expect(badRes.ok).toBe(false)
  })

  test('compacts oversized DXFs to stay within the prompt character budget', () => {
    const lines = Array.from(
      { length: 2500 },
      (_, i) => `  0\nLINE\n  8\nHATCH\n 10\n${i}\n 20\n0\n 11\n${i + 1}\n 21\n1`,
    ).join('\n')
    const hugeDxf = makeAsciiDxf({ insunits: 6, entities: lines })

    const res = extractDxfFloorPlan(hugeDxf, { filename: 'huge.dxf' })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.summary.length).toBeLessThanOrEqual(48_000)
    expect(res.summary).toContain('"truncatedEntities":')
  })

  test('queryDxfFloorPlan filters by layer, entityType, overviewOnly, and pagination', () => {
    const dxf = makeAsciiDxf({
      insunits: 4, // mm
      entities: [
        '  0\nLINE\n  8\nA-WALL\n 10\n0\n 20\n0\n 11\n5000\n 21\n0',
        '  0\nLINE\n  8\nA-WALL\n 10\n5000\n 20\n0\n 11\n5000\n 21\n4000',
        '  0\nINSERT\n  8\nA-DOOR\n  2\nDOOR_900\n 10\n2000\n 20\n0\n 41\n1\n 42\n1\n 50\n0',
        '  0\nTEXT\n  8\nROOM-LABEL\n 10\n2500\n 20\n2000\n  1\nKitchen',
      ].join('\n'),
    })

    const parsed = parseDxfFloorPlan(dxf, { filename: 'house.dxf' })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const overview = queryDxfFloorPlan(parsed.plan, { overviewOnly: true })
    expect(overview.layerCounts['A-WALL']).toEqual({ lines: 2 })
    expect(overview.layerCounts['A-DOOR']).toEqual({ inserts: 1 })
    expect(overview.layerCounts['ROOM-LABEL']).toEqual({ texts: 1 })
    expect(overview.layers).toBeUndefined()

    const doorQuery = queryDxfFloorPlan(parsed.plan, {
      layers: ['A-DOOR'],
      entityTypes: ['insert'],
    })
    expect(Object.keys(doorQuery.layers ?? {})).toEqual(['A-DOOR'])
    expect(doorQuery.layers?.['A-DOOR']?.inserts).toHaveLength(1)
    expect(doorQuery.layers?.['A-DOOR']?.inserts?.[0]?.name).toBe('DOOR_900')

    const pagedWalls = queryDxfFloorPlan(parsed.plan, {
      layers: ['A-WALL'],
      entityTypes: ['line'],
      offset: 1,
      limit: 1,
    })
    expect(pagedWalls.layers?.['A-WALL']?.lines).toHaveLength(1)
    expect(pagedWalls.totalMatching).toBe(2)
    expect(pagedWalls.hasMore).toBe(false)
  })
})
