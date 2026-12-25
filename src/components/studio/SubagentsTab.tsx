import { useState } from 'react'
import {
  Bot,
  Send,
  Square,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
} from 'lucide-react'
import type { AgentId, SubagentRunRecord } from '../../types'
import { AGENTS, getAgentMeta } from '../../types'
import { MarkdownRenderer } from '../MarkdownRenderer'

interface SubagentsTabProps {
  subagents: SubagentRunRecord[]
  darkMode: boolean
  onDispatchHelper: (params: {
    agentId: AgentId
    role: string
    prompt: string
  }) => void
  onStopSubagent: (requestId: string) => void
  onQuoteToComposer: (text: string) => void
}

const ROLE_PRESETS = ['架构审查员', '代码搜寻员', '安全体检官', '文档精炼助手']

/**
 * 「子智能体」实时指挥面板（对齐用户截图中的「子智能体 [N]」）：
 * 实时汇总所有并行子代理（Arena 选手、同行审稿、Diff 审计、综合裁决、以及后台派遣的只读子智能体）
 */
export function SubagentsTab({
  subagents,
  darkMode,
  onDispatchHelper,
  onStopSubagent,
  onQuoteToComposer,
}: SubagentsTabProps) {
  const [agentId, setAgentId] = useState<AgentId>('agy')
  const [role, setRole] = useState('架构审查员')
  const [prompt, setPrompt] = useState('')
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})

  const handleDispatch = () => {
    if (!prompt.trim()) return
    onDispatchHelper({ agentId, role: role.trim() || '并行子智能体', prompt: prompt.trim() })
    setPrompt('')
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      {/* 快捷并行派遣卡：无需打断主对话，直接后台派一个只读子智能体干活 */}
      <div className="rounded-xl border border-stone-200/90 bg-white p-3 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="mb-2 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-800 dark:text-zinc-100">
            <Bot className="h-3.5 w-3.5 text-indigo-500" />
            后台并行派遣只读子智能体
          </span>
          <select
            value={agentId}
            onChange={(e) => setAgentId(e.target.value as AgentId)}
            className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] font-medium text-stone-700 outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
          >
            {AGENTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.shortLabel}
              </option>
            ))}
          </select>
        </div>

        <div className="mb-2 flex flex-wrap gap-1">
          {ROLE_PRESETS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              className={`rounded-md px-2 py-0.5 text-[10.5px] transition ${
                role === r
                  ? 'bg-indigo-50 font-medium text-indigo-700 ring-1 ring-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                  : 'bg-stone-100 text-stone-500 hover:text-stone-800 dark:bg-zinc-800 dark:text-zinc-400'
              }`}
            >
              {r}
            </button>
          ))}
        </div>

        <div className="flex items-end gap-1.5">
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                handleDispatch()
              }
            }}
            placeholder="输入子任务（不中断主对话，在当前目录后台只读并行执行）…"
            className="min-w-0 flex-1 resize-none rounded-lg border border-stone-200 bg-stone-50/70 p-2 text-xs outline-none focus:border-stone-400 focus:bg-white dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
          <button
            type="button"
            disabled={!prompt.trim()}
            onClick={handleDispatch}
            title="派遣子智能体（Ctrl+Enter）"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-stone-900 px-2.5 text-xs font-medium text-white hover:bg-stone-700 disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900"
          >
            <Send className="h-3 w-3" />
            派遣
          </button>
        </div>
      </div>

      {/* 子智能体实时运行列表 */}
      {subagents.length === 0 ? (
        <div className="rounded-xl border border-stone-200/80 bg-white p-6 text-center text-xs text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/50">
          暂无子智能体记录。发起「并行派遣」、「Arena 竞速」、「交叉审稿」或「Diff 审计」时，所有子智能体会在此统一受控追踪。
        </div>
      ) : (
        <div className="space-y-2">
          {subagents.map((sub) => {
            const meta = getAgentMeta(sub.agentId)
            const expanded = Boolean(expandedIds[sub.id])
            return (
              <div
                key={sub.id}
                className="overflow-hidden rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-900/60"
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedIds((p) => ({ ...p, [sub.id]: !p[sub.id] }))
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    )}
                    <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800 dark:text-zinc-100">
                        <span className="truncate">{sub.role}</span>
                        <span className="rounded bg-stone-100 px-1 py-0.5 text-[10px] font-normal text-stone-500 dark:bg-zinc-800 dark:text-zinc-400">
                          {meta.shortLabel}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-stone-400">
                        {sub.promptPreview}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {sub.status === 'running' ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                        {sub.requestId && (
                          <button
                            type="button"
                            onClick={() => onStopSubagent(sub.requestId!)}
                            className="rounded-md bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-700 dark:bg-zinc-800 dark:text-zinc-200"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                          </button>
                        )}
                      </>
                    ) : sub.status === 'done' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />
                    )}
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-stone-100 bg-stone-50/60 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
                    {sub.output ? (
                      <MarkdownRenderer
                        content={sub.output}
                        darkMode={darkMode}
                        isStreaming={sub.status === 'running'}
                      />
                    ) : sub.status === 'running' ? (
                      <div className="text-stone-400">子智能体正在执行任务…</div>
                    ) : null}
                    {sub.errorText && (
                      <div className="mt-1.5 text-rose-600 dark:text-rose-400">
                        {sub.errorText}
                      </div>
                    )}
                    {sub.output && sub.status === 'done' && (
                      <div className="mt-2.5 flex justify-end border-t border-stone-200/70 pt-2 dark:border-zinc-800">
                        <button
                          type="button"
                          onClick={() =>
                            onQuoteToComposer(
                              `[引用子智能体（${sub.role} / ${meta.shortLabel}）调研结论]\n${sub.output}\n\n请基于以上结论继续：`,
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700"
                        >
                          <CornerDownLeft className="h-3 w-3" />
                          引用结论到主输入框
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
