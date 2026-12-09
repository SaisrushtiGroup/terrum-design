import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { ChatAttachmentError, ChatConfigError, runChatTurn } from '@/lib/chat-service'
import {
  CHAT_EFFORTS,
  CHAT_MODES,
  chatSelectedElementSchema,
  type PascalChatUIMessage,
} from '@/lib/chat-types'
import {
  guardSceneApiRequest,
  sceneApiJson,
  sceneApiPreflight,
  withSceneApiHeaders,
} from '@/lib/scene-api-security'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

type RouteParams = { params: Promise<{ id: string; chatId: string }> }

const sendMessageBodySchema = z.object({
  message: z.record(z.string(), z.unknown()).optional(),
  messages: z.array(z.record(z.string(), z.unknown())).optional(),
  trigger: z.enum(['submit-message', 'regenerate-message']).optional(),
  mode: z.enum(CHAT_MODES).optional(),
  effort: z.enum(CHAT_EFFORTS).optional(),
  activeLevelId: z.string().nullable().optional(),
  selectedElements: z.array(chatSelectedElementSchema).max(50).optional(),
})

export function OPTIONS(request: NextRequest) {
  return sceneApiPreflight(request)
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const guard = guardSceneApiRequest(request)
  if (guard) return guard

  const { id, chatId } = await params

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return sceneApiJson(
      request,
      { error: 'invalid_request', details: 'body must be valid JSON' },
      { status: 400 },
    )
  }

  const parsed = sendMessageBodySchema.safeParse(rawBody)
  if (!parsed.success) {
    return sceneApiJson(
      request,
      { error: 'invalid_request', details: parsed.error.issues },
      { status: 400 },
    )
  }

  const incoming = parsed.data.message ?? parsed.data.messages?.[parsed.data.messages.length - 1]
  if (!incoming) {
    return sceneApiJson(
      request,
      { error: 'invalid_request', details: 'message is required' },
      { status: 400 },
    )
  }

  try {
    const response = await runChatTurn({
      sceneId: id,
      chatId,
      incomingMessage: incoming as unknown as PascalChatUIMessage,
      trigger: parsed.data.trigger,
      mode: parsed.data.mode,
      effort: parsed.data.effort,
      activeLevelId: parsed.data.activeLevelId,
      selectedElements: parsed.data.selectedElements,
      abortSignal: request.signal,
    })
    return withSceneApiHeaders(request, response)
  } catch (error) {
    if (error instanceof ChatConfigError) {
      return sceneApiJson(
        request,
        { error: 'openai_not_configured', message: error.message },
        { status: 503 },
      )
    }
    if (error instanceof ChatAttachmentError) {
      return sceneApiJson(
        request,
        { error: 'invalid_attachment', message: error.message },
        { status: 400 },
      )
    }
    const message = error instanceof Error ? error.message : 'unexpected_error'
    return sceneApiJson(request, { error: 'internal_error', message }, { status: 500 })
  }
}
