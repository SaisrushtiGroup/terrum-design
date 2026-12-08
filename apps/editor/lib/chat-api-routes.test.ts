import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { __resetChatStoreForTests } from './chat-store'
import { __resetSceneStoreForTests, __setSceneStoreForTests } from './scene-store-server'

const tempDir = mkdtempSync(join(tmpdir(), 'pascal-chat-api-'))
const SCENE_ID = 'chat-api-scene'

let listOrCreateChats: typeof import('../app/api/scenes/[id]/chats/route')
let singleChatRoute: typeof import('../app/api/scenes/[id]/chats/[chatId]/route')
let sendMessageRoute: typeof import('../app/api/scenes/[id]/chats/[chatId]/messages/route')
let restoreEnv: () => void

beforeAll(async () => {
  const saved = {
    PASCAL_DB_PATH: process.env.PASCAL_DB_PATH,
    PASCAL_CHAT_DB_PATH: process.env.PASCAL_CHAT_DB_PATH,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  }
  restoreEnv = () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }

  process.env.PASCAL_DB_PATH = join(tempDir, 'pascal.db')
  process.env.PASCAL_CHAT_DB_PATH = join(tempDir, 'chats.db')
  delete process.env.OPENAI_API_KEY
  __resetChatStoreForTests()

  const { SqliteSceneStore } = await import('@pascal-app/mcp/storage')
  const { createSceneOperations } = await import('@pascal-app/mcp/operations')
  const store = new SqliteSceneStore({ databasePath: process.env.PASCAL_DB_PATH })
  const ops = createSceneOperations({ store })
  __setSceneStoreForTests(store, ops)

  await ops.saveScene({
    id: SCENE_ID,
    name: 'API Test Scene',
    graph: { nodes: {}, rootNodeIds: [] } as never,
  })

  listOrCreateChats = await import('../app/api/scenes/[id]/chats/route')
  singleChatRoute = await import('../app/api/scenes/[id]/chats/[chatId]/route')
  sendMessageRoute = await import('../app/api/scenes/[id]/chats/[chatId]/messages/route')
})

afterAll(() => {
  __resetSceneStoreForTests()
  __resetChatStoreForTests()
  restoreEnv()
  rmSync(tempDir, { recursive: true, force: true })
})

describe('chat API routes', () => {
  test('creates, lists, fetches, updates, and deletes threads for a scene', async () => {
    const createRes = await listOrCreateChats.POST(
      new NextRequest(`http://localhost/api/scenes/${SCENE_ID}/chats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Floor plan review', effort: 'High' }),
      }),
      { params: Promise.resolve({ id: SCENE_ID }) },
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as {
      chat: { id: string; title: string; effort: string }
    }
    expect(created.chat.title).toBe('Floor plan review')
    expect(created.chat.effort).toBe('High')

    const listRes = await listOrCreateChats.GET(
      new NextRequest(`http://localhost/api/scenes/${SCENE_ID}/chats`),
      { params: Promise.resolve({ id: SCENE_ID }) },
    )
    expect(listRes.status).toBe(200)
    const listed = (await listRes.json()) as { chats: Array<{ id: string }> }
    expect(listed.chats.map((c) => c.id)).toEqual([created.chat.id])

    const getRes = await singleChatRoute.GET(
      new NextRequest(`http://localhost/api/scenes/${SCENE_ID}/chats/${created.chat.id}`),
      { params: Promise.resolve({ id: SCENE_ID, chatId: created.chat.id }) },
    )
    expect(getRes.status).toBe(200)
    const fetched = (await getRes.json()) as { chat: { id: string; messages: unknown[] } }
    expect(fetched.chat.messages).toEqual([])

    const patchRes = await singleChatRoute.PATCH(
      new NextRequest(`http://localhost/api/scenes/${SCENE_ID}/chats/${created.chat.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Updated title' }),
      }),
      { params: Promise.resolve({ id: SCENE_ID, chatId: created.chat.id }) },
    )
    expect(patchRes.status).toBe(200)
    expect(((await patchRes.json()) as { chat: { title: string } }).chat.title).toBe(
      'Updated title',
    )

    const msgRes = await sendMessageRoute.POST(
      new NextRequest(`http://localhost/api/scenes/${SCENE_ID}/chats/${created.chat.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            id: 'm1',
            role: 'user',
            parts: [{ type: 'text', text: 'Inspect plan' }],
          },
        }),
      }),
      { params: Promise.resolve({ id: SCENE_ID, chatId: created.chat.id }) },
    )
    expect(msgRes.status).toBe(503)
    expect(((await msgRes.json()) as { error: string }).error).toBe('openai_not_configured')

    const delRes = await singleChatRoute.DELETE(
      new NextRequest(`http://localhost/api/scenes/${SCENE_ID}/chats/${created.chat.id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: SCENE_ID, chatId: created.chat.id }) },
    )
    expect(delRes.status).toBe(204)
  })
})
