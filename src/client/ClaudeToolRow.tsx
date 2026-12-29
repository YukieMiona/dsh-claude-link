import { useState } from 'react'
import { DisclosureRow, IconApiOutlineRegular, InspectButton, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import { ensureActivityCss } from './ClaudeActivityNode.tsx'
import type { ClaudeCodeSettingsKey } from './locales.ts'

type Translate = (key: ClaudeCodeSettingsKey) => string
type Input = Readonly<Record<string, unknown>>

interface ResultItem { readonly type: string; readonly text?: string }

/** The fields of a DSH tool call that the row reads. A settled call has a
 *  `kind` and keeps its arguments in `call`. */
type ToolBlock =
  | { readonly callId: string; readonly argsRaw: string }
  | {
    readonly kind: string
    readonly callId: string
    readonly call?: { readonly argsRaw: string } | null | undefined
    readonly content: readonly ResultItem[]
    readonly isError?: boolean | undefined
    readonly error?: { readonly code?: string } | undefined
  }

interface Disclosure { readonly expanded: boolean; readonly toggle: () => void }

export type ClaudeToolRowOwner = {
  readonly toolName: string
  /** The Host's open state of this row: a new turn closes it. */
  readonly useDisclosure?: () => Disclosure
  /** Opens the call in the trajectory view. */
  readonly inspect?: (() => void) | undefined
} & ({ readonly phase: 'preparing' } | { readonly phase: 'start' | 'result'; readonly block: ToolBlock })

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Declared by dsh-client-ui-tool: the view of one tool, by its name. */
    'tool.call.toolview': { kind: 'keyed'; scope: 'session'; owner: ClaudeToolRowOwner }
  }
}

const TASK_STATUS: Readonly<Record<string, ClaudeCodeSettingsKey>> = {
  pending: 'toolTaskPending',
  in_progress: 'teamTaskInProgress',
  completed: 'teamTaskCompleted',
  deleted: 'toolTaskDeleted',
}

interface ToolLook {
  readonly title: ClaudeCodeSettingsKey
  /** What the call is about, on the closed row. */
  readonly parts?: (input: Input, t: Translate) => readonly unknown[]
}

const task = (id: unknown): string | undefined => typeof id === 'string' && id !== '' ? `#${id}` : undefined

/** Claude Code tools that DSH has no card for. DSH shows any other tool under
 *  its English name. */
export const CLAUDE_TOOL_ROWS: Readonly<Record<string, ToolLook>> = {
  Skill: { title: 'toolSkill', parts: ({ skill, args }) => [skill, args] },
  ToolSearch: { title: 'toolSearch', parts: ({ query }) => [typeof query === 'string' ? query.replace(/^select:/u, '').replaceAll(',', ', ') : undefined] },
  TaskCreate: { title: 'toolTaskCreate', parts: ({ subject }) => [subject] },
  TaskUpdate: {
    title: 'toolTaskUpdate',
    parts: ({ taskId, subject, status }, t) => {
      const label = typeof status === 'string' && Object.hasOwn(TASK_STATUS, status) ? TASK_STATUS[status] : undefined
      return [task(taskId), subject, label === undefined ? undefined : t(label)]
    },
  },
  TaskGet: { title: 'toolTaskGet', parts: ({ taskId }) => [task(taskId)] },
  TaskList: { title: 'toolTaskList' },
  TaskStop: { title: 'toolTaskStop', parts: ({ task_id: id }) => [id] },
  ListAgents: { title: 'toolListAgents' },
  CronCreate: { title: 'toolCronCreate', parts: ({ cron, prompt }) => [cron, prompt] },
  CronList: { title: 'toolCronList' },
  CronDelete: { title: 'toolCronDelete', parts: ({ id }) => [id] },
  Monitor: { title: 'toolMonitor', parts: ({ description, command }) => [description ?? command] },
  mcp__dsh__listen: { title: 'toolListen', parts: ({ file, question }) => [typeof file === 'string' ? file.split(/[\\/]/u).at(-1) : undefined, question] },
  ScheduleWakeup: { title: 'toolScheduleWakeup', parts: ({ reason }) => [reason] },
}

function parsed(raw: string): Input {
  try {
    const value: unknown = JSON.parse(raw)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Input : {}
  } catch {
    // The arguments of a call that has just begun can be incomplete.
    return {}
  }
}

function useOwnDisclosure(): Disclosure {
  const [expanded, setExpanded] = useState(false)
  return { expanded, toggle: () => { setExpanded(value => !value) } }
}

const firstLine = (text: string): string => text.trim().split('\n', 1)[0] ?? ''

/** One Claude Code tool call with a title in the language of the page. */
export function ClaudeToolRow(props: ClaudeToolRowOwner & { readonly t: Translate }) {
  ensureActivityCss()
  const { toolName, t, inspect, useDisclosure = useOwnDisclosure } = props
  const { expanded, toggle } = useDisclosure()
  const look = CLAUDE_TOOL_ROWS[toolName]
  const block = props.phase === 'preparing' ? undefined : props.block
  const settled = block !== undefined && 'kind' in block ? block : undefined
  const argsRaw = block === undefined ? '' : 'kind' in block ? block.call?.argsRaw ?? '' : block.argsRaw
  const input = parsed(argsRaw)
  const output = settled === undefined ? '' : settled.content.flatMap(item => item.type === 'text' && item.text !== undefined ? [item.text] : []).join('\n')
  const stopped = settled?.error?.code === 'interrupted'
  const failed = !stopped && settled?.isError === true
  const about = (look?.parts?.(input, t) ?? []).filter((part): part is string => typeof part === 'string' && part.trim() !== '').map(firstLine)
  const summary = [...about, stopped ? t('teamStatusStopped') : failed ? firstLine(output) || t('failed') : undefined].filter(part => part !== undefined).join(' · ')
  const hasInput = Object.keys(input).length > 0
  return (
    <div className="dsh-claude-tool-group-native" data-inspect-scope data-tool={toolName}>
      <DisclosureRow
        rowClassName="dsh-claude-flow-row"
        leadingClassName="dsh-claude-flow-leading"
        titleClassName="dsh-claude-flow-title"
        chevronClassName="dsh-claude-flow-chevron"
        icon={failed ? <StateDot state="error" /> : stopped ? <StateDot state="warning" /> : settled === undefined ? <StateDot state="ongoing" /> : <IconApiOutlineRegular size={14} />}
        title={look === undefined ? toolName : t(look.title)}
        open={expanded}
        expandable={hasInput || output !== ''}
        expandOnRowClick
        keepContentWhenOpen
        onToggle={toggle}
        collapsedContent={summary === '' ? null : (
          <>
            <span className="dsh-claude-flow-separator" aria-hidden="true" />
            <span className="dsh-claude-flow-summary" data-error={failed || undefined}>{summary}</span>
          </>
        )}
      >
        {hasInput ? <pre className="dsh-claude-flow-detail">{JSON.stringify(input, null, 2)}</pre> : null}
        {output === '' ? null : <pre className="dsh-claude-flow-detail">{output}</pre>}
        {inspect === undefined ? null : <InspectButton label={t('toolInspect')} onClick={inspect} />}
      </DisclosureRow>
    </div>
  )
}
