import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getChatStore } from '@/lib/chat-store'
import { getChatToolCatalog } from '@/lib/chat-tools'
import { CHAT_EFFORTS, CHAT_MODES } from '@/lib/chat-types'
import { guardSceneApiRequest, sceneApiJson, sceneApiPreflight } from '@/lib/scene-api-security'
import { getSceneOperations } from '@/lib/scene-store-server'

export const dynamic = 'force-dynamic'

type RouteParams = { params: Promise<{ id: string }> }

const createChatSchema = z.object({
  id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
  title: z.string().max(200).optional(),
  mode: z.enum(CHAT_MODES).optional(),
  effort: z.enum(CHAT_EFFORTS).optional(),
})

export function OPTIONS(request: NextRequest) {
  return sceneApiPreflight(request)
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  const guard = guardSceneApiRequest(request)
  if (guard) return guard

  const { id } = await params
  const operations = await getSceneOperations()
  const scene = await operations.loadStoredScene(id)
  if (!scene) {
    return sceneApiJson(request, { error: 'not_found' }, { status: 404 })
  }

  const chats = await getChatStore().listThreads(id)
  return sceneApiJson(request, { chats, toolCatalog: getChatToolCatalog() })
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const guard = guardSceneApiRequest(request)
  if (guard) return guard

  const { id } = await params
  const operations = await getSceneOperations()
  const scene = await operations.loadStoredScene(id)
  if (!scene) {
    return sceneApiJson(request, { error: 'not_found' }, { status: 404 })
  }

  let body: unknown = {}
  const raw = await request.text()
  if (raw.trim().length > 0) {
    try {
      body = JSON.parse(raw)
    } catch {
      return sceneApiJson(
        request,
        { error: 'invalid_request', details: 'body must be valid JSON' },
        { status: 400 },
      )
    }
  }

  const parsed = createChatSchema.safeParse(body)
  if (!parsed.success) {
    return sceneApiJson(
      request,
      { error: 'invalid_request', details: parsed.error.issues },
      { status: 400 },
    )
  }

  const chat = await getChatStore().createThread({
    sceneId: id,
    ...parsed.data,
  })
  return sceneApiJson(request, { chat }, { status: 201 })
}
