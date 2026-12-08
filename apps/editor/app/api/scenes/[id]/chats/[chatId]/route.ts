import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getChatStore } from '@/lib/chat-store'
import { CHAT_EFFORTS, CHAT_MODES } from '@/lib/chat-types'
import {
  guardSceneApiRequest,
  sceneApiJson,
  sceneApiPreflight,
  withSceneApiHeaders,
} from '@/lib/scene-api-security'
import { getSceneOperations } from '@/lib/scene-store-server'

export const dynamic = 'force-dynamic'

type RouteParams = { params: Promise<{ id: string; chatId: string }> }

const patchChatSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  mode: z.enum(CHAT_MODES).optional(),
  effort: z.enum(CHAT_EFFORTS).optional(),
})

export function OPTIONS(request: NextRequest) {
  return sceneApiPreflight(request)
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  const guard = guardSceneApiRequest(request)
  if (guard) return guard

  const { id, chatId } = await params
  const operations = await getSceneOperations()
  const scene = await operations.loadStoredScene(id)
  if (!scene) {
    return sceneApiJson(request, { error: 'not_found' }, { status: 404 })
  }

  const chat = await getChatStore().getThread(id, chatId)
  if (!chat) {
    return sceneApiJson(request, { error: 'chat_not_found' }, { status: 404 })
  }
  return sceneApiJson(request, { chat })
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const guard = guardSceneApiRequest(request)
  if (guard) return guard

  const { id, chatId } = await params
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return sceneApiJson(
      request,
      { error: 'invalid_request', details: 'body must be valid JSON' },
      { status: 400 },
    )
  }

  const parsed = patchChatSchema.safeParse(body)
  if (!parsed.success) {
    return sceneApiJson(
      request,
      { error: 'invalid_request', details: parsed.error.issues },
      { status: 400 },
    )
  }

  const chat = await getChatStore().updateThread(id, chatId, parsed.data)
  if (!chat) {
    return sceneApiJson(request, { error: 'chat_not_found' }, { status: 404 })
  }
  return sceneApiJson(request, { chat })
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const guard = guardSceneApiRequest(request)
  if (guard) return guard

  const { id, chatId } = await params
  const deleted = await getChatStore().deleteThread(id, chatId)
  if (!deleted) {
    return sceneApiJson(request, { error: 'chat_not_found' }, { status: 404 })
  }
  return withSceneApiHeaders(request, new NextResponse(null, { status: 204 }))
}
