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
  Sparkles,
  Search,
  Power,
  Eye,
  ArrowLeft,
} from 'lucide-react'
import type {
  AgyMcpServerItem,
  AgyPluginItem,
  CustomAcpAgent,
  GovernanceInfo,
  SkillItem,
} from '../../types'

interface PluginsTabProps {
  workspace: string
  activeSkills: SkillItem[]
  onToggleActiveSkill: (skill: SkillItem) => void
  onSkillsLoaded?: (skills: SkillItem[]) => void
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
 * 全能「技能 & 插件」控制中心：
 * 1. 技能库 (Skills)：扫描本机全部官方/共享/Codex/插件 SKILL.md，一键跨引擎装入对话，原位查看与编辑
 * 2. 官方插件 & MCP：真机实时开关 `agy plugin` 与 `agy mcp` + 5-CLI MCP 对比矩阵
 * 3. 项目规则：原位编辑 AGENTS.md / CLAUDE.md / GEMINI.md
 * 4. ACP 开放协议扩展：注册并实测握手任意 ACP 2.0 智能体
 */
export function PluginsTab({
  workspace,
  activeSkills,
  onToggleActiveSkill,
  onSkillsLoaded,
  onNotifyToast,
  onStartAcpChat,
  onAcpAgentsChanged,
}: PluginsTabProps) {
  const [subTab, setSubTab] = useState<'skills' | 'mcp' | 'rules' | 'acp'>('skills')
  const [loading, setLoading] = useState(false)

  // 1. 技能库状态
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [skillQuery, setSkillQuery] = useState('')
  const [skillScope, setSkillScope] = useState<string>('all')
  const [editingSkill, setEditingSkill] = useState<SkillItem | null>(null)
  const [skillDraft, setSkillDraft] = useState('')
  const [savingSkill, setSavingSkill] = useState(false)

  // 2. AGY 官方插件 + MCP 实时控制 + 跨 CLI 矩阵
  const [gov, setGov] = useState<GovernanceInfo | null>(null)
  const [agyPlugins, setAgyPlugins] = useState<AgyPluginItem[]>([])
  const [agyMcps, setAgyMcps] = useState<AgyMcpServerItem[]>([])
  const [togglingKey, setTogglingKey] = useState<string | null>(null)

  // 3. 项目规则状态
  const [selectedRule, setSelectedRule] = useState('AGENTS.md')
  const [ruleDraft, setRuleDraft] = useState('')
  const [savingRule, setSavingRule] = useState(false)

  // 4. ACP 状态
  const [acpAgents, setAcpAgents] = useState<CustomAcpAgent[]>([])
  const [acpName, setAcpName] = useState('')
  const [acpCmd, setAcpCmd] = useState('')
  const [acpArgs, setAcpArgs] = useState('')
  const [testingAcpId, setTestingAcpId] = useState<string | null>(null)
  const [acpResults, setAcpResults] = useState<Record<string, string>>({})

  const loadAll = useCallback(async () => {
    if (!window.aiDesk) return
    setLoading(true)
    try {
      const [g, acps, skillList, pluginRes, mcpRes] = await Promise.all([
        window.aiDesk.inspectGovernance(workspace),
        window.aiDesk.loadCustomAcpAgents(),
        window.aiDesk.listSkills ? window.aiDesk.listSkills(workspace) : Promise.resolve([]),
        window.aiDesk.listAgyPlugins
          ? window.aiDesk.listAgyPlugins()
          : Promise.resolve({ available: false, plugins: [] }),
        window.aiDesk.listAgyMcpServers
          ? window.aiDesk.listAgyMcpServers()
          : Promise.resolve({ available: false, servers: [] }),
      ])
      setGov(g)
      setAcpAgents(acps)
      onAcpAgentsChanged(acps)
      setSkills(skillList)
      onSkillsLoaded?.(skillList)
      setAgyPlugins(pluginRes.plugins || [])
      setAgyMcps(mcpRes.servers || [])

      const cur = g.rules.find((r) => r.name === selectedRule) || g.rules[0]
      if (cur) setRuleDraft(cur.content)
    } finally {
      setLoading(false)
    }
  }, [workspace, selectedRule, onAcpAgentsChanged, onSkillsLoaded])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase()
    return skills.filter((s) => {
      if (skillScope !== 'all' && s.scope !== skillScope) return false
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.source.toLowerCase().includes(q)
      )
    })
  }, [skills, skillQuery, skillScope])

  const openSkillEditor = async (skill: SkillItem) => {
    if (!window.aiDesk?.readSkill) return
    try {
      const res = await window.aiDesk.readSkill(skill.path, workspace)
      setEditingSkill(skill)
      setSkillDraft(res.content)
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '读取 SKILL.md 失败')
    }
  }

  const handleSaveSkill = async () => {
    if (!editingSkill || !window.aiDesk?.saveSkill || savingSkill) return
    setSavingSkill(true)
    try {
      await window.aiDesk.saveSkill(editingSkill.path, skillDraft, workspace)
      onNotifyToast(`已保存技能：${editingSkill.name}`)
      void loadAll()
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '保存技能失败')
    } finally {
      setSavingSkill(false)
    }
  }

  const handleTogglePlugin = async (plugin: AgyPluginItem) => {
    if (!window.aiDesk?.toggleAgyPlugin || togglingKey) return
    const key = `plugin:${plugin.name}`
    setTogglingKey(key)
    try {
      const res = await window.aiDesk.toggleAgyPlugin(plugin.name, !plugin.enabled)
      if (res.list?.plugins) setAgyPlugins(res.list.plugins)
      onNotifyToast(
        res.ok
          ? `${plugin.name} 已${!plugin.enabled ? '启用' : '停用'}`
          : res.message || '切换插件状态失败',
      )
      void loadAll()
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '切换失败')
    } finally {
      setTogglingKey(null)
    }
  }

  const handleToggleMcp = async (srv: AgyMcpServerItem) => {
    if (!window.aiDesk?.toggleAgyMcpServer || togglingKey) return
    const key = `mcp:${srv.name}`
    setTogglingKey(key)
    try {
      const res = await window.aiDesk.toggleAgyMcpServer(srv.name, !srv.enabled)
      if (res.list?.servers) setAgyMcps(res.list.servers)
      onNotifyToast(
        res.ok
          ? `MCP ${srv.name} 已${!srv.enabled ? '启用' : '停用'}`
          : res.message || '切换 MCP 失败',
      )
      void loadAll()
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '切换失败')
    } finally {
      setTogglingKey(null)
    }
  }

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
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 二级切换（4 栏全满血：技能 / 插件&MCP / 规则 / ACP） */}
      <div className="flex shrink-0 items-center justify-between gap-1 border-b border-stone-200/80 px-2.5 py-2 dark:border-zinc-800">
        <div className="inline-flex flex-wrap rounded-xl bg-stone-200/60 p-0.5 text-[11px] dark:bg-zinc-900">
          <button
            type="button"
            onClick={() => {
              setSubTab('skills')
              setEditingSkill(null)
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              subTab === 'skills'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <Sparkles className="h-3 w-3 text-indigo-500" />
            技能 ({skills.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('mcp')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              subTab === 'mcp'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <Puzzle className="h-3 w-3" />
            插件/MCP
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
            <FileCode2 className="h-3 w-3" />
            规则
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
            <Plug className="h-3 w-3" />
            ACP
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          title="重新扫描本机技能、插件与 MCP"
          className="shrink-0 rounded-lg p-1.5 text-stone-500 hover:bg-stone-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* 1. 统一本机技能库（跨 AGY / Codex / Claude / Gemini API 通用装入！） */}
      {subTab === 'skills' &&
        (editingSkill ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            <div className="flex shrink-0 items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setEditingSkill(null)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-stone-600 hover:bg-stone-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                返回技能列表
              </button>
              <button
                type="button"
                onClick={() => void window.aiDesk?.revealInExplorer(editingSkill.path)}
                title={editingSkill.path}
                className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
              >
                定位 SKILL.md
              </button>
            </div>

            <div className="shrink-0 rounded-xl border border-stone-200/80 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="text-xs font-semibold text-stone-900 dark:text-zinc-100">
                {editingSkill.name}
              </div>
              <div className="truncate font-mono text-[10.5px] text-stone-400">
                {editingSkill.source} · {editingSkill.path}
              </div>
            </div>

            <textarea
              value={skillDraft}
              onChange={(e) => setSkillDraft(e.target.value)}
              className="min-h-0 flex-1 resize-none rounded-xl border border-stone-200 bg-white p-3 font-mono text-[11.5px] leading-relaxed outline-none focus:border-indigo-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
            />

            <div className="flex shrink-0 items-center justify-between">
              <button
                type="button"
                onClick={() => onToggleActiveSkill(editingSkill)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  activeSkills.some((s) => s.id === editingSkill.id)
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'
                }`}
              >
                {activeSkills.some((s) => s.id === editingSkill.id)
                  ? '✓ 已装入当前对话'
                  : '+ 装入当前对话'}
              </button>
              <button
                type="button"
                disabled={savingSkill}
                onClick={() => void handleSaveSkill()}
                className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
              >
                <Save className="h-3.5 w-3.5" />
                {savingSkill ? '保存中…' : '保存 SKILL.md'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="shrink-0 space-y-2 border-b border-stone-200/70 p-2.5 dark:border-zinc-800">
              <div className="flex items-center gap-1.5 rounded-xl border border-stone-200/90 bg-white px-2.5 py-1.5 text-xs focus-within:border-indigo-400 dark:border-zinc-800 dark:bg-zinc-900">
                <Search className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                <input
                  type="text"
                  value={skillQuery}
                  onChange={(e) => setSkillQuery(e.target.value)}
                  placeholder="搜索本机技能（也可在输入框打 / 触发）…"
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none dark:text-zinc-100"
                />
                {skillQuery && (
                  <button
                    type="button"
                    onClick={() => setSkillQuery('')}
                    className="text-stone-400 hover:text-stone-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1">
                {[
                  ['all', `全部 (${skills.length})`],
                  ['agy', 'AGY'],
                  ['shared', '共享库'],
                  ['codex', 'Codex'],
                  ['plugin', '插件技能'],
                  ['workspace', '工作区'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSkillScope(key)}
                    className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                      skillScope === key
                        ? 'bg-stone-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                        : 'bg-stone-200/60 text-stone-600 hover:bg-stone-200 dark:bg-zinc-800 dark:text-zinc-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="scroll-smooth-pane min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-2.5">
              {filteredSkills.length === 0 ? (
                <div className="rounded-xl border border-stone-200/80 bg-white p-6 text-center text-xs text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/50">
                  未找到匹配的本地技能
                </div>
              ) : (
                filteredSkills.map((skill) => {
                  const isActive = activeSkills.some((s) => s.id === skill.id)
                  return (
                    <div
                      key={skill.id}
                      className={`rounded-xl border p-2.5 transition ${
                        isActive
                          ? 'border-indigo-300 bg-indigo-50/50 dark:border-indigo-500/40 dark:bg-indigo-950/25'
                          : 'border-stone-200/85 bg-white hover:border-stone-300 dark:border-zinc-800 dark:bg-zinc-900/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-mono text-xs font-semibold text-stone-900 dark:text-zinc-100">
                              /{skill.slug}
                            </span>
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[9.5px] font-medium text-stone-500 dark:bg-zinc-800 dark:text-zinc-400">
                              {skill.source}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-stone-500 dark:text-zinc-400">
                            {skill.description}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => onToggleActiveSkill(skill)}
                            className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium transition ${
                              isActive
                                ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                                : 'border border-stone-200 bg-stone-50 text-stone-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200'
                            }`}
                          >
                            {isActive ? (
                              <>
                                <Check className="h-3 w-3" />
                                已装入
                              </>
                            ) : (
                              <>
                                <Plus className="h-3 w-3" />
                                装入对话
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void openSkillEditor(skill)}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-stone-200/80 bg-white px-2 py-0.5 text-[10.5px] text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
                          >
                            <Eye className="h-3 w-3" />
                            查看/编辑
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        ))}

      {/* 2. 官方插件实时开关 + MCP 实时开关 + 跨 CLI 矩阵 */}
      {subTab === 'mcp' && (
        <div className="scroll-smooth-pane min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
          {/* AGY 官方插件真机实时启停 */}
          {agyPlugins.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-stone-200/90 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="flex items-center justify-between text-xs font-semibold text-stone-800 dark:text-zinc-100">
                <span>官方 Antigravity 插件（真机启停）</span>
                <span className="font-mono text-[10.5px] font-normal text-stone-400">
                  agy plugin
                </span>
              </div>
              <div className="divide-y divide-stone-100 dark:divide-zinc-800">
                {agyPlugins.map((pl) => {
                  const busy = togglingKey === `plugin:${pl.name}`
                  return (
                    <div
                      key={pl.name}
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-stone-800 dark:text-zinc-100">
                            {pl.name}
                          </span>
                          {pl.version && (
                            <span className="font-mono text-[10px] text-stone-400">
                              v{pl.version}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[10.5px] text-stone-400">
                          {pl.components || pl.source}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(togglingKey)}
                        onClick={() => void handleTogglePlugin(pl)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-medium transition disabled:opacity-50 ${
                          pl.enabled
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : 'border-stone-200 bg-stone-50 text-stone-500 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400'
                        }`}
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Power className="h-3 w-3" />
                        )}
                        {pl.enabled ? '已启用' : '已停用'}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* AGY 官方 MCP 服务真机实时启停 */}
          {agyMcps.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-stone-200/90 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="flex items-center justify-between text-xs font-semibold text-stone-800 dark:text-zinc-100">
                <span>官方 MCP 服务（真机启停）</span>
                <span className="font-mono text-[10.5px] font-normal text-stone-400">
                  agy mcp
                </span>
              </div>
              <div className="divide-y divide-stone-100 dark:divide-zinc-800">
                {agyMcps.map((srv) => {
                  const busy = togglingKey === `mcp:${srv.name}`
                  return (
                    <div
                      key={srv.name}
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-xs font-medium text-stone-800 dark:text-zinc-100">
                            {srv.name}
                          </span>
                          <span className="rounded bg-stone-100 px-1 text-[9.5px] uppercase text-stone-500 dark:bg-zinc-800">
                            {srv.type}
                          </span>
                        </div>
                        <div className="truncate font-mono text-[10px] text-stone-400">
                          {srv.command}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(togglingKey)}
                        onClick={() => void handleToggleMcp(srv)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-medium transition disabled:opacity-50 ${
                          srv.enabled
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : 'border-stone-200 bg-stone-50 text-stone-500 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400'
                        }`}
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Power className="h-3 w-3" />
                        )}
                        {srv.enabled ? '已启用' : '已停用'}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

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
              当前各 CLI 配置文件中未发现额外 MCP 矩阵项
            </div>
          ) : (
            <div className="overflow-auto rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-900/60">
              <table className="w-full border-collapse text-left text-[11.5px]">
                <thead className="bg-stone-50 dark:bg-zinc-900">
                  <tr>
                    <th className="border-b border-stone-200 px-2.5 py-2 font-semibold text-stone-700 dark:border-zinc-800 dark:text-zinc-200">
                      全 CLI MCP 矩阵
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

      {/* 3. 项目规则编辑器 */}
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

      {/* 4. ACP 开放协议扩展 */}
      {subTab === 'acp' && (
        <div className="scroll-smooth-pane min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
          <div className="rounded-xl border border-stone-200/80 bg-white p-3 text-xs leading-relaxed text-stone-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300">
            <div className="font-semibold text-stone-800 dark:text-zinc-100">
              Agent Client Protocol (ACP) 开放协议扩展
            </div>
            <p className="mt-1 text-[11.5px] text-stone-500 dark:text-zinc-400">
              除 4 个深度适配引擎外，可一键注册任意遵循 ACP JSON-RPC 2.0 标准的本地智能体并实测协议握手。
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
