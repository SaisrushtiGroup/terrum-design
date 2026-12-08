export interface MockChatStep {
  id: string
  label: string
  status: 'completed' | 'failed'
}

export interface MockAgentRun {
  id: string
  mode: string
  effort?: string
  credits?: number
  summaryTitle?: string
  failedCount?: number
  steps?: MockChatStep[]
  markdown?: string
  durationLabel?: string
  statusLabel?: string
  sourceChip?: {
    label: string
    href: string
  }
  actions: ('copy' | 'retry' | 'thumbs-down' | 'link' | 'steps')[]
}

export interface MockChatThread {
  id: string
  title: string
  shortTitle: string
  userPrompt: string
  runs: MockAgentRun[]
}

export const MODE_EFFORT_PRESETS = [
  { id: 'architect-low', mode: 'Architect', effort: 'Low' },
  { id: 'architect-medium', mode: 'Architect', effort: 'Medium' },
  { id: 'architect-high', mode: 'Architect', effort: 'High' },
] as const

export const MOCK_CHAT_THREAD: MockChatThread = {
  id: 'thread-staircase-lift',
  title: 'staircase and lift is missing in this plan .add the elements for this from items',
  shortTitle: 'staircase and lift is ...',
  userPrompt: 'staircase and lift is missing in this plan .add the elements for this from items',
  runs: [
    {
      id: 'run-1',
      mode: 'Architect',
      effort: 'Medium',
      credits: 22,
      summaryTitle:
        "Read 12 objects and 4 room plans, searched the scene, then couldn't place an item, and...",
      failedCount: 3,
      steps: [
        { id: 's1', label: 'Read 12 objects and 4 room plans across levels', status: 'completed' },
        { id: 's2', label: 'Searched scene bounds and shaft alignment', status: 'completed' },
        {
          id: 's3',
          label: 'Blocked catalog placement for staircase and lift (3)',
          status: 'failed',
        },
      ],
      markdown: `I found staircase and lift models in Items, but Pascal didn't recognize "from items" as a catalog instruction and blocked placement. **No changes were made.** To retry, reply: **"Use the Items catalog for the staircase and lift."**

I also found that the ground-floor lift bay doesn't line up with the upper-floor shaft. A catalog model can show the lift in the plan, but a continuous lift would require a layout change.`,
      durationLabel: 'Worked for 3m 05s',
      sourceChip: {
        label: 'localhost',
        href: '#localhost',
      },
      actions: ['copy', 'retry', 'thumbs-down', 'link', 'steps'],
    },
    {
      id: 'run-2',
      mode: 'Architect',
      statusLabel: 'Stopped',
      actions: ['retry', 'link'],
    },
  ],
}
