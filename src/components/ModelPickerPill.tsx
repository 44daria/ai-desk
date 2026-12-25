import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Check, RefreshCw, Sparkles, SlidersHorizontal, Gauge } from 'lucide-react'
import type {
  AgentId,
  AgentModelsCatalog,
  AgentQuotaInfo,
  ModelOption,
} from '../types'
import { getAgentMeta } from '../types'

const EFFORT_LABELS: Record<string, string> = {
  none: '关闭',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
  ultra: '极致',
  persistent: '持久',
}

interface ModelPickerPillProps {
  agentId: AgentId
  selectedModel: string | null | undefined
  selectedEffort: string | null | undefined
  catalog: AgentModelsCatalog | undefined
  quotaInfo?: AgentQuotaInfo
  loading: boolean
  align?: 'left' | 'right'
  onRefresh: () => void
  onOpenQuota?: () => void
  onChange: (nextModel: string | null, nextEffort: string | null) => void
}

function findMatchingOption(
  models: ModelOption[],
  selectedModel: string | null | undefined,
): ModelOption | null {
  if (!models.length) return null
  if (!selectedModel) return models[0]
  const direct = models.find((m) => m.id === selectedModel)
  if (direct) return direct
  const byEffortId = models.find(
    (m) =>
      m.effortModelIds &&
      Object.values(m.effortModelIds).includes(selectedModel),
  )
  return byEffortId || null
}

/**
 * 极简无边框「模型 + 思考强度」胶囊选择器（对标 Codex `Gemini Neon 极高 ⌄` 质感）
 * 实时读取本机 CLI 支持的真实模型与思考档位，切换后立即透传 `--model` / `--effort`
 */
export function ModelPickerPill({
  agentId,
  selectedModel,
  selectedEffort,
  catalog,
  quotaInfo,
  loading,
  align = 'right',
  onRefresh,
  onOpenQuota,
  onChange,
}: ModelPickerPillProps) {
  const [open, setOpen] = useState(false)
  const [customInput, setCustomInput] = useState('')
  const meta = getAgentMeta(agentId)

  const models = catalog?.models || []

  const matched = useMemo(
    () => findMatchingOption(models, selectedModel),
    [models, selectedModel],
  )

  const activeEffort = useMemo(() => {
    if (selectedEffort) return selectedEffort
    if (matched?.effortModelIds && selectedModel) {
      const hit = Object.entries(matched.effortModelIds).find(
        ([, v]) => v === selectedModel,
      )
      if (hit) return hit[0]
    }
    return catalog?.defaultEffort || matched?.efforts?.[matched.efforts.length - 1] || null
  }, [selectedEffort, matched, selectedModel, catalog?.defaultEffort])

  const displayModelName = matched
    ? matched.label
    : selectedModel && selectedModel !== 'default'
      ? selectedModel
      : `${meta.shortLabel} 默认模型`

  const displayEffortLabel =
    activeEffort && (matched?.efforts?.length || 0) > 0
      ? EFFORT_LABELS[activeEffort] || activeEffort
      : null

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const handleSelectModel = (opt: ModelOption) => {
    const nextEffort =
      activeEffort && opt.efforts.includes(activeEffort)
        ? activeEffort
        : opt.efforts.includes('xhigh')
          ? 'xhigh'
          : opt.efforts.includes('high')
            ? 'high'
            : opt.efforts[opt.efforts.length - 1] || null

    const concreteId =
      (nextEffort && opt.effortModelIds?.[nextEffort]) || opt.id
    onChange(concreteId, nextEffort)
    if (opt.efforts.length === 0) setOpen(false)
  }

  const handleSelectEffort = (effortKey: string) => {
    if (matched) {
      const concreteId = matched.effortModelIds?.[effortKey] || matched.id
      onChange(concreteId, effortKey)
    } else {
      onChange(selectedModel || null, effortKey)
    }
  }

  const availableEfforts = matched?.efforts || []

  return (
    <div className="relative">
      {/* 静息无边框极简胶囊：✦ Gemini Neon 极高 ⌄ */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`当前模型：${displayModelName}${displayEffortLabel ? ` · 思考强度：${displayEffortLabel}` : ''}\n点击切换模型或思考强度`}
        className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium transition ${
          open
            ? 'bg-stone-200/80 text-stone-950 dark:bg-zinc-800 dark:text-zinc-100'
            : 'text-stone-600 hover:bg-stone-200/60 hover:text-stone-950 dark:text-zinc-300 dark:hover:bg-zinc-800/85 dark:hover:text-zinc-100'
        }`}
      >
        <span
          className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full"
          style={{
            background:
              agentId === 'agy' || agentId === 'gemini'
                ? 'linear-gradient(135deg, #4285F4 0%, #34A853 45%, #FBBC05 75%, #EA4335 100%)'
                : meta.accentHex,
          }}
        >
          <Sparkles className="h-2 w-2 text-white" />
        </span>

        <span className="max-w-36 truncate text-stone-800 dark:text-zinc-200">
          {displayModelName}
        </span>

        {displayEffortLabel && (
          <span className="shrink-0 text-[11.5px] font-normal text-stone-400 dark:text-zinc-400">
            {displayEffortLabel}
          </span>
        )}

        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-stone-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {/* 向上弹出的模型与思考强度选择浮层 */}
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div
            className={`absolute bottom-full z-40 mb-2.5 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-stone-200/90 bg-white/98 shadow-2xl backdrop-blur-md dark:border-zinc-700/85 dark:bg-[#16161A]/98 ${
              align === 'right' ? 'right-0' : 'left-0'
            }`}
          >
            {/* 头部 */}
            <div className="flex items-center justify-between border-b border-stone-100 px-3.5 py-2.5 dark:border-zinc-800/90">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800 dark:text-zinc-100">
                <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                <span>{meta.name} · 模型与思考深度</span>
              </div>
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                title="重新实时拉取本机 CLI 可用模型列表"
                className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* 思考强度（Reasoning Effort）分段控制条 */}
            {availableEfforts.length > 0 && (
              <div className="border-b border-stone-100 bg-stone-50/70 px-3 py-2.5 dark:border-zinc-800/90 dark:bg-zinc-900/60">
                <div className="mb-1.5 flex items-center gap-1 text-[10.5px] font-medium text-stone-500 dark:text-zinc-400">
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>思考强度（Reasoning Effort）</span>
                </div>
                <div className="flex flex-wrap gap-1 rounded-xl bg-stone-200/60 p-0.5 dark:bg-zinc-900">
                  {availableEfforts.map((eff) => {
                    const isSelected = activeEffort === eff
                    return (
                      <button
                        key={eff}
                        type="button"
                        onClick={() => handleSelectEffort(eff)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                          isSelected
                            ? 'bg-stone-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-900'
                            : 'text-stone-600 hover:bg-white/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                        }`}
                      >
                        {EFFORT_LABELS[eff] || eff}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* 模型列表 */}
            <div className="max-h-60 overflow-y-auto p-1.5">
              {loading && models.length === 0 ? (
                <div className="py-6 text-center text-xs text-stone-400">
                  正在实时读取本机 {meta.commandName} 模型目录…
                </div>
              ) : models.length === 0 ? (
                <div className="py-5 text-center text-xs text-stone-400">
                  使用该 CLI 默认模型（可在下方手动输入模型 ID）
                </div>
              ) : (
                models.map((opt) => {
                  const isCurrent = matched?.id === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectModel(opt)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                        isCurrent
                          ? 'bg-stone-100 font-semibold text-stone-900 dark:bg-zinc-800/90 dark:text-zinc-100'
                          : 'text-stone-700 hover:bg-stone-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{opt.label}</div>
                        <div className="truncate font-mono text-[10px] text-stone-400 dark:text-zinc-500">
                          {opt.id}
                        </div>
                      </div>
                      {isCurrent && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                      )}
                    </button>
                  )
                })
              )}
            </div>

            {/* 内嵌当前 CLI 实时额度余量摘要条 */}
            {quotaInfo && quotaInfo.groups.length > 0 && (
              <div className="border-t border-stone-100 bg-stone-50/80 px-3 py-2 dark:border-zinc-800/90 dark:bg-zinc-900/70">
                <div className="mb-1.5 flex items-center justify-between text-[10.5px]">
                  <span className="inline-flex items-center gap-1 font-medium text-stone-500 dark:text-zinc-400">
                    <Gauge className="h-3 w-3 text-indigo-500" />
                    当前订阅余量
                  </span>
                  {onOpenQuota && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false)
                        onOpenQuota()
                      }}
                      className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      查看全部额度 →
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {quotaInfo.groups.map((g) => (
                    <div key={g.name} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[10.5px] text-stone-600 dark:text-zinc-300">
                        <span className="truncate font-medium">{g.name}</span>
                        <span className="font-mono text-[10px]">
                          {g.buckets
                            .map(
                              (b) =>
                                `${b.window === '5h' ? '5h' : b.window === 'weekly' ? '周' : b.window} ${b.remainingPercent !== null ? `${Math.round(b.remainingPercent)}%` : '—'}`,
                            )
                            .join(' · ')}
                        </span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-stone-200 dark:bg-zinc-800">
                        {(() => {
                          const p =
                            g.buckets.find((b) => b.window === '5h')?.remainingPercent ??
                            g.buckets[0]?.remainingPercent ??
                            0
                          return (
                            <div
                              style={{ width: `${Math.max(p > 0 ? 4 : 0, Math.min(100, p))}%` }}
                              className={`h-full rounded-full ${
                                p <= 10
                                  ? 'bg-rose-500'
                                  : p <= 35
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                              }`}
                            />
                          )
                        })()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 自定义模型 ID 兜底输入 */}
            <div className="flex items-center gap-1.5 border-t border-stone-100 bg-stone-50/50 px-2.5 py-2 dark:border-zinc-800/90 dark:bg-zinc-900/50">
              <input
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && customInput.trim()) {
                    onChange(customInput.trim(), activeEffort)
                    setCustomInput('')
                    setOpen(false)
                  }
                }}
                placeholder="或输入自定义模型 ID 回车生效…"
                className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] outline-none focus:border-stone-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
              {customInput.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    onChange(customInput.trim(), activeEffort)
                    setCustomInput('')
                    setOpen(false)
                  }}
                  className="rounded-lg bg-stone-900 px-2 py-1 text-[10.5px] font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                >
                  应用
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
