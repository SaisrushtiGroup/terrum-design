import { worldPoses } from '@pascal-app/core'
import {
  type AddObjectInput,
  AGENT_OPERATIONS,
  type AgentContext,
  type AgentOperation,
  addWallOpening,
  applyAgentOutcome,
  assetViewNeeds,
  buildBatchObjects,
  type CollectionScene,
  createAssetViewLoader,
  createFetchAssetViewIO,
  type EditCollectionInput,
  editCollection,
  furnishingRefusal,
  listCollections,
  readCatalog,
  type SceneChanges,
  type SceneNodes,
  startOfSession,
  writeCollections,
} from '@pascal-app/core/agent-operations'
import {
  AGENT_TOOL_CONTRACTS,
  type AgentToolContract,
  addDoorTool,
  addObjectTool,
  addWindowTool,
  clearSceneTool,
  editCollectionTool,
  isAgentRefusal,
  listCollectionsTool,
  refuse,
  runBatchTool,
  searchAssetsTool,
  surfaceDescription,
  verifySceneModelResult,
  verifySceneTool,
} from '@pascal-app/core/agent-tools'
import {
  captureRegistryVersions,
  effectIds,
  openDetachedScene,
  type SceneSnapshot,
  untracked,
} from '@pascal-app/core/runtime'
import type { AnyNode, AnyNodeId, CompiledGeometryScript } from '@pascal-app/core/schema'
import { type Patch as BridgePatch, SceneBridge } from '@pascal-app/mcp/bridge'
import { createSceneOperations, type SceneOperations } from '@pascal-app/mcp/operations'
import type { SceneStore } from '@pascal-app/mcp/storage/types'
import { builtInCatalog } from '@pascal-app/mcp/tools/asset-catalog'
import '@pascal-app/mcp/tools/honest-patch-guard'
import '@pascal-app/mcp/tools/level-height-guard'
import '@pascal-app/mcp/tools/roof-level-guard'
import {
  currentLiveSync,
  isLiveSyncVersionConflict,
  persistencePayload,
  publishLiveSceneSnapshot,
} from '@pascal-app/mcp/tools/live-sync'
import { resolveNodeWorldPoint } from '@pascal-app/mcp/tools/node-world-point'
import {
  assertPatchKeepsIdentity,
  PatchRefusedError,
  runPatchGuards,
} from '@pascal-app/mcp/tools/patch-guards'
import { NodeIdSchema, PatchSchema } from '@pascal-app/mcp/tools/schemas'
import { agentRuntime, briefInForce, toPatches } from '@pascal-app/mcp/tools/shared-tools'
import { type ToolSet, tool } from 'ai'
import { z } from 'zod'
import type { ChatToolMetadata } from './chat-types'
import { type DxfParseResult, parseDxfFloorPlan, queryDxfFloorPlan } from './dxf-extractor'

const SERVER_ONLY_UNAVAILABLE_TOOLS = new Set([
  'view_scene',
  'add_object',
  'author_scene',
  'set_finish_script',
  'get_source',
])

const EXCLUDED_CONTRACT_NAMES = new Set([
  ...SERVER_ONLY_UNAVAILABLE_TOOLS,
  addDoorTool.name,
  addWindowTool.name,
  clearSceneTool.name,
  listCollectionsTool.name,
  editCollectionTool.name,
])

const CHAT_EXTRA_TOOL_METADATA: Record<string, ChatToolMetadata> = {
  get_scene: { title: 'Get scene', readOnly: true },
  apply_patch: { title: 'Apply scene patch', readOnly: false },
  measure: { title: 'Measure distance', readOnly: true },
  inspect_dxf: { title: 'Inspect DXF', readOnly: true },
  undo: { title: 'Undo step', readOnly: false },
  redo: { title: 'Redo step', readOnly: false },
}

function inferReadOnlyTool(contract: AgentToolContract): boolean {
  if (contract.annotations?.readOnlyHint !== undefined) {
    return contract.annotations.readOnlyHint
  }
  return /^(get|list|view|read|search|find|verify|validate|measure)(_|$)/i.test(contract.name)
}

export function getChatToolCatalog(): Record<string, ChatToolMetadata> {
  const catalog: Record<string, ChatToolMetadata> = {}
  for (const contract of AGENT_TOOL_CONTRACTS) {
    const entry: AgentToolContract = contract
    if (SERVER_ONLY_UNAVAILABLE_TOOLS.has(entry.name)) continue
    catalog[entry.name] = {
      title: entry.title,
      readOnly: inferReadOnlyTool(entry),
    }
  }
  return { ...catalog, ...CHAT_EXTRA_TOOL_METADATA }
}

const defaultAssetViews = createAssetViewLoader(createFetchAssetViewIO())

function refuseScripts(): never {
  refuse('scripts_unavailable', 'This chat server cannot compile geometry scripts.')
}

function writesScene(changes: SceneChanges | undefined): boolean {
  return Boolean(
    changes &&
      (toPatches(changes).length ||
        (changes.collections && Object.keys(changes.collections).length)),
  )
}

function trimSearchAssetsResult(output: Record<string, unknown>) {
  const groups = output.groups as
    | {
        results: Array<{
          id: string
          name: string
          dimensions: unknown
          attachTo: string | null
          params?: unknown[]
        }>
      }[]
    | undefined
  if (!Array.isArray(groups)) return output
  return {
    ...output,
    groups: groups.map((group) => ({
      ...group,
      results: group.results.map(({ id, name, dimensions, attachTo, params }) => ({
        id,
        name,
        dimensions,
        ...(attachTo && { attachTo }),
        ...(params && { params }),
      })),
    })),
  }
}

function formatModelResult(
  name: string,
  output: Record<string, unknown>,
  input: Record<string, unknown>,
) {
  if (name === verifySceneTool.name) return verifySceneModelResult(output, input)
  if (name === searchAssetsTool.name) return trimSearchAssetsResult(output)
  return output
}

function formatToolError(error: unknown): Record<string, unknown> {
  if (isAgentRefusal(error)) {
    return {
      error: error.message,
      code: error.code,
      ...(error.details ?? {}),
    }
  }
  if (error instanceof PatchRefusedError) {
    return {
      error: error.message,
      code: error.code,
      patchIndex: error.patchIndex,
      ...(error.nodeId !== undefined ? { id: error.nodeId } : {}),
    }
  }
  if (isLiveSyncVersionConflict(error)) {
    return {
      error: 'The scene changed while this edit was running. Re-read the scene and retry.',
      code: 'live_sync_version_conflict',
    }
  }
  return {
    error: error instanceof Error ? error.message : String(error),
    code: 'tool_execution_failed',
  }
}

function inScene<T>(operations: SceneOperations, run: () => T): T {
  return operations.runInScene ? operations.runInScene(run) : run()
}

function createOperationTool(contract: AgentToolContract, operations: SceneOperations) {
  const operation = AGENT_OPERATIONS[contract.name as keyof typeof AGENT_OPERATIONS] as
    | AgentOperation
    | undefined
  if (!operation) return null

  return tool({
    description: surfaceDescription(contract, 'chat'),
    inputSchema: z.object(contract.input),
    execute: async (rawInput: Record<string, unknown>) => {
      try {
        const input = z.object(contract.input).parse(rawInput)
        const nodes = operations.getNodes() as Record<string, AnyNode>
        const before = { ...untracked(nodes) }
        const initialSessionKeep =
          operations.agentSession && startOfSession(operations.agentSession.read(), before)
        if (initialSessionKeep) operations.agentSession?.keep(initialSessionKeep)

        const rawDesignBrief = briefInForce(operations)
        // `add_object` script authoring is unavailable on this headless chat server,
        // so catalog furnishing is always open and never blocked by missing/open briefs.
        const designBrief = rawDesignBrief
          ? rawDesignBrief.source === 'open'
            ? { ...rawDesignBrief, source: 'catalog' as const }
            : rawDesignBrief
          : undefined
        if (designBrief !== undefined) {
          const refusal = furnishingRefusal(contract.name, input, designBrief, {
            session: operations.agentSession?.read(),
          })
          if (refusal) {
            if (refusal.keep) operations.agentSession?.keep(refusal.keep)
            return formatToolError(refusal)
          }
        }

        const batchesObjects =
          contract.name === runBatchTool.name &&
          Array.isArray(input.calls) &&
          input.calls.some(
            (call) =>
              typeof call === 'object' &&
              call !== null &&
              'tool' in call &&
              call.tool === addObjectTool.name,
          )

        const context: AgentContext = {
          activeLevelId: operations.activeLevelId?.() ?? null,
          ...(operations.supportsMaterialUpserts && operations.getMaterials
            ? { materials: operations.getMaterials() }
            : {}),
          ...(operations.nodeSchema && {
            nodeSchema: (kind: string) => operations.nodeSchema!(kind),
          }),
          session: operations.agentSession?.read(),
          ...(designBrief !== undefined && { designBrief }),
          ...(await readCatalog(before, contract.name, input, builtInCatalog)),
          ...(batchesObjects && {
            batchObjects: await buildBatchObjects(
              input.calls as { tool?: unknown; input?: unknown }[],
              refuseScripts as unknown as (
                input: Omit<AddObjectInput, 'compiled'>,
              ) => Promise<CompiledGeometryScript>,
              designBrief,
            ),
          }),
        }

        const needs = assetViewNeeds(before, contract.name, input, context)
        if (needs.subjects.length) {
          context.assetViews = await defaultAssetViews(needs.subjects, {
            pictures: needs.pictures,
          })
        }

        const outcome = inScene(operations, () => operation(nodes, input as never, context))
        let result = outcome.result
        let persistence: Record<string, unknown> = {}

        if (writesScene(outcome.changes) || outcome.afterReconcile) {
          result = operations.runAsSingleHistoryStep(() =>
            applyAgentOutcome(outcome, agentRuntime(operations)),
          )
          persistence = persistencePayload(
            await publishLiveSceneSnapshot(operations, contract.name),
          )
        } else if (outcome.keep) {
          result = applyAgentOutcome(outcome, agentRuntime(operations))
        }

        const payload = {
          ...result,
          ...(contract.name === 'design_brief' &&
          Array.isArray((result as { closed?: unknown }).closed)
            ? {
                unlocks: [
                  "search_assets, place_items, place_in_room, place_by_relation, furnish_room place the catalog's pieces.",
                ],
                closed: [],
              }
            : {}),
          ...persistence,
        }
        const { previews: _previews, ...shown } = payload as typeof payload & { previews?: unknown }
        return formatModelResult(contract.name, shown, input)
      } catch (error) {
        return formatToolError(error)
      }
    },
  })
}

function createWallOpeningTool(
  kind: 'door' | 'window',
  contract: typeof addDoorTool | typeof addWindowTool,
  operations: SceneOperations,
) {
  return tool({
    description: surfaceDescription(contract, 'chat'),
    inputSchema: z.object(contract.input),
    execute: async (rawInput: Record<string, unknown>) => {
      try {
        const input = z.object(contract.input).parse(rawInput)
        if (input.nodeId || input.code) {
          return {
            error:
              'This chat server cannot compile or rebuild geometry scripts; use standard door/window fields.',
            code: 'scripts_unavailable',
          }
        }
        const opening = inScene(operations, () =>
          addWallOpening(operations.getNodes() as SceneNodes, {
            kind,
            ...(input as Omit<Parameters<typeof addWallOpening>[1], 'kind'>),
          }),
        )
        operations.applyPatch(toPatches(opening.changes))
        const persistence = persistencePayload(
          await publishLiveSceneSnapshot(operations, contract.name),
        )
        return { ...opening.result, ...persistence }
      } catch (error) {
        return formatToolError(error)
      }
    },
  })
}

function createHistoryStepTool(action: 'undo' | 'redo', operations: SceneOperations) {
  const isUndo = action === 'undo'
  return tool({
    description: isUndo
      ? 'Undo the most recent N steps in the current chat editing session (default 1).'
      : 'Redo the next N undone steps in the current chat editing session (default 1).',
    inputSchema: z.object({ steps: z.number().int().positive().optional() }),
    execute: async ({ steps }) => {
      try {
        const count = isUndo ? operations.undo(steps ?? 1) : operations.redo(steps ?? 1)
        const sync =
          count > 0
            ? await publishLiveSceneSnapshot(operations, action)
            : currentLiveSync(operations)
        return isUndo
          ? { undone: count, ...persistencePayload(sync) }
          : { redone: count, ...persistencePayload(sync) }
      } catch (error) {
        return formatToolError(error)
      }
    },
  })
}

function shoelaceArea(polygon: Array<[number, number]>): number {
  if (polygon.length < 3) return 0
  let sum = 0
  for (let i = 0; i < polygon.length; i++) {
    const [x1, z1] = polygon[i]!
    const [x2, z2] = polygon[(i + 1) % polygon.length]!
    sum += x1 * z2 - x2 * z1
  }
  return Math.abs(sum) / 2
}

export interface ChatToolSession {
  sceneId: string
  sceneName: string
  activeLevelId: string | null
  tools: ToolSet
  toolCatalog: Record<string, ChatToolMetadata>
  dispose: () => void
}

const storeExecutionQueues = new WeakMap<object, Promise<void>>()

function enqueueForStore<T>(storeKey: object, run: () => Promise<T>): Promise<T> {
  const previous = storeExecutionQueues.get(storeKey) ?? Promise.resolve()
  const next = previous.then(run, run)
  storeExecutionQueues.set(
    storeKey,
    next.then(
      () => undefined,
      () => undefined,
    ),
  )
  return next
}

function serializeToolCalls(tools: ToolSet, storeKey: object): ToolSet {
  for (const registered of Object.values(tools)) {
    const original = registered.execute
    if (!original) continue
    registered.execute = (input, options) =>
      enqueueForStore(storeKey, () => Promise.resolve(original(input, options)))
  }
  return tools
}

export async function createChatToolSession(opts: {
  sceneId: string
  activeLevelId?: string | null
  dxfAttachments?: Array<{ filename: string; source: string }>
  store: SceneStore
  operations: SceneOperations
}): Promise<ChatToolSession | null> {
  const stored = await opts.operations.loadStoredScene(opts.sceneId)
  if (!stored) return null

  const graph = stored.graph as unknown as SceneSnapshot
  const snapshot: SceneSnapshot = {
    nodes: graph.nodes ?? {},
    rootNodeIds: graph.rootNodeIds ?? [],
    collections: graph.collections ?? {},
    materials: graph.materials ?? {},
    installedPlugins: graph.installedPlugins ?? [],
    ...(graph.hasExplicitPluginInstallState !== undefined
      ? { hasExplicitPluginInstallState: graph.hasExplicitPluginInstallState }
      : {}),
  }

  const verifiedActiveLevelId =
    opts.activeLevelId &&
    (snapshot.nodes as Record<string, { type?: unknown } | undefined>)[opts.activeLevelId]?.type ===
      'level'
      ? opts.activeLevelId
      : null

  const detached = openDetachedScene(snapshot, {
    base: { kind: 'authority', seq: stored.version },
    context: {
      activeLevelId: verifiedActiveLevelId,
      selection: [],
      units: 'metric',
      catalogVersion: '1',
      registryVersions: captureRegistryVersions(),
    },
    ids: effectIds(`chat-${opts.sceneId}-${Date.now()}`),
  })

  const bridge = new SceneBridge({ runtime: detached })
  bridge.setActiveScene({
    id: stored.id,
    name: stored.name,
    projectId: stored.projectId,
    ownerId: stored.ownerId,
    thumbnailUrl: stored.thumbnailUrl,
    version: stored.version,
    graphHash: stored.graphHash,
  })
  const sceneOps = createSceneOperations({
    bridge,
    store: opts.store,
    activeLevelId: () => verifiedActiveLevelId,
  })

  const tools: ToolSet = {}

  for (const contract of AGENT_TOOL_CONTRACTS) {
    if (EXCLUDED_CONTRACT_NAMES.has(contract.name)) continue
    const aiTool = createOperationTool(contract, sceneOps)
    if (aiTool) {
      tools[contract.name] = aiTool
    }
  }

  tools.get_scene = tool({
    description:
      'Returns the full scene graph: flat node dictionary, root node IDs, collections, and installed plugin IDs when present.',
    inputSchema: z.object({}),
    execute: async () => {
      const scene = sceneOps.exportJSON()
      return {
        nodes: scene.nodes,
        rootNodeIds: scene.rootNodeIds,
        collections: scene.collections ?? {},
        ...(scene.installedPlugins ? { installedPlugins: scene.installedPlugins } : {}),
      }
    },
  })

  tools[listCollectionsTool.name] = tool({
    description: surfaceDescription(listCollectionsTool, 'chat'),
    inputSchema: z.object(listCollectionsTool.input),
    execute: async (input) => {
      try {
        const scene: CollectionScene = {
          nodes: sceneOps.getNodes(),
          collections: sceneOps.getCollections(),
        }
        return listCollections(scene, input).result
      } catch (error) {
        return formatToolError(error)
      }
    },
  })

  tools[editCollectionTool.name] = tool({
    description: surfaceDescription(editCollectionTool, 'chat'),
    inputSchema: z.object(editCollectionTool.input),
    execute: async (input: EditCollectionInput) => {
      try {
        const scene: CollectionScene = {
          nodes: sceneOps.getNodes(),
          collections: sceneOps.getCollections(),
        }
        const outcome = inScene(sceneOps, () => editCollection(scene, input))
        const { update, collections = {} } = outcome.changes ?? {}
        sceneOps.runAsSingleHistoryStep(() => {
          if (update?.length) {
            sceneOps.applyPatch(
              update.map(({ id, data }) => ({ op: 'update' as const, id: id as AnyNodeId, data })),
            )
          }
          sceneOps.setCollections(
            writeCollections(untracked(sceneOps.getCollections()), collections),
          )
        })
        return {
          ...outcome.result,
          ...persistencePayload(await publishLiveSceneSnapshot(sceneOps, editCollectionTool.name)),
        }
      } catch (error) {
        return formatToolError(error)
      }
    },
  })

  tools.apply_patch = tool({
    description:
      'Apply a batch of create/update/delete operations atomically. Prefer semantic tools when available; use apply_patch for direct node updates or batch graph edits.',
    inputSchema: z.object({ patches: z.array(PatchSchema) }),
    execute: async ({ patches }) => {
      try {
        const bridgePatches: BridgePatch[] = patches.map((p) => {
          if (p.op === 'create') {
            return {
              op: 'create',
              node: p.node as unknown as AnyNode,
              ...(p.parentId !== undefined ? { parentId: p.parentId as AnyNodeId } : {}),
            }
          }
          if (p.op === 'update') {
            return {
              op: 'update',
              id: p.id as AnyNodeId,
              data: p.data as Partial<AnyNode>,
            }
          }
          return {
            op: 'delete',
            id: p.id as AnyNodeId,
            ...(p.cascade !== undefined ? { cascade: p.cascade } : {}),
          }
        })
        const notes = runPatchGuards(bridgePatches, sceneOps.getNodes() as Record<string, AnyNode>)
        assertPatchKeepsIdentity(
          bridgePatches,
          sceneOps.getNodes(),
          sceneOps.getRootNodeIds(),
          typeof sceneOps.planDeletion === 'function'
            ? sceneOps.planDeletion.bind(sceneOps)
            : undefined,
        )
        const result = sceneOps.applyPatch(bridgePatches)
        const persistence = persistencePayload(
          await publishLiveSceneSnapshot(sceneOps, 'apply_patch'),
        )
        return {
          appliedOps: result.appliedOps,
          deletedIds: result.deletedIds,
          createdIds: result.createdIds,
          ...(notes.length ? { notes } : {}),
          ...persistence,
        }
      } catch (error) {
        return formatToolError(error)
      }
    },
  })

  tools.measure = tool({
    description:
      'Measure the distance (in meters) between two nodes, or the net area (in square meters) of a polygon node when fromId === toId.',
    inputSchema: z.object({
      fromId: NodeIdSchema,
      toId: NodeIdSchema,
    }),
    execute: async ({ fromId, toId }) => {
      const from = sceneOps.getNode(fromId as AnyNodeId)
      if (!from) return { error: `Node not found: ${fromId}`, code: 'node_not_found' }
      const to = sceneOps.getNode(toId as AnyNodeId)
      if (!to) return { error: `Node not found: ${toId}`, code: 'node_not_found' }

      if (fromId === toId) {
        if (from.type === 'zone' || from.type === 'slab' || from.type === 'ceiling') {
          const holes = from.type === 'zone' ? [] : from.holes
          const holeArea = Array.isArray(holes)
            ? holes.reduce((sum, hole) => sum + shoelaceArea(hole), 0)
            : 0
          return {
            distanceMeters: 0,
            areaSqMeters: Math.max(0, shoelaceArea(from.polygon) - holeArea),
            units: 'meters',
            areaUnits: 'square_meters',
          }
        }
        return { distanceMeters: 0, units: 'meters' }
      }

      const nodes = sceneOps.getNodes()
      const poses = worldPoses(nodes)
      const fromResolved = resolveNodeWorldPoint(from.id, nodes, poses)
      const toResolved = resolveNodeWorldPoint(to.id, nodes, poses)
      if (!fromResolved || !toResolved) {
        return {
          error: 'Cannot derive world coordinates for one or both nodes.',
          code: 'measure_unavailable',
        }
      }
      const dx = fromResolved.point[0] - toResolved.point[0]
      const dy = fromResolved.point[1] - toResolved.point[1]
      const dz = fromResolved.point[2] - toResolved.point[2]
      return {
        distanceMeters: Math.sqrt(dx * dx + dy * dy + dz * dz),
        fromPoint: fromResolved.point,
        toPoint: toResolved.point,
        units: 'meters',
      }
    },
  })

  tools[addDoorTool.name] = createWallOpeningTool('door', addDoorTool, sceneOps)
  tools[addWindowTool.name] = createWallOpeningTool('window', addWindowTool, sceneOps)

  tools.undo = createHistoryStepTool('undo', sceneOps)
  tools.redo = createHistoryStepTool('redo', sceneOps)

  const parsedDxfCache = new Map<string, DxfParseResult>()
  const dxfList = opts.dxfAttachments ?? []

  tools.inspect_dxf = tool({
    description:
      'Inspect an attached DXF floor plan in origin-normalized meters (x, z), querying layer inventory or filtering by CAD layers and entity types without truncation.',
    inputSchema: z.object({
      filename: z
        .string()
        .optional()
        .describe('Attached DXF filename; defaults to the most recently attached DXF.'),
      layers: z
        .array(z.string())
        .optional()
        .describe('Filter to specific CAD layer names (e.g. ["A-WALL", "A-DOOR"]).'),
      entityTypes: z
        .array(z.enum(['line', 'polyline', 'arc', 'circle', 'text', 'insert']))
        .optional()
        .describe('Filter to specific entity kinds.'),
      overviewOnly: z
        .boolean()
        .optional()
        .describe('Return only units, boundsMeters, and per-layer entity counts.'),
      offset: z.number().int().min(0).optional().describe('Pagination offset (default 0).'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe('Maximum matching entities to return (default 300).'),
    }),
    execute: async (input) => {
      if (dxfList.length === 0) {
        return {
          error: 'No DXF file is attached in this chat thread.',
          code: 'no_dxf_attached',
        }
      }

      const target = input.filename
        ? dxfList.find((item) => item.filename.toLowerCase() === input.filename!.toLowerCase())
        : dxfList[dxfList.length - 1]
      if (!target) {
        return {
          error: `Attached DXF not found: ${input.filename}. Available: ${dxfList.map((d) => d.filename).join(', ')}`,
          code: 'dxf_not_found',
        }
      }

      let parsed = parsedDxfCache.get(target.filename)
      if (!parsed) {
        parsed = parseDxfFloorPlan(target.source, { filename: target.filename })
        parsedDxfCache.set(target.filename, parsed)
      }
      if (!parsed.ok) {
        return { error: parsed.error, code: 'dxf_parse_failed' }
      }

      return queryDxfFloorPlan(parsed.plan, input)
    },
  })

  tools[clearSceneTool.name] = tool({
    description: surfaceDescription(clearSceneTool, 'chat'),
    inputSchema: z.object(clearSceneTool.input),
    execute: async () => {
      try {
        const before = Object.keys(sceneOps.getNodes()).length
        const { installedPlugins } = sceneOps.exportSceneGraph()
        sceneOps.setScene({}, [])
        sceneOps.loadDefault()
        if (installedPlugins) {
          sceneOps.loadJSON({
            ...sceneOps.exportSceneGraph(),
            collections: {},
            materials: {},
            installedPlugins,
          })
        }
        sceneOps.clearHistory()
        const removed = Math.max(0, before - Object.keys(sceneOps.getNodes()).length)
        const persistence = persistencePayload(
          await publishLiveSceneSnapshot(sceneOps, clearSceneTool.name, { allowSceneWipe: true }),
        )
        return {
          cleared: { removed },
          ...persistence,
        }
      } catch (error) {
        return formatToolError(error)
      }
    },
  })

  return {
    sceneId: stored.id,
    sceneName: stored.name,
    activeLevelId: verifiedActiveLevelId,
    tools: serializeToolCalls(tools, opts.store),
    toolCatalog: getChatToolCatalog(),
    dispose: () => detached.dispose(),
  }
}
