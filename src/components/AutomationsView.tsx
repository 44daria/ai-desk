import { useState } from 'react'
import {
  Clock,
  Play,
  Plus,
  Trash2,
  Power,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Save,
  Sparkles,
  MessageSquarePlus,
  ChevronDown,
  ChevronRight,
} from 'lucide-react'
import type { AgentId } from '../types'
import { AGENTS, getAgentMeta } from '../types'
import { MarkdownRenderer } from './MarkdownRenderer'

export interface AutomationRule {
  id: string
  name: string
  agentId: AgentId
  prompt: string
  intervalMinutes: number // 0 = 手动一键运行；>0 = 每 N 分钟后台定时触发
  enabled: boolean
  autoSaveDraft: boolean
  lastRunAt?: number | null
  lastStatus?: 'idle' | 'running' | 'done' | 'error'
  lastOutput?: string
  lastError?: string
}

export const DEFAULT_AUTOMATIONS: AutomationRule[] = [
  {
    id: 'auto-workspace-digest',
    name: '工作区每日变更与风险巡检',
    agentId: 'agy',
    prompt:
      '请只读检查当前工作目录的最新改动与核心代码结构，输出一份精简巡检报告：\n1. 最近关键变更与潜在风险\n2. 最值得优先修复的 3 处隐患或待办项',
    intervalMinutes: 0,
    enabled: false,
    autoSaveDraft: true,
    lastStatus: 'idle',
  },
  {
    id: 'auto-anime-writing-polish',
    name: '写作草稿灵感与润色检查（Gemini API）',
    agentId: 'gemini',
    prompt:
      '请作为资深轻小说/动漫编剧顾问，提供 3 个高画面感的场景构思与镜头光影描写模板，方便我直接保存到本地草稿库用于后续章节创作。',
    intervalMinutes: 0,
    enabled: false,
    autoSaveDraft: true,
    lastStatus: 'idle',
  },
  {
    id: 'auto-code-health-check',
    name: '每小时静默代码体检（只读）',
    agentId: 'agy',
    prompt:
      '快速检查当前工作区是否存在未清理的调试日志、明显类型隐患或安全问题，用不超过 8 行要点总结。',
    intervalMinutes: 60,
    enabled: false,
    autoSaveDraft: false,
    lastStatus: 'idle',
  },
]

const INTERVAL_OPTIONS = [
  { value: 0, label: '仅手动一键运行' },
  { value: 15, label: '每 15 分钟自动运行' },
  { value: 60, label: '每 1 小时自动运行' },
  { value: 360, label: '每 6 小时自动运行' },
  { value: 1440, label: '每 24 小时自动运行' },
]

interface AutomationsViewProps {
  rules: AutomationRule[]
  workspace: string
  darkMode: boolean
  onSaveRules: (next: AutomationRule[]) => void
  onRunRule: (rule: AutomationRule) => void
  onSaveOutputToDraft: (title: string, content: string) => void
  onOpenInChat: (rule: AutomationRule) => void
}

/**
 * 「自动化」中心（对标并超越 Antigravity 左侧「自动化」入口）：
 * 支持自定义本地定时巡检任务与一键多引擎工作流，执行日志同步进右侧「后台任务」，并支持自动落盘为本地草稿
 */
export function AutomationsView({
  rules,
  workspace,
  darkMode,
  onSaveRules,
  onRunRule,
  onSaveOutputToDraft,
  onOpenInChat,
}: AutomationsViewProps) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [agentId, setAgentId] = useState<AgentId>('gemini')
  const [intervalMinutes, setIntervalMinutes] = useState(0)
  const [autoSaveDraft, setAutoSaveDraft] = useState(true)
  const [prompt, setPrompt] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const handleCreate = () => {
    if (!name.trim() || !prompt.trim()) return
    const nextRule: AutomationRule = {
      id: `auto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      agentId,
      prompt: prompt.trim(),
      intervalMinutes,
      enabled: intervalMinutes > 0,
      autoSaveDraft,
      lastStatus: 'idle',
    }
    onSaveRules([nextRule, ...rules])
    setCreating(false)
    setName('')
    setPrompt('')
    setIntervalMinutes(0)
  }

  const toggleEnabled = (id: string) => {
    onSaveRules(
      rules.map((r) =>
        r.id === id
          ? {
              ...r,
              enabled: !r.enabled,
              intervalMinutes: !r.enabled && r.intervalMinutes === 0 ? 60 : r.intervalMinutes,
            }
          : r,
      ),
    )
  }

  const removeRule = (id: string) => {
    onSaveRules(rules.filter((r) => r.id !== id))
  }

  const activeScheduled = rules.filter((r) => r.enabled && r.intervalMinutes > 0).length

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-[#0D0D10]">
      <div className="scroll-smooth-pane min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-6">
        <div className="mx-auto max-w-4xl space-y-5">
          {/* 顶部说明头 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/90 bg-[#FAF9F7] p-5 dark:border-zinc-800 dark:bg-zinc-900/60">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Clock className="h-5 w-5 text-indigo-500" />
                <h1 className="text-lg font-semibold tracking-tight text-stone-900 dark:text-zinc-100">
                  自动化工作流与定时任务
                </h1>
                {activeScheduled > 0 && (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                    {activeScheduled} 项定时运行中
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-stone-500 dark:text-zinc-400">
                在当前工作区（<code className="font-mono">{workspace || '默认目录'}</code>）按计划或一键触发本地 AI 巡检、文档汇总与草稿生成，结果自动归档至「后台任务」与本地草稿目录。
              </p>
            </div>

            <button
              type="button"
              onClick={() => setCreating((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
            >
              <Plus className="h-3.5 w-3.5" />
              新建自动化
            </button>
          </div>

          {/* 新建自动化表单 */}
          {creating && (
            <div className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/30 p-4 dark:border-indigo-500/30 dark:bg-indigo-950/15">
              <div className="text-xs font-semibold text-stone-800 dark:text-zinc-100">
                创建新自动化任务
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="任务名称（如：每日代码日报）"
                  className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <select
                  value={agentId}
                  onChange={(e) => setAgentId(e.target.value as AgentId)}
                  className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  {AGENTS.map((a) => (
                    <option key={a.id} value={a.id}>
                      执行引擎：{a.name}
                    </option>
                  ))}
                </select>
                <select
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                  className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  {INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="输入每次触发时发给 AI 的完整指令…"
                className="w-full resize-y rounded-xl border border-stone-200 bg-white p-3 text-xs leading-relaxed outline-none focus:border-indigo-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-stone-600 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={autoSaveDraft}
                    onChange={(e) => setAutoSaveDraft(e.target.checked)}
                    className="rounded border-stone-300"
                  />
                  运行完成后自动将结果保存为本地 Markdown 草稿
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    className="rounded-xl px-3 py-1.5 text-xs text-stone-500 hover:bg-stone-200/60 dark:hover:bg-zinc-800"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!name.trim() || !prompt.trim()}
                    onClick={handleCreate}
                    className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-45"
                  >
                    保存任务
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 自动化规则卡片列表 */}
          <div className="space-y-3">
            {rules.map((rule) => {
              const meta = getAgentMeta(rule.agentId)
              const isRunning = rule.lastStatus === 'running'
              const isExpanded = expandedId === rule.id
              const intervalLabel =
                INTERVAL_OPTIONS.find((o) => o.value === rule.intervalMinutes)?.label ||
                `每 ${rule.intervalMinutes} 分钟`

              return (
                <div
                  key={rule.id}
                  className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-2xs transition hover:border-stone-300 dark:border-zinc-800 dark:bg-[#141417]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                        <span className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
                          {rule.name}
                        </span>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${meta.badgeClass}`}
                        >
                          {meta.shortLabel}
                        </span>
                        <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[10.5px] text-stone-500 dark:bg-zinc-800 dark:text-zinc-400">
                          {intervalLabel}
                        </span>
                        {rule.autoSaveDraft && (
                          <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10.5px] text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                            自动存草稿
                          </span>
                        )}
                      </div>
                      <p className="line-clamp-2 text-xs text-stone-500 dark:text-zinc-400">
                        {rule.prompt}
                      </p>
                      <div className="flex items-center gap-3 text-[11px] text-stone-400">
                        {rule.lastRunAt ? (
                          <span>上次执行：{new Date(rule.lastRunAt).toLocaleString()}</span>
                        ) : (
                          <span>尚未执行</span>
                        )}
                        {rule.lastStatus === 'done' && (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" />
                            上次成功
                          </span>
                        )}
                        {rule.lastStatus === 'error' && (
                          <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                            <AlertTriangle className="h-3 w-3" />
                            执行异常
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => onRunRule(rule)}
                        className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-stone-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
                      >
                        {isRunning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        {isRunning ? '执行中…' : '立即运行'}
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleEnabled(rule.id)}
                        title={rule.enabled ? '关闭定时触发' : '开启后台定时触发'}
                        className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                          rule.enabled
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : 'border-stone-200 bg-white text-stone-500 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400'
                        }`}
                      >
                        <Power className="h-3.5 w-3.5" />
                        {rule.enabled ? '定时已开' : '定时关闭'}
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenInChat(rule)}
                        title="用该指令新建正式对话继续追问"
                        className="rounded-xl border border-stone-200 p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => removeRule(rule.id)}
                        title="删除该自动化"
                        className="rounded-xl p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 上次运行结果折叠预览 */}
                  {(rule.lastOutput || rule.lastError) && (
                    <div className="border-t border-stone-100 bg-[#FAF9F7] px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : rule.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 hover:text-stone-900 dark:text-zinc-300"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          <Sparkles className="h-3 w-3 text-indigo-500" />
                          查看上次运行产出（{(rule.lastOutput || rule.lastError || '').length} 字）
                        </button>

                        {rule.lastOutput && (
                          <button
                            type="button"
                            onClick={() => onSaveOutputToDraft(rule.name, rule.lastOutput!)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-500/30 dark:bg-zinc-900 dark:text-emerald-300"
                          >
                            <Save className="h-3 w-3" />
                            存为草稿
                          </button>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="mt-2.5 max-h-72 overflow-y-auto rounded-xl border border-stone-200/80 bg-white p-3 dark:border-zinc-800 dark:bg-[#141417]">
                          {rule.lastError ? (
                            <div className="text-xs text-rose-600 dark:text-rose-400">
                              {rule.lastError}
                            </div>
                          ) : (
                            <MarkdownRenderer
                              content={rule.lastOutput || ''}
                              darkMode={darkMode}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
