import { useEffect, useState } from 'react'
import {
  X,
  RefreshCw,
  Gauge,
  Clock,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Cpu,
  Info,
} from 'lucide-react'
import type { AgentQuotaInfo, QuotaSnapshot, Thread } from '../types'
import { getAgentMeta } from '../types'

interface QuotaModalProps {
  open: boolean
  onClose: () => void
  snapshot: QuotaSnapshot | null
  loading: boolean
  threads: Thread[]
  onRefresh: () => void
}

function formatCountdownFull(resetAt: number | null): string | null {
  if (!resetAt) return null
  const diff = resetAt - Date.now()
  if (diff <= 0) return '即将/已重置'
  const totalMins = Math.floor(diff / 60000)
  const days = Math.floor(totalMins / 1440)
  const hours = Math.floor((totalMins % 1440) / 60)
  const mins = totalMins % 60
  if (days > 0) return `${days}天 ${hours}小时后重置`
  if (hours > 0) return `${hours}小时 ${mins}分钟后重置`
  return `${Math.max(1, mins)}分钟后重置`
}

function formatResetClock(resetAt: number | null): string {
  if (!resetAt) return ''
  const d = new Date(resetAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function barColorClass(remainingPercent: number | null): string {
  if (remainingPercent === null) return 'bg-stone-300 dark:bg-zinc-600'
  if (remainingPercent <= 10) return 'bg-rose-500'
  if (remainingPercent <= 35) return 'bg-amber-500'
  return 'bg-emerald-500'
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

function StatusBadge({ item }: { item: AgentQuotaInfo }) {
  if (item.status === 'limited') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
        <AlertTriangle className="h-3 w-3" />
        额度已满 / 冷却中
      </span>
    )
  }
  if (item.status === 'unauthenticated') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
        <KeyRound className="h-3 w-3" />
        未登录
      </span>
    )
  }
  if (item.status === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        额度可用
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600 dark:bg-zinc-800 dark:text-zinc-300">
      <Info className="h-3 w-3" />
      {item.status === 'missing' ? '未安装' : item.status === 'error' ? '查询异常' : '已就绪'}
    </span>
  )
}

/**
 * 订阅额度与用量全景面板（Apple Battery + Antigravity Models & Usage 风格）
 * 全部展示本机官方 CLI 实时返回与本地会话快照的真实余量，绝不编造数据
 */
export function QuotaModal({
  open,
  onClose,
  snapshot,
  loading,
  threads,
  onRefresh,
}: QuotaModalProps) {
  const [, setTick] = useState(0)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const timer = setInterval(() => setTick((t) => t + 1), 30000)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      clearInterval(timer)
    }
  }, [open, onClose])

  if (!open) return null

  const items = snapshot?.items || []

  // 汇总本机 AI Desk 全部会话的累计 Token 统计
  const localTotals = threads.reduce(
    (acc, th) => {
      acc.input += th.totalUsage.inputTokens || 0
      acc.output += th.totalUsage.outputTokens || 0
      acc.thinking += th.totalUsage.thinkingTokens || 0
      acc.cost += th.totalUsage.costUsd || 0
      return acc
    },
    { input: 0, output: 0, thinking: 0, cost: 0 },
  )

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-[#FAF9F7] shadow-2xl dark:border-zinc-800 dark:bg-[#141417]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-stone-200/80 bg-white px-5 py-3.5 dark:border-zinc-800 dark:bg-[#18181B]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-stone-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
              <Gauge className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
                本地订阅额度与用量全景
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-zinc-400">
                {snapshot?.fetchedAt
                  ? `上次同步：${new Date(snapshot.fetchedAt).toLocaleTimeString()} · 数据 100% 来自本机官方 CLI`
                  : '正在同步本机订阅额度…'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {loading ? '同步中…' : '立即刷新'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 主体卡片列表 */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
          {items.length === 0 && loading ? (
            <div className="py-16 text-center text-xs text-stone-400">
              正在实时查询 AGY / Codex / Claude / Gemini 订阅额度…
            </div>
          ) : (
            items.map((item) => {
              const meta = getAgentMeta(item.agentId)
              return (
                <div
                  key={item.agentId}
                  className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs dark:border-zinc-800 dark:bg-[#18181B]"
                >
                  {/* 卡片头部 */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`} />
                      <span className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
                        {meta.name}
                      </span>
                      {item.planLabel && (
                        <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[10.5px] font-medium text-stone-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          {item.planLabel}
                        </span>
                      )}
                    </div>
                    <StatusBadge item={item} />
                  </div>

                  {/* 额度分组进度条（AGY 的 Gemini 组 + Claude/GPT 组；Codex 的 5h + 7d 窗口） */}
                  {item.groups.length > 0 && (
                    <div className="mt-3.5 space-y-3">
                      {item.groups.map((group) => (
                        <div
                          key={group.name}
                          className="rounded-xl border border-stone-100 bg-[#FAF9F7] p-3 dark:border-zinc-800/80 dark:bg-zinc-900/60"
                        >
                          <div className="mb-2">
                            <div className="text-xs font-semibold text-stone-800 dark:text-zinc-100">
                              {group.name}
                            </div>
                            {group.description && (
                              <div className="mt-0.5 text-[11px] text-stone-400 dark:text-zinc-500">
                                {group.description}
                              </div>
                            )}
                          </div>

                          <div className="space-y-2.5">
                            {group.buckets.map((bucket) => {
                              const pct = bucket.remainingPercent
                              const countdown = formatCountdownFull(bucket.resetAt)
                              const clockStr = formatResetClock(bucket.resetAt)
                              return (
                                <div key={bucket.id} className="space-y-1">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="font-medium text-stone-700 dark:text-zinc-200">
                                      {bucket.label}
                                    </span>
                                    <div className="flex items-center gap-2">
                                      {countdown && (
                                        <span
                                          title={clockStr ? `重置时间：${clockStr}` : undefined}
                                          className="inline-flex items-center gap-1 text-[11px] text-stone-400 dark:text-zinc-500"
                                        >
                                          <Clock className="h-3 w-3" />
                                          {countdown}
                                          {clockStr ? ` (${clockStr})` : ''}
                                        </span>
                                      )}
                                      <span
                                        className={`w-12 text-right font-mono font-semibold ${
                                          pct !== null && pct <= 10
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : pct !== null && pct <= 35
                                              ? 'text-amber-600 dark:text-amber-400'
                                              : 'text-emerald-600 dark:text-emerald-400'
                                        }`}
                                      >
                                        {pct !== null ? `${pct}%` : '—'}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="h-2 w-full overflow-hidden rounded-full bg-stone-200/80 dark:bg-zinc-800">
                                    <div
                                      style={{
                                        width: `${pct !== null ? Math.max(pct > 0 ? 3 : 0, Math.min(100, pct)) : 0}%`,
                                      }}
                                      className={`h-full rounded-full transition-all duration-300 ${barColorClass(pct)}`}
                                    />
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {item.error && (
                    <div className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                      {item.error}
                    </div>
                  )}

                  {item.note && (
                    <p className="mt-2.5 text-[11.5px] leading-relaxed text-stone-500 dark:text-zinc-400">
                      {item.note}
                    </p>
                  )}
                </div>
              )
            })
          )}

          {/* 本机 AI Desk 会话累计 Token 统计卡片 */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200/80 bg-white px-4 py-3 text-xs text-stone-600 dark:border-zinc-800 dark:bg-[#18181B] dark:text-zinc-300">
            <div className="flex items-center gap-2 font-medium">
              <Cpu className="h-4 w-4 text-indigo-500" />
              <span>AI Desk 本机历史会话累计统计（{threads.length} 条会话）</span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11.5px]">
              <span>输入 {formatTokens(localTotals.input)}</span>
              <span>输出 {formatTokens(localTotals.output)}</span>
              {localTotals.thinking > 0 && (
                <span>思考 {formatTokens(localTotals.thinking)}</span>
              )}
              {localTotals.cost > 0 && (
                <span className="text-emerald-600 dark:text-emerald-400">
                  ${localTotals.cost.toFixed(4)}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
