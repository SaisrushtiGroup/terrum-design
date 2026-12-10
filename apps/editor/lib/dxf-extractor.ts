import DxfParser, { type IDxf } from 'dxf-parser'
import type { IArcEntity } from 'dxf-parser/dist/entities/arc'
import type { ICircleEntity } from 'dxf-parser/dist/entities/circle'
import type { IInsertEntity } from 'dxf-parser/dist/entities/insert'
import type { ILineEntity } from 'dxf-parser/dist/entities/line'
import type { ILwpolylineEntity } from 'dxf-parser/dist/entities/lwpolyline'
import type { IMtextEntity } from 'dxf-parser/dist/entities/mtext'
import type { IPolylineEntity } from 'dxf-parser/dist/entities/polyline'
import type { ITextEntity } from 'dxf-parser/dist/entities/text'

export type DxfExtractResult = { ok: true; summary: string } | { ok: false; error: string }

export type DxfEntityKind = 'line' | 'polyline' | 'arc' | 'circle' | 'text' | 'insert'

const ENTITY_KIND_TO_KEY: Record<DxfEntityKind, keyof LayerSummary> = {
  line: 'lines',
  polyline: 'polylines',
  arc: 'arcs',
  circle: 'circles',
  text: 'texts',
  insert: 'inserts',
}

export interface DxfLayerSummary {
  lines?: Array<[Point2D, Point2D]>
  polylines?: Array<{ closed: boolean; points: Point2D[] }>
  arcs?: Array<{ center: Point2D; radius: number; startAngle: number; endAngle: number }>
  circles?: Array<{ center: Point2D; radius: number }>
  texts?: Array<{ text: string; position: Point2D }>
  inserts?: Array<{
    name: string
    position: Point2D
    rotation?: number
    scale?: [number, number]
  }>
}

type LayerSummary = DxfLayerSummary

export interface ParsedDxfFloorPlan {
  filename: string
  units: string
  coordinateSystem: 'meters_top_left_origin_xz'
  boundsMeters: { width: number; depth: number }
  layers: Record<string, DxfLayerSummary>
}

export type DxfParseResult = { ok: true; plan: ParsedDxfFloorPlan } | { ok: false; error: string }

const MAX_DXF_SUMMARY_CHARS = 44_000
const MAX_DXF_ENTITIES_PER_SUMMARY = 1200

function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000
}

const INSUNITS_TO_METERS: Record<number, { name: string; factor: number }> = {
  0: { name: 'unspecified', factor: 1 },
  1: { name: 'inches', factor: 0.0254 },
  2: { name: 'feet', factor: 0.3048 },
  4: { name: 'millimeters', factor: 0.001 },
  5: { name: 'centimeters', factor: 0.01 },
  6: { name: 'meters', factor: 1 },
}

function resolveUnitInfo(parsed: IDxf): { name: string; factor: number } {
  const raw = parsed.header?.$INSUNITS
  const code = typeof raw === 'number' ? raw : 0
  return INSUNITS_TO_METERS[code] ?? { name: `code_${code}`, factor: 1 }
}

function cleanDxfText(raw: string | undefined): string {
  if (!raw) return ''
  return raw
    .replace(/\\P/gi, ' ')
    .replace(/\\[fHwWcQaAT][^;]*;/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

type Point2D = [number, number]

export function parseDxfFloorPlan(source: string, opts?: { filename?: string }): DxfParseResult {
  const filename = opts?.filename ?? 'plan.dxf'
  if (source.startsWith('AutoCAD Binary DXF')) {
    return {
      ok: false,
      error: `Binary DXF ("${filename}") is not supported. Please re-export as ASCII DXF or attach a floor-plan PDF/image.`,
    }
  }

  let parsed: IDxf | null = null
  try {
    const parser = new DxfParser()
    parsed = parser.parseSync(source)
  } catch {
    return {
      ok: false,
      error: `Could not parse DXF "${filename}". Ensure it is a valid ASCII DXF file.`,
    }
  }

  if (!parsed || !Array.isArray(parsed.entities)) {
    return {
      ok: false,
      error: `Could not parse DXF "${filename}".`,
    }
  }

  const unit = resolveUnitInfo(parsed)
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  const trackPoint = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }

  const modelEntities = parsed.entities.filter((entity) => !entity.inPaperSpace)

  for (const entity of modelEntities) {
    if (entity.type === 'LINE') {
      const line = entity as ILineEntity
      for (const v of line.vertices ?? []) trackPoint(v.x, v.y)
    } else if (entity.type === 'LWPOLYLINE' || entity.type === 'POLYLINE') {
      const poly = entity as ILwpolylineEntity | IPolylineEntity
      for (const v of poly.vertices ?? []) trackPoint(v.x, v.y)
    } else if (entity.type === 'ARC' || entity.type === 'CIRCLE') {
      const curved = entity as IArcEntity | ICircleEntity
      if (curved.center) trackPoint(curved.center.x, curved.center.y)
    } else if (entity.type === 'TEXT') {
      const text = entity as ITextEntity
      const p = text.startPoint ?? text.endPoint
      if (p) trackPoint(p.x, p.y)
    } else if (entity.type === 'MTEXT' || entity.type === 'INSERT') {
      const positioned = entity as IMtextEntity | IInsertEntity
      if (positioned.position) trackPoint(positioned.position.x, positioned.position.y)
    }
  }

  const originX = Number.isFinite(minX) ? minX : 0
  const originTopY = Number.isFinite(maxY) ? maxY : 0
  const toMeters = (x: number, y: number): Point2D => [
    roundCoord((x - originX) * unit.factor),
    roundCoord((originTopY - y) * unit.factor),
  ]

  const layers: Record<string, LayerSummary> = {}
  const ensureLayer = (name: string | undefined): LayerSummary => {
    const key = name?.trim() || '0'
    if (!layers[key]) layers[key] = {}
    return layers[key]!
  }

  let includedEntities = 0
  for (const entity of modelEntities) {
    if (entity.type === 'LINE') {
      const line = entity as ILineEntity
      const p1 = line.vertices?.[0]
      const p2 = line.vertices?.[1]
      if (!p1 || !p2) continue
      const layer = ensureLayer(entity.layer)
      layer.lines ??= []
      layer.lines.push([toMeters(p1.x, p1.y), toMeters(p2.x, p2.y)])
      includedEntities += 1
    } else if (entity.type === 'LWPOLYLINE' || entity.type === 'POLYLINE') {
      const poly = entity as ILwpolylineEntity | IPolylineEntity
      if (!poly.vertices?.length) continue
      const layer = ensureLayer(entity.layer)
      layer.polylines ??= []
      layer.polylines.push({
        closed: Boolean(poly.shape),
        points: poly.vertices.map((v) => toMeters(v.x, v.y)),
      })
      includedEntities += 1
    } else if (entity.type === 'ARC') {
      const arc = entity as IArcEntity
      if (!arc.center) continue
      const layer = ensureLayer(entity.layer)
      layer.arcs ??= []
      layer.arcs.push({
        center: toMeters(arc.center.x, arc.center.y),
        radius: roundCoord(arc.radius * unit.factor),
        startAngle: roundCoord(-arc.endAngle),
        endAngle: roundCoord(-arc.startAngle),
      })
      includedEntities += 1
    } else if (entity.type === 'CIRCLE') {
      const circle = entity as ICircleEntity
      if (!circle.center) continue
      const layer = ensureLayer(entity.layer)
      layer.circles ??= []
      layer.circles.push({
        center: toMeters(circle.center.x, circle.center.y),
        radius: roundCoord(circle.radius * unit.factor),
      })
      includedEntities += 1
    } else if (entity.type === 'TEXT') {
      const text = entity as ITextEntity
      const p = text.startPoint ?? text.endPoint
      const cleaned = cleanDxfText(text.text)
      if (!p || !cleaned) continue
      const layer = ensureLayer(entity.layer)
      layer.texts ??= []
      layer.texts.push({ text: cleaned, position: toMeters(p.x, p.y) })
      includedEntities += 1
    } else if (entity.type === 'MTEXT') {
      const mtext = entity as IMtextEntity
      const cleaned = cleanDxfText(mtext.text)
      if (!mtext.position || !cleaned) continue
      const layer = ensureLayer(entity.layer)
      layer.texts ??= []
      layer.texts.push({ text: cleaned, position: toMeters(mtext.position.x, mtext.position.y) })
      includedEntities += 1
    } else if (entity.type === 'INSERT') {
      const insert = entity as IInsertEntity
      if (!insert.position || !insert.name) continue
      const layer = ensureLayer(entity.layer)
      layer.inserts ??= []
      const xScale = typeof insert.xScale === 'number' ? roundCoord(insert.xScale) : 1
      const yScale = typeof insert.yScale === 'number' ? roundCoord(insert.yScale) : 1
      layer.inserts.push({
        name: insert.name,
        position: toMeters(insert.position.x, insert.position.y),
        ...(typeof insert.rotation === 'number' && insert.rotation !== 0
          ? { rotation: roundCoord(-insert.rotation) }
          : {}),
        ...(xScale !== 1 || yScale !== 1 ? { scale: [xScale, yScale] } : {}),
      })
      includedEntities += 1
    }
  }

  const widthMeters = Number.isFinite(maxX) ? roundCoord((maxX - originX) * unit.factor) : 0
  const depthMeters =
    Number.isFinite(maxY) && Number.isFinite(minY) ? roundCoord((maxY - minY) * unit.factor) : 0
  void includedEntities

  return {
    ok: true,
    plan: {
      filename,
      units: unit.name,
      coordinateSystem: 'meters_top_left_origin_xz',
      boundsMeters: { width: widthMeters, depth: depthMeters },
      layers,
    },
  }
}

export function queryDxfFloorPlan(
  plan: ParsedDxfFloorPlan,
  opts?: {
    layers?: string[]
    entityTypes?: DxfEntityKind[]
    overviewOnly?: boolean
    offset?: number
    limit?: number
  },
) {
  const layerFilter = opts?.layers?.length
    ? new Set(opts.layers.map((l) => l.trim().toLowerCase()))
    : null
  const allowedKeys = opts?.entityTypes?.length
    ? opts.entityTypes.map((kind) => ENTITY_KIND_TO_KEY[kind])
    : (['lines', 'polylines', 'arcs', 'circles', 'texts', 'inserts'] as const)

  const layerCounts: Record<string, Partial<Record<keyof DxfLayerSummary, number>>> = {}
  for (const [layerName, summary] of Object.entries(plan.layers)) {
    const counts: Partial<Record<keyof DxfLayerSummary, number>> = {}
    for (const key of ['lines', 'polylines', 'arcs', 'circles', 'texts', 'inserts'] as const) {
      const len = summary[key]?.length ?? 0
      if (len > 0) counts[key] = len
    }
    if (Object.keys(counts).length > 0) {
      layerCounts[layerName] = counts
    }
  }

  if (opts?.overviewOnly) {
    return {
      filename: plan.filename,
      units: plan.units,
      coordinateSystem: plan.coordinateSystem,
      boundsMeters: plan.boundsMeters,
      layerCounts,
    }
  }

  const offset = Math.max(0, opts?.offset ?? 0)
  const limit = Math.max(1, Math.min(opts?.limit ?? 300, 1000))

  let totalMatching = 0
  let returnedCount = 0
  let skipped = 0
  const filteredLayers: Record<string, DxfLayerSummary> = {}

  for (const [layerName, summary] of Object.entries(plan.layers)) {
    if (layerFilter && !layerFilter.has(layerName.toLowerCase())) continue
    for (const key of allowedKeys) {
      const items = summary[key]
      if (!items?.length) continue
      totalMatching += items.length
      if (returnedCount >= limit) continue

      for (const item of items) {
        if (skipped < offset) {
          skipped += 1
          continue
        }
        if (returnedCount >= limit) break
        filteredLayers[layerName] ??= {}
        const target = filteredLayers[layerName]!
        target[key] ??= []
        ;(target[key] as unknown[]).push(item)
        returnedCount += 1
      }
    }
  }

  return {
    filename: plan.filename,
    units: plan.units,
    coordinateSystem: plan.coordinateSystem,
    boundsMeters: plan.boundsMeters,
    layerCounts,
    totalMatching,
    returnedCount,
    offset,
    hasMore: offset + returnedCount < totalMatching,
    layers: filteredLayers,
  }
}

export function extractDxfFloorPlan(
  source: string,
  opts?: { filename?: string },
): DxfExtractResult {
  const parsed = parseDxfFloorPlan(source, opts)
  if (!parsed.ok) return parsed

  const { filename, units, coordinateSystem, boundsMeters } = parsed.plan
  const layers: Record<string, DxfLayerSummary> = {}
  let includedEntities = 0
  let truncatedEntities = 0

  for (const [layerName, summary] of Object.entries(parsed.plan.layers)) {
    for (const key of ['lines', 'polylines', 'arcs', 'circles', 'texts', 'inserts'] as const) {
      const items = summary[key]
      if (!items?.length) continue
      for (const item of items) {
        if (includedEntities >= MAX_DXF_ENTITIES_PER_SUMMARY) {
          truncatedEntities += 1
          continue
        }
        layers[layerName] ??= {}
        const target = layers[layerName]!
        target[key] ??= []
        ;(target[key] as unknown[]).push(item)
        includedEntities += 1
      }
    }
  }

  const payload: Record<string, unknown> = {
    filename,
    units,
    coordinateSystem,
    boundsMeters,
    ...(truncatedEntities > 0 ? { truncatedEntities } : {}),
    layers,
  }

  let json = JSON.stringify(payload)
  const formatSummary = (body: string) =>
    `[Attached DXF floor plan: ${filename}]\n\`\`\`json\n${body}\n\`\`\``

  let summary = formatSummary(json)
  if (summary.length > MAX_DXF_SUMMARY_CHARS) {
    const layerEntries = Object.values(layers)
    let extraDropped = 0
    while (summary.length > MAX_DXF_SUMMARY_CHARS) {
      let trimmedAny = false
      for (const layer of layerEntries) {
        for (const key of ['lines', 'polylines', 'arcs', 'circles', 'inserts', 'texts'] as const) {
          const arr = layer[key]
          if (arr && arr.length > 0) {
            const drop = Math.max(1, Math.ceil(arr.length * 0.25))
            arr.splice(arr.length - drop, drop)
            extraDropped += drop
            if (arr.length === 0) delete layer[key]
            trimmedAny = true
            break
          }
        }
        if (trimmedAny) break
      }
      if (!trimmedAny) break
      payload.truncatedEntities = truncatedEntities + extraDropped
      json = JSON.stringify(payload)
      summary = formatSummary(json)
    }
  }

  return {
    ok: true,
    summary,
  }
}
