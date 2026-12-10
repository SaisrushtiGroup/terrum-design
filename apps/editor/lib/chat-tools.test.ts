import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BuildingNode, LevelNode, SiteNode } from '@pascal-app/core/schema'
import { createSceneOperations } from '@pascal-app/mcp/operations'
import { SqliteSceneStore } from '@pascal-app/mcp/storage'
import { validateUIMessages } from 'ai'
import { groupToolActivityItems, isToolFailure } from '../components/chat/chat-activity'
import {
  buildChatInstructions,
  ChatAttachmentError,
  mergeIncomingChatMessage,
  prepareMessagesForModel,
  validateAttachmentParts,
} from './chat-service'
import { createChatToolSession, getChatToolCatalog } from './chat-tools'
import { chatMessageMetadataSchema, type PascalChatUIMessage } from './chat-types'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeSceneStore() {
  const dir = mkdtempSync(join(tmpdir(), 'pascal-chat-tools-'))
  tempDirs.push(dir)
  return new SqliteSceneStore({ databasePath: join(dir, 'pascal.db') })
}

describe('createChatToolSession', () => {
  test('executes core scene tools on a detached bridge and publishes live scene events', async () => {
    const store = makeSceneStore()
    const operations = createSceneOperations({ store })

    const level = LevelNode.parse({
      id: 'level_ground',
      parentId: 'building_main',
      level: 0,
      height: 2.8,
    })
    const building = BuildingNode.parse({ id: 'building_main', children: [level.id] })
    const site = SiteNode.parse({ id: 'site_main', children: [building.id] })

    const saved = await operations.saveScene({
      id: 'scene-tools-1',
      name: 'Test House',
      graph: {
        nodes: {
          [site.id]: site,
          [building.id]: building,
          [level.id]: level,
        },
        rootNodeIds: [site.id],
      } as never,
    })

    const session = await createChatToolSession({
      sceneId: saved.id,
      activeLevelId: level.id,
      store,
      operations,
    })
    expect(session).not.toBeNull()
    if (!session) return

    try {
      expect(session.tools.list_levels).toBeDefined()
      expect(session.tools.add_wall).toBeDefined()
      expect(session.tools.add_door).toBeDefined()
      expect(session.tools.add_window).toBeDefined()
      expect(session.tools.verify_scene).toBeDefined()
      expect(session.tools.get_scene).toBeDefined()
      expect(session.tools.apply_patch).toBeDefined()
      expect(session.tools.delete_scene).toBeUndefined()

      const levelsResult = (await session.tools.list_levels!.execute!(
        {},
        { toolCallId: 'tc-1', messages: [] },
      )) as { levelCount: number }
      expect(levelsResult.levelCount).toBe(1)

      const wallResult = (await session.tools.add_wall!.execute!(
        { levelId: level.id, start: [0, 0], end: [6, 0] },
        { toolCallId: 'tc-2', messages: [] },
      )) as { wallId?: string; project?: string | null }
      expect(wallResult.wallId).toBeDefined()

      const doorResult = (await session.tools.add_door!.execute!(
        { wallId: wallResult.wallId!, position: 0.25 },
        { toolCallId: 'tc-3', messages: [] },
      )) as { ok?: boolean; doorId?: string }
      expect(doorResult.ok).toBe(true)
      expect(doorResult.doorId).toBeDefined()

      const windowResult = (await session.tools.add_window!.execute!(
        { wallId: wallResult.wallId!, position: 0.75 },
        { toolCallId: 'tc-4', messages: [] },
      )) as { ok?: boolean; windowId?: string }
      expect(windowResult.ok).toBe(true)
      expect(windowResult.windowId).toBeDefined()

      const reloaded = await operations.loadStoredScene(saved.id)
      expect(reloaded?.version).toBeGreaterThan(saved.version)

      const events = await operations.listSceneEvents(saved.id, { afterEventId: 0 })
      expect(events.length).toBeGreaterThanOrEqual(3)
      expect(events.at(-1)?.kind).toBe('add_window')

      // Parallel tool calls from one AI SDK step must serialize cleanly without SQLite transaction errors.
      const parallelWalls = await Promise.all([
        session.tools.add_wall!.execute!(
          { levelId: level.id, start: [0, 1], end: [3, 1] },
          { toolCallId: 'tc-p1', messages: [] },
        ),
        session.tools.add_wall!.execute!(
          { levelId: level.id, start: [0, 2], end: [3, 2] },
          { toolCallId: 'tc-p2', messages: [] },
        ),
        session.tools.add_wall!.execute!(
          { levelId: level.id, start: [0, 3], end: [3, 3] },
          { toolCallId: 'tc-p3', messages: [] },
        ),
      ])
      for (const res of parallelWalls) {
        expect((res as { error?: string; wallId?: string }).error).toBeUndefined()
        expect((res as { wallId?: string }).wallId).toBeDefined()
      }
    } finally {
      session.dispose()
    }
  })

  test('ignores stale or non-existent activeLevelId when opening a session on an empty scene', async () => {
    const store = makeSceneStore()
    const operations = createSceneOperations({ store })

    const saved = await operations.saveScene({
      id: 'scene-empty-1',
      name: 'Empty Floor Plan',
      graph: { nodes: {}, rootNodeIds: [] } as never,
    })

    const session = await createChatToolSession({
      sceneId: saved.id,
      activeLevelId: 'level_812v0z7fkxlnkmy5',
      store,
      operations,
    })
    expect(session).not.toBeNull()
    if (!session) return

    try {
      expect(session.activeLevelId).toBeNull()

      const added = (await session.tools.add_level!.execute!(
        { name: 'Ground Floor' },
        { toolCallId: 'tc-lvl', messages: [] },
      )) as { levelId?: string; error?: string }
      expect(added.error).toBeUndefined()
      expect(added.levelId).toBeDefined()

      // Omitting levelId falls back to the newly created level instead of the stale activeLevelId.
      const room = (await session.tools.create_room!.execute!(
        {
          name: 'Utility',
          polygon: [
            [0, 0],
            [3, 0],
            [3, 2],
            [0, 2],
          ],
        },
        { toolCallId: 'tc-room', messages: [] },
      )) as { zoneId?: string; error?: string }
      expect(room.error).toBeUndefined()
      expect(room.zoneId).toBeDefined()
    } finally {
      session.dispose()
    }
  })
})

describe('floor plan attachment normalization', () => {
  test('keeps raster images and PDFs as FileUIParts and decodes SVG/IFC text files', () => {
    const svgBase64 = Buffer.from('<svg><rect width="10" height="10"/></svg>', 'utf8').toString(
      'base64',
    )
    const messages: PascalChatUIMessage[] = [
      {
        id: 'u1',
        role: 'user',
        parts: [
          { type: 'text', text: 'Build from this plan' },
          {
            type: 'file',
            filename: 'plan.png',
            mediaType: 'image/png',
            url: 'data:image/png;base64,AAAA',
          },
          {
            type: 'file',
            filename: 'plan.pdf',
            mediaType: 'application/pdf',
            url: 'data:application/pdf;base64,JVBERi0=',
          },
          {
            type: 'file',
            filename: 'plan.svg',
            mediaType: 'image/svg+xml',
            url: `data:image/svg+xml;base64,${svgBase64}`,
          },
        ],
      },
    ]

    validateAttachmentParts(messages)
    const prepared = prepareMessagesForModel(messages)
    const parts = prepared[0]?.parts ?? []

    expect(parts).toHaveLength(4)
    expect(parts[1]).toMatchObject({ type: 'file', mediaType: 'image/png' })
    expect(parts[2]).toMatchObject({ type: 'file', mediaType: 'application/pdf' })
    expect(parts[3]).toMatchObject({ type: 'text' })
    expect((parts[3] as { text: string }).text).toContain('plan.svg')
    expect((parts[3] as { text: string }).text).toContain('<svg>')
  })

  test('rejects non-data URLs in attachments', () => {
    const messages: PascalChatUIMessage[] = [
      {
        id: 'u2',
        role: 'user',
        parts: [
          {
            type: 'file',
            filename: 'evil.png',
            mediaType: 'image/png',
            url: 'https://example.com/evil.png',
          },
        ],
      },
    ]
    expect(() => validateAttachmentParts(messages)).toThrow(ChatAttachmentError)
  })
})

describe('mergeIncomingChatMessage', () => {
  const user1: PascalChatUIMessage = {
    id: 'u1',
    role: 'user',
    parts: [{ type: 'text', text: 'First question' }],
  }
  const assistant1: PascalChatUIMessage = {
    id: 'a1',
    role: 'assistant',
    parts: [{ type: 'text', text: 'First answer' }],
  }
  const user2: PascalChatUIMessage = {
    id: 'u2',
    role: 'user',
    parts: [{ type: 'text', text: 'Second question' }],
  }
  const assistant2: PascalChatUIMessage = {
    id: 'a2',
    role: 'assistant',
    parts: [{ type: 'text', text: 'Second answer' }],
  }

  test('appends a new user message during normal submission', () => {
    const merged = mergeIncomingChatMessage([user1, assistant1], user2, 'submit-message')
    expect(merged.map((m) => m.id)).toEqual(['u1', 'a1', 'u2'])
  })

  test('truncates trailing messages when regenerating from an existing user message', () => {
    const editedUser1: PascalChatUIMessage = {
      ...user1,
      parts: [{ type: 'text', text: 'Edited first question' }],
    }
    const merged = mergeIncomingChatMessage(
      [user1, assistant1, user2, assistant2],
      editedUser1,
      'regenerate-message',
    )
    expect(merged).toEqual([editedUser1])
  })
})

describe('chat activity grouping and failure detection', () => {
  test('derives tool catalog dynamically from AGENT_TOOL_CONTRACTS and session tools', () => {
    const catalog = getChatToolCatalog()
    expect(catalog.add_wall?.readOnly).toBe(false)
    expect(catalog.list_levels?.readOnly).toBe(true)
    expect(catalog.get_scene?.readOnly).toBe(true)
    expect(catalog.apply_patch?.readOnly).toBe(false)
    expect(catalog.delete_scene).toBeUndefined()
  })

  test('groups any consecutive calls of the same tool dynamically while keeping interleaved steps separate', () => {
    const parts = [
      { type: 'tool-get_node', toolCallId: '1', state: 'output-available', input: {}, output: {} },
      {
        type: 'tool-custom_plugin_tool',
        toolCallId: '2',
        state: 'output-available',
        input: {},
        output: {},
      },
      {
        type: 'tool-custom_plugin_tool',
        toolCallId: '3',
        state: 'output-available',
        input: {},
        output: {},
      },
      {
        type: 'tool-custom_plugin_tool',
        toolCallId: '4',
        state: 'output-available',
        input: {},
        output: {},
      },
      {
        type: 'tool-find_by_type',
        toolCallId: '5',
        state: 'output-available',
        input: {},
        output: {},
      },
    ] as never[]

    const rows = groupToolActivityItems(parts)
    expect(rows.map((r) => [r.toolName, r.parts.length])).toEqual([
      ['get_node', 1],
      ['custom_plugin_tool', 3],
      ['find_by_type', 1],
    ])
  })

  test('detects output-error, refusal, error, and ok:false tool outputs as failures', () => {
    expect(isToolFailure({ state: 'output-error', errorText: 'boom' })).toBe(true)
    expect(isToolFailure({ state: 'output-available', output: { error: 'bad wall' } })).toBe(true)
    expect(
      isToolFailure({ state: 'output-available', output: { ok: false, refusal: { code: 'x' } } }),
    ).toBe(true)
    expect(isToolFailure({ state: 'output-available', output: { ok: true } })).toBe(false)
  })

  test('accepts user messages with undefined metadata alongside assistant metadata', async () => {
    const validated = await validateUIMessages({
      messages: [
        {
          id: '1w6ZhHQCiRge6CVO',
          role: 'user',
          parts: [{ type: 'text', text: 'hi' }],
        },
        {
          id: 'a1',
          role: 'assistant',
          metadata: { mode: 'Architect', effort: 'Medium', status: 'complete' },
          parts: [{ type: 'text', text: 'Hello!' }],
        },
      ],
      metadataSchema: chatMessageMetadataSchema,
    })
    expect(validated).toHaveLength(2)
  })

  test('injects attached canvas selection context into model messages and instructions', () => {
    const selectedElements = [{ id: 'window_900', type: 'window', name: 'Window 900' }]
    const prepared = prepareMessagesForModel([
      {
        id: 'u-sel',
        role: 'user',
        metadata: { selectedElements },
        parts: [{ type: 'text', text: 'Make this wider' }],
      },
    ])
    expect((prepared[0]?.parts[0] as { text?: string })?.text).toContain(
      '[Attached canvas selection: Window 900 (id: window_900, type: window)]',
    )

    const instructions = buildChatInstructions({
      sceneId: 's1',
      sceneName: 'Test',
      mode: 'Architect',
      selectedElements,
    })
    expect(instructions).toContain('Window 900 (id: window_900, type: window)')
  })
})
