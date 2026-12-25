import { useState } from 'react'
import {
  Trophy,
  Square,
  Clock,
  Cpu,
  AlertTriangle,
  Sparkles,
  Check,
  Copy,
  Trash2,
  Scale,
  GitFork,
  Loader2,
  FileText,
  ChevronDown,
  ChevronRight,
  Wrench,
} from 'lucide-react'
import type {
  AgentId,
  ArtifactItem,
  AttachmentItem,
  ChatMessage,
} from '../types'
import { AGENTS, getAgentMeta } from '../types'
import { MarkdownRenderer } from './MarkdownRenderer'
import { DiffViewer } from './studio/DiffViewer'

export interface ArenaSlotState {
  agentId: AgentId
  requestId: string | null
  message: ChatMessage | null
  sessionId?: string | null
  isolatedCwd?: string | null
  isolatedIsWorktree?: boolean
  isolatedDiff?: string
}

export interface CouncilJudgeState {
  status: 'idle' | 'streaming' | 'done' | 'error'
  judgeAgentId: AgentId
  content: string
  errorText?: string
  elapsedMs?: number
}

interface ArenaViewProps {
  selectedAgents: AgentId[]
  slots: Partial<Record<AgentId, ArenaSlotState>>
  isolatedCoding: boolean
  lastPrompt: string
  lastAttachments: AttachmentItem[]
  judgeState: CouncilJudgeState
  darkMode: boolean
  onToggleIsolatedCoding: () => void
  onToggleContestant: (id: AgentId) => void
  onStopAgent: (id: AgentId) => void
  onPromoteWinner: (agentId: AgentId) => void
  onRunCouncilJudge: (judgeAgentId: AgentId) => void
  onPromoteJudgeSynthesis: () => void
  onClearArena: () => void
  onOpenArtifact: (artifact: ArtifactItem) => void
  onOpenLightbox: (img: { src: string; title: string; localPath?: string }) => void
}

/**
 * 旗舰多 AI 并行竞技场（Arena Mode）：
 * - 支持「只读方案竞速」与「隔离沙箱并行编码（自动为每位选手建独立 Git Worktree / 临时隔离目录并对比 Diff！）」
 * - 实时呈现思考/工具步骤、限流状态与多模态图片缩略图
 * - 内置「多模型综合裁决（Council Judge）」一键融合各家所长并转为正式会话
 */
export function ArenaView({
  selectedAgents,
  slots,
  isolatedCoding,
  lastPrompt,
  lastAttachments,
  judgeState,
  darkMode,
  onToggleIsolatedCoding,
  onToggleContestant,
  onStopAgent,
  onPromoteWinner,
  onRunCouncilJudge,
  onPromoteJudgeSynthesis,
  onClearArena,
  onOpenArtifact,
  onOpenLightbox,
}: ArenaViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [judgeAgent, setJudgeAgent] = useState<AgentId>('agy')
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({})

  const completedCount = selectedAgents.filter(
    (id) => slots[id]?.message?.content && !slots[id]?.requestId,
  ).length

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1400)
    } catch {
      // ignore
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-[#0D0D10]">
      {/* 参赛选手 + 隔离编码模式 + 综合裁决控制条 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-stone-200/80 bg-[#FAF9F7] px-4 py-2 dark:border-zinc-800 dark:bg-zinc-900/50">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-stone-500 dark:text-zinc-400">
            选手（2~3）：
          </span>
          {AGENTS.map((a) => {
            const active = selectedAgents.includes(a.id)
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => onToggleContestant(a.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition ${
                  active
                    ? a.badgeClass
                    : 'border-stone-200/80 bg-white text-stone-500 hover:bg-stone-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${a.dotClass}`} />
                {a.shortLabel}
              </button>
            )
          })}

          {/* 隔离并行编码开关 */}
          <button
            type="button"
            onClick={onToggleIsolatedCoding}
            title="开启后，每位参赛 AI 将在独立 Git Worktree（或临时沙箱）中并行写代码并产出独立 Diff，胜出后一键合并回主目录！"
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              isolatedCoding
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
            }`}
          >
            <GitFork className="h-3.5 w-3.5" />
            {isolatedCoding ? '隔离并行编码：已开启' : '只读竞速（点击开隔离编码）'}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {/* 多模型综合裁决按钮 */}
          {completedCount >= 2 && (
            <div className="flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50/70 px-1.5 py-0.5 dark:border-indigo-500/30 dark:bg-indigo-500/10">
              <select
                value={judgeAgent}
                onChange={(e) => setJudgeAgent(e.target.value as AgentId)}
                className="bg-transparent px-1 text-[11px] font-medium text-indigo-800 outline-none dark:text-indigo-200"
              >
                {AGENTS.map((a) => (
                  <option key={a.id} value={a.id}>
                    裁判：{a.shortLabel}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={judgeState.status === 'streaming'}
                onClick={() => onRunCouncilJudge(judgeAgent)}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {judgeState.status === 'streaming' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Scale className="h-3 w-3" />
                )}
                综合裁决
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClearArena}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-stone-500 transition hover:bg-stone-200/60 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <Trash2 className="h-3.5 w-3.5" />
            重置
          </button>
        </div>
      </div>

      {/* 本轮出题条（带真实多模态图片缩略图与文件芯片） */}
      {lastPrompt && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-stone-100 bg-white px-5 py-2 text-xs text-stone-700 dark:border-zinc-800/80 dark:bg-[#0D0D10] dark:text-zinc-300">
          <span className="rounded-md bg-stone-100 px-1.5 py-0.5 font-medium text-stone-500 dark:bg-zinc-800 dark:text-zinc-400">
            本轮考题
          </span>
          <span className="font-medium">{lastPrompt}</span>
          {lastAttachments.map((att) => {
            const src = att.assetUrl || att.previewDataUrl
            if (att.kind === 'image' && src) {
              return (
                <button
                  key={att.id}
                  type="button"
                  onClick={() =>
                    onOpenLightbox({ src, title: att.name, localPath: att.path })
                  }
                  className="overflow-hidden rounded-lg border border-stone-200 dark:border-zinc-700"
                >
                  <img src={src} alt={att.name} className="h-7 w-10 object-cover" />
                </button>
              )
            }
            return (
              <span
                key={att.id}
                className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10.5px] dark:border-zinc-700 dark:bg-zinc-900"
              >
                <FileText className="h-3 w-3 text-stone-400" />
                {att.name}
              </span>
            )
          })}
        </div>
      )}

      {/* 多模型综合裁决结果卡片（Council Judge） */}
      {judgeState.status !== 'idle' && (
        <div className="max-h-64 shrink-0 overflow-y-auto border-b border-indigo-200/80 bg-indigo-50/40 px-5 py-3 dark:border-indigo-500/30 dark:bg-indigo-950/20">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
              <Scale className="h-4 w-4 text-indigo-500" />
              <span>
                多模型综合裁决（{getAgentMeta(judgeState.judgeAgentId).name} 融合终版）
              </span>
              {judgeState.status === 'streaming' && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
              )}
            </div>
            {judgeState.status === 'done' && judgeState.content && (
              <button
                type="button"
                onClick={onPromoteJudgeSynthesis}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700"
              >
                <Trophy className="h-3 w-3" />
                采纳综合方案转为正式会话
              </button>
            )}
          </div>
          {judgeState.content ? (
            <MarkdownRenderer
              content={judgeState.content}
              darkMode={darkMode}
              isStreaming={judgeState.status === 'streaming'}
              onOpenArtifact={onOpenArtifact}
            />
          ) : judgeState.status === 'streaming' ? (
            <div className="text-xs text-indigo-600/80">
              正在交叉对比全部选手的答案与 Diff，提炼最优综合方案…
            </div>
          ) : null}
          {judgeState.errorText && (
            <div className="mt-1 text-xs text-rose-600">{judgeState.errorText}</div>
          )}
        </div>
      )}

      {/* 多列同步流式竞技画布 */}
      <div
        className={`grid min-h-0 flex-1 divide-x divide-stone-200/80 dark:divide-zinc-800 ${
          selectedAgents.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'
        }`}
      >
        {selectedAgents.map((agentId) => {
          const meta = getAgentMeta(agentId)
          const slot = slots[agentId]
          const msg = slot?.message
          const isRunning = Boolean(slot?.requestId)
          const tokens =
            (msg?.usage?.inputTokens || 0) + (msg?.usage?.outputTokens || 0)
          const showDiff = Boolean(expandedDiffs[agentId])

          return (
            <div key={agentId} className="flex min-h-0 min-w-0 flex-col">
              <div className="flex h-11 shrink-0 items-center justify-between border-b border-stone-100 bg-stone-50/50 px-3.5 dark:border-zinc-800/80 dark:bg-zinc-900/30">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass} ${
                      isRunning ? 'animate-pulse' : ''
                    }`}
                  />
                  <span className="truncate text-xs font-semibold text-stone-800 dark:text-zinc-100">
                    {meta.name}
                  </span>
                  {typeof msg?.elapsedMs === 'number' && !isRunning && (
                    <span className="inline-flex items-center gap-0.5 text-[10.5px] text-stone-400">
                      <Clock className="h-3 w-3" />
                      {(msg.elapsedMs / 1000).toFixed(1)}s
                    </span>
                  )}
                  {tokens > 0 && (
                    <span className="hidden xl:inline-flex items-center gap-0.5 font-mono text-[10.5px] text-stone-400">
                      <Cpu className="h-3 w-3" />
                      {tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : tokens}
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {isRunning ? (
                    <button
                      type="button"
                      onClick={() => onStopAgent(agentId)}
                      className="inline-flex items-center gap-1 rounded-md bg-stone-200/80 px-2 py-0.5 text-[11px] font-medium text-stone-700 hover:bg-stone-300 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      停止
                    </button>
                  ) : msg?.content ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleCopy(agentId, msg.content)}
                        className="rounded-md p-1 text-stone-400 hover:bg-stone-200/60 hover:text-stone-700 dark:hover:bg-zinc-800"
                      >
                        {copiedId === agentId ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onPromoteWinner(agentId)}
                        className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-2 py-1 text-[11px] font-medium text-white shadow-2xs transition hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
                      >
                        <Trophy className="h-3 w-3 text-amber-400 dark:text-amber-600" />
                        {slot?.isolatedDiff?.trim() ? '采纳并合并' : '采纳胜出'}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {!msg ? (
                  <div className="flex h-full flex-col items-center justify-center text-center text-xs text-stone-400 dark:text-zinc-500">
                    <Sparkles className="mb-2 h-5 w-5 opacity-50" />
                    <p>
                      在下方发问，{meta.shortLabel} 将
                      {isolatedCoding ? '在独立隔离目录中并行编码' : '与其他选手同步竞速'}
                    </p>
                  </div>
                ) : (
                  <>
                    {/* 实时工具与思考轨迹条（不再盲等！） */}
                    {msg.steps && msg.steps.length > 0 && (
                      <div className="rounded-xl border border-stone-200/80 bg-stone-50/70 px-2.5 py-1.5 text-[11px] text-stone-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                        <div className="flex items-center gap-1.5 font-medium">
                          <Wrench className="h-3 w-3 text-indigo-500" />
                          <span>
                            {msg.steps.length} 个执行步骤 · 最新：
                            {msg.steps[msg.steps.length - 1].title}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* 隔离并行编码产生的独立 Diff 预览 */}
                    {slot?.isolatedDiff && slot.isolatedDiff.trim() && (
                      <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-2 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDiffs((p) => ({ ...p, [agentId]: !p[agentId] }))
                          }
                          className="flex w-full items-center justify-between text-xs font-medium text-emerald-800 dark:text-emerald-200"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {showDiff ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            隔离区已产生代码变更（点此对比 Diff）
                          </span>
                        </button>
                        {showDiff && (
                          <div className="mt-2">
                            <DiffViewer patch={slot.isolatedDiff} maxHeightClass="max-h-60" />
                          </div>
                        )}
                      </div>
                    )}

                    {msg.content ? (
                      <div>
                        <MarkdownRenderer
                          content={msg.content}
                          darkMode={darkMode}
                          isStreaming={isRunning}
                          onOpenArtifact={onOpenArtifact}
                        />
                        {isRunning && (
                          <span className="ml-1 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-stone-400 align-middle" />
                        )}
                      </div>
                    ) : isRunning ? (
                      <div className="flex items-center gap-1.5 py-2 text-xs text-stone-400">
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-stone-400" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-stone-400 [animation-delay:120ms]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-stone-400 [animation-delay:240ms]" />
                        <span>{meta.shortLabel} 正在高速作答…</span>
                      </div>
                    ) : null}

                    {msg.errorText && (
                      <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/80 p-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="whitespace-pre-wrap">{msg.errorText}</span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
