'use client'

import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Copy,
  Globe,
  Link2,
  ListChecks,
  ListFilter,
  Paperclip,
  Puzzle,
  ThumbsDown,
  Undo2,
} from 'lucide-react'
import { type ComponentType, useState } from 'react'
import {
  Conversation,
  ConversationContent,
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
  PromptInputSelect,
  PromptInputSelectContent,
  PromptInputSelectItem,
  PromptInputSelectTrigger,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from '@/components/ai-elements/prompt-input'
import { Source, Sources } from '@/components/ai-elements/sources'
import { Task, TaskContent, TaskItem, TaskTrigger } from '@/components/ai-elements/task'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { MOCK_CHAT_THREAD, MODE_EFFORT_PRESETS, type MockAgentRun } from './chat-mock-data'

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

function ContextUsageRing({ progress = 0.34 }: { progress?: number }) {
  const radius = 6.5
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - progress)

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-label="Context usage"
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
      <TooltipContent side="top">Context usage: 34%</TooltipContent>
    </Tooltip>
  )
}

const ACTION_CONFIG: Record<
  MockAgentRun['actions'][number],
  { label: string; icon: ComponentType<{ className?: string }> }
> = {
  copy: { label: 'Copy response', icon: Copy },
  retry: { label: 'Revert or retry', icon: Undo2 },
  'thumbs-down': { label: 'Dislike response', icon: ThumbsDown },
  link: { label: 'Copy link', icon: Link2 },
  steps: { label: 'View steps', icon: ListChecks },
}

function AgentRunBlock({ run }: { run: MockAgentRun }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [stepsOpen, setStepsOpen] = useState(false)

  return (
    <div className="flex flex-col gap-3">
      {/* Run header: avatar mark, Mode · Effort, Run details disclosure, and credits */}
      <Collapsible onOpenChange={setDetailsOpen} open={detailsOpen}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.06]">
              <PascalAgentMark className="size-3" />
            </span>
            <span className="truncate font-semibold text-[13px] text-foreground">
              {run.mode}
              {run.effort ? ` · ${run.effort}` : ''}
            </span>
            <CollapsibleTrigger asChild>
              <button
                className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-muted-foreground text-xs transition-colors hover:text-foreground"
                type="button"
              >
                <span>Run details</span>
                <ChevronDown
                  className={cn(
                    'size-3 transition-transform duration-150',
                    detailsOpen && 'rotate-180',
                  )}
                />
              </button>
            </CollapsibleTrigger>
          </div>
          {typeof run.credits === 'number' && (
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
              {run.credits} credits
            </span>
          )}
        </div>
        <CollapsibleContent className="mt-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-muted-foreground text-xs">
          <div className="flex items-center justify-between gap-2">
            <span>Mode</span>
            <span className="text-foreground">{run.mode}</span>
          </div>
          {run.effort && (
            <div className="mt-1 flex items-center justify-between gap-2">
              <span>Effort</span>
              <span className="text-foreground">{run.effort}</span>
            </div>
          )}
          {typeof run.credits === 'number' && (
            <div className="mt-1 flex items-center justify-between gap-2">
              <span>Credits</span>
              <span className="text-foreground tabular-nums">{run.credits}</span>
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>

      {/* Collapsible step / tool summary card */}
      {run.summaryTitle && (
        <Task
          className="rounded-xl border border-white/[0.08] bg-white/[0.025]"
          onOpenChange={setStepsOpen}
          open={stepsOpen}
        >
          <TaskTrigger title={run.summaryTitle}>
            <button
              className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.02]"
              type="button"
            >
              <ListFilter className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1 text-[12.5px] leading-snug text-muted-foreground">
                <span>{run.summaryTitle}</span>
                {typeof run.failedCount === 'number' && run.failedCount > 0 && (
                  <span className="ml-1.5 font-medium text-amber-400">
                    · {run.failedCount} failed
                  </span>
                )}
              </div>
              <ChevronRight
                className={cn(
                  'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
                  stepsOpen && 'rotate-90',
                )}
              />
            </button>
          </TaskTrigger>
          {run.steps && run.steps.length > 0 && (
            <TaskContent className="px-3.5 pb-3">
              <div className="mt-0 space-y-1.5 border-white/[0.08] border-l pl-3">
                {run.steps.map((step) => (
                  <TaskItem
                    className={cn(
                      'text-xs',
                      step.status === 'failed' ? 'text-amber-400' : 'text-muted-foreground',
                    )}
                    key={step.id}
                  >
                    {step.label}
                  </TaskItem>
                ))}
              </div>
            </TaskContent>
          )}
        </Task>
      )}

      {/* Markdown assistant reply */}
      {run.markdown && (
        <Message className="max-w-full" from="assistant">
          <MessageContent className="w-full text-[13.5px] leading-relaxed text-foreground">
            <MessageResponse>{run.markdown}</MessageResponse>
          </MessageContent>
        </Message>
      )}

      {/* Status or duration line */}
      {run.durationLabel && <p className="text-muted-foreground text-xs">{run.durationLabel}</p>}
      {run.statusLabel && <p className="text-[13px] text-muted-foreground">{run.statusLabel}</p>}

      {/* Message action toolbar */}
      {run.actions.length > 0 && (
        <MessageActions className="-ml-1.5 gap-0.5">
          {run.actions.map((actionKey) => {
            const { label, icon: Icon } = ACTION_CONFIG[actionKey]
            return (
              <MessageAction
                className="size-7 rounded-md text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
                key={actionKey}
                label={label}
                tooltip={label}
              >
                <Icon className="size-3.5" />
              </MessageAction>
            )
          })}
        </MessageActions>
      )}

      {/* Right-aligned source / preview pill */}
      {run.sourceChip && (
        <Sources className="mb-0 flex justify-end">
          <Source
            className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#1b1b1f] px-3 py-1.5 font-medium text-foreground text-xs transition-colors hover:bg-[#232328]"
            href={run.sourceChip.href}
            onClick={(e) => e.preventDefault()}
          >
            <Globe className="size-3.5 text-muted-foreground" />
            <span className="underline underline-offset-2">{run.sourceChip.label}</span>
            <ArrowUpRight className="size-3 text-muted-foreground" />
          </Source>
        </Sources>
      )}
    </div>
  )
}

export function ChatPanel() {
  const [draft, setDraft] = useState('')
  const [presetId, setPresetId] = useState<string>(MODE_EFFORT_PRESETS[1].id)
  const selectedPreset =
    MODE_EFFORT_PRESETS.find((preset) => preset.id === presetId) ?? MODE_EFFORT_PRESETS[1]

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex h-full w-full flex-col bg-sidebar text-foreground">
        {/* Header */}
        <header className="flex h-11 shrink-0 items-center border-border border-b px-4">
          <p className="min-w-0 flex-1 truncate font-semibold text-[13px] text-foreground">
            {MOCK_CHAT_THREAD.title}
          </p>
        </header>

        {/* Scrollable conversation */}
        <Conversation className="min-h-0 flex-1">
          <ConversationContent className="gap-5 px-4 pt-4 pb-10">
            {/* User prompt bubble */}
            <Message from="user">
              <MessageContent className="group-[.is-user]:rounded-2xl group-[.is-user]:bg-[#27272a] group-[.is-user]:px-4 group-[.is-user]:py-3 text-[13.5px] leading-relaxed text-foreground">
                <p>{MOCK_CHAT_THREAD.userPrompt}</p>
              </MessageContent>
            </Message>

            {/* Agent runs */}
            {MOCK_CHAT_THREAD.runs.map((run) => (
              <AgentRunBlock key={run.id} run={run} />
            ))}
          </ConversationContent>
          <ConversationScrollButton className="bottom-3 size-8 border-white/[0.12] bg-[#1a1a1e] text-foreground shadow-lg hover:bg-[#27272a]" />
        </Conversation>

        {/* Composer */}
        <div className="shrink-0 px-3 pt-1 pb-3">
          <PromptInput
            className="[&_[data-slot=input-group]]:rounded-2xl [&_[data-slot=input-group]]:border-white/[0.1] [&_[data-slot=input-group]]:bg-[#161618] [&_[data-slot=input-group]]:shadow-lg [&_[data-slot=input-group]]:has-[[data-slot=input-group-control]:focus-visible]:border-white/[0.18] [&_[data-slot=input-group]]:has-[[data-slot=input-group-control]:focus-visible]:ring-0"
            onSubmit={() => {}}
          >
            <PromptInputBody>
              <PromptInputTextarea
                className="min-h-[52px] max-h-36 resize-none px-3.5 pt-3 pb-1 text-[13.5px] placeholder:text-muted-foreground/75"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="Describe a change, or type / for views"
                value={draft}
              />
            </PromptInputBody>
            <PromptInputFooter className="px-2.5 pt-1 pb-2.5">
              <PromptInputTools className="gap-0.5">
                <PromptInputButton
                  aria-label="Plugins"
                  className="size-7 rounded-lg text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
                  tooltip="Plugins"
                >
                  <Puzzle className="size-4" />
                </PromptInputButton>
                <PromptInputButton
                  aria-label="Attach files"
                  className="size-7 rounded-lg text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
                  tooltip="Attach files"
                >
                  <Paperclip className="size-4" />
                </PromptInputButton>
              </PromptInputTools>

              <div className="flex items-center gap-1.5">
                <ContextUsageRing progress={0.34} />
                <PromptInputSelect onValueChange={setPresetId} value={presetId}>
                  <PromptInputSelectTrigger
                    aria-label="Mode and effort"
                    className="h-7 gap-1.5 rounded-lg px-2 text-xs hover:bg-white/[0.06] data-[state=open]:bg-white/[0.06]"
                    size="sm"
                  >
                    <PascalAgentMark className="size-3" />
                    <span className="font-semibold text-foreground">{selectedPreset.mode}</span>
                    <span className="text-muted-foreground">{selectedPreset.effort}</span>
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
                <PromptInputSubmit
                  aria-label="Send message"
                  className="size-8 rounded-full bg-white/[0.14] text-foreground hover:bg-white/[0.22] disabled:bg-white/[0.08] disabled:text-muted-foreground"
                  disabled={!draft.trim()}
                >
                  <ArrowUp className="size-4" />
                </PromptInputSubmit>
              </div>
            </PromptInputFooter>
          </PromptInput>
        </div>
      </div>
    </TooltipProvider>
  )
}
