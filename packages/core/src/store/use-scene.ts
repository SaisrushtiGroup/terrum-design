'use client'

import { toSceneMaterialRef } from '../material-library'
import { getNodePluginId, isNodeKindEnabled } from '../registry/registry'
import type { AnyNode, AnyNodeId } from '../schema'
import {
  areSceneSnapshotsEqual,
  beginSceneHistoryPauseSession,
  getSceneHistoryPauseDepth,
  notifySceneCommit,
  pauseSceneHistory,
  resetSceneHistoryPauseDepth,
  resumeSceneHistory,
  runAsRemoteSceneChange,
  runSceneWriteGuards,
  type SceneCommitOrigin,
  type SceneSnapshot,
} from './history-control'
import {
  beginSceneHistoryDraft as beginSceneHistoryDraftIn,
  clearSceneHistoryDrafts,
  hasSceneHistoryDrafts,
  noteSceneHistoryDraftWrite,
  sceneHistoryDraftRevertUpdates as sceneHistoryDraftRevertUpdatesIn,
  settleSceneHistoryDrafts,
} from './history-drafts'
import { liveSceneEnvironment } from './scene-environment'
import {
  createSceneStore,
  nextSceneOperationState,
  prepareSceneSnapshot,
  prepareSceneSnapshotChunked,
  runAsSettledSceneStep,
  type SceneCollectionPatch,
  type SceneMaterialPatch,
  type SceneNodePatch,
  type SceneNodeStructuralPatch,
  type SceneOperationPatch,
  type ScenePatch,
  type ScenePluginInstallPatch,
  type SceneState,
  type SceneStore,
  sceneDocumentOf,
  sceneHistorySnapshotFromState,
  type UseSceneStore,
} from './scene-store'
import useLiveNodeOverrides from './use-live-node-overrides'
import useLiveTransforms from './use-live-transforms'

export {
  createSceneStore,
  nextSceneOperationState,
  prepareSceneSnapshot,
  prepareSceneSnapshotChunked,
  runAsSettledSceneStep,
  type SceneCollectionPatch,
  type SceneMaterialPatch,
  type SceneNodePatch,
  type SceneNodeStructuralPatch,
  type SceneOperationPatch,
  type ScenePatch,
  type ScenePluginInstallPatch,
  type SceneState,
  type SceneStore,
  sceneDocumentOf,
}

/**
 * The current scene as every save writes it: without the drafts an interaction is carrying —
 * created carry drafts (history-drafts.ts) and the `drafts` the caller owns — and with adopted
 * carry drafts as they were before the carry. Never inferred from metadata: committed nodes can
 * still carry `metadata.isNew`, so only explicitly owned drafts are left out.
 */
export function getSceneDocument(drafts: Iterable<AnyNodeId> = []): SceneSnapshot {
  return sceneDocumentOf(useScene, drafts)
}

const useScene: UseSceneStore = createSceneStore(liveSceneEnvironment)

// Live state belongs to the hydration owner so even a lazy consumer cannot
// miss an override that was set and cleared before its first frame.
const invalidateForLiveState = () => {
  if (
    useLiveNodeOverrides.getState().overrides.size ||
    useLiveTransforms.getState().transforms.size
  ) {
    useScene.getState().invalidateHydration()
  }
}
useLiveNodeOverrides.subscribe(invalidateForLiveState)
useLiveTransforms.subscribe(invalidateForLiveState)
useScene.subscribe(invalidateForLiveState)

// Systems rebuild a node's geometry only when it is dirty, so a preview that
// drops its override without marking the node left it drawn at the preview
// (a cancelled wall move's floor still pushed out). Whoever clears an
// override, or one of its fields, the node rebuilds from the scene.
useLiveNodeOverrides.subscribe(function markClearedOverridesDirty(state, previous) {
  if (state.overrides === previous.overrides) return
  let scene: SceneState | null = null
  for (const [id, before] of previous.overrides) {
    const after = state.overrides.get(id)
    if (after === before || (after && Object.keys(before).every((key) => key in after))) continue
    scene ??= useScene.getState()
    if (scene.nodes[id as AnyNodeId]) scene.markDirty(id as AnyNodeId)
  }
})

export default useScene

let sceneReadOnlyLeaseCount = 0
let sceneReadOnlyLeaseBaseline = false

export function acquireSceneReadOnlyLease(): () => void {
  if (sceneReadOnlyLeaseCount === 0) {
    sceneReadOnlyLeaseBaseline = useScene.getState().readOnly
  }
  sceneReadOnlyLeaseCount += 1
  useScene.setState({ readOnly: true })

  let released = false
  return () => {
    if (released) return
    released = true
    sceneReadOnlyLeaseCount = Math.max(0, sceneReadOnlyLeaseCount - 1)
    if (sceneReadOnlyLeaseCount > 0) return
    useScene.setState({ readOnly: sceneReadOnlyLeaseBaseline })
    sceneReadOnlyLeaseBaseline = false
  }
}

function sceneOperationPatchLiveConflictIds(
  beforeState: SceneState,
  changes: SceneOperationPatch,
): Set<AnyNodeId> {
  const ids = new Set<AnyNodeId>()
  const addNodeAndParent = (node: AnyNode | undefined) => {
    if (!node) return
    ids.add(node.id)
    if (node.parentId) ids.add(node.parentId as AnyNodeId)
  }
  for (const { id, data } of changes.nodeUpdates) {
    ids.add(id)
    if (Object.hasOwn(data, 'parentId')) {
      const currentParentId = beforeState.nodes[id]?.parentId
      if (currentParentId) ids.add(currentParentId as AnyNodeId)
      if (typeof data.parentId === 'string') ids.add(data.parentId as AnyNodeId)
    }
  }
  for (const { node } of changes.nodeCreates) addNodeAndParent(node)
  for (const { node } of changes.nodeDeletes) addNodeAndParent(node)
  return ids
}

function sceneOperationPatchHasLiveConflict(
  beforeState: SceneState,
  changes: SceneOperationPatch,
): boolean {
  const overrides = useLiveNodeOverrides.getState()
  const transforms = useLiveTransforms.getState()
  for (const id of sceneOperationPatchLiveConflictIds(beforeState, changes)) {
    if (overrides.get(id) || transforms.get(id)) return true
  }
  return false
}

export type ApplySceneOperationPatchOptions = {
  /**
   * Record the change as one step this client can undo. Ignored changes stay outside local
   * history; replay changes only recorded fields. Refused (false) mid-interaction; retry
   * once it ends.
   */
  undoable?: boolean
  /** Local annotation commits use the same durable host journal as authored commits. */
  annotation?: boolean
}

export function applySceneOperationPatch(
  changes: SceneOperationPatch,
  options: ApplySceneOperationPatchOptions = {},
): boolean {
  runSceneWriteGuards(useScene)
  const beforeState = useScene.getState()
  if (
    changes.nodeUpdates.length === 0 &&
    changes.materialChanges.length === 0 &&
    changes.nodeCreates.length === 0 &&
    changes.nodeDeletes.length === 0 &&
    !changes.pluginChanges?.length &&
    !changes.collectionChanges?.length &&
    !changes.pluginInstallState
  ) {
    return false
  }
  if (
    options.undoable &&
    !(
      useScene.temporal.getState().isTracking &&
      getSceneHistoryPauseDepth() === 0 &&
      !hasSceneHistoryDrafts()
    )
  ) {
    return false
  }
  if (
    options.annotation &&
    (options.undoable ||
      beforeState.readOnly ||
      !useScene.temporal.getState().isTracking ||
      getSceneHistoryPauseDepth() > 0 ||
      hasSceneHistoryDrafts())
  )
    return false
  if (
    options.annotation &&
    (changes.nodeCreates.length ||
      changes.nodeDeletes.length ||
      changes.materialChanges.length ||
      changes.pluginChanges?.length ||
      changes.collectionChanges?.length ||
      changes.pluginInstallState ||
      changes.nodeUpdates.some(
        ({ data, removeFields }) =>
          removeFields.some((field) => field !== 'source.images') ||
          Object.keys(data).some((field) => field !== 'source.images'),
      ))
  )
    return false
  if (sceneOperationPatchHasLiveConflict(beforeState, changes)) return false
  const next = nextSceneOperationState(beforeState, changes)
  if (!next) return false

  const before = sceneHistorySnapshotFromState(beforeState)
  const shouldScopeHistoryPause =
    useScene.temporal.getState().isTracking || getSceneHistoryPauseDepth() > 0
  runAsRemoteSceneChange(() =>
    useScene.transaction(
      () => {
        if (shouldScopeHistoryPause) pauseSceneHistory(useScene)
        try {
          // Preserve explicit annotation intent before the whole-source compatibility write,
          // which deliberately retains live images for ordinary authored edits.
          useScene.document.transact({ origin: 'host', history: 'ignore' }, (tx) => {
            for (const { id, data, removeFields } of changes.nodeUpdates) {
              const removesImages = removeFields.includes('source.images')
              if (!(removesImages || Object.hasOwn(data, 'source.images'))) continue
              tx.updateNode(
                id,
                {
                  ...('source' in data ? { source: data.source } : {}),
                  ...(Object.hasOwn(data, 'source.images')
                    ? { 'source.images': data['source.images'] }
                    : {}),
                } as Partial<AnyNode>,
                removesImages ? ['source.images'] : [],
              )
            }
          })
          useScene.setState(next)
        } finally {
          if (shouldScopeHistoryPause) resumeSceneHistory(useScene)
        }
      },
      {
        origin: options.annotation ? 'local' : 'host',
        history: options.undoable ? 'record' : 'ignore',
        publish: true,
      },
    ),
  )

  const currentState = useScene.getState()
  const current = sceneHistorySnapshotFromState(currentState)
  const touchedNodeIds = new Set<AnyNodeId>([
    ...changes.nodeUpdates.map(({ id }) => id),
    ...changes.nodeCreates.map(({ node }) => node.id),
    ...changes.nodeDeletes.map(({ node }) => node.id),
  ])
  for (const id of touchedNodeIds) {
    useLiveNodeOverrides.getState().clear(id)
    useLiveTransforms.getState().clear(id)
  }
  if (areSceneSnapshotsEqual(before, current)) return false

  for (const id of touchedNodeIds) {
    if (current.nodes[id]) currentState.markDirty(id)
    else currentState.clearDirty(id)
    const beforeParentId = before.nodes[id]?.parentId as AnyNodeId | null | undefined
    const currentParentId = current.nodes[id]?.parentId as AnyNodeId | null | undefined
    if (beforeParentId) currentState.markDirty(beforeParentId)
    if (currentParentId) currentState.markDirty(currentParentId)
  }
  if (changes.materialChanges.length > 0) {
    const materialRefs = new Set(changes.materialChanges.map(({ id }) => toSceneMaterialRef(id)))
    for (const node of Object.values(current.nodes)) {
      const slots = 'slots' in node ? node.slots : undefined
      if (!(slots && Object.values(slots).some((ref) => materialRefs.has(ref)))) continue
      currentState.markDirty(node.id)
      if (node.parentId) currentState.markDirty(node.parentId as AnyNodeId)
    }
  }
  if (changes.pluginChanges?.length || changes.pluginInstallState) {
    for (const node of Object.values(current.nodes)) {
      if (!getNodePluginId(node.type)) continue
      if (!isNodeKindEnabled(node.type, currentState.installedPlugins)) {
        currentState.clearDirty(node.id)
      } else if (!isNodeKindEnabled(node.type, beforeState.installedPlugins)) {
        currentState.markDirty(node.id)
      }
    }
  }
  for (const { node } of changes.nodeDeletes) currentState.clearDirty(node.id)

  return true
}

export function applyScenePatch(changes: ScenePatch): boolean {
  return applySceneOperationPatch({
    ...changes,
    nodeCreates: [],
    nodeDeletes: [],
  })
}

export type ApplySceneSnapshotOptions = {
  origin: Extract<SceneCommitOrigin, 'load' | 'host'>
  /** The snapshot's plugin list was chosen, not defaulted, so hosts keep it as is. */
  explicitPluginInstallState?: boolean
}

export function applySceneSnapshot(
  snapshot: SceneSnapshot,
  options: ApplySceneSnapshotOptions,
): boolean {
  runSceneWriteGuards(useScene)
  const before = sceneHistorySnapshotFromState(useScene.getState())
  const temporalState = useScene.temporal.getState()
  if (!temporalState.isTracking || getSceneHistoryPauseDepth() > 0 || hasSceneHistoryDrafts()) {
    throw new Error('Cannot replace the scene snapshot during an active interaction')
  }
  useScene.document.transient.clearAll()

  pauseSceneHistory(useScene)
  try {
    runAsRemoteSceneChange(() =>
      useScene.getState().setScene(snapshot.nodes, snapshot.rootNodeIds, {
        collections: snapshot.collections,
        installedPlugins: snapshot.installedPlugins,
        hasExplicitPluginInstallState: options.explicitPluginInstallState,
        materials: snapshot.materials,
        familyVersions: snapshot.familyVersions,
        quarantine: snapshot.quarantine,
      }),
    )
    useScene.temporal.getState().clear()
  } finally {
    resumeSceneHistory(useScene)
  }

  const current = sceneHistorySnapshotFromState(useScene.getState())
  if (areSceneSnapshotsEqual(before, current)) return false
  notifySceneCommit({ origin: options.origin, before, current })
  return true
}

/**
 * Runs one of a carry's own writes to its drafts (see history-drafts.ts) under a short pause,
 * and marks the adopted drafts' fields it changed as carry-owned.
 */
export function runSceneHistoryDraftWrite<T>(write: () => T): T {
  const before = useScene.document.retainedView().nodes
  const wasRawPaused = !useScene.temporal.getState().isTracking && getSceneHistoryPauseDepth() === 0
  const pause = beginSceneHistoryPauseSession(useScene)
  try {
    return write()
  } finally {
    noteSceneHistoryDraftWrite(before, useScene.document.retainedView().nodes)
    pause.end()
    // Legacy movers can co-mount with the overlay without owning a counted pause.
    if (wasRawPaused && getSceneHistoryPauseDepth() === 0) useScene.temporal.getState().pause()
  }
}

/** Updates that revert the fields a carry still holds on `ids` (see history-drafts.ts). */
export function sceneHistoryDraftRevertUpdates(
  ids: Iterable<AnyNodeId>,
): Array<{ id: AnyNodeId; data: Record<string, unknown> }> {
  return sceneHistoryDraftRevertUpdatesIn(useScene.document.retainedView().nodes, ids)
}

/** Registers a carried draft (see history-drafts.ts); returns the call that ends it. */
export function beginSceneHistoryDraft(id: AnyNodeId, original: AnyNode | null): () => void {
  return beginSceneHistoryDraftIn(id, original, useScene.document.retainedView().nodes)
}

export { settleSceneHistoryDrafts }

export function clearSceneHistory() {
  resetSceneHistoryPauseDepth()
  clearSceneHistoryDrafts()
  // Resetting the pause-depth counter without resuming would strand the
  // temporal store in `isTracking: false` if a pause window was active when
  // the scene was (re)loaded — every edit after the load would then be
  // invisible to undo. Resume unconditionally so the cleared history starts
  // tracking from the loaded baseline.
  useScene.temporal.getState().resume()
  useScene.temporal.getState().clear()
}
