import { useEffect, useState } from 'react'
import {
  Activity,
  Shield,
  Link2,
  ArrowRightLeft,
  Plus,
  Minimize2,
  Gauge,
} from 'lucide-react'
import type {
  AgentHealthInfo,
  AgentId,
  AgentQuotaInfo,
  TokenUsage,
} from '../types'
import { AGENTS, getAgentMeta } from '../types'

interface StatusHudProps {
  agentsHealth: Record<AgentId, AgentHealthInfo | undefined>
  quotasByAgent: Record<string, AgentQuotaInfo | undefined>
  activeAgent: AgentId
  activeSessionId?: string | null
  hasMessages: boolean
  totalUsage: TokenUsage
  onOpenQuota: () => void
  onOpenDoctor: () => void
  onOpenGovernance: () => void
  onNewThreadWithAgent: (id: AgentId) => void
  onHandoffToAgent: (id: AgentId) => void
  onCompactThread: () => void
}

function formatCountdown(
  resetAt: number | null,
  resetLabel: string | null,
): string {
  if (resetAt) {
    const diff = resetAt - Date.now()
    if (diff <= 0) return '已恢复'
    const mins = Math.floor(diff / 60000)
    const hours = Math.floor(mins / 60)
    const remMins = mins % 60
    if (hours >= 24) {
      const days = Math.floor(hours / 24)
      return `${days}天${hours % 24}h`
    }
    if (hours > 0) return `${hours}h${remMins}m`
    return `${Math.max(1, mins)}m`
  }
  return resetLabel ? `至${resetLabel}` : '受限'
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

/**
 * 底部常驻 Apple 风「健康、上下文水位与额度 HUD」
 * - 点击非当前 CLI 胶囊会弹出轻量菜单：可选「热交接当前对话」或「新建空白对话」，再也不误弃当前会话！
 * - 内置可视化上下文窗口进度条（% + 精确 Token + 费用 + 1 键压缩续聊）
 */
export function StatusHud({
  agentsHealth,
  quotasByAgent,
  activeAgent,
  activeSessionId,
  hasMessages,
  totalUsage,
  onOpenQuota,
  onOpenDoctor,
  onOpenGovernance,
  onNewThreadWithAgent,
  onHandoffToAgent,
  onCompactThread,
}: StatusHudProps) {
  const [, setTick] = useState(0)
  const [popoverAgent, setPopoverAgent] = useState<AgentId | null>(null)

  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 30000)
    return () => clearInterval(timer)
  }, [])

  const activeMeta = getAgentMeta(activeAgent)
  const usedContext = totalUsage.inputTokens || 0
  const totalTokens = (totalUsage.inputTokens || 0) + (totalUsage.outputTokens || 0)
  const contextPct = Math.min(
    100,
    Math.round((usedContext / Math.max(1, activeMeta.contextWindow)) * 100),
  )

  return (
    <footer className="relative z-20 flex h-8 shrink-0 items-center justify-between border-t border-stone-200/80 bg-[#F8F8F6] px-3.5 text-[11px] text-stone-500 select-none dark:border-zinc-800/90 dark:bg-zinc-950 dark:text-zinc-400">
      {/* 左侧：4 个本地 CLI 实时状态胶囊 + 轻量操作菜单 */}
      <div className="flex items-center gap-1.5">
        {AGENTS.map((agent) => {
          const info = agentsHealth[agent.id]
          const qInfo = quotasByAgent[agent.id]
          const isActive = activeAgent === agent.id
          const hasLiveQuotaOk =
            qInfo?.status === 'ok' &&
            typeof qInfo.headlinePercent === 'number' &&
            qInfo.headlinePercent > 0
          const isHealthLimited =
            Boolean(info?.rateLimited) &&
            Boolean(info?.resetAt && info.resetAt > Date.now())
          const isLimited =
            qInfo?.status === 'limited' || (!hasLiveQuotaOk && isHealthLimited)
          const isAvailable = Boolean(info?.available)
          const pct =
            typeof qInfo?.headlinePercent === 'number'
              ? qInfo.headlinePercent
              : null
          const resetAt =
            qInfo?.status === 'limited'
              ? qInfo.headlineResetAt || info?.resetAt || null
              : info?.resetAt || null

          return (
            <div key={agent.id} className="relative">
              <button
                type="button"
                onClick={() => {
                  if (isActive) {
                    onOpenQuota()
                    return
                  }
                  if (!hasMessages) {
                    onNewThreadWithAgent(agent.id)
                  } else {
                    setPopoverAgent((cur) => (cur === agent.id ? null : agent.id))
                  }
                }}
                title={
                  !isAvailable
                    ? `${agent.name} 未安装`
                    : isLimited
                      ? `${agent.name} 额度已满（点击查看重置时间）`
                      : pct !== null
                        ? `${agent.name} 剩余额度 ${pct}%（点击查看详情或切换）`
                        : `${agent.name} ${info?.version || ''}`
                }
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 transition ${
                  isActive
                    ? 'bg-white font-medium text-stone-800 ring-1 ring-stone-200/90 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700'
                    : 'hover:bg-stone-200/60 dark:hover:bg-zinc-800/70'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    !isAvailable
                      ? 'bg-stone-300 dark:bg-zinc-600'
                      : isLimited
                        ? 'bg-rose-500'
                        : pct !== null && pct <= 35
                          ? 'bg-amber-500'
                          : agent.dotClass
                  }`}
                />
                <span>{agent.shortLabel}</span>
                {pct !== null && (
                  <span
                    className={`font-mono text-[10px] ${
                      pct <= 10
                        ? 'font-semibold text-rose-600 dark:text-rose-400'
                        : pct <= 35
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {pct}%
                  </span>
                )}
                {isLimited && (
                  <span className="hidden sm:inline text-[10px] text-rose-600 dark:text-rose-400">
                    {formatCountdown(resetAt, info?.resetLabel ?? null)}
                  </span>
                )}
              </button>

              {popoverAgent === agent.id && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setPopoverAgent(null)}
                  />
                  <div className="absolute bottom-8 left-0 z-40 w-48 rounded-xl border border-stone-200 bg-white p-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
                    <button
                      type="button"
                      onClick={() => {
                        setPopoverAgent(null)
                        onHandoffToAgent(agent.id)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-700 hover:bg-indigo-50 hover:text-indigo-700 dark:text-zinc-200 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5 text-indigo-500" />
                      用 {agent.shortLabel} 热交接当前对话
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPopoverAgent(null)
                        onNewThreadWithAgent(agent.id)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <Plus className="h-3.5 w-3.5 text-stone-400" />
                      用 {agent.shortLabel} 新建对话
                    </button>
                  </div>
                </>
              )}
            </div>
          )
        })}
      </div>

      {/* 右侧：可视化上下文窗口进度条 + 续聊态 + 规则/MCP + CLI 体检 */}
      <div className="flex items-center gap-3">
        {activeSessionId && (
          <span
            title={`本机多轮会话 ID：${activeSessionId}`}
            className="hidden xl:inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"
          >
            <Link2 className="h-3 w-3" />
            多轮记忆
          </span>
        )}

        {/* 可视化上下文窗口水位条 + 一键压缩续聊 */}
        {totalTokens > 0 && (
          <div
            title={`上下文输入 ${usedContext.toLocaleString()} / ${formatTokens(activeMeta.contextWindow)} (${contextPct}%) · 累计输出 ${totalUsage.outputTokens.toLocaleString()}${typeof totalUsage.costUsd === 'number' ? ` · 估算 \$${totalUsage.costUsd.toFixed(4)}` : ''}`}
            className="inline-flex items-center gap-2"
          >
            <div className="hidden md:flex items-center gap-1.5">
              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-stone-200 dark:bg-zinc-800">
                <div
                  style={{ width: `${Math.max(4, contextPct)}%` }}
                  className={`h-full rounded-full transition-all ${
                    contextPct >= 80
                      ? 'bg-rose-500'
                      : contextPct >= 55
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                  }`}
                />
              </div>
              <span className="font-mono text-[10.5px] text-stone-600 dark:text-zinc-300">
                {formatTokens(totalTokens)}
                {typeof totalUsage.costUsd === 'number' && totalUsage.costUsd > 0
                  ? ` · $${totalUsage.costUsd.toFixed(3)}`
                  : ''}
              </span>
            </div>

            {hasMessages && (
              <button
                type="button"
                onClick={onCompactThread}
                title="把当前长对话压缩为精简摘要，开启低开销新上下文续聊"
                className="hidden lg:inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-stone-500 hover:bg-stone-200/70 hover:text-stone-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <Minimize2 className="h-2.5 w-2.5" />
                压缩
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onOpenQuota}
          title="查看 AGY / Codex / Claude / Gemini 订阅剩余额度与重置倒计时"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-stone-700 transition hover:bg-stone-200/70 hover:text-stone-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <Gauge className="h-3 w-3 text-indigo-500" />
          <span>额度状况</span>
        </button>

        <button
          type="button"
          onClick={onOpenGovernance}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-stone-200/70 hover:text-stone-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <Shield className="h-3 w-3" />
          <span className="hidden sm:inline">规则 / MCP</span>
        </button>

        <button
          type="button"
          onClick={onOpenDoctor}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-stone-200/70 hover:text-stone-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <Activity className="h-3 w-3 text-emerald-500" />
          <span>CLI 体检</span>
        </button>

        <span
          title="AI Desk 当前运行版本（确认桌面端与源码完全同步）"
          className="hidden sm:inline rounded bg-stone-200/70 px-1.5 py-0.5 font-mono text-[10px] text-stone-500 dark:bg-zinc-800 dark:text-zinc-400"
        >
          v0.3.0
        </span>

        <span className="hidden 2xl:inline text-[10px] text-stone-400 dark:text-zinc-600">
          100% 本地 · 零遥测
        </span>
      </div>
    </footer>
  )
}
