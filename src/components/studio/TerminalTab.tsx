import { useState } from 'react'
import {
  Terminal,
  Play,
  Loader2,
  Trash2,
  Copy,
  Check,
  Search,
  Radio,
} from 'lucide-react'

interface ConsoleEntry {
  id: string
  command: string
  stdout: string
  stderr: string
  exitCode: number | null
  elapsedMs?: number
  createdAt: number
}

interface TerminalTabProps {
  workspace: string
  rawLogs: string[]
  onClearLogs: () => void
  onTrackBackgroundCommand: (
    commandLine: string,
    cwd: string,
  ) => Promise<{
    ok: boolean
    stdout: string
    stderr: string
    exitCode: number | null
    elapsedMs?: number
  }>
}

const PRESET_COMMANDS = [
  'git status -sb',
  'git log -n 5 --oneline',
  'npm run build',
  'claude auth status',
  'Get-ChildItem | Select-Object Name, Length',
]

/**
 * 「终端」工作台：整合「工作区快捷命令行控制台」+「底层 CLI 实时原始事件流」
 */
export function TerminalTab({
  workspace,
  rawLogs,
  onClearLogs,
  onTrackBackgroundCommand,
}: TerminalTabProps) {
  const [subTab, setSubTab] = useState<'console' | 'stream'>('console')
  const [cmdInput, setCmdInput] = useState('')
  const [running, setRunning] = useState(false)
  const [history, setHistory] = useState<ConsoleEntry[]>([])
  const [logFilter, setLogFilter] = useState('')
  const [copied, setCopied] = useState(false)

  const runCommand = async (rawCmd: string) => {
    const cmd = rawCmd.trim()
    if (!cmd || running || !workspace) return
    setRunning(true)
    setCmdInput('')
    try {
      const res = await onTrackBackgroundCommand(cmd, workspace)
      setHistory((prev) => [
        {
          id: `cmd-${Date.now()}`,
          command: cmd,
          stdout: res.stdout,
          stderr: res.stderr,
          exitCode: res.exitCode,
          elapsedMs: res.elapsedMs,
          createdAt: Date.now(),
        },
        ...prev.slice(0, 29),
      ])
    } finally {
      setRunning(false)
    }
  }

  const filteredLogs = logFilter.trim()
    ? rawLogs.filter((l) => l.toLowerCase().includes(logFilter.toLowerCase()))
    : rawLogs

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(filteredLogs.join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      // ignore
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 二级切换 */}
      <div className="flex shrink-0 items-center justify-between border-b border-stone-200/80 px-3 py-2 dark:border-zinc-800">
        <div className="inline-flex rounded-xl bg-stone-200/60 p-0.5 text-xs dark:bg-zinc-900">
          <button
            type="button"
            onClick={() => setSubTab('console')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
              subTab === 'console'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            快捷终端
          </button>
          <button
            type="button"
            onClick={() => setSubTab('stream')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
              subTab === 'stream'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400'
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            CLI 原始流
            {rawLogs.length > 0 && (
              <span className="rounded-full bg-stone-100 px-1.5 text-[10px] text-stone-600 dark:bg-zinc-700 dark:text-zinc-300">
                {rawLogs.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {subTab === 'console' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
          {/* 常用预设指令 */}
          <div className="flex flex-wrap gap-1.5">
            {PRESET_COMMANDS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={running}
                onClick={() => void runCommand(preset)}
                className="rounded-lg border border-stone-200/90 bg-white px-2 py-1 font-mono text-[10.5px] text-stone-600 transition hover:border-stone-300 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                {preset}
              </button>
            ))}
          </div>

          {/* 输入执行栏 */}
          <div className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 dark:border-zinc-700 dark:bg-zinc-900">
            <span className="font-mono text-xs font-semibold text-indigo-500">$</span>
            <input
              type="text"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runCommand(cmdInput)
              }}
              placeholder="在当前工作目录运行 PowerShell 命令…"
              className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none dark:text-zinc-100"
            />
            <button
              type="button"
              disabled={!cmdInput.trim() || running}
              onClick={() => void runCommand(cmdInput)}
              className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-stone-700 disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {running ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              运行
            </button>
          </div>

          {/* 历史结果列表 */}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
            {history.length === 0 ? (
              <div className="rounded-xl border border-stone-200/80 bg-white p-6 text-center text-xs text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/50">
                点击上方预设命令或直接输入命令，即可在不离开 AI Desk 的情况下完成构建、测试或 CLI 体检。
              </div>
            ) : (
              history.map((item) => (
                <div
                  key={item.id}
                  className="overflow-hidden rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800 dark:bg-[#0D0D10]"
                >
                  <div className="flex items-center justify-between border-b border-stone-100 bg-stone-50/80 px-3 py-1.5 font-mono text-[11px] dark:border-zinc-800 dark:bg-zinc-900/80">
                    <span className="truncate font-semibold text-stone-800 dark:text-zinc-100">
                      $ {item.command}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                        item.exitCode === 0
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                          : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                      }`}
                    >
                      exit {item.exitCode ?? '?'} ·{' '}
                      {((item.elapsedMs || 0) / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <pre className="max-h-56 overflow-auto p-2.5 font-mono text-[11.5px] leading-relaxed text-stone-700 whitespace-pre-wrap dark:text-zinc-300">
                    {item.stdout || (item.stderr ? '' : '(无输出)')}
                    {item.stderr && (
                      <span className="block text-rose-600 dark:text-rose-400">
                        {item.stderr}
                      </span>
                    )}
                  </pre>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        /* CLI 实时原始流日志 */
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
          <div className="flex items-center gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-2.5 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900">
              <Search className="h-3.5 w-3.5 text-stone-400" />
              <input
                type="text"
                value={logFilter}
                onChange={(e) => setLogFilter(e.target.value)}
                placeholder="筛选原始事件流…"
                className="w-full min-w-0 bg-transparent text-xs outline-none dark:text-zinc-100"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleCopyLogs()}
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-[11px] text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
              复制
            </button>
            <button
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-[11px] text-rose-600 hover:bg-rose-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-rose-400"
            >
              <Trash2 className="h-3 w-3" />
              清空
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-stone-200/90 bg-white p-2.5 font-mono text-[11px] leading-relaxed dark:border-zinc-800 dark:bg-[#0D0D10]">
            {filteredLogs.length === 0 ? (
              <div className="py-10 text-center font-sans text-xs text-stone-400">
                暂无原始事件流日志
              </div>
            ) : (
              filteredLogs.map((line, idx) => (
                <div
                  key={idx}
                  className={`flex gap-2 rounded px-1 py-0.5 break-all ${
                    line.includes('[stderr]') || line.toLowerCase().includes('error')
                      ? 'bg-rose-50/70 text-rose-700 dark:bg-rose-500/12 dark:text-rose-300'
                      : 'text-stone-700 dark:text-zinc-300'
                  }`}
                >
                  <span className="w-7 shrink-0 select-none text-right text-[10px] text-stone-400">
                    {idx + 1}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap">{line}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
