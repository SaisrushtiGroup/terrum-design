import type { UIMessage } from 'ai'
import { z } from 'zod'

export const CHAT_MODES = ['Architect'] as const
export type ChatMode = (typeof CHAT_MODES)[number]

export const CHAT_EFFORTS = ['Low', 'Medium', 'High'] as const
export type ChatEffort = (typeof CHAT_EFFORTS)[number]

export const DEFAULT_CHAT_MODE: ChatMode = 'Architect'
export const DEFAULT_CHAT_EFFORT: ChatEffort = 'Medium'
export const DEFAULT_CHAT_MODEL = 'gpt-6-luna'
export const DEFAULT_THREAD_TITLE = 'New chat'

export const EFFORT_CONFIG: Record<
  ChatEffort,
  { reasoningEffort: 'low' | 'medium' | 'high'; maxSteps: number }
> = {
  Low: { reasoningEffort: 'low', maxSteps: 10 },
  Medium: { reasoningEffort: 'medium', maxSteps: 20 },
  High: { reasoningEffort: 'high', maxSteps: 35 },
}

export const chatSelectedElementSchema = z.object({
  id: z.string().min(1),
  type: z.string().optional(),
  name: z.string().optional(),
})

export type ChatSelectedElement = z.infer<typeof chatSelectedElementSchema>

export const chatMessageMetadataSchema = z
  .object({
    mode: z.enum(CHAT_MODES).optional(),
    effort: z.enum(CHAT_EFFORTS).optional(),
    model: z.string().optional(),
    startedAt: z.number().optional(),
    durationMs: z.number().optional(),
    totalTokens: z.number().optional(),
    finishReason: z.string().optional(),
    status: z.enum(['streaming', 'complete', 'stopped', 'error']).optional(),
    selectedElements: z.array(chatSelectedElementSchema).optional(),
  })
  .optional()

export type ChatMessageMetadata = NonNullable<z.infer<typeof chatMessageMetadataSchema>>

export type PascalChatUIMessage = UIMessage<ChatMessageMetadata>

export interface ChatThreadMeta {
  id: string
  sceneId: string
  title: string
  mode: ChatMode
  effort: ChatEffort
  createdAt: string
  updatedAt: string
}

export interface ChatThreadWithMessages extends ChatThreadMeta {
  messages: PascalChatUIMessage[]
}

export const MODE_EFFORT_PRESETS: ReadonlyArray<{
  id: string
  mode: ChatMode
  effort: ChatEffort
}> = [
  { id: 'architect-low', mode: 'Architect', effort: 'Low' },
  { id: 'architect-medium', mode: 'Architect', effort: 'Medium' },
  { id: 'architect-high', mode: 'Architect', effort: 'High' },
]

export function presetIdFor(mode: ChatMode, effort: ChatEffort): string {
  return `${mode.toLowerCase()}-${effort.toLowerCase()}`
}

export function parsePresetId(presetId: string): { mode: ChatMode; effort: ChatEffort } {
  const found = MODE_EFFORT_PRESETS.find((preset) => preset.id === presetId)
  return found
    ? { mode: found.mode, effort: found.effort }
    : { mode: DEFAULT_CHAT_MODE, effort: DEFAULT_CHAT_EFFORT }
}

export interface ChatToolMetadata {
  title: string
  readOnly: boolean
}

export function deriveThreadTitleFromMessage(message: UIMessage): string {
  const text = message.parts
    .filter((part): part is Extract<typeof part, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length > 0) {
    return text.length > 80 ? `${text.slice(0, 77).trimEnd()}...` : text
  }
  const firstFile = message.parts.find(
    (part): part is Extract<typeof part, { type: 'file' }> => part.type === 'file',
  )
  if (firstFile?.filename) {
    return firstFile.filename.slice(0, 80)
  }
  return DEFAULT_THREAD_TITLE
}
