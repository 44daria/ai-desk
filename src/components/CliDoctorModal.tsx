import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  Shield,
  Terminal,
  X,
  XCircle,
  Zap,
} from 'lucide-react'
import type { AgentHealthInfo, AgentId, PingResult } from '../types'
import { AGENTS } from '../types'

export interface CliDoctorModalProps {
  open: boolean
  onClose: () => void
  workspace: string
  agentsHealth: Record<AgentId, AgentHealthInfo | undefined>
  onHealthUpdated: (list: AgentHealthInfo[]) => void
}

const RUNTIME_BADGE_MAP: Record<
  NonNullable<AgentHealthInfo['runtimeKind']>,
  { label: string; tip: string; className: string }
> = {
  'native-exe': {
    label: '原生 EXE',
    tip: 'Windows 原生可执行文件直调，无中间包装壳层，低延迟且不受 cmd.exe 限制',
    className:
      'border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
  'node-script': {
    label: '直调 Node 脚本',
    tip: '已自动剥离 Windows .cmd 包装脚本，直调 node.exe + JS 入口，彻底绕开 8KB 命令行上限与引号转义问题',
    className:
      'border-indigo-200/90 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300',
  },
  'cmd-shim': {
    label: 'CMD 包装',
    tip: '通过 Windows cmd.exe 包装脚本兼容调用',
    className:
      'border-amber-200/90 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
  },
  'api-direct': {
    label: 'API 直连',
    tip: '直接读取本机环境变量 process.env.GEMINI_API_KEY 通过官方 REST SSE 接口进行图文多模态对话',
    className:
      'border-sky-200/90 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300',
  },
}

function getAvailabilityBadge(health: AgentHealthInfo | undefined): {
  label: string
  className: string
  icon: 'ok' | 'warn' | 'error' | 'missing'
} {
  if (!health || !health.available) {
    return {
      label: '未检测到',
      className:
        'border-stone-200 bg-stone-100 text-stone-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400',
      icon: 'missing',
    }
  }
  if (health.rateLimited) {
    return {
      label: '额度冷却中',
      className:
        'border-amber-200/90 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300',
      icon: 'warn',
    }
  }
  if (health.lastStatus === 'error') {
    return {
      label: '最近异常',
      className:
        'border-rose-200/90 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300',
      icon: 'error',
    }
  }
  if (health.lastStatus === 'healthy') {
    return {
      label: '已测通',
      className:
        'border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300',
      icon: 'ok',
    }
  }
  return {
    label: '已就绪',
    className:
      'border-teal-200/90 bg-teal-50 text-teal-700 dark:border-teal-500/35 dark:bg-teal-500/15 dark:text-teal-300',
    icon: 'ok',
  }
}

export function CliDoctorModal({
  open,
  onClose,
  workspace,
  agentsHealth,
  onHealthUpdated,
}: CliDoctorModalProps) {
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [pingingMap, setPingingMap] = useState<Partial<Record<AgentId, boolean>>>({})
  const [pingResults, setPingResults] = useState<Partial<Record<AgentId, PingResult>>>({})

  const onHealthUpdatedRef = useRef(onHealthUpdated)
  onHealthUpdatedRef.current = onHealthUpdated

  const scanSeqRef = useRef(0)

  const runFullScan = useCallback(async () => {
    const bridge = window.aiDesk
    if (!bridge) {
      setScanError('当前非 Electron 桌面运行环境，无法探测本机 CLI。')
      return
    }
    const seq = ++scanSeqRef.current
    setScanning(true)
    setScanError(null)
    try {
      const list = await bridge.diagnoseAgents()
      if (seq === scanSeqRef.current) {
        onHealthUpdatedRef.current(list)
      }
    } catch (err) {
      if (seq === scanSeqRef.current) {
        setScanError(err instanceof Error ? err.message : 'CLI 全面扫描失败')
      }
    } finally {
      if (seq === scanSeqRef.current) {
        setScanning(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void runFullScan()
  }, [open, runFullScan])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  const handlePingAgent = async (agentId: AgentId) => {
    const bridge = window.aiDesk
    if (!bridge || pingingMap[agentId]) return

    setPingingMap((prev) => ({ ...prev, [agentId]: true }))
    try {
      const result = await bridge.pingAgent(agentId, workspace)
      setPingResults((prev) => ({ ...prev, [agentId]: result }))
      try {
        const refreshed = await bridge.checkAgents()
        onHealthUpdatedRef.current(refreshed)
      } catch {
        // 保留已拿到的 ping 结果，不覆盖错误提示
      }
    } catch (err) {
      setPingResults((prev) => ({
        ...prev,
        [agentId]: {
          ok: false,
          agentId,
          elapsedMs: 0,
          error: err instanceof Error ? err.message : '真机测活调用失败',
        },
      }))
    } finally {
      setPingingMap((prev) => ({ ...prev, [agentId]: false }))
    }
  }

  if (!open) return null

  const readyCount = AGENTS.filter((a) => agentsHealth[a.id]?.available).length

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/35 p-4 backdrop-blur-[3px] dark:bg-black/60"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="cli-doctor-modal-title"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-2xl shadow-stone-900/15 dark:border-zinc-800 dark:bg-[#131316] dark:shadow-black/60"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-200/80 bg-stone-50/75 px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-200/80 bg-indigo-50 text-indigo-600 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
              <Activity className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2
                  id="cli-doctor-modal-title"
                  className="text-[15px] font-semibold tracking-tight text-stone-900 dark:text-zinc-100"
                >
                  本机 CLI 体检医生
                </h2>
                <span className="rounded-full border border-stone-200/90 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  已就绪 {readyCount} / {AGENTS.length}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
                检测 Windows 原生解壳链路、版本号、冷却额度，并支持一键真机 PONG 测活
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void window.aiDesk?.openLogFile?.()}
              title="在资源管理器中定位滚动运行日志 runtime.log"
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200/90 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 shadow-2xs transition hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <FileText className="h-3.5 w-3.5 text-stone-500" />
              <span>运行日志</span>
            </button>

            <button
              type="button"
              disabled={scanning}
              onClick={() => void runFullScan()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200/90 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 shadow-2xs transition hover:bg-stone-100 disabled:opacity-55 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${scanning ? 'animate-spin text-indigo-500' : ''}`}
              />
              <span>{scanning ? '全面扫描中...' : '重新全面扫描'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-200/70 hover:text-stone-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* 主体卡片网格 */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {scanError && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{scanError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {AGENTS.map((agent) => {
              const health = agentsHealth[agent.id]
              const availability = getAvailabilityBadge(health)
              const runtimeBadge = health?.runtimeKind
                ? RUNTIME_BADGE_MAP[health.runtimeKind]
                : null
              const isPinging = Boolean(pingingMap[agent.id])
              const pingResult = pingResults[agent.id]

              return (
                <div
                  key={agent.id}
                  className="flex flex-col justify-between rounded-xl border border-stone-200/90 bg-stone-50/45 p-4 transition hover:border-stone-300/90 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
                >
                  <div>
                    {/* 卡片头部：名称 + 可用状态 */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-white dark:ring-zinc-900 ${agent.dotClass}`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-stone-900 dark:text-zinc-100">
                              {agent.name}
                            </span>
                            <span className="rounded bg-stone-200/70 px-1.5 py-0.5 font-mono text-[10.5px] text-stone-600 dark:bg-zinc-800 dark:text-zinc-400">
                              {agent.commandName}
                            </span>
                          </div>
                          <p className="truncate text-[11.5px] text-stone-500 dark:text-zinc-400">
                            {agent.subtitle}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${availability.className}`}
                      >
                        {availability.icon === 'ok' && (
                          <CheckCircle2 className="h-3 w-3" />
                        )}
                        {availability.icon === 'warn' && (
                          <Clock className="h-3 w-3" />
                        )}
                        {availability.icon === 'error' && (
                          <XCircle className="h-3 w-3" />
                        )}
                        {availability.label}
                      </span>
                    </div>

                    {/* 元信息区：版本、解壳运行方式、路径 */}
                    <div className="mt-3.5 space-y-2 rounded-lg border border-stone-200/75 bg-white/90 px-3 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/50">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-stone-400 dark:text-zinc-500">
                          <Terminal className="h-3.5 w-3.5" />
                          版本
                        </span>
                        <span
                          title={health?.version || undefined}
                          className="max-w-[200px] truncate font-mono text-[11.5px] text-stone-700 dark:text-zinc-300"
                        >
                          {health?.version ||
                            (health?.available ? '暂未探测到版本号' : '—')}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-stone-400 dark:text-zinc-500">
                          <Cpu className="h-3.5 w-3.5" />
                          运行链路
                        </span>
                        {runtimeBadge ? (
                          <span
                            title={runtimeBadge.tip}
                            className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${runtimeBadge.className}`}
                          >
                            {runtimeBadge.label}
                          </span>
                        ) : (
                          <span className="text-[11.5px] text-stone-400 dark:text-zinc-500">
                            —
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="shrink-0 text-stone-400 dark:text-zinc-500">
                          解析路径
                        </span>
                        {health?.path ? (
                          <div className="flex min-w-0 items-center gap-1">
                            <span
                              title={health.path}
                              className="truncate font-mono text-[11px] text-stone-600 dark:text-zinc-400"
                            >
                              {health.path}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void window.aiDesk?.openInExplorer(health.path!)
                              }
                              title="在资源管理器中打开所在位置"
                              className="shrink-0 rounded p-0.5 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                            >
                              <FolderOpen className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-stone-400 dark:text-zinc-500">
                            未在 PATH 中找到
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 限流 / 冷却预警条 */}
                    {health?.rateLimited && (
                      <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-200/90 bg-amber-50/90 px-3 py-2 text-[11.5px] text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-medium">
                            订阅额度冷却中
                            {health.resetLabel ? ` · 预计重置：${health.resetLabel}` : ''}
                          </div>
                          {health.lastMessage && (
                            <p className="line-clamp-2 break-words text-[11px] opacity-85">
                              {health.lastMessage}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 真机 Ping 实时反馈区 */}
                    {pingResult && (
                      <div
                        className={`mt-2.5 rounded-lg border px-3 py-2 text-[11.5px] ${
                          pingResult.ok
                            ? 'border-emerald-200/90 bg-emerald-50/85 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                            : 'border-rose-200/90 bg-rose-50/85 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
                        }`}
                      >
                        {pingResult.ok ? (
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-1.5">
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span className="break-words">
                                真机回复：
                                <code className="rounded bg-emerald-100/80 px-1 py-0.5 font-mono text-[11px] dark:bg-emerald-500/20">
                                  {pingResult.reply || 'PONG'}
                                </code>
                              </span>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] font-semibold">
                              {pingResult.elapsedMs} ms
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-start gap-1.5">
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2 font-medium">
                                <span>测活失败</span>
                                {pingResult.elapsedMs > 0 && (
                                  <span className="font-mono text-[11px] opacity-80">
                                    {pingResult.elapsedMs} ms
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 line-clamp-3 break-words text-[11px] opacity-90">
                                {pingResult.error || '未知错误'}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 底部操作条：上次延迟 + 一键真机 Ping 测活 */}
                  <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-stone-200/70 pt-3 dark:border-zinc-800/80">
                    <div className="text-[11px] text-stone-400 dark:text-zinc-500">
                      {health?.lastLatencyMs ? (
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock className="h-3 w-3" />
                          上次延迟 {health.lastLatencyMs} ms
                        </span>
                      ) : (
                        <span>{health?.available ? '尚未进行真机测活' : '请先安装并登录此 CLI'}</span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={!health?.available || isPinging}
                      onClick={() => void handlePingAgent(agent.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200/90 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                    >
                      {isPinging ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                          <span>测活中...</span>
                        </>
                      ) : (
                        <>
                          <Zap className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
                          <span>真机 Ping 测活</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* 底部隐私承诺注脚 */}
        <div className="flex items-center justify-between gap-3 border-t border-stone-200/80 bg-stone-50/75 px-5 py-3 text-xs text-stone-500 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400">
          <div className="flex items-center gap-2">
            <Shield className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>100% 本地直连你已登录的订阅 CLI，不经过第三方代理，零遥测。</span>
          </div>
          <span className="hidden sm:inline shrink-0 font-mono text-[10.5px] text-stone-400 dark:text-zinc-500">
            ESC 关闭
          </span>
        </div>
      </div>
    </div>
  )
}
