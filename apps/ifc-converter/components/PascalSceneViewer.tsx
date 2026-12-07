'use client'

// Renders an IFC-derived scene graph through the real `@pascal-app/viewer`
// (the same one the editor uses). The full `@pascal-app/editor` shell was
// tried but its CSS expects a full-page layout that doesn't sit cleanly
// inside the converter page; we use the bare Viewer + a custom toolbar
// overlay instead.

import {
  type AnyNode,
  type AnyNodeId,
  computeSceneBoundsXZ,
  sceneRegistry,
  useScene,
} from '@pascal-app/core'
import type { PascalSceneGraph } from '@pascal-app/ifc-converter'
import {
  BATCHED_LAYER,
  DEFAULT_FRAMING_EXCLUDED_TYPES,
  SCENE_LAYER,
  SHADOW_ONLY_LAYER,
  SITE_GROUND,
  SITE_HORIZON,
  useViewer,
  Viewer,
} from '@pascal-app/viewer'
import { CameraControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Box3, type BufferGeometry, type InstancedMesh, type Object3D, Vector3 } from 'three'

// Structural subset of drei's CameraControls. We can't import the real
// type because `camera-controls` is a transitive dep of `@react-three/drei`,
// not a direct one.
type CameraControlsImpl = {
  fitToBox: (
    target: Box3 | Object3D,
    enableTransition: boolean,
    options?: {
      paddingTop?: number
      paddingBottom?: number
      paddingLeft?: number
      paddingRight?: number
    },
  ) => Promise<unknown>
  getTarget: (out: Vector3) => Vector3
  moveTo: (x: number, y: number, z: number, enableTransition?: boolean) => Promise<unknown>
}

import { FitSceneButton, LevelSelector, PreviewToolbar } from './PreviewToolbar'

interface PascalSceneViewerProps {
  sceneGraph: PascalSceneGraph
  className?: string
  /** Fired when the user clicks a node in the 3D view. */
  onSelectNode?: (nodeId: string | null) => void
}

const FRAMING_EXCLUDED_TYPES = new Set<string>(DEFAULT_FRAMING_EXCLUDED_TYPES)
const scratchMeshBox = new Box3()

function expandVisibleBounds(bounds: Box3, object: Object3D) {
  if (!object.visible) return
  if (object.userData?.[SITE_HORIZON] || object.userData?.[SITE_GROUND] === 'veil') return
  const shadowOnly =
    object.layers.isEnabled(SHADOW_ONLY_LAYER) &&
    !object.layers.isEnabled(SCENE_LAYER) &&
    !object.layers.isEnabled(BATCHED_LAYER)
  if (shadowOnly) return

  object.updateWorldMatrix(false, false)
  const instanced = object as InstancedMesh
  const geometry = (object as { geometry?: BufferGeometry }).geometry
  if (instanced.isInstancedMesh) {
    if (!instanced.boundingBox) instanced.computeBoundingBox()
    if (instanced.boundingBox && !instanced.boundingBox.isEmpty()) {
      bounds.union(scratchMeshBox.copy(instanced.boundingBox).applyMatrix4(object.matrixWorld))
    }
  } else if (geometry) {
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    if (geometry.boundingBox && !geometry.boundingBox.isEmpty()) {
      bounds.union(scratchMeshBox.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld))
    }
  }
  for (const child of object.children) {
    expandVisibleBounds(bounds, child)
  }
}

/**
 * Compute bounding box of the building geometry without `site` (whose
 * `SiteRenderer` mounts a 6,000 m `SITE_HORIZON` disc that otherwise throws
 * `controls.fitToBox(sceneRoot)` kilometres into empty sky).
 */
function computeFramingBox(): Box3 {
  const box = new Box3()
  for (const [type, ids] of Object.entries(sceneRegistry.byType)) {
    if (FRAMING_EXCLUDED_TYPES.has(type)) continue
    for (const id of ids) {
      const object = sceneRegistry.nodes.get(id)
      if (object) expandVisibleBounds(box, object)
    }
  }
  if (!box.isEmpty()) return box

  const xzBounds = computeSceneBoundsXZ(useScene.getState().nodes)
  if (xzBounds) {
    box.min.set(xzBounds.min[0], 0, xzBounds.min[1])
    box.max.set(xzBounds.max[0], 3, xzBounds.max[1])
  }
  return box
}

// Inside the Canvas — watches the scene store and frames the camera onto
// the rendered scene whenever a new model lands (once its geometry finishes
// settling) or when the user clicks Fit. Lives as a sibling of
// `<CameraControls makeDefault />`, so `useThree(s => s.controls)` picks
// up the active CameraControls instance.
function AutoFit({
  sceneTrigger,
  manualTrigger,
  sceneReady,
}: {
  sceneTrigger: number
  manualTrigger: number
  sceneReady: boolean
}) {
  const controls = useThree((s) => s.controls) as CameraControlsImpl | null
  const lastFittedSceneRef = useRef(-1)
  const lastFittedManualRef = useRef(0)

  useEffect(() => {
    if (!controls) return
    const manualPending = manualTrigger !== lastFittedManualRef.current
    const scenePending = sceneReady && sceneTrigger !== lastFittedSceneRef.current
    if (!manualPending && !scenePending) return

    let cancelled = false
    let id1 = 0
    const id0 = requestAnimationFrame(() => {
      if (cancelled) return
      id1 = requestAnimationFrame(() => {
        if (cancelled) return
        const box = computeFramingBox()
        if (!box.isEmpty()) {
          controls.fitToBox(box, true, {
            paddingTop: 1,
            paddingBottom: 1,
            paddingLeft: 1,
            paddingRight: 1,
          })
          if (scenePending) lastFittedSceneRef.current = sceneTrigger
          if (manualPending) lastFittedManualRef.current = manualTrigger
        }
      })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(id0)
      cancelAnimationFrame(id1)
    }
  }, [sceneTrigger, manualTrigger, sceneReady, controls])

  return null
}

// Inside the Canvas — when the selected level changes, glide the camera
// target up/down to that level's elevation (the level group's world Y in
// the scene registry), keeping the current orbit X/Z. Mirrors the
// editor's CustomCameraControls level behaviour. Skips the initial
// pre-selected level so it doesn't fight `<AutoFit>`'s first framing.
function LevelFocus({ sceneTrigger }: { sceneTrigger: number }) {
  const levelId = useViewer((s) => s.selection.levelId)
  const controls = useThree((s) => s.controls) as CameraControlsImpl | null
  const target = useRef(new Vector3())
  const seededSceneRef = useRef(-1)

  useEffect(() => {
    if (!controls) return
    if (seededSceneRef.current !== sceneTrigger) {
      // First level we see for this loaded scene is the auto-pre-selection — don't move.
      seededSceneRef.current = sceneTrigger
      return
    }
    if (!levelId) return
    const levelMesh = sceneRegistry.nodes.get(levelId)
    if (!levelMesh) return
    controls.getTarget(target.current)
    controls.moveTo(target.current.x, levelMesh.position.y, target.current.z, true)
  }, [levelId, controls, sceneTrigger])

  return null
}

export default function PascalSceneViewer({
  sceneGraph,
  className,
  onSelectNode,
}: PascalSceneViewerProps) {
  const setScene = useScene((s) => s.setScene)
  const setSelection = useViewer((s) => s.setSelection)
  const [sceneTrigger, setSceneTrigger] = useState(0)
  const [manualTrigger, setManualTrigger] = useState(0)
  const [sceneReady, setSceneReady] = useState(false)

  // Push the scene into the shared store + skip the SelectionManager's
  // building/level drill-down by pre-selecting both so clicks on
  // walls/items resolve to wall/item selection immediately. Bumping
  // sceneTrigger resets readiness and frames once the scene builds.
  useEffect(() => {
    setSceneReady(false)
    setScene(sceneGraph.nodes as Record<AnyNodeId, AnyNode>, sceneGraph.rootNodeIds as AnyNodeId[])
    const allNodes = Object.values(sceneGraph.nodes) as AnyNode[]
    const firstBuilding = allNodes.find((n) => n.type === 'building')
    const firstLevel = allNodes.find((n) => n.type === 'level')
    setSelection({
      buildingId: (firstBuilding?.id ?? null) as never,
      levelId: (firstLevel?.id ?? null) as never,
      zoneId: null,
      selectedIds: [],
    })
    setSceneTrigger((n) => n + 1)
  }, [sceneGraph, setScene, setSelection])

  // Bridge `useViewer.selection.selectedIds[0]` (the SelectionManager's
  // multi-select bucket for walls/items/doors/etc) back to the parent so
  // the converter's inspector panel updates on every 3D click.
  const selectedIds = useViewer((s) => s.selection.selectedIds)
  const zoneId = useViewer((s) => s.selection.zoneId)
  useEffect(() => {
    onSelectNode?.((selectedIds[0] as string | undefined) ?? zoneId ?? null)
  }, [selectedIds, zoneId, onSelectNode])

  const onFit = useCallback(() => {
    setManualTrigger((n) => n + 1)
  }, [])

  return (
    <div
      className={
        className ?? 'relative w-full h-[600px] overflow-hidden rounded-lg border border-gray-200'
      }
    >
      <div className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2">
        <div className="pointer-events-auto">
          <PreviewToolbar />
        </div>
      </div>
      <div className="pointer-events-none absolute top-2 right-2 z-10">
        <div className="pointer-events-auto">
          <FitSceneButton onFit={onFit} />
        </div>
      </div>
      <div className="pointer-events-none absolute top-1/2 left-2 z-10 -translate-y-1/2">
        <div className="pointer-events-auto">
          <LevelSelector />
        </div>
      </div>
      <Viewer onSceneReadyChange={setSceneReady} sceneReadyKey={sceneTrigger}>
        <CameraControls makeDefault />
        <AutoFit
          manualTrigger={manualTrigger}
          sceneReady={sceneReady}
          sceneTrigger={sceneTrigger}
        />
        <LevelFocus sceneTrigger={sceneTrigger} />
      </Viewer>
    </div>
  )
}
