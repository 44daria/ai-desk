import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  FileCode2,
  FilePlus2,
  FolderOpen,
  Loader2,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import type { GovernanceInfo, GovernanceMcpServer, GovernanceRuleFile } from '../types'

export interface GovernanceModalProps {
  open: boolean
  onClose: () => void
  workspace: string
}

type GovernanceTab = 'rules' | 'mcp'

const DEFAULT_RULE_NAMES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'] as const

const RULE_TEMPLATES: Record<string, string> = {
  'AGENTS.md': `# 项目协作规范（AGENTS.md）

## 1. 项目概览
- 目标：简述本项目核心功能与技术栈。
- 关键入口：列出核心目录与主要入口文件。

## 2. 编码与修改原则
- 优先做最小侵入式改动，不顺手重构无关模块。
- 严格遵循现有代码风格、类型定义与命名约定。
- 任何高风险改动（删除文件、迁移数据、改动公共接口）前先说明影响面。

## 3. 验证与交付标准
- 修改代码后必须运行类型检查、构建或单元测试，并汇报真实结果。
- 严禁编造未执行的测试输出或日志数据。
`,
  'CLAUDE.md': `# Claude Code 项目规则（CLAUDE.md）

## 架构约定
- 请在修改代码前先阅读相关上下文文件与类型定义。
- 保持组件职责清晰、无未使用变量，TypeScript 保持严格模式通过。

## 常用命令
- 构建与类型检查：\`npm run build\`
- 开发调试：\`npm run dev\`

## 回复风格
- 结论先行，变更清单附具体文件路径与验证结果。
`,
  'GEMINI.md': `# Gemini / AGY 项目规则（GEMINI.md）

## 工作准则
- 优先使用工作区内已有依赖与工具链，不随意引入冗余第三方库。
- 浅色与深色模式需同时保持高可读性与视觉克制。
- 每次改动完成后做端到端自检，明确列出已修改文件及未覆盖的风险点。
`,
}

const CLI_BADGE_MAP: Record<string, { label: string; className: string }> = {
  agy: {
    label: 'AGY',
    className:
      'border-indigo-200/90 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300',
  },
  codex: {
    label: 'Codex',
    className:
      'border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
  claude: {
    label: 'Claude',
    className:
      'border-amber-200/90 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
  },
  gemini: {
    label: 'Gemini',
    className:
      'border-sky-200/90 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300',
  },
  workspace: {
    label: '工作区',
    className:
      'border-stone-200/90 bg-stone-100 text-stone-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  },
}

function getCliOwnerBadge(cli: string): { label: string; className: string } {
  const key = cli.toLowerCase()
  return (
    CLI_BADGE_MAP[key] || {
      label: cli || 'CLI',
      className:
        'border-stone-200 bg-stone-100 text-stone-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    }
  )
}

export function GovernanceModal({
  open,
  onClose,
  workspace,
}: GovernanceModalProps) {
  const [activeTab, setActiveTab] = useState<GovernanceTab>('rules')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<GovernanceInfo | null>(null)

  const [selectedRuleName, setSelectedRuleName] = useState<string>('AGENTS.md')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [mcpFilterCli, setMcpFilterCli] = useState<string>('all')

  const loadSeqRef = useRef(0)
  const toastTimerRef = useRef<number | null>(null)

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text })
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null)
      toastTimerRef.current = null
    }, 3000)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current)
      }
    }
  }, [])

  const loadGovernance = useCallback(async () => {
    const bridge = window.aiDesk
    if (!bridge) {
      setError('当前非 Electron 桌面运行环境，无法读取规则文件与 MCP 配置。')
      return
    }
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const data = await bridge.inspectGovernance(workspace)
      if (seq !== loadSeqRef.current) return
      setInfo(data)
      const nextDrafts: Record<string, string> = {}
      for (const rule of data.rules) {
        nextDrafts[rule.name] = rule.content
      }
      setDrafts(nextDrafts)
      setSelectedRuleName((prev) =>
        data.rules.some((r) => r.name === prev)
          ? prev
          : data.rules[0]?.name || 'AGENTS.md',
      )
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setError(err instanceof Error ? err.message : '加载规则与 MCP 矩阵失败')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [workspace])

  useEffect(() => {
    if (!open) return
    void loadGovernance()
  }, [open, loadGovernance])

  const rules: GovernanceRuleFile[] = useMemo(() => {
    if (info?.rules && info.rules.length > 0) return info.rules
    const sep = workspace.includes('\\') ? '\\' : '/'
    return DEFAULT_RULE_NAMES.map((name) => ({
      name,
      scope: '',
      path: workspace ? `${workspace.replace(/[\\/]+$/, '')}${sep}${name}` : name,
      exists: false,
      content: '',
    }))
  }, [info, workspace])

  const selectedRule =
    rules.find((r) => r.name === selectedRuleName) || rules[0]
  const draftContent = selectedRule ? (drafts[selectedRule.name] ?? '') : ''
  const isDirty = selectedRule ? draftContent !== selectedRule.content : false

  const handleSaveRule = useCallback(async () => {
    if (!selectedRule || saving) return
    const bridge = window.aiDesk
    if (!bridge) {
      showToast('err', '当前环境不支持写入本地文件')
      return
    }
    setSaving(true)
    try {
      const res = await bridge.saveRuleFile(workspace, selectedRule.name, draftContent)
      if (res.ok) {
        setInfo((prev) => {
          if (!prev) return prev
          return {
            ...prev,
            rules: prev.rules.map((r) =>
              r.name === selectedRule.name
                ? { ...r, exists: true, path: res.path || r.path, content: draftContent }
                : r,
            ),
          }
        })
        showToast('ok', `已保存 ${selectedRule.name} 到当前工作区`)
      } else {
        showToast('err', `保存 ${selectedRule.name} 失败`)
      }
    } catch (err) {
      showToast(
        'err',
        err instanceof Error ? err.message : `保存 ${selectedRule.name} 失败`,
      )
    } finally {
      setSaving(false)
    }
  }, [draftContent, saving, selectedRule, showToast, workspace])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (
        activeTab === 'rules' &&
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 's'
      ) {
        e.preventDefault()
        void handleSaveRule()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [activeTab, handleSaveRule, onClose, open])

  const mcpServers: GovernanceMcpServer[] = info?.mcpServers || []
  const mcpCliOptions = useMemo(() => {
    const seen = new Set<string>()
    for (const s of mcpServers) {
      seen.add(s.cli.toLowerCase())
    }
    return Array.from(seen)
  }, [mcpServers])

  const effectiveMcpFilter =
    mcpFilterCli === 'all' || mcpCliOptions.includes(mcpFilterCli)
      ? mcpFilterCli
      : 'all'

  const filteredMcpServers = useMemo(() => {
    if (effectiveMcpFilter === 'all') return mcpServers
    return mcpServers.filter((s) => s.cli.toLowerCase() === effectiveMcpFilter)
  }, [effectiveMcpFilter, mcpServers])

  const handleInsertTemplate = () => {
    if (!selectedRule) return
    const tpl = RULE_TEMPLATES[selectedRule.name] || RULE_TEMPLATES['AGENTS.md']
    setDrafts((prev) => ({ ...prev, [selectedRule.name]: tpl }))
  }

  if (!open) return null

  const existingRuleCount = rules.filter((r) => r.exists).length
  const folderName =
    workspace.split(/[\\/]/).filter(Boolean).pop() || workspace || '未选择工作区'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/35 p-4 backdrop-blur-[3px] dark:bg-black/60"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="governance-modal-title"
    >
      <div
        className="relative flex h-[84vh] max-h-[760px] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-2xl shadow-stone-900/15 dark:border-zinc-800 dark:bg-[#131316] dark:shadow-black/60"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-200/80 bg-stone-50/75 px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-200/90 bg-white text-stone-700 shadow-2xs dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
              <ShieldCheck className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="min-w-0">
              <h2
                id="governance-modal-title"
                className="text-[15px] font-semibold tracking-tight text-stone-900 dark:text-zinc-100"
              >
                项目规则与 MCP 服务治理中心
              </h2>
              <p
                title={workspace}
                className="mt-0.5 truncate text-xs text-stone-500 dark:text-zinc-400"
              >
                当前工作区：{folderName}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadGovernance()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200/90 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 shadow-2xs transition hover:bg-stone-100 disabled:opacity-55 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-indigo-500' : ''}`}
              />
              <span>刷新检测</span>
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

        {/* 两个顶部主标签 */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-200/80 bg-white px-5 py-2.5 dark:border-zinc-800 dark:bg-[#131316]">
          <div className="inline-flex rounded-xl bg-stone-100/90 p-1 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setActiveTab('rules')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === 'rules'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>项目规则文件</span>
              <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[10.5px] text-stone-600 dark:bg-zinc-700/80 dark:text-zinc-300">
                {existingRuleCount}/3
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('mcp')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === 'mcp'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              <Server className="h-3.5 w-3.5" />
              <span>统一 MCP 服务矩阵</span>
              <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[10.5px] text-stone-600 dark:bg-zinc-700/80 dark:text-zinc-300">
                {mcpServers.length}
              </span>
            </button>
          </div>

          {/* 保存反馈 Toast */}
          {toast && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                toast.kind === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300'
              }`}
            >
              {toast.kind === 'ok' ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              <span>{toast.text}</span>
            </div>
          )}
        </div>

        {/* 内容区 */}
        {error && (
          <div className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {activeTab === 'rules' ? (
          <div className="flex min-h-0 flex-1 flex-col px-5 py-4">
            {/* 3 个规则文件切换卡 */}
            <div className="grid grid-cols-3 gap-2.5">
              {rules.map((rule) => {
                const isSelected = rule.name === selectedRule?.name
                const hasUnsaved = (drafts[rule.name] ?? '') !== rule.content
                return (
                  <button
                    key={rule.name}
                    type="button"
                    onClick={() => setSelectedRuleName(rule.name)}
                    className={`flex flex-col rounded-xl border px-3.5 py-2.5 text-left transition ${
                      isSelected
                        ? 'border-indigo-300 bg-indigo-50/60 shadow-2xs dark:border-indigo-500/45 dark:bg-indigo-500/10'
                        : 'border-stone-200/90 bg-stone-50/50 hover:border-stone-300 hover:bg-stone-50 dark:border-zinc-800 dark:bg-zinc-900/40 dark:hover:border-zinc-700 dark:hover:bg-zinc-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-stone-900 dark:text-zinc-100">
                        {rule.name}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {hasUnsaved && (
                          <span
                            title="存在未保存修改"
                            className="h-1.5 w-1.5 rounded-full bg-amber-500"
                          />
                        )}
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                            rule.exists
                              ? 'bg-emerald-100/90 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                              : 'bg-stone-200/80 text-stone-500 dark:bg-zinc-800 dark:text-zinc-400'
                          }`}
                        >
                          {rule.exists ? '已存在' : '未创建'}
                        </span>
                      </div>
                    </div>
                    <span className="mt-1 truncate text-[11px] text-stone-500 dark:text-zinc-400">
                      {rule.scope || '项目上下文规则文件'}
                    </span>
                  </button>
                )
              })}
            </div>

            {/* 编辑器工具栏 */}
            {selectedRule && (
              <>
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 text-xs text-stone-500 dark:text-zinc-400">
                    <span
                      title={selectedRule.path}
                      className="truncate font-mono text-[11.5px]"
                    >
                      {selectedRule.path || selectedRule.name}
                    </span>
                    {selectedRule.exists && selectedRule.path && (
                      <button
                        type="button"
                        onClick={() =>
                          void window.aiDesk?.openInExplorer(selectedRule.path)
                        }
                        title="在资源管理器中查看"
                        className="rounded p-1 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {isDirty && (
                      <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                        未保存
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {(!selectedRule.exists || !draftContent.trim()) && (
                      <button
                        type="button"
                        onClick={handleInsertTemplate}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200/90 bg-indigo-50/75 px-2.5 py-1.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100/80 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>插入推荐通用模板</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={saving || !workspace}
                      onClick={() => void handleSaveRule()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
                    >
                      {saving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : selectedRule.exists ? (
                        <Save className="h-3.5 w-3.5" />
                      ) : (
                        <FilePlus2 className="h-3.5 w-3.5" />
                      )}
                      <span>{saving ? '保存中...' : '保存规则文件'}</span>
                    </button>
                  </div>
                </div>

                {/* Monospace 文本编辑器 */}
                <div className="mt-2.5 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-stone-200/90 bg-stone-50/50 focus-within:border-indigo-400 focus-within:bg-white dark:border-zinc-800 dark:bg-zinc-950/60 dark:focus-within:border-indigo-500/60">
                  <textarea
                    value={draftContent}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [selectedRule.name]: e.target.value,
                      }))
                    }
                    spellCheck={false}
                    placeholder={
                      selectedRule.exists
                        ? '在此编辑项目规则文件...'
                        : `当前工作区尚未创建 ${selectedRule.name}。可点击上方「插入推荐通用模板」或直接输入 Markdown 内容后保存。`
                    }
                    className="h-full w-full flex-1 resize-none bg-transparent p-4 font-mono text-[13px] leading-relaxed text-stone-800 outline-none placeholder:text-stone-400 dark:text-zinc-200 dark:placeholder:text-zinc-600"
                  />
                  <div className="flex items-center justify-between border-t border-stone-200/70 bg-stone-50/80 px-3.5 py-1.5 text-[11px] text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-500">
                    <span>
                      {draftContent ? draftContent.split(/\r?\n/).length : 0} 行 ·{' '}
                      {draftContent.length} 字符
                    </span>
                    <span className="font-mono">Ctrl+S 快速保存</span>
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col px-5 py-4">
            {/* MCP CLI 过滤条 */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMcpFilterCli('all')}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                    effectiveMcpFilter === 'all'
                      ? 'border-stone-900 bg-stone-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                      : 'border-stone-200/90 bg-white text-stone-600 hover:bg-stone-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                  }`}
                >
                  全部 ({mcpServers.length})
                </button>
                {mcpCliOptions.map((cli) => {
                  const badge = getCliOwnerBadge(cli)
                  const count = mcpServers.filter(
                    (s) => s.cli.toLowerCase() === cli,
                  ).length
                  const active = effectiveMcpFilter === cli
                  return (
                    <button
                      key={cli}
                      type="button"
                      onClick={() => setMcpFilterCli(cli)}
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-500/20 dark:text-indigo-200'
                          : 'border-stone-200/90 bg-white text-stone-600 hover:bg-stone-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {badge.label} ({count})
                    </button>
                  )
                })}
              </div>
              <span className="text-[11px] text-stone-400 dark:text-zinc-500">
                仅展示只读元信息，绝不暴露环境变量与 API 密钥
              </span>
            </div>

            {/* MCP 列表 */}
            <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-950/40">
              {loading && !info ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-xs text-stone-400 dark:text-zinc-500">
                  <Loader2 className="h-5 w-5 animate-spin text-indigo-500" />
                  <span>正在扫描本机各 CLI 的 MCP 配置...</span>
                </div>
              ) : filteredMcpServers.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-stone-200/90 bg-stone-50 text-stone-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                    <Server className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-sm font-medium text-stone-800 dark:text-zinc-200">
                    未发现已配置的 MCP 服务
                  </p>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-stone-500 dark:text-zinc-400">
                    AI Desk 会自动聚合扫描以下配置文件中的 MCP Server 定义：
                  </p>
                  <div className="mt-3 flex flex-wrap justify-center gap-1.5 font-mono text-[11px] text-stone-500 dark:text-zinc-400">
                    <span className="rounded-md bg-stone-100 px-2 py-1 dark:bg-zinc-800/80">
                      ~/.gemini/config/mcp_config.json
                    </span>
                    <span className="rounded-md bg-stone-100 px-2 py-1 dark:bg-zinc-800/80">
                      ~/.codex/config.toml
                    </span>
                    <span className="rounded-md bg-stone-100 px-2 py-1 dark:bg-zinc-800/80">
                      ~/.claude.json
                    </span>
                    <span className="rounded-md bg-stone-100 px-2 py-1 dark:bg-zinc-800/80">
                      &lt;workspace&gt;/.mcp.json
                    </span>
                  </div>
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-stone-200/90 bg-stone-50/95 text-[11px] font-medium text-stone-500 backdrop-blur-xs dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-400">
                    <tr>
                      <th className="px-4 py-2.5">服务名称</th>
                      <th className="px-3 py-2.5">所属 CLI</th>
                      <th className="px-3 py-2.5">配置来源</th>
                      <th className="px-3 py-2.5">启动命令 / 传输方式</th>
                      <th className="px-4 py-2.5 text-right">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
                    {filteredMcpServers.map((server, idx) => {
                      const cliBadge = getCliOwnerBadge(server.cli)
                      const cmdText =
                        server.command || server.transport || 'configured'
                      const isDisabled = Boolean(server.disabled)
                      return (
                        <tr
                          key={`${server.cli}-${server.name}-${idx}`}
                          className="transition hover:bg-stone-50/80 dark:hover:bg-zinc-900/60"
                        >
                          <td className="px-4 py-3 font-medium text-stone-900 dark:text-zinc-100">
                            <span className="font-mono text-[12px]">
                              {server.name}
                            </span>
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${cliBadge.className}`}
                            >
                              {cliBadge.label}
                            </span>
                          </td>
                          <td
                            title={server.source}
                            className="max-w-[210px] truncate px-3 py-3 text-stone-500 dark:text-zinc-400"
                          >
                            {server.source}
                          </td>
                          <td
                            title={cmdText}
                            className="max-w-[200px] truncate px-3 py-3 font-mono text-[11.5px] text-stone-600 dark:text-zinc-300"
                          >
                            {cmdText}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                                isDisabled
                                  ? 'border-stone-200 bg-stone-100 text-stone-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400'
                                  : 'border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  isDisabled ? 'bg-stone-400' : 'bg-emerald-500'
                                }`}
                              />
                              {isDisabled ? '已禁用' : '已启用'}
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
