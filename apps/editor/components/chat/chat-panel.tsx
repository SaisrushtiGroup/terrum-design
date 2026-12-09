'use client'

import { Chat, useChat } from '@ai-sdk/react'
import { usePascalI18n, useScene } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { nodeDisplayLabel, zoneLabel } from '@pascal-app/viewer/ui'
import { DefaultChatTransport, isToolUIPart } from 'ai'
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  MessageSquare,
  Paperclip,
  Pencil,
  Puzzle,
  Undo2,
  X,
} from 'lucide-react'
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Attachment,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
} from '@/components/ai-elements/attachments'
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
} from '@/components/ai-elements/message'
import {
  PromptInput,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputHeader,
  type PromptInputMessage,
  PromptInputSelect,
  PromptInputSelectContent,
  PromptInputSelectItem,
  PromptInputSelectTrigger,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputAttachments,
} from '@/components/ai-elements/prompt-input'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  type ChatEffort,
  type ChatMode,
  type ChatSelectedElement,
  type ChatThreadMeta,
  type ChatToolMetadata,
  DEFAULT_CHAT_EFFORT,
  DEFAULT_CHAT_MODE,
  DEFAULT_THREAD_TITLE,
  MODE_EFFORT_PRESETS,
  type PascalChatUIMessage,
  parsePresetId,
  presetIdFor,
} from '@/lib/chat-types'
import { cn } from '@/lib/utils'
import { ChatActivityGroup, type ChatToolPart } from './chat-activity'
import { useChatWorkspace } from './chat-context'

const FLOOR_PLAN_FILE_ACCEPT = 'image/*,application/pdf,.ifc,.dxf,.svg,.json,.txt,.md,.csv'

function PascalAgentMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={cn('size-3.5 shrink-0 text-foreground', className)}
      fill="currentColor"
      viewBox="0 0 16 16"
    >
      <rect height="3.2" rx="0.6" width="2.8" x="2.2" y="10.4" />
      <rect height="6.8" rx="0.6" width="2.8" x="6.6" y="6.8" />
      <rect height="11.2" rx="0.6" width="2.8" x="11" y="2.4" />
    </svg>
  )
}

function ContextUsageRing({ progress = 0.2 }: { progress?: number }) {
  const i18n = usePascalI18n()
  const radius = 6.5
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0.05, Math.min(1, progress))
  const dashOffset = circumference * (1 - clamped)
  const percent = Math.round(clamped * 100)

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-label={i18n._({ id: 'app.chat.contextUsage', message: 'Context usage' })}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground"
          role="img"
        >
          <svg aria-hidden className="-rotate-90 size-4" viewBox="0 0 18 18">
            <circle
              cx="9"
              cy="9"
              fill="none"
              r={radius}
              stroke="rgba(255, 255, 255, 0.14)"
              strokeWidth="2"
            />
            <circle
              cx="9"
              cy="9"
              fill="none"
              r={radius}
              stroke="#d97706"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              strokeWidth="2"
            />
          </svg>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">
        {i18n._({
          id: 'app.chat.contextUsagePercent',
          message: 'Context usage: {percent}%',
          values: { percent },
        })}
      </TooltipContent>
    </Tooltip>
  )
}

function formatNodeTypeLabel(type: string): string {
  const readable = type.replace(/[_-]+/g, ' ').trim()
  if (!readable) return type
  return readable.charAt(0).toUpperCase() + readable.slice(1)
}

function useCanvasSelectionElements(): ChatSelectedElement[] {
  const i18n = usePascalI18n()
  const selectedIds = useViewer((s) => s.selection.selectedIds)
  const zoneId = useViewer((s) => s.selection.zoneId)
  const editorRoomZoneId = useEditor((s) => s.room?.zoneId ?? null)
  const nodes = useScene((s) => s.nodes)

  return useMemo(() => {
    const ids = [
      ...(editorRoomZoneId ? [editorRoomZoneId] : []),
      ...(zoneId ? [zoneId] : []),
      ...selectedIds,
    ]
    const seen = new Set<string>()
    const result: ChatSelectedElement[] = []
    for (const id of ids) {
      if (!id || seen.has(id)) continue
      seen.add(id)
      const node = nodes[id as keyof typeof nodes]
      if (!node) continue
      const label =
        node.type === 'zone'
          ? zoneLabel(node, i18n)
          : nodeDisplayLabel(node) || formatNodeTypeLabel(node.type)
      result.push({
        id: node.id,
        type: node.type,
        name: label,
      })
    }
    return result
  }, [editorRoomZoneId, i18n, nodes, selectedIds, zoneId])
}

function SelectedElementPills({
  elements,
  onDismiss,
}: {
  elements: readonly ChatSelectedElement[]
  onDismiss?: (id: string) => void
}) {
  const i18n = usePascalI18n()
  if (elements.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {elements.map((element) => {
        const label = element.name?.trim() || formatNodeTypeLabel(element.type ?? element.id)
        return (
          <span
            className="group/pill inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#222226] px-2.5 py-1 font-medium text-foreground text-xs"
            key={element.id}
            title={element.type ? `${label} (${element.type})` : label}
          >
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-sky-500" />
            <span className="truncate">{label}</span>
            {onDismiss && (
              <button
                aria-label={i18n._({
                  id: 'app.chat.removeSelectedElement',
                  message: 'Detach {name}',
                  values: { name: label },
                })}
                className="ml-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-70 transition-opacity hover:bg-white/[0.1] hover:text-foreground hover:opacity-100"
                onClick={() => onDismiss(element.id)}
                type="button"
              >
                <X className="size-2.5" />
              </button>
            )}
          </span>
        )
      })}
    </div>
  )
}

function PromptAttachmentsBar({
  selectedElements,
  onDismissElement,
}: {
  selectedElements: readonly ChatSelectedElement[]
  onDismissElement?: (id: string) => void
}) {
  const attachments = usePromptInputAttachments()
  if (attachments.files.length === 0 && selectedElements.length === 0) return null

  return (
    <PromptInputHeader className="flex-col items-start gap-2 px-3 pt-2.5 pb-0">
      <SelectedElementPills elements={selectedElements} onDismiss={onDismissElement} />
      {attachments.files.length > 0 && (
        <Attachments variant="inline">
          {attachments.files.map((file) => (
            <Attachment
              className="border-white/[0.1] bg-white/[0.04] text-xs"
              data={file}
              key={file.id}
              onRemove={() => attachments.remove(file.id)}
            >
              <AttachmentPreview />
              <AttachmentInfo />
              <AttachmentRemove />
            </Attachment>
          ))}
        </Attachments>
      )}
    </PromptInputHeader>
  )
}

function AttachFileButton({ disabled }: { disabled?: boolean }) {
  const i18n = usePascalI18n()
  const attachments = usePromptInputAttachments()
  return (
    <PromptInputButton
      aria-label={i18n._({ id: 'app.chat.attachFloorPlan', message: 'Attach floor plan files' })}
      className="size-7 rounded-lg text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
      disabled={disabled}
      onClick={() => attachments.openFileDialog()}
      tooltip={i18n._({
        id: 'app.chat.attachFloorPlanTooltip',
        message: 'Attach floor plan (image, PDF, IFC, DXF, SVG)',
      })}
    >
      <Paperclip className="size-4" />
    </PromptInputButton>
  )
}

function ComposerSubmitButton({
  draft,
  status,
  onStop,
  disabled,
}: {
  draft: string
  status?: 'ready' | 'submitted' | 'streaming' | 'error'
  onStop?: () => void
  disabled?: boolean
}) {
  const i18n = usePascalI18n()
  const attachments = usePromptInputAttachments()
  const isGenerating = status === 'submitted' || status === 'streaming'
  const hasContent = draft.trim().length > 0 || attachments.files.length > 0

  return (
    <PromptInputSubmit
      aria-label={
        isGenerating
          ? i18n._({ id: 'app.chat.stopResponse', message: 'Stop response' })
          : i18n._({ id: 'app.chat.sendMessage', message: 'Send message' })
      }
      className="size-8 rounded-full bg-white/[0.14] text-foreground hover:bg-white/[0.22] disabled:bg-white/[0.08] disabled:text-muted-foreground"
      disabled={disabled || (!isGenerating && !hasContent)}
      onStop={onStop}
      status={status}
    >
      {!isGenerating && <ArrowUp className="size-4" />}
    </PromptInputSubmit>
  )
}

type AssistantSegment =
  | { id: string; kind: 'tools'; parts: ChatToolPart[] }
  | { id: string; kind: 'text'; text: string }

function buildAssistantSegments(parts: PascalChatUIMessage['parts']): AssistantSegment[] {
  const segments: AssistantSegment[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) continue
    if (isToolUIPart(part)) {
      const last = segments.at(-1)
      if (last?.kind === 'tools') {
        last.parts.push(part as ChatToolPart)
      } else {
        segments.push({ id: `tools-${i}`, kind: 'tools', parts: [part as ChatToolPart] })
      }
    } else if (part.type === 'text' && part.text.trim().length > 0) {
      const last = segments.at(-1)
      if (last?.kind === 'text') {
        last.text = `${last.text}\n\n${part.text}`
      } else {
        segments.push({ id: `text-${i}`, kind: 'text', text: part.text })
      }
    }
  }
  return segments
}

function ChatHeader({
  title,
  onRename,
}: {
  title: string
  onRename?: (nextTitle: string) => Promise<unknown>
}) {
  const i18n = usePascalI18n()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelledRef = useRef(false)

  useEffect(() => {
    setDraft(title)
    setEditing(false)
  }, [title])

  useEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const commit = () => {
    setEditing(false)
    if (cancelledRef.current || !onRename) return
    const trimmed = draft.trim()
    if (trimmed && trimmed !== title) void onRename(trimmed)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') {
      event.preventDefault()
      inputRef.current?.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      cancelledRef.current = true
      inputRef.current?.blur()
    }
  }

  return (
    <header className="flex h-11 shrink-0 items-center border-border border-b px-3">
      {editing && onRename ? (
        <input
          aria-label={i18n._({ id: 'app.chat.threadTitle', message: 'Chat title' })}
          className="h-7 w-full rounded-md bg-accent/50 px-2 font-semibold text-[13px] text-foreground outline-none ring-1 ring-primary/50 focus:ring-primary"
          maxLength={200}
          onBlur={commit}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          ref={inputRef}
          value={draft}
        />
      ) : onRename ? (
        <button
          className="group/title flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 text-left transition-colors hover:bg-white/[0.04]"
          onClick={() => {
            cancelledRef.current = false
            setDraft(title)
            setEditing(true)
          }}
          title={i18n._({ id: 'app.chat.renameThread', message: 'Rename chat' })}
          type="button"
        >
          <span className="truncate font-semibold text-[13px] text-foreground">{title}</span>
          <Pencil className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/title:opacity-100" />
        </button>
      ) : (
        <p className="min-w-0 flex-1 truncate px-1 font-semibold text-[13px] text-foreground">
          {title}
        </p>
      )}
    </header>
  )
}

function ChatEmptyState() {
  const i18n = usePascalI18n()
  return (
    <ConversationEmptyState
      description={i18n._({
        id: 'app.chat.emptyDescription',
        message: 'Describe a change or attach a floor plan image, PDF, IFC, DXF, or SVG.',
      })}
      icon={<MessageSquare className="size-8 text-muted-foreground/60" />}
      title={i18n._({ id: 'app.chat.emptyTitle', message: 'Start designing with Pascal' })}
    />
  )
}

function ChatComposer({
  draft,
  onDraftChange,
  mode,
  effort,
  onPresetChange,
  onSubmit,
  onStop,
  status,
  progress,
  disabled,
}: {
  draft: string
  onDraftChange: (value: string) => void
  mode: ChatMode
  effort: ChatEffort
  onPresetChange: (presetId: string) => void
  onSubmit: (
    message: PromptInputMessage,
    selectedElements: ChatSelectedElement[],
  ) => void | Promise<void>
  onStop?: () => void
  status?: 'ready' | 'submitted' | 'streaming' | 'error'
  progress: number
  disabled?: boolean
}) {
  const i18n = usePascalI18n()
  const isGenerating = status === 'submitted' || status === 'streaming'
  const presetId = presetIdFor(mode, effort)
  const canvasSelection = useCanvasSelectionElements()
  const [dismissedIds, setDismissedIds] = useState<string[]>([])
  const selectionSignature = canvasSelection.map((el) => el.id).join(',')

  useEffect(() => {
    void selectionSignature
    setDismissedIds([])
  }, [selectionSignature])

  const activeSelectedElements = useMemo(
    () => canvasSelection.filter((el) => !dismissedIds.includes(el.id)),
    [canvasSelection, dismissedIds],
  )

  return (
    <div className="shrink-0 px-3 pt-1 pb-3">
      <PromptInput
        accept={FLOOR_PLAN_FILE_ACCEPT}
        className="[&_[data-slot=input-group]]:rounded-2xl [&_[data-slot=input-group]]:border-white/[0.1] [&_[data-slot=input-group]]:bg-[#161618] [&_[data-slot=input-group]]:shadow-lg [&_[data-slot=input-group]]:has-[[data-slot=input-group-control]:focus-visible]:border-white/[0.18] [&_[data-slot=input-group]]:has-[[data-slot=input-group-control]:focus-visible]:ring-0"
        globalDrop
        multiple
        onSubmit={(msg) => onSubmit(msg, activeSelectedElements)}
      >
        <PromptAttachmentsBar
          onDismissElement={(id) =>
            setDismissedIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
          }
          selectedElements={activeSelectedElements}
        />
        <PromptInputBody>
          <PromptInputTextarea
            className="max-h-36 min-h-[52px] resize-none px-3.5 pt-3 pb-1 text-[13.5px] placeholder:text-muted-foreground/75"
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder={i18n._({
              id: 'app.chat.composerPlaceholder',
              message: 'Describe a change, or attach a floor plan',
            })}
            value={draft}
          />
        </PromptInputBody>
        <PromptInputFooter className="px-2.5 pt-1 pb-2.5">
          <PromptInputTools className="gap-0.5">
            <PromptInputButton
              aria-label={i18n._({
                id: 'app.chat.sceneToolsLabel',
                message: 'Scene tools enabled',
              })}
              className="size-7 rounded-lg text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
              tooltip={i18n._({
                id: 'app.chat.sceneToolsTooltip',
                message: 'Pascal scene tools active',
              })}
            >
              <Puzzle className="size-4" />
            </PromptInputButton>
            <AttachFileButton disabled={disabled || isGenerating} />
          </PromptInputTools>

          <div className="flex items-center gap-1.5">
            <ContextUsageRing progress={progress} />
            <PromptInputSelect onValueChange={onPresetChange} value={presetId}>
              <PromptInputSelectTrigger
                aria-label={i18n._({ id: 'app.chat.modeAndEffort', message: 'Mode and effort' })}
                className="h-7 gap-1.5 rounded-lg px-2 text-xs hover:bg-white/[0.06] data-[state=open]:bg-white/[0.06]"
                size="sm"
              >
                <PascalAgentMark className="size-3" />
                <span className="font-semibold text-foreground">{mode}</span>
                <span className="text-muted-foreground">{effort}</span>
              </PromptInputSelectTrigger>
              <PromptInputSelectContent align="end">
                {MODE_EFFORT_PRESETS.map((preset) => (
                  <PromptInputSelectItem key={preset.id} value={preset.id}>
                    <span className="font-medium">{preset.mode}</span>
                    <span className="ml-1 text-muted-foreground">{preset.effort}</span>
                  </PromptInputSelectItem>
                ))}
              </PromptInputSelectContent>
            </PromptInputSelect>
            <ComposerSubmitButton
              disabled={disabled}
              draft={draft}
              onStop={onStop}
              status={status}
            />
          </div>
        </PromptInputFooter>
      </PromptInput>
    </div>
  )
}

function AssistantMessageBlock({
  message,
  toolCatalog,
  isLastAssistant,
  isStreaming,
  onRegenerate,
}: {
  message: PascalChatUIMessage
  toolCatalog?: Record<string, ChatToolMetadata>
  isLastAssistant: boolean
  isStreaming: boolean
  onRegenerate: () => void
}) {
  const i18n = usePascalI18n()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const meta = message.metadata
  const mode = meta?.mode ?? DEFAULT_CHAT_MODE
  const effort = meta?.effort

  const reasoningParts = message.parts.filter(
    (part): part is Extract<typeof part, { type: 'reasoning' }> => part.type === 'reasoning',
  )
  const textParts = message.parts.filter(
    (part): part is Extract<typeof part, { type: 'text' }> => part.type === 'text',
  )
  const segments = useMemo(() => buildAssistantSegments(message.parts), [message.parts])

  const fullText = textParts.map((part) => part.text).join('\n\n')

  const durationSeconds =
    typeof meta?.durationMs === 'number' && Number.isFinite(meta.durationMs) && meta.durationMs > 0
      ? Math.max(1, Math.round(meta.durationMs / 1000))
      : null
  const isStopped = meta?.status === 'stopped'

  const handleCopy = useCallback(() => {
    if (!fullText) return
    void navigator.clipboard.writeText(fullText).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }, [fullText])

  return (
    <div className="flex flex-col gap-3">
      <Collapsible onOpenChange={setDetailsOpen} open={detailsOpen}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.06]">
              <PascalAgentMark className="size-3" />
            </span>
            <span className="truncate font-semibold text-[13px] text-foreground">
              {mode}
              {effort ? ` · ${effort}` : ''}
            </span>
            <CollapsibleTrigger asChild>
              <button
                className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-muted-foreground text-xs transition-colors hover:text-foreground"
                type="button"
              >
                <span>{i18n._({ id: 'app.chat.runDetails', message: 'Run details' })}</span>
                <ChevronDown
                  className={cn(
                    'size-3 transition-transform duration-150',
                    detailsOpen && 'rotate-180',
                  )}
                />
              </button>
            </CollapsibleTrigger>
          </div>
          {typeof meta?.totalTokens === 'number' && (
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
              {i18n._({
                id: 'app.chat.tokensCount',
                message: '{count} tok',
                values: { count: meta.totalTokens.toLocaleString() },
              })}
            </span>
          )}
        </div>
        <CollapsibleContent className="mt-2 space-y-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-muted-foreground text-xs">
          <div className="flex items-center justify-between gap-2">
            <span>{i18n._({ id: 'app.chat.detailMode', message: 'Mode' })}</span>
            <span className="text-foreground">{mode}</span>
          </div>
          {effort && (
            <div className="flex items-center justify-between gap-2">
              <span>{i18n._({ id: 'app.chat.detailEffort', message: 'Effort' })}</span>
              <span className="text-foreground">{effort}</span>
            </div>
          )}
          {meta?.model && (
            <div className="flex items-center justify-between gap-2">
              <span>{i18n._({ id: 'app.chat.detailModel', message: 'Model' })}</span>
              <span className="font-mono text-[11px] text-foreground">{meta.model}</span>
            </div>
          )}
          {reasoningParts.length > 0 && (
            <div className="border-white/[0.06] border-t pt-2">
              <p className="mb-1 font-medium text-foreground">
                {i18n._({ id: 'app.chat.detailReasoning', message: 'Reasoning' })}
              </p>
              <p className="whitespace-pre-wrap text-[11px] leading-relaxed">
                {reasoningParts.map((part) => part.text).join('\n')}
              </p>
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>

      {segments.map((segment, idx) =>
        segment.kind === 'tools' ? (
          <ChatActivityGroup
            defaultOpen={isLastAssistant || isStreaming}
            key={segment.id}
            parts={segment.parts}
            toolCatalog={toolCatalog}
          />
        ) : (
          <Message className="max-w-full" from="assistant" key={segment.id}>
            <MessageContent className="w-full text-[13.5px] text-foreground leading-relaxed">
              <MessageResponse
                isAnimating={isStreaming && isLastAssistant && idx === segments.length - 1}
              >
                {segment.text}
              </MessageResponse>
            </MessageContent>
          </Message>
        ),
      )}

      {durationSeconds !== null && !isStopped && (
        <p className="text-muted-foreground text-xs">
          {durationSeconds < 60
            ? i18n._({
                id: 'app.chat.workedSeconds',
                message: 'Worked for {seconds}s',
                values: { seconds: durationSeconds },
              })
            : i18n._({
                id: 'app.chat.workedMinutes',
                message: 'Worked for {minutes}m {seconds}s',
                values: {
                  minutes: Math.floor(durationSeconds / 60),
                  seconds: String(durationSeconds % 60).padStart(2, '0'),
                },
              })}
        </p>
      )}
      {isStopped && (
        <p className="text-[13px] text-muted-foreground">
          {i18n._({ id: 'app.chat.stopped', message: 'Stopped' })}
        </p>
      )}

      {!isStreaming && (fullText || isLastAssistant) && (
        <MessageActions className="-ml-1.5 gap-0.5">
          {fullText && (
            <MessageAction
              className="size-7 rounded-md text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
              label={
                copied
                  ? i18n._({ id: 'app.chat.copied', message: 'Copied' })
                  : i18n._({ id: 'app.chat.copyResponse', message: 'Copy response' })
              }
              onClick={handleCopy}
              tooltip={
                copied
                  ? i18n._({ id: 'app.chat.copied', message: 'Copied' })
                  : i18n._({ id: 'app.chat.copyResponse', message: 'Copy response' })
              }
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </MessageAction>
          )}
          {isLastAssistant && (
            <MessageAction
              className="size-7 rounded-md text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
              label={i18n._({ id: 'app.chat.retry', message: 'Retry' })}
              onClick={onRegenerate}
              tooltip={i18n._({ id: 'app.chat.retry', message: 'Retry' })}
            >
              <Undo2 className="size-3.5" />
            </MessageAction>
          )}
        </MessageActions>
      )}
    </div>
  )
}

function UserMessageBlock({ message }: { message: PascalChatUIMessage }) {
  const fileParts = message.parts.filter(
    (part): part is Extract<typeof part, { type: 'file' }> => part.type === 'file',
  )
  const selectedElements = message.metadata?.selectedElements ?? []
  const text = message.parts
    .filter((part): part is Extract<typeof part, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n')

  return (
    <Message from="user">
      <MessageContent className="text-[13.5px] text-foreground leading-relaxed group-[.is-user]:rounded-2xl group-[.is-user]:bg-[#27272a] group-[.is-user]:px-4 group-[.is-user]:py-3">
        {selectedElements.length > 0 && (
          <div className="mb-1.5">
            <SelectedElementPills elements={selectedElements} />
          </div>
        )}
        {fileParts.length > 0 && (
          <Attachments className="mb-1.5" variant="inline">
            {fileParts.map((file, index) => (
              <Attachment
                className="border-white/[0.12] bg-white/[0.06] text-xs"
                data={{ ...file, id: `${message.id}-file-${index}` }}
                key={`${message.id}-file-${index}`}
              >
                <AttachmentPreview />
                <AttachmentInfo />
              </Attachment>
            ))}
          </Attachments>
        )}
        {text && <p className="whitespace-pre-wrap">{text}</p>}
      </MessageContent>
    </Message>
  )
}

function formatChatErrorMessage(error: Error): string {
  const raw = error.message?.trim() ?? ''
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { message?: unknown; error?: unknown }
      if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message
      if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error
    } catch {
      // fall through to raw message
    }
  }
  return raw
}

function ActiveChatThreadView({
  thread,
  chat,
  toolCatalog,
  initialMessages,
  preset,
  onPresetChange,
  onRenameThread,
}: {
  thread: ChatThreadMeta
  chat: Chat<PascalChatUIMessage>
  toolCatalog?: Record<string, ChatToolMetadata>
  initialMessages: PascalChatUIMessage[]
  preset: { mode: ChatMode; effort: ChatEffort }
  onPresetChange: (mode: ChatMode, effort: ChatEffort) => void
  onRenameThread: (threadId: string, title: string) => Promise<unknown>
}) {
  const i18n = usePascalI18n()
  const [draft, setDraft] = useState('')
  const [mode, setMode] = useState<ChatMode>(preset.mode)
  const [effort, setEffort] = useState<ChatEffort>(preset.effort)

  useEffect(() => {
    setMode(preset.mode)
    setEffort(preset.effort)
  }, [preset.mode, preset.effort])

  const { messages, setMessages, sendMessage, status, stop, regenerate, error } =
    useChat<PascalChatUIMessage>({
      chat,
    })

  useEffect(() => {
    if (messages.length === 0 && initialMessages.length > 0 && status === 'ready') {
      setMessages(initialMessages)
    }
  }, [initialMessages, messages.length, setMessages, status])

  const attachmentFallbackText = i18n._({
    id: 'app.chat.inspectAttachedFloorPlan',
    message: 'Inspect the attached floor plan.',
  })

  const isGenerating = status === 'submitted' || status === 'streaming'

  const handleSubmit = useCallback(
    (message: PromptInputMessage, selectedElements: ChatSelectedElement[]) => {
      const hasText = message.text.trim().length > 0
      const hasFiles = message.files.length > 0
      if (!hasText && !hasFiles) return
      void sendMessage({
        text: hasText ? message.text.trim() : attachmentFallbackText,
        ...(hasFiles ? { files: message.files } : {}),
        ...(selectedElements.length > 0 ? { metadata: { selectedElements } } : {}),
      })
      setDraft('')
    },
    [sendMessage, attachmentFallbackText],
  )

  const lastAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'assistant') return i
    }
    return -1
  }, [messages])

  return (
    <div className="flex h-full w-full flex-col bg-sidebar text-foreground">
      <ChatHeader
        onRename={(nextTitle) => onRenameThread(thread.id, nextTitle)}
        title={thread.title || DEFAULT_THREAD_TITLE}
      />

      <Conversation className="min-h-0 flex-1">
        <ConversationContent className="gap-5 px-4 pt-4 pb-10">
          {messages.length === 0 ? (
            <ChatEmptyState />
          ) : (
            messages.map((message, index) => {
              const messageKey = message.id || `${message.role}-${index}`
              return message.role === 'user' ? (
                <UserMessageBlock key={messageKey} message={message} />
              ) : (
                <AssistantMessageBlock
                  isLastAssistant={index === lastAssistantIndex}
                  isStreaming={isGenerating}
                  key={messageKey}
                  message={message}
                  onRegenerate={() => void regenerate()}
                  toolCatalog={toolCatalog}
                />
              )
            })
          )}
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-destructive text-xs">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 flex-1">{formatChatErrorMessage(error)}</span>
            </div>
          )}
        </ConversationContent>
        <ConversationScrollButton className="bottom-3 size-8 border-white/[0.12] bg-[#1a1a1e] text-foreground shadow-lg hover:bg-[#27272a]" />
      </Conversation>

      <ChatComposer
        draft={draft}
        effort={effort}
        mode={mode}
        onDraftChange={setDraft}
        onPresetChange={(next) => {
          const parsed = parsePresetId(next)
          setMode(parsed.mode)
          setEffort(parsed.effort)
          onPresetChange(parsed.mode, parsed.effort)
        }}
        onStop={stop}
        onSubmit={handleSubmit}
        progress={Math.min(0.95, 0.1 + messages.length * 0.06)}
        status={status}
      />
    </div>
  )
}

function DraftChatThreadView({
  onStartThread,
  startError,
}: {
  onStartThread: (
    message: PromptInputMessage,
    mode: ChatMode,
    effort: ChatEffort,
    selectedElements: ChatSelectedElement[],
  ) => Promise<void>
  startError: string | null
}) {
  const i18n = usePascalI18n()
  const [draft, setDraft] = useState('')
  const [presetId, setPresetId] = useState<string>(
    presetIdFor(DEFAULT_CHAT_MODE, DEFAULT_CHAT_EFFORT),
  )
  const [isCreating, setIsCreating] = useState(false)
  const selectedPreset = parsePresetId(presetId)

  const handleSubmit = useCallback(
    async (message: PromptInputMessage, selectedElements: ChatSelectedElement[]) => {
      const hasText = message.text.trim().length > 0
      const hasFiles = message.files.length > 0
      if ((!hasText && !hasFiles) || isCreating) return
      setIsCreating(true)
      try {
        await onStartThread(message, selectedPreset.mode, selectedPreset.effort, selectedElements)
      } finally {
        setIsCreating(false)
      }
    },
    [isCreating, onStartThread, selectedPreset.effort, selectedPreset.mode],
  )

  return (
    <div className="flex h-full w-full flex-col bg-sidebar text-foreground">
      <ChatHeader title={i18n._({ id: 'app.sceneLoader.newChat', message: 'New chat' })} />

      <Conversation className="min-h-0 flex-1">
        <ConversationContent className="h-full justify-center px-4">
          <ChatEmptyState />
          {startError && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-destructive text-xs">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 flex-1">{startError}</span>
            </div>
          )}
        </ConversationContent>
      </Conversation>

      <ChatComposer
        disabled={isCreating}
        draft={draft}
        effort={selectedPreset.effort}
        mode={selectedPreset.mode}
        onDraftChange={setDraft}
        onPresetChange={setPresetId}
        onSubmit={handleSubmit}
        progress={0.08}
        status={isCreating ? 'submitted' : 'ready'}
      />
    </div>
  )
}

interface ManagedChatEntry {
  chat: Chat<PascalChatUIMessage>
  preset: { mode: ChatMode; effort: ChatEffort }
}

export function ChatPanel() {
  const i18n = usePascalI18n()
  const {
    sceneId,
    toolCatalog,
    activeThread,
    activeMessages,
    isLoadingThreads,
    isLoadingMessages,
    createThread,
    renameThread,
    refreshThread,
    setActiveMessagesForThread,
  } = useChatWorkspace()
  const [startError, setStartError] = useState<string | null>(null)
  const chatsRef = useRef<{ sceneId: string; map: Map<string, ManagedChatEntry> }>({
    sceneId,
    map: new Map(),
  })

  if (chatsRef.current.sceneId !== sceneId) {
    chatsRef.current = { sceneId, map: new Map() }
  }

  const callbacksRef = useRef({ refreshThread, setActiveMessagesForThread })
  callbacksRef.current = { refreshThread, setActiveMessagesForThread }

  const getOrCreateChatEntry = useCallback(
    (
      threadId: string,
      initialMessages: PascalChatUIMessage[],
      preset: { mode: ChatMode; effort: ChatEffort },
    ): ManagedChatEntry => {
      const existing = chatsRef.current.map.get(threadId)
      if (existing) return existing

      const entry: ManagedChatEntry = {
        preset,
        chat: null as unknown as Chat<PascalChatUIMessage>,
      }

      entry.chat = new Chat<PascalChatUIMessage>({
        id: threadId,
        messages: initialMessages,
        transport: new DefaultChatTransport<PascalChatUIMessage>({
          api: `/api/scenes/${encodeURIComponent(sceneId)}/chats/${encodeURIComponent(threadId)}/messages`,
          prepareSendMessagesRequest: ({ messages, trigger }) => {
            const lastMessage = messages[messages.length - 1]
            return {
              body: {
                trigger,
                message: lastMessage,
                mode: entry.preset.mode,
                effort: entry.preset.effort,
                activeLevelId: useViewer.getState().selection.levelId ?? null,
                ...(lastMessage?.metadata?.selectedElements?.length
                  ? { selectedElements: lastMessage.metadata.selectedElements }
                  : {}),
              },
            }
          },
        }),
        onFinish: ({ messages: finishedMessages }) => {
          callbacksRef.current.setActiveMessagesForThread(threadId, finishedMessages)
          void callbacksRef.current.refreshThread(threadId)
        },
      })

      chatsRef.current.map.set(threadId, entry)
      return entry
    },
    [sceneId],
  )

  const attachmentFallbackText = i18n._({
    id: 'app.chat.inspectAttachedFloorPlan',
    message: 'Inspect the attached floor plan.',
  })

  const handleStartThread = useCallback(
    async (
      message: PromptInputMessage,
      mode: ChatMode,
      effort: ChatEffort,
      selectedElements: ChatSelectedElement[],
    ) => {
      setStartError(null)
      const firstTitle = message.text.trim() || message.files[0]?.filename || DEFAULT_THREAD_TITLE
      const created = await createThread({ title: firstTitle.slice(0, 80), mode, effort })
      if (!created) {
        setStartError(
          i18n._({
            id: 'app.chat.createThreadFailed',
            message: 'Unable to start chat. Save the project first and try again.',
          }),
        )
        return
      }
      const entry = getOrCreateChatEntry(created.id, [], { mode, effort })
      entry.preset = { mode, effort }
      const hasFiles = message.files.length > 0
      void entry.chat.sendMessage({
        text: message.text.trim() || attachmentFallbackText,
        ...(hasFiles ? { files: message.files } : {}),
        ...(selectedElements.length > 0 ? { metadata: { selectedElements } } : {}),
      })
    },
    [attachmentFallbackText, createThread, getOrCreateChatEntry, i18n],
  )

  const activeEntry = activeThread
    ? getOrCreateChatEntry(activeThread.id, activeMessages, {
        mode: activeThread.mode ?? DEFAULT_CHAT_MODE,
        effort: activeThread.effort ?? DEFAULT_CHAT_EFFORT,
      })
    : null

  return (
    <TooltipProvider delayDuration={200}>
      {isLoadingThreads || (activeThread && isLoadingMessages && activeMessages.length === 0) ? (
        <div className="flex h-full w-full flex-col bg-sidebar text-foreground">
          <header className="flex h-11 shrink-0 items-center border-border border-b px-4">
            <div className="h-3.5 w-40 animate-pulse rounded bg-white/[0.08]" />
          </header>
          <div className="flex-1 p-4">
            <div className="ml-auto h-12 w-3/4 animate-pulse rounded-2xl bg-white/[0.06]" />
          </div>
        </div>
      ) : activeThread && activeEntry ? (
        <ActiveChatThreadView
          chat={activeEntry.chat}
          initialMessages={activeMessages}
          key={activeThread.id}
          onPresetChange={(mode, effort) => {
            activeEntry.preset = { mode, effort }
          }}
          onRenameThread={renameThread}
          preset={activeEntry.preset}
          thread={activeThread}
          toolCatalog={toolCatalog}
        />
      ) : (
        <DraftChatThreadView onStartThread={handleStartThread} startError={startError} />
      )}
    </TooltipProvider>
  )
}
