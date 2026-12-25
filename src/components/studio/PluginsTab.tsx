import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Puzzle,
  FileCode2,
  Plug,
  Check,
  X,
  FolderOpen,
  Save,
  Plus,
  Trash2,
  Zap,
  Loader2,
  RefreshCw,
  MessageSquarePlus,
} from 'lucide-react'
import type { CustomAcpAgent, GovernanceInfo } from '../../types'

interface PluginsTabProps {
  workspace: string
  onNotifyToast: (msg: string) => void
  onStartAcpChat: (agent: CustomAcpAgent) => void
  onAcpAgentsChanged: (list: CustomAcpAgent[]) => void
}

const ACP_PRESETS: Array<{ name: string; command: string; args: string[] }> = [
  { name: 'AGY ACP', command: 'agy', args: ['acp'] },
  { name: 'Codex ACP', command: 'codex-acp', args: [] },
  { name: 'Gemini ACP', command: 'gemini', args: ['--acp'] },
  { name: 'OpenCode ACP', command: 'opencode', args: ['acp'] },
]

const CLI_COLS = [
  { key: 'agy', label: 'AGY' },
  { key: 'codex', label: 'Codex' },
  { key: 'claude', label: 'Claude' },
  { key: 'gemini', label: 'Gemini' },
  { key: 'workspace', label: '工作区' },
]

const RECOMMENDED_AGENTS_MD = `# 项目 AI 协作规范 (AGENTS.md)

## 核心原则
- 修改代码前先阅读相关上下文，优先做最小侵入式改动。
- 涉及破坏性命令或大规模重构前，先给出方案说明。
- 完成后运行构建或测试命令，用实际输出验证结果。
`

/**
 * 「插件」工作台：
 * 1. 统一 MCP 交叉矩阵（Server × [AGY | Codex | Claude | Gemini | 工作区]）+ 1 键定位配置文件
 * 2. 项目规则原位编辑（AGENTS.md / CLAUDE.md / GEMINI.md）
 * 3. ACP 开放协议扩展（接入并实测握手任意兼容 ACP 2.0 的本地 CLI）
 */
export function PluginsTab({
  workspace,
  onNotifyToast,
  onStartAcpChat,
  onAcpAgentsChanged,
}: PluginsTabProps) {
  const [subTab, setSubTab] = useState<'mcp' | 'rules' | 'acp'>('mcp')
  const [gov, setGov] = useState<GovernanceInfo | null>(null)
  const [selectedRule, setSelectedRule] = useState('AGENTS.md')
  const [ruleDraft, setRuleDraft] = useState('')
  const [savingRule, setSavingRule] = useState(false)

  // ACP 状态
  const [acpAgents, setAcpAgents] = useState<CustomAcpAgent[]>([])
  const [acpName, setAcpName] = useState('')
  const [acpCmd, setAcpCmd] = useState('')
  const [acpArgs, setAcpArgs] = useState('')
  const [testingAcpId, setTestingAcpId] = useState<string | null>(null)
  const [acpResults, setAcpResults] = useState<Record<string, string>>({})

  const loadAll = useCallback(async () => {
    if (!window.aiDesk) return
    const [g, acps] = await Promise.all([
      window.aiDesk.inspectGovernance(workspace),
      window.aiDesk.loadCustomAcpAgents(),
    ])
    setGov(g)
    setAcpAgents(acps)
    onAcpAgentsChanged(acps)
    const cur = g.rules.find((r) => r.name === selectedRule) || g.rules[0]
    if (cur) setRuleDraft(cur.content)
  }, [workspace, selectedRule, onAcpAgentsChanged])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // 构建 Server × CLI 交叉矩阵
  const mcpMatrix = useMemo(() => {
    if (!gov) return []
    const byName = new Map<
      string,
      Record<string, { present: boolean; disabled: boolean; command?: string }>
    >()
    for (const s of gov.mcpServers) {
      const row = byName.get(s.name) || {}
      row[s.cli] = {
        present: true,
        disabled: Boolean(s.disabled),
        command: s.command,
      }
      byName.set(s.name, row)
    }
    return Array.from(byName.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [gov])

  const handleSaveRule = async () => {
    if (!workspace || !window.aiDesk || savingRule) return
    setSavingRule(true)
    try {
      await window.aiDesk.saveRuleFile(workspace, selectedRule, ruleDraft)
      onNotifyToast(`已保存 ${selectedRule}`)
      void loadAll()
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSavingRule(false)
    }
  }

  const handleAddAcp = async (preset?: { name: string; command: string; args: string[] }) => {
    const name = (preset?.name || acpName).trim()
    const command = (preset?.command || acpCmd).trim()
    const args = preset
      ? preset.args
      : acpArgs
          .trim()
          .split(/\s+/)
          .filter(Boolean)
    if (!name || !command || !window.aiDesk) return
    const entry: CustomAcpAgent = {
      id: `acp-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-3)}`,
      name,
      command,
      args,
    }
    const next = [...acpAgents, entry]
    setAcpAgents(next)
    await window.aiDesk.saveCustomAcpAgents(next)
    onAcpAgentsChanged(next)
    if (!preset) {
      setAcpName('')
      setAcpCmd('')
      setAcpArgs('')
    }
    onNotifyToast(`已添加 ACP 智能体：${name}`)
  }

  const handleTestAcp = async (agent: CustomAcpAgent) => {
    if (!window.aiDesk) return
    setTestingAcpId(agent.id)
    try {
      const res = await window.aiDesk.testAcpAgent(agent, workspace)
      setAcpResults((prev) => ({
        ...prev,
        [agent.id]: res.ok
          ? `握手成功 · ${res.agentInfo} (ACP v${res.protocolVersion}, ${res.elapsedMs}ms)`
          : `失败：${res.error}`,
      }))
    } finally {
      setTestingAcpId(null)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 二级切换 */}
      <div className="flex shrink-0 items-center justify-between border-b border-stone-200/80 px-3 py-2 dark:border-zinc-800">
        <div className="inline-flex rounded-xl bg-stone-200/60 p-0.5 text-xs dark:bg-zinc-900">
          <button
            type="button"
            onClick={() => setSubTab('mcp')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              subTab === 'mcp'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <Puzzle className="h-3.5 w-3.5" />
            MCP 矩阵
          </button>
          <button
            type="button"
            onClick={() => setSubTab('rules')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              subTab === 'rules'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <FileCode2 className="h-3.5 w-3.5" />
            项目规则
          </button>
          <button
            type="button"
            onClick={() => setSubTab('acp')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              subTab === 'acp'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <Plug className="h-3.5 w-3.5" />
            ACP 协议
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 1. MCP 跨 CLI 对比矩阵 */}
      {subTab === 'mcp' && (
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          {/* 配置文件一键安全定位条 */}
          {gov?.configFiles && (
            <div className="flex flex-wrap gap-1.5">
              {gov.configFiles.map((cfg) => (
                <button
                  key={cfg.path}
                  type="button"
                  disabled={!cfg.exists}
                  onClick={() => void window.aiDesk?.revealInExplorer(cfg.path)}
                  title={cfg.path}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200/80 bg-white px-2 py-1 text-[10.5px] text-stone-600 transition hover:bg-stone-100 disabled:opacity-40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                >
                  <FolderOpen className="h-3 w-3 text-stone-400" />
                  <span>{cfg.label}</span>
                </button>
              ))}
            </div>
          )}

          {mcpMatrix.length === 0 ? (
            <div className="rounded-xl border border-stone-200/80 bg-white p-6 text-center text-xs text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/50">
              当前各 CLI 配置文件中未发现 MCP 服务
            </div>
          ) : (
            <div className="overflow-auto rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-900/60">
              <table className="w-full border-collapse text-left text-[11.5px]">
                <thead className="bg-stone-50 dark:bg-zinc-900">
                  <tr>
                    <th className="border-b border-stone-200 px-2.5 py-2 font-semibold text-stone-700 dark:border-zinc-800 dark:text-zinc-200">
                      MCP Server
                    </th>
                    {CLI_COLS.map((c) => (
                      <th
                        key={c.key}
                        className="border-b border-stone-200 px-1.5 py-2 text-center font-semibold text-stone-600 dark:border-zinc-800 dark:text-zinc-300"
                      >
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-zinc-800">
                  {mcpMatrix.map(([name, cells]) => (
                    <tr key={name} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/50">
                      <td className="px-2.5 py-2 font-mono text-[11px] font-medium text-stone-800 dark:text-zinc-100">
                        {name}
                      </td>
                      {CLI_COLS.map((c) => {
                        const cell = cells[c.key]
                        return (
                          <td key={c.key} className="px-1.5 py-2 text-center">
                            {cell ? (
                              cell.disabled ? (
                                <span
                                  title="已禁用"
                                  className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/15"
                                >
                                  <X className="h-3 w-3" />
                                </span>
                              ) : (
                                <span
                                  title={cell.command || '已启用'}
                                  className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400"
                                >
                                  <Check className="h-3 w-3" />
                                </span>
                              )
                            ) : (
                              <span className="text-stone-300 dark:text-zinc-700">—</span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 2. 项目规则编辑器 */}
      {subTab === 'rules' && (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
          <div className="flex items-center gap-1.5">
            {(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'] as const).map((name) => {
              const info = gov?.rules.find((r) => r.name === name)
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setSelectedRule(name)
                    setRuleDraft(info?.content || '')
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    selectedRule === name
                      ? 'border-stone-900 bg-stone-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                      : 'border-stone-200 bg-white text-stone-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
                  }`}
                >
                  <span>{name}</span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      info?.exists ? 'bg-emerald-500' : 'bg-stone-300'
                    }`}
                  />
                </button>
              )
            })}
          </div>

          <textarea
            value={ruleDraft}
            onChange={(e) => setRuleDraft(e.target.value)}
            placeholder={`编辑 ${selectedRule} 项目规范，让所有本地 CLI 保持一致行为…`}
            className="min-h-0 flex-1 resize-none rounded-xl border border-stone-200 bg-white p-3 font-mono text-xs leading-relaxed outline-none focus:border-stone-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
          />

          <div className="flex items-center justify-between gap-2">
            {!ruleDraft.trim() ? (
              <button
                type="button"
                onClick={() => setRuleDraft(RECOMMENDED_AGENTS_MD)}
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-indigo-600 hover:bg-indigo-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-indigo-400"
              >
                插入推荐规范模板
              </button>
            ) : (
              <span className="text-[11px] text-stone-400">
                实时写入 {workspace.split(/[\\/]/).pop()}/{selectedRule}
              </span>
            )}
            <button
              type="button"
              disabled={savingRule}
              onClick={() => void handleSaveRule()}
              className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-900"
            >
              <Save className="h-3.5 w-3.5" />
              保存规则
            </button>
          </div>
        </div>
      )}

      {/* 3. ACP 开放协议扩展 */}
      {subTab === 'acp' && (
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          <div className="rounded-xl border border-stone-200/80 bg-white p-3 text-xs leading-relaxed text-stone-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300">
            <div className="font-semibold text-stone-800 dark:text-zinc-100">
              Agent Client Protocol (ACP) 开放协议扩展
            </div>
            <p className="mt-1 text-[11.5px] text-stone-500 dark:text-zinc-400">
              除 4 个深度适配 CLI 外，可一键注册任意遵循 ACP JSON-RPC 2.0 标准的本地智能体并实测协议握手。
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ACP_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => void handleAddAcp(p)}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  <Plus className="h-3 w-3" />
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          {/* 手动注册表单 */}
          <div className="space-y-1.5 rounded-xl border border-stone-200/80 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900/60">
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={acpName}
                onChange={(e) => setAcpName(e.target.value)}
                placeholder="名称（如 OpenCode）"
                className="rounded-lg border border-stone-200 px-2 py-1 text-xs outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={acpCmd}
                onChange={(e) => setAcpCmd(e.target.value)}
                placeholder="命令（如 codex-acp）"
                className="rounded-lg border border-stone-200 px-2 py-1 font-mono text-xs outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={acpArgs}
                onChange={(e) => setAcpArgs(e.target.value)}
                placeholder="可选参数（空格分隔，如 --acp）"
                className="min-w-0 flex-1 rounded-lg border border-stone-200 px-2 py-1 font-mono text-xs outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
              <button
                type="button"
                disabled={!acpName.trim() || !acpCmd.trim()}
                onClick={() => void handleAddAcp()}
                className="rounded-lg bg-stone-900 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900"
              >
                注册
              </button>
            </div>
          </div>

          {/* 已注册 ACP 列表 */}
          <div className="space-y-2">
            {acpAgents.map((a) => (
              <div
                key={a.id}
                className="rounded-xl border border-stone-200/80 bg-white p-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-stone-800 dark:text-zinc-100">
                      {a.name}
                    </div>
                    <div className="truncate font-mono text-[11px] text-stone-400">
                      {a.command} {a.args.join(' ')}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onStartAcpChat(a)}
                      title="直接使用此 ACP 智能体开启新对话"
                      className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-900"
                    >
                      <MessageSquarePlus className="h-3 w-3" />
                      开始对话
                    </button>
                    <button
                      type="button"
                      disabled={testingAcpId === a.id}
                      onClick={() => void handleTestAcp(a)}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                    >
                      {testingAcpId === a.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Zap className="h-3 w-3" />
                      )}
                      握手测试
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = acpAgents.filter((x) => x.id !== a.id)
                        setAcpAgents(next)
                        await window.aiDesk?.saveCustomAcpAgents(next)
                        onAcpAgentsChanged(next)
                      }}
                      className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {acpResults[a.id] && (
                  <div className="mt-1.5 rounded-lg bg-stone-50 px-2 py-1 text-[11px] text-stone-600 dark:bg-zinc-950 dark:text-zinc-300">
                    {acpResults[a.id]}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
