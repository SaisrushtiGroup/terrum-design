import { randomUUID } from 'node:crypto'
import { createOpenAI } from '@ai-sdk/openai'
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  type FileUIPart,
  isStepCount,
  streamText,
  type ToolSet,
  toUIMessageStream,
  validateUIMessages,
} from 'ai'
import { getChatStore } from './chat-store'
import { createChatToolSession } from './chat-tools'
import {
  type ChatEffort,
  type ChatMessageMetadata,
  type ChatMode,
  type ChatSelectedElement,
  type ChatToolMetadata,
  chatMessageMetadataSchema,
  DEFAULT_CHAT_EFFORT,
  DEFAULT_CHAT_MODE,
  DEFAULT_CHAT_MODEL,
  EFFORT_CONFIG,
  type PascalChatUIMessage,
} from './chat-types'
import { extractDxfFloorPlan } from './dxf-extractor'
import { getSceneOperations, getSceneStore } from './scene-store-server'

const MAX_ATTACHMENTS_PER_MESSAGE = 6
const MAX_DATA_URL_BYTES = 15 * 1024 * 1024
const MAX_INLINE_TEXT_CHARS = 48_000

const MODEL_NATIVE_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
])

const TEXT_ATTACHMENT_EXTENSIONS = new Set([
  '.ifc',
  '.dxf',
  '.svg',
  '.json',
  '.csv',
  '.md',
  '.txt',
  '.obj',
  '.mtl',
])

export class ChatConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChatConfigError'
  }
}

export class ChatAttachmentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChatAttachmentError'
  }
}

function isTextAttachment(mediaType: string, filename?: string): boolean {
  if (
    mediaType.startsWith('text/') ||
    mediaType === 'image/svg+xml' ||
    mediaType === 'application/json' ||
    mediaType === 'application/xml'
  ) {
    return true
  }
  const lower = filename?.toLowerCase() ?? ''
  for (const ext of TEXT_ATTACHMENT_EXTENSIONS) {
    if (lower.endsWith(ext)) return true
  }
  return false
}

function isDxfAttachment(mediaType: string, filename?: string): boolean {
  const lower = filename?.toLowerCase() ?? ''
  return (
    lower.endsWith('.dxf') ||
    mediaType === 'application/dxf' ||
    mediaType === 'image/vnd.dxf' ||
    mediaType === 'application/x-dxf'
  )
}

function decodeDataUrlFullText(dataUrl: string): string | null {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex === -1) return null
  const header = dataUrl.slice(0, commaIndex)
  const payload = dataUrl.slice(commaIndex + 1)
  try {
    return header.includes(';base64')
      ? Buffer.from(payload, 'base64').toString('utf8')
      : decodeURIComponent(payload)
  } catch {
    return null
  }
}

function decodeDataUrlText(dataUrl: string): string | null {
  const text = decodeDataUrlFullText(dataUrl)
  if (text === null) return null
  if (text.length <= MAX_INLINE_TEXT_CHARS) return text
  return `${text.slice(0, MAX_INLINE_TEXT_CHARS)}\n... [truncated ${text.length - MAX_INLINE_TEXT_CHARS} chars]`
}

export function validateAttachmentParts(messages: PascalChatUIMessage[]): void {
  for (const message of messages) {
    if (message.role !== 'user') continue
    const fileParts = message.parts.filter((part): part is FileUIPart => part.type === 'file')
    if (fileParts.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new ChatAttachmentError(
        `Too many attachments in one message (max ${MAX_ATTACHMENTS_PER_MESSAGE}).`,
      )
    }
    for (const part of fileParts) {
      if (!part.url.startsWith('data:')) {
        throw new ChatAttachmentError(
          `Attachment "${part.filename ?? 'file'}" must be encoded as a data URL.`,
        )
      }
      if (part.url.length > MAX_DATA_URL_BYTES) {
        throw new ChatAttachmentError(
          `Attachment "${part.filename ?? 'file'}" exceeds the 15 MB upload limit.`,
        )
      }
    }
  }
}

/**
 * Normalizes floor-plan attachments before `convertToModelMessages`:
 * - Standard raster images & PDFs are kept as native `FileUIPart`s for OpenAI multimodal input.
 * - Text-based CAD/plan formats (SVG, IFC, DXF, JSON, TXT, CSV) are decoded into structured text blocks
 *   so the model can inspect their geometry/metadata without unsupported-MIME rejection.
 */
function formatSelectedElementsSummary(elements: readonly ChatSelectedElement[]): string {
  return elements
    .map((el) => {
      const label = el.name?.trim() || el.type?.trim() || el.id
      const details = [`id: ${el.id}`, ...(el.type ? [`type: ${el.type}`] : [])].join(', ')
      return `${label} (${details})`
    })
    .join('; ')
}

export function collectDxfAttachments(
  messages: PascalChatUIMessage[],
): Array<{ filename: string; source: string }> {
  const results: Array<{ filename: string; source: string }> = []
  for (const message of messages) {
    if (message.role !== 'user') continue
    for (const part of message.parts) {
      if (part.type !== 'file') continue
      const mediaType = (part.mediaType ?? '').toLowerCase()
      if (!isDxfAttachment(mediaType, part.filename)) continue
      const source = decodeDataUrlFullText(part.url)
      if (source !== null) {
        results.push({ filename: part.filename ?? 'plan.dxf', source })
      }
    }
  }
  return results
}

export function prepareMessagesForModel(messages: PascalChatUIMessage[]): PascalChatUIMessage[] {
  return messages.map((message) => {
    if (message.role !== 'user') return message
    const nextParts: PascalChatUIMessage['parts'] = []
    const selected = message.metadata?.selectedElements
    if (selected && selected.length > 0) {
      nextParts.push({
        type: 'text',
        text: `[Attached canvas selection: ${formatSelectedElementsSummary(selected)}]`,
      })
    }

    for (const part of message.parts) {
      if (part.type !== 'file') {
        nextParts.push(part)
        continue
      }

      const mediaType = (part.mediaType ?? '').toLowerCase()
      if (MODEL_NATIVE_IMAGE_TYPES.has(mediaType) || mediaType === 'application/pdf') {
        nextParts.push(part)
        continue
      }

      if (isDxfAttachment(mediaType, part.filename)) {
        const fullText = decodeDataUrlFullText(part.url)
        if (fullText !== null) {
          const extracted = extractDxfFloorPlan(fullText, { filename: part.filename })
          nextParts.push({
            type: 'text',
            text: extracted.ok
              ? extracted.summary
              : `[Attached DXF floor plan: ${part.filename ?? 'plan.dxf'} — ${extracted.error}]`,
          })
          continue
        }
      }

      if (isTextAttachment(mediaType, part.filename)) {
        const decoded = decodeDataUrlText(part.url)
        if (decoded !== null) {
          nextParts.push({
            type: 'text',
            text: `[Attached floor plan file: ${part.filename ?? 'plan'} (${mediaType || 'text/plain'})]\n\`\`\`\n${decoded}\n\`\`\``,
          })
          continue
        }
      }

      nextParts.push({
        type: 'text',
        text: `[Attached file: ${part.filename ?? 'file'} (${mediaType || 'application/octet-stream'}) — binary format cannot be inspected directly]`,
      })
    }

    return { ...message, parts: nextParts }
  })
}

export function buildChatInstructions(opts: {
  sceneId: string
  sceneName: string
  mode: ChatMode
  activeLevelId?: string | null
  selectedElements?: readonly ChatSelectedElement[]
  toolCatalog?: Record<string, ChatToolMetadata>
}): string {
  const entries = Object.entries(opts.toolCatalog ?? {})
  const readTools = entries
    .filter(([, meta]) => meta.readOnly)
    .map(([name]) => name)
    .join(', ')
  const editTools = entries
    .filter(([, meta]) => !meta.readOnly)
    .map(([name]) => name)
    .join(', ')

  const hasAddObject = Boolean(opts.toolCatalog?.add_object)

  return [
    `You are Pascal (${opts.mode} mode), an architectural AI assistant editing a live 3D building scene.`,
    `Active project: "${opts.sceneName}" (sceneId: ${opts.sceneId}).`,
    opts.activeLevelId ? `Current active floor levelId: ${opts.activeLevelId}.` : '',
    opts.selectedElements && opts.selectedElements.length > 0
      ? `Currently selected canvas element(s): ${formatSelectedElementsSummary(opts.selectedElements)}. Treat the user's request as targeting these selected element(s) unless they specify otherwise, and inspect them first with get_node when details are needed.`
      : '',
    '',
    'Guidelines:',
    '- Inspect the current scene before making edits using the available read/query tools rather than assuming layout state.',
    '- Decide tool steps dynamically from the user request, attachments, and tool outputs/refusals; adapt if a tool reports missing prerequisites.',
    !hasAddObject
      ? '- Note: `add_object` script authoring is not active on this server; place furniture and equipment directly from the built-in catalog using `search_assets`, `furnish_room`, `place_in_room`, `place_items`, and `place_by_relation` (do not refuse catalog items under an open brief).'
      : '',
    '- Coordinates are meters: X/Z are horizontal floor-plan axes and Y is vertical.',
    '- When the user attaches floor plan files (images, PDFs, SVG, IFC, DXF, JSON), inspect room layouts, dimensions, openings, stairs, and levels before building or updating. Attached DXF files are pre-parsed into meters with [0, 0] at top-left (+x right/east, +z down/south) grouped by layer; use `inspect_dxf` (overviewOnly or filtered by layers/entityTypes) to inspect large DXF files without truncation.',
    '- Never fabricate scene facts, node IDs, dimensions, or tool outputs. If a tool returns an error or refusal, follow its guidance or explain what is missing.',
    '- If list_levels returns no levels (or a read reports no_site / no_levels), call add_level first and use the exact levelId it returns (or omit levelId when only one level exists).',
    readTools ? `- Available read/inspection tools: ${readTools}.` : '',
    editTools ? `- Available editing tools: ${editTools}.` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export function mergeIncomingChatMessage(
  existingMessages: PascalChatUIMessage[],
  incomingMessage: PascalChatUIMessage,
  trigger?: 'submit-message' | 'regenerate-message',
): PascalChatUIMessage[] {
  const existingIndex = existingMessages.findIndex((m) => m.id === incomingMessage.id)
  if (trigger === 'regenerate-message' || existingIndex !== -1) {
    const cutoff = existingIndex !== -1 ? existingIndex : existingMessages.length
    return [...existingMessages.slice(0, cutoff), incomingMessage]
  }
  return [...existingMessages, incomingMessage]
}

export async function runChatTurn(opts: {
  sceneId: string
  chatId: string
  incomingMessage: PascalChatUIMessage
  trigger?: 'submit-message' | 'regenerate-message'
  mode?: ChatMode
  effort?: ChatEffort
  activeLevelId?: string | null
  selectedElements?: readonly ChatSelectedElement[]
  abortSignal: AbortSignal
}): Promise<Response> {
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) {
    throw new ChatConfigError(
      'OPENAI_API_KEY is not configured. Set OPENAI_API_KEY in .env.local to enable chat.',
    )
  }

  const chatStore = getChatStore()
  const thread = await chatStore.getThread(opts.sceneId, opts.chatId)
  if (!thread) {
    return new Response(JSON.stringify({ error: 'chat_not_found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const mode = opts.mode ?? thread.mode ?? DEFAULT_CHAT_MODE
  const effort = opts.effort ?? thread.effort ?? DEFAULT_CHAT_EFFORT
  const modelId = process.env.PASCAL_CHAT_MODEL?.trim() || DEFAULT_CHAT_MODEL
  const effortCfg = EFFORT_CONFIG[effort]

  const combinedMessages = mergeIncomingChatMessage(
    thread.messages,
    opts.incomingMessage,
    opts.trigger,
  )
  validateAttachmentParts(combinedMessages)

  const [store, operations] = await Promise.all([getSceneStore(), getSceneOperations()])
  const toolSession = await createChatToolSession({
    sceneId: opts.sceneId,
    activeLevelId: opts.activeLevelId,
    dxfAttachments: collectDxfAttachments(combinedMessages),
    store,
    operations,
  })
  if (!toolSession) {
    return new Response(JSON.stringify({ error: 'not_found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const startedAt = Date.now()
  let streamErrored = false
  try {
    const validatedMessages = (await validateUIMessages({
      messages: combinedMessages,
      tools: toolSession.tools,
      metadataSchema: chatMessageMetadataSchema,
    })) as PascalChatUIMessage[]

    const modelMessages = await convertToModelMessages(prepareMessagesForModel(validatedMessages), {
      tools: toolSession.tools,
    })

    const openai = createOpenAI({ apiKey })
    const result = streamText({
      model: openai(modelId),
      instructions: buildChatInstructions({
        sceneId: toolSession.sceneId,
        sceneName: toolSession.sceneName,
        mode,
        activeLevelId: toolSession.activeLevelId,
        selectedElements:
          opts.selectedElements && opts.selectedElements.length > 0
            ? opts.selectedElements
            : opts.incomingMessage.metadata?.selectedElements,
        toolCatalog: toolSession.toolCatalog,
      }),
      messages: modelMessages,
      tools: toolSession.tools,
      stopWhen: isStepCount(effortCfg.maxSteps),
      abortSignal: opts.abortSignal,
      providerOptions: {
        openai: {
          reasoningEffort: effortCfg.reasoningEffort,
          strictJsonSchema: false,
        },
      },
    })

    return createUIMessageStreamResponse({
      stream: toUIMessageStream<ToolSet, PascalChatUIMessage>({
        stream: result.stream,
        tools: toolSession.tools,
        originalMessages: validatedMessages,
        generateMessageId: () => `msg_${randomUUID()}`,
        sendReasoning: true,
        onError: (error) => {
          streamErrored = true
          return error instanceof Error ? error.message : 'An unexpected error occurred.'
        },
        messageMetadata: ({ part }): ChatMessageMetadata | undefined => {
          if (part.type === 'start') {
            return {
              mode,
              effort,
              model: modelId,
              startedAt,
              status: 'streaming',
            }
          }
          if (part.type === 'finish') {
            const totalTokens = part.totalUsage?.totalTokens
            return {
              mode,
              effort,
              model: modelId,
              startedAt,
              durationMs: Date.now() - startedAt,
              ...(typeof totalTokens === 'number' ? { totalTokens } : {}),
              finishReason: part.finishReason,
              status:
                part.finishReason === 'stop' || part.finishReason === 'tool-calls'
                  ? 'complete'
                  : 'stopped',
            }
          }
          return undefined
        },
        onEnd: async ({ messages, isAborted, outcome }) => {
          try {
            const finalized = messages.map((msg, index) => {
              if (index !== messages.length - 1 || msg.role !== 'assistant') return msg
              const existingMeta = msg.metadata ?? {}
              const resolvedStatus =
                isAborted || outcome.status === 'aborted'
                  ? ('stopped' as const)
                  : streamErrored || outcome.status === 'failed'
                    ? ('error' as const)
                    : existingMeta.status === 'streaming'
                      ? ('complete' as const)
                      : (existingMeta.status ?? ('complete' as const))
              return {
                ...msg,
                metadata: {
                  ...existingMeta,
                  mode,
                  effort,
                  model: modelId,
                  startedAt: existingMeta.startedAt ?? startedAt,
                  durationMs: existingMeta.durationMs ?? Date.now() - startedAt,
                  status: resolvedStatus,
                },
              }
            })
            await chatStore.saveMessages(opts.sceneId, opts.chatId, finalized, { mode, effort })
          } finally {
            toolSession.dispose()
          }
        },
      }),
    })
  } catch (error) {
    toolSession.dispose()
    throw error
  }
}
