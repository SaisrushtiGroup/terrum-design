import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SqliteChatStore } from './chat-store'
import type { PascalChatUIMessage } from './chat-types'

const tempDirs: string[] = []

function makeStore(): SqliteChatStore {
  const dir = mkdtempSync(join(tmpdir(), 'pascal-chat-store-'))
  tempDirs.push(dir)
  return new SqliteChatStore({ databasePath: join(dir, 'chats.db') })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('SqliteChatStore', () => {
  test('creates, lists, updates, and deletes chat threads scoped by scene', async () => {
    const store = makeStore()
    const first = await store.createThread({ sceneId: 'scene-a', title: 'First plan' })
    const second = await store.createThread({
      sceneId: 'scene-a',
      title: 'Second plan',
      effort: 'High',
    })
    await store.createThread({ sceneId: 'scene-b', title: 'Other scene' })

    const listA = await store.listThreads('scene-a')
    expect(listA.map((t) => t.id)).toEqual([second.id, first.id])
    expect(listA[0]?.effort).toBe('High')

    const updated = await store.updateThread('scene-a', first.id, {
      title: 'Renamed plan',
      effort: 'Low',
    })
    expect(updated?.title).toBe('Renamed plan')
    expect(updated?.effort).toBe('Low')

    expect(await store.deleteThread('scene-a', first.id)).toBe(true)
    expect(await store.getThread('scene-a', first.id)).toBeNull()
    expect(await store.listThreads('scene-b')).toHaveLength(1)
  })

  test('persists UIMessages with file attachments and auto-derives thread title', async () => {
    const store = makeStore()
    const thread = await store.createThread({ sceneId: 'scene-1' })
    expect(thread.title).toBe('New chat')

    const messages: PascalChatUIMessage[] = [
      {
        id: 'msg-1',
        role: 'user',
        parts: [
          {
            type: 'file',
            filename: 'ground-floor.png',
            mediaType: 'image/png',
            url: 'data:image/png;base64,AAAA',
          },
          {
            type: 'text',
            text: 'Add staircase and lift from the attached floor plan',
          },
        ],
      },
      {
        id: 'msg-2',
        role: 'assistant',
        metadata: {
          mode: 'Architect',
          effort: 'Medium',
          durationMs: 1200,
          status: 'complete',
        },
        parts: [{ type: 'text', text: 'I added the staircase and lift.' }],
      },
    ]

    const savedMeta = await store.saveMessages('scene-1', thread.id, messages)
    expect(savedMeta?.title).toBe('Add staircase and lift from the attached floor plan')

    const loaded = await store.getThread('scene-1', thread.id)
    expect(loaded?.messages).toHaveLength(2)
    expect(loaded?.messages[0]?.parts[0]).toMatchObject({
      type: 'file',
      filename: 'ground-floor.png',
    })
    expect(loaded?.messages[1]?.metadata).toMatchObject({
      mode: 'Architect',
      effort: 'Medium',
      status: 'complete',
    })
  })
})
