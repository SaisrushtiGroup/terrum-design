'use client'

import { usePascalI18n } from '@pascal-app/core'
import { type DynamicToolUIPart, getToolName, type ToolUIPart } from 'ai'
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ListFilter,
  Loader2,
  Pencil,
  Search,
} from 'lucide-react'
import { useState } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { ChatToolMetadata } from '@/lib/chat-types'
import { cn } from '@/lib/utils'

export type ChatToolPart = ToolUIPart | DynamicToolUIPart

type StepVisualKind = 'read' | 'search' | 'edit'

export function isToolFailure(part: unknown): boolean {
  if (!part || typeof part !== 'object') return false
  const record = part as { state?: string; output?: unknown }
  if (record.state === 'output-error') return true
  if (record.output && typeof record.output === 'object') {
    const out = record.output as { error?: unknown; refusal?: unknown; ok?: unknown }
    if (out.error || out.refusal || out.ok === false) return true
  }
  return false
}

export function isToolRunning(part: ChatToolPart): boolean {
  return part.state === 'input-streaming' || part.state === 'input-available'
}

export interface ToolActivityRow {
  id: string
  toolName: string
  parts: ChatToolPart[]
}

/**
 * Dynamically groups any consecutive invocations of the same tool into a
 * collapsible parent step with nested child rows, regardless of tool name.
 */
export function groupToolActivityItems(parts: ChatToolPart[]): ToolActivityRow[] {
  const rows: ToolActivityRow[] = []
  for (const part of parts) {
    const toolName = getToolName(part)
    const prev = rows.at(-1)
    if (prev && prev.toolName === toolName) {
      prev.parts.push(part)
    } else {
      rows.push({
        id: `${part.toolCallId}-${rows.length}`,
        toolName,
        parts: [part],
      })
    }
  }
  return rows
}

function humanizeToolName(toolName: string): string {
  const readable = toolName.replace(/[_-]+/g, ' ').trim()
  if (!readable) return toolName
  return readable.charAt(0).toUpperCase() + readable.slice(1)
}

function resolveToolTitle(
  toolName: string,
  part: ChatToolPart | undefined,
  toolCatalog?: Record<string, ChatToolMetadata>,
): string {
  if (part && 'title' in part && typeof part.title === 'string' && part.title.trim()) {
    return part.title.trim()
  }
  const metaTitle = toolCatalog?.[toolName]?.title?.trim()
  if (metaTitle) return metaTitle
  return humanizeToolName(toolName)
}

function resolveStepKind(
  toolName: string,
  toolCatalog?: Record<string, ChatToolMetadata>,
): StepVisualKind {
  const lower = toolName.toLowerCase()
  if (
    lower.startsWith('search_') ||
    lower.startsWith('find_') ||
    lower.startsWith('verify_') ||
    lower.startsWith('validate_') ||
    lower === 'measure'
  ) {
    return 'search'
  }
  const catalogEntry = toolCatalog?.[toolName]
  if (
    catalogEntry?.readOnly ||
    lower.startsWith('get_') ||
    lower.startsWith('list_') ||
    lower.startsWith('view_') ||
    lower.startsWith('read_')
  ) {
    return 'read'
  }
  return 'edit'
}

function StepIcon({ kind, failed }: { kind: StepVisualKind; failed: boolean }) {
  const Icon = kind === 'search' ? Search : kind === 'read' ? BookOpen : Pencil
  if (failed) {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-amber-500/70 bg-amber-500/10 text-amber-400">
        <Icon className="size-3" />
      </span>
    )
  }
  return (
    <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
      <Icon className="size-3.5" />
    </span>
  )
}

function StepPayloadInspector({ part }: { part: ChatToolPart }) {
  const i18n = usePascalI18n()
  const errorText =
    'errorText' in part && typeof part.errorText === 'string' ? part.errorText : undefined
  const outputObj =
    part.output && typeof part.output === 'object'
      ? (part.output as { error?: unknown; refusal?: { message?: unknown } })
      : null
  const refusalMessage =
    typeof outputObj?.error === 'string'
      ? outputObj.error
      : typeof outputObj?.refusal?.message === 'string'
        ? outputObj.refusal.message
        : undefined

  return (
    <div className="mt-1.5 ml-7 space-y-2 rounded-lg border border-white/[0.08] bg-black/25 p-2.5 text-[11px]">
      {part.input !== undefined && (
        <div>
          <p className="mb-1 font-medium text-[10px] text-muted-foreground uppercase tracking-wider">
            {i18n._({ id: 'app.chat.toolInputLabel', message: 'Parameters' })}
          </p>
          <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[10.5px] text-foreground/85">
            {JSON.stringify(part.input, null, 2)}
          </pre>
        </div>
      )}
      {(errorText || refusalMessage) && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-amber-300">
          {errorText ?? refusalMessage}
        </div>
      )}
      {part.output !== undefined && (
        <div>
          <p className="mb-1 font-medium text-[10px] text-muted-foreground uppercase tracking-wider">
            {i18n._({ id: 'app.chat.toolOutputLabel', message: 'Result' })}
          </p>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[10.5px] text-muted-foreground">
            {typeof part.output === 'string' ? part.output : JSON.stringify(part.output, null, 2)}
          </pre>
        </div>
      )}
    </div>
  )
}

function LeafToolStepRow({
  part,
  toolName,
  toolCatalog,
  showConnector,
}: {
  part: ChatToolPart
  toolName: string
  toolCatalog?: Record<string, ChatToolMetadata>
  showConnector: boolean
}) {
  const i18n = usePascalI18n()
  const [open, setOpen] = useState(false)
  const kind = resolveStepKind(toolName, toolCatalog)
  const running = isToolRunning(part)
  const failed = isToolFailure(part)
  const title = resolveToolTitle(toolName, part, toolCatalog)

  return (
    <div className="relative">
      {showConnector && (
        <div className="pointer-events-none absolute top-6 bottom-0 left-[9px] w-px bg-white/[0.08]" />
      )}
      <Collapsible onOpenChange={setOpen} open={open}>
        <CollapsibleTrigger asChild>
          <button
            className="flex w-full items-center gap-2.5 rounded-lg py-1 pr-1 text-left transition-colors hover:bg-white/[0.03]"
            type="button"
          >
            <StepIcon failed={failed} kind={kind} />
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground/90">
              {running ? `${title}…` : title}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-xs">
              {running ? (
                <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
              ) : failed ? (
                <span className="font-medium text-amber-400">
                  {i18n._({ id: 'app.chat.stepFailedBadge', message: 'Failed' })}
                </span>
              ) : (
                <Check className="size-3.5 text-muted-foreground/80" />
              )}
              <ChevronRight
                className={cn(
                  'size-3.5 text-muted-foreground/70 transition-transform duration-150',
                  open && 'rotate-90',
                )}
              />
            </span>
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <StepPayloadInspector part={part} />
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

function GroupedToolStepRow({
  row,
  toolCatalog,
  showConnector,
}: {
  row: ToolActivityRow
  toolCatalog?: Record<string, ChatToolMetadata>
  showConnector: boolean
}) {
  const i18n = usePascalI18n()
  const [open, setOpen] = useState(false)
  const kind = resolveStepKind(row.toolName, toolCatalog)
  const running = row.parts.some(isToolRunning)
  const failedCount = row.parts.filter(isToolFailure).length
  const anyFailed = failedCount > 0
  const baseTitle = resolveToolTitle(row.toolName, row.parts[0], toolCatalog)

  return (
    <div className="relative">
      {showConnector && (
        <div className="pointer-events-none absolute top-6 bottom-0 left-[9px] w-px bg-white/[0.08]" />
      )}
      <Collapsible onOpenChange={setOpen} open={open}>
        <CollapsibleTrigger asChild>
          <button
            className="flex w-full items-center gap-2.5 rounded-lg py-1 pr-1 text-left transition-colors hover:bg-white/[0.03]"
            type="button"
          >
            <StepIcon failed={anyFailed} kind={kind} />
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground/90">
              {baseTitle} ({row.parts.length})
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-xs">
              {running ? (
                <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
              ) : anyFailed ? (
                <span className="font-medium text-amber-400">
                  {failedCount === 1
                    ? i18n._({ id: 'app.chat.stepFailedBadge', message: 'Failed' })
                    : i18n._({
                        id: 'app.chat.groupFailedCount',
                        message: '{count} failed',
                        values: { count: failedCount },
                      })}
                </span>
              ) : (
                <Check className="size-3.5 text-muted-foreground/80" />
              )}
              <ChevronDown
                className={cn(
                  'size-3.5 text-muted-foreground/70 transition-transform duration-150',
                  !open && '-rotate-90',
                )}
              />
            </span>
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-1 ml-2.5 space-y-1 border-white/[0.08] border-l pl-3">
          {row.parts.map((part, idx) => (
            <LeafToolStepRow
              key={`${part.toolCallId}-${idx}`}
              part={part}
              showConnector={idx < row.parts.length - 1}
              toolCatalog={toolCatalog}
              toolName={row.toolName}
            />
          ))}
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

export function ChatActivityGroup({
  parts,
  toolCatalog,
  defaultOpen = true,
}: {
  parts: ChatToolPart[]
  toolCatalog?: Record<string, ChatToolMetadata>
  defaultOpen?: boolean
}) {
  const i18n = usePascalI18n()
  const [open, setOpen] = useState(defaultOpen)
  const rows = groupToolActivityItems(parts)
  const failedCount = parts.filter(isToolFailure).length
  const running = parts.some(isToolRunning)

  const stepsLabel =
    parts.length === 1
      ? i18n._({ id: 'app.chat.singleStepLabel', message: '1 step' })
      : i18n._({
          id: 'app.chat.multiStepsLabel',
          message: '{count} steps',
          values: { count: parts.length },
        })

  return (
    <Collapsible
      className="rounded-xl border border-white/[0.08] bg-[#161618]"
      onOpenChange={setOpen}
      open={open}
    >
      <CollapsibleTrigger asChild>
        <button
          className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.02]"
          type="button"
        >
          {running ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
          ) : (
            <ListFilter className="size-4 shrink-0 text-muted-foreground" />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px]">
            <span className="font-medium text-foreground">
              {i18n._({ id: 'app.chat.activityTitle', message: 'Activity' })}
            </span>
            <span className="text-muted-foreground">{stepsLabel}</span>
            {failedCount > 0 && (
              <span className="font-medium text-amber-400">
                {i18n._({
                  id: 'app.chat.failedStepsCount',
                  message: '· {count} failed',
                  values: { count: failedCount },
                })}
              </span>
            )}
          </div>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
              !open && '-rotate-90',
            )}
          />
        </button>
      </CollapsibleTrigger>

      <CollapsibleContent className="border-white/[0.06] border-t px-3.5 py-2.5">
        <div className="space-y-1.5">
          {rows.map((row, index) => {
            const hasMore = index < rows.length - 1
            if (row.parts.length > 1) {
              return (
                <GroupedToolStepRow
                  key={row.id}
                  row={row}
                  showConnector={hasMore}
                  toolCatalog={toolCatalog}
                />
              )
            }
            const single = row.parts[0]
            if (!single) return null
            return (
              <LeafToolStepRow
                key={row.id}
                part={single}
                showConnector={hasMore}
                toolCatalog={toolCatalog}
                toolName={row.toolName}
              />
            )
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
