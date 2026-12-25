import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { ChatPane } from './components/ChatPane'
import { Composer, type SlashCmdId } from './components/Composer'
import { StatusHud } from './components/StatusHud'
import {
  ArenaView,
  type ArenaSlotState,
  type CouncilJudgeState,
} from './components/ArenaView'
import {
  AutomationsView,
  DEFAULT_AUTOMATIONS,
  type AutomationRule,
} from './components/AutomationsView'
import { StudioDrawer, type InlineDiffAuditState } from './components/StudioDrawer'
import { CliDoctorModal } from './components/CliDoctorModal'
import { QuotaModal } from './components/QuotaModal'
import { SaveDraftModal } from './components/SaveDraftModal'
import { PromptLibraryModal } from './components/PromptLibraryModal'
import { CommandPalette, type CommandAction } from './components/CommandPalette'
import { ImageLightbox } from './components/ImageLightbox'
import { ScreenCaptureModal } from './components/ScreenCaptureModal'
import { extractThreadArtifacts } from './utils/artifacts'
import {
  buildCouncilJudgePrompt,
  buildHandoffPrompt,
  buildPeerAuditPrompt,
  serializeThreadToMarkdown,
} from './utils/handoff'
import type {
  AgentHealthInfo,
  AgentId,
  AgentModelsCatalog,
  AgentQuotaInfo,
  ArtifactItem,
  AttachmentItem,
  BackgroundTaskRecord,
  ChatMessage,
  CustomAcpAgent,
  DrawerTab,
  ExecutionMode,
  PromptTemplate,
  QuotaSnapshot,
  SkillItem,
  StreamEvent,
  SubagentRunRecord,
  Thread,
  TokenUsage,
  WorkspaceFileEntry,
} from './types'
import { AGENTS, getAgentMeta, syncCustomAcpMetas } from './types'

type RequestTarget =
  | {
      kind: 'thread'
      threadId: string
      messageId: string
      agentId: AgentId
      preCheckpointId?: string
      cwd: string
    }
  | {
      kind: 'audit'
      threadId: string
      messageId: string
      auditId: string
      subagentId: string
      reviewerAgentId: AgentId
    }
  | {
      kind: 'diff_audit'
      subagentId: string
      reviewerAgentId: AgentId
    }
  | {
      kind: 'arena'
      agentId: AgentId
      subagentId: string
      baseCwd: string
      isolatedCwd?: string | null
      isolatedIsWorktree?: boolean
    }
  | {
      kind: 'council_judge'
      subagentId: string
      judgeAgentId: AgentId
    }
  | {
      kind: 'helper_subagent'
      subagentId: string
      agentId: AgentId
    }
  | {
      kind: 'automation'
      ruleId: string
      ruleName: string
      autoSaveDraft: boolean
      agentId: AgentId
    }

type NavEntry =
  | { view: 'chat'; threadId: string }
  | { view: 'arena' }
  | { view: 'automations' }

function makeId(prefix = 'id') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

function createFreshThread(agentId: AgentId, workspace: string): Thread {
  const now = Date.now()
  return {
    id: makeId('th'),
    title: '新对话',
    agentId,
    workspace,
    mode: 'safe',
    status: 'active',
    pinned: false,
    starred: false,
    sessionIds: {},
    messages: [],
    totalUsage: { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 },
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * 精准按消息快照聚合总用量（彻底消除 step_update + result 重复累计 Bug）
 */
function recomputeThreadUsage(messages: ChatMessage[]): TokenUsage {
  let maxInput = 0
  let sumOutput = 0
  let sumThinking = 0
  let sumCost = 0
  let hasCost = false
  for (const m of messages) {
    if (m.usage) {
      if (m.usage.inputTokens > maxInput) maxInput = m.usage.inputTokens
      sumOutput += m.usage.outputTokens || 0
      sumThinking += m.usage.thinkingTokens || 0
      if (typeof m.usage.costUsd === 'number') {
        sumCost += m.usage.costUsd
        hasCost = true
      }
    }
  }
  return {
    inputTokens: maxInput,
    outputTokens: sumOutput,
    thinkingTokens: sumThinking,
    costUsd: hasCost ? sumCost : undefined,
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export default function App() {
  const [darkMode, setDarkMode] = useState(
    () => localStorage.getItem('ai-desk-theme') === 'dark',
  )
  const [alwaysOnTop, setAlwaysOnTop] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [wideMode, setWideMode] = useState(
    () => localStorage.getItem('ai-desk-wide') === '1',
  )
  const [automationsMode, setAutomationsMode] = useState(false)
  const [automations, setAutomations] = useState<AutomationRule[]>(() => {
    try {
      const raw = localStorage.getItem('ai-desk-automations')
      return raw ? JSON.parse(raw) : DEFAULT_AUTOMATIONS
    } catch {
      return DEFAULT_AUTOMATIONS
    }
  })
  const [navHistory, setNavHistory] = useState<NavEntry[]>([])
  const [navIndex, setNavIndex] = useState(-1)
  const [jumpToMessageId, setJumpToMessageId] = useState<string | null>(null)
  const automationOutputsRef = useRef<Record<string, string>>({})

  // 会话与 Arena 状态
  const [threads, setThreads] = useState<Thread[]>([])
  const [threadsLoaded, setThreadsLoaded] = useState(false)
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [defaultWorkspace, setDefaultWorkspace] = useState('')

  const [arenaMode, setArenaMode] = useState(false)
  const [arenaIsolatedCoding, setArenaIsolatedCoding] = useState(false)
  const [arenaAgents, setArenaAgents] = useState<AgentId[]>(['agy', 'claude'])
  const [arenaSlots, setArenaSlots] = useState<Partial<Record<AgentId, ArenaSlotState>>>({})
  const [arenaPrompt, setArenaPrompt] = useState('')
  const [arenaAttachments, setArenaAttachments] = useState<AttachmentItem[]>([])
  const [judgeState, setJudgeState] = useState<CouncilJudgeState>({
    status: 'idle',
    judgeAgentId: 'agy',
    content: '',
  })

  // 输入与附件
  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState<AttachmentItem[]>([])

  // 本机 CLI 健康、工作区文件、模板
  const [agentsHealth, setAgentsHealth] = useState<
    Record<AgentId, AgentHealthInfo | undefined>
  >({ agy: undefined, codex: undefined, claude: undefined, gemini: undefined })
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileEntry[]>([])
  const [prompts, setPrompts] = useState<PromptTemplate[]>([])
  const [availableSkills, setAvailableSkills] = useState<SkillItem[]>([])
  const [activeSkills, setActiveSkills] = useState<SkillItem[]>([])
  const [customAcpAgents, setCustomAcpAgents] = useState<CustomAcpAgent[]>([])
  const [modelsCatalogs, setModelsCatalogs] = useState<
    Record<string, AgentModelsCatalog>
  >({})
  const [modelsLoadingAgent, setModelsLoadingAgent] = useState<string | null>(null)
  const [preferredModels, setPreferredModels] = useState<
    Record<string, { model: string | null; effort: string | null }>
  >(() => {
    try {
      const raw = localStorage.getItem('ai-desk-model-prefs')
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  })

  // 右侧模块化「概览与多模态工作台」状态（默认 352px 更紧凑，把更多宽度留给主对话区）
  const [studioOpen, setStudioOpen] = useState(() => window.innerWidth >= 1120)
  const [studioTab, setStudioTab] = useState<DrawerTab>('overview')
  const [studioWidth, setStudioWidth] = useState(352)
  const [manualArtifacts, setManualArtifacts] = useState<ArtifactItem[]>([])
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null)
  const [rawLogs, setRawLogs] = useState<string[]>([])
  const [refreshSignal, setRefreshSignal] = useState(0)
  const [focusCheckpointId, setFocusCheckpointId] = useState<string | null>(null)
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentItem | null>(null)

  // 内联只读 Diff 审计状态（绝不篡改主会话！）
  const [diffAuditState, setDiffAuditState] = useState<InlineDiffAuditState>({
    status: 'idle',
    reviewerAgentId: 'agy',
    content: '',
  })
  const diffAuditReqIdRef = useRef<string | null>(null)

  // 子智能体 & 后台任务实时注册表（直接驱动概览卡片的「子智能体 [N]」与「后台任务 [N]」！）
  const [subagents, setSubagents] = useState<SubagentRunRecord[]>([])
  const [tasks, setTasks] = useState<BackgroundTaskRecord[]>([])

  // 弹窗、全窗口拖拽层、轻提示
  const [doctorOpen, setDoctorOpen] = useState(false)
  const [quotaOpen, setQuotaOpen] = useState(false)
  const [quotaSnapshot, setQuotaSnapshot] = useState<QuotaSnapshot | null>(null)
  const [quotaLoading, setQuotaLoading] = useState(false)
  const [draftModal, setDraftModal] = useState<{
    open: boolean
    title: string
    content: string
    attachments: AttachmentItem[]
  }>({ open: false, title: '', content: '', attachments: [] })
  const [promptsOpen, setPromptsOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [captureOpen, setCaptureOpen] = useState(false)
  const [lightbox, setLightbox] = useState<{
    src: string
    title: string
    localPath?: string
  } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [windowDragging, setWindowDragging] = useState(false)
  const dragDepthRef = useRef(0)

  // 并发请求路由表
  const requestTargetsRef = useRef<Record<string, RequestTarget>>({})
  const [runningRequests, setRunningRequests] = useState<Record<string, RequestTarget>>({})

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800)
  }, [])

  // 深浅色主题同步
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode)
    localStorage.setItem('ai-desk-theme', darkMode ? 'dark' : 'light')
  }, [darkMode])

  // 窄视口自适应保护（< 1120px 自动收起右侧面板避免挤压主对话区）
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1100) {
        setStudioOpen(false)
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const applyHealthList = useCallback((list: AgentHealthInfo[]) => {
    const map: Record<AgentId, AgentHealthInfo | undefined> = {
      agy: undefined,
      codex: undefined,
      claude: undefined,
      gemini: undefined,
    }
    for (const item of list) map[item.id] = item
    setAgentsHealth(map)
  }, [])

  const addTaskRecord = useCallback((task: BackgroundTaskRecord) => {
    setTasks((prev) => [task, ...prev.slice(0, 49)])
  }, [])

  const updateTaskByRequestId = useCallback(
    (requestId: string, patch: Partial<BackgroundTaskRecord>) => {
      setTasks((prev) =>
        prev.map((t) => (t.requestId === requestId ? { ...t, ...patch } : t)),
      )
    },
    [],
  )

  const addSubagentRecord = useCallback((rec: SubagentRunRecord) => {
    setSubagents((prev) => [rec, ...prev.slice(0, 39)])
  }, [])

  // R2-2 统一失败清理器：任何 !res.ok 路径都必然释放 runningRequests，杜绝 threads.json 永久停写！
  const clearFailedRequest = useCallback(
    (requestId: string, errorText?: string, subagentId?: string) => {
      delete requestTargetsRef.current[requestId]
      setRunningRequests((prev) => {
        if (!(requestId in prev)) return prev
        const next = { ...prev }
        delete next[requestId]
        return next
      })
      updateTaskByRequestId(requestId, {
        status: 'error',
        output: errorText || '启动失败',
      })
      if (subagentId) {
        setSubagents((prev) =>
          prev.map((s) =>
            s.id === subagentId
              ? { ...s, status: 'error', requestId: null, errorText: errorText || '启动失败' }
              : s,
          ),
        )
      }
    },
    [updateTaskByRequestId],
  )

  const handleAcpAgentsChanged = useCallback((list: CustomAcpAgent[]) => {
    syncCustomAcpMetas(list)
    setCustomAcpAgents(list)
  }, [])

  const refreshQuotas = useCallback(async () => {
    if (!window.aiDesk) return
    setQuotaLoading(true)
    try {
      const snap = await window.aiDesk.fetchAllQuotas()
      setQuotaSnapshot(snap)
    } catch {
      // ignore
    } finally {
      setQuotaLoading(false)
    }
  }, [])

  // 启动时自动静默同步一次真实订阅额度（底栏实时显示 AGY / Codex 剩余百分比）
  useEffect(() => {
    void refreshQuotas()
  }, [refreshQuotas])

  const quotasByAgent = useMemo(() => {
    const map: Record<string, AgentQuotaInfo | undefined> = {}
    for (const item of quotaSnapshot?.items || []) {
      map[item.agentId] = item
    }
    return map
  }, [quotaSnapshot])

  // 启动加载
  useEffect(() => {
    let active = true
    async function bootstrap() {
      if (!window.aiDesk) {
        const fallback = createFreshThread('agy', '')
        setThreads([fallback])
        setActiveThreadId(fallback.id)
        setThreadsLoaded(true)
        return
      }
      const [ws, savedThreads, savedPrompts, healthList, savedAcps] = await Promise.all([
        window.aiDesk.getDefaultWorkspace(),
        window.aiDesk.loadThreads(),
        window.aiDesk.loadPrompts(),
        window.aiDesk.checkAgents(),
        window.aiDesk.loadCustomAcpAgents(),
      ])
      if (!active) return
      handleAcpAgentsChanged(savedAcps)
      setDefaultWorkspace(ws || '')
      applyHealthList(healthList)
      setPrompts(savedPrompts)

      if (savedThreads.length > 0) {
        const cleaned = savedThreads.map((th) => ({
          ...th,
          messages: th.messages.map((m) =>
            m.status === 'streaming' ? { ...m, status: 'stopped' as const } : m,
          ),
        }))
        setThreads(cleaned)
        setActiveThreadId(cleaned[0].id)
        setNavHistory([{ view: 'chat', threadId: cleaned[0].id }])
        setNavIndex(0)
      } else {
        const first = createFreshThread('agy', ws || '')
        setThreads([first])
        setActiveThreadId(first.id)
        setNavHistory([{ view: 'chat', threadId: first.id }])
        setNavIndex(0)
      }
      setThreadsLoaded(true)
    }
    void bootstrap()
    return () => {
      active = false
    }
  }, [applyHealthList])

  // 智能持久化：流式输出期间不高频落盘，仅在空闲时防抖写入（且 store.cjs 已剥离 Base64，零卡顿！）
  const hasAnyRunning = Object.keys(runningRequests).length > 0
  useEffect(() => {
    if (!threadsLoaded || !window.aiDesk || hasAnyRunning) return
    const timer = setTimeout(() => {
      void window.aiDesk?.saveThreads(threads)
    }, 600)
    return () => clearTimeout(timer)
  }, [threads, threadsLoaded, hasAnyRunning])

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) || threads[0] || null,
    [threads, activeThreadId],
  )
  const currentWorkspace = activeThread?.workspace || defaultWorkspace
  const activeAgentId = activeThread?.agentId || 'agy'

  const fetchModelsForAgent = useCallback(
    async (agentId: AgentId, forceRefresh = false) => {
      if (!window.aiDesk) return
      setModelsLoadingAgent(agentId)
      try {
        const cat = await window.aiDesk.listAgentModels(agentId, forceRefresh)
        setModelsCatalogs((prev) => ({ ...prev, [agentId]: cat }))
      } catch {
        // ignore
      } finally {
        setModelsLoadingAgent((cur) => (cur === agentId ? null : cur))
      }
    },
    [],
  )

  // 当切换活跃 CLI 且本地尚未拉取其真实模型目录时，自动异步加载
  useEffect(() => {
    if (!activeAgentId || modelsCatalogs[activeAgentId]) return
    void fetchModelsForAgent(activeAgentId, false)
  }, [activeAgentId, modelsCatalogs, fetchModelsForAgent])

  // 刷新工作区文件树与本机全部 Skills 索引
  useEffect(() => {
    if (!currentWorkspace || !window.aiDesk) return
    let cancelled = false
    window.aiDesk
      .listWorkspaceFiles(currentWorkspace)
      .then((list) => {
        if (!cancelled) setWorkspaceFiles(list)
      })
      .catch(() => {
        if (!cancelled) setWorkspaceFiles([])
      })
    window.aiDesk
      .listSkills?.(currentWorkspace)
      .then((sks) => {
        if (!cancelled && Array.isArray(sks)) setAvailableSkills(sks)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [currentWorkspace, refreshSignal])

  const handleToggleActiveSkill = useCallback(
    (skill: SkillItem) => {
      setActiveSkills((prev) => {
        const exists = prev.some((s) => s.id === skill.id)
        if (exists) {
          showToast(`已卸载 Skill：/${skill.slug}`)
          return prev.filter((s) => s.id !== skill.id)
        }
        showToast(`已装入 Skill：/${skill.slug}（跨引擎通用生效）`)
        return [...prev, skill]
      })
    },
    [showToast],
  )

  const handleRespondApproval = useCallback(
    async (approvalId: string, decision: 'approve' | 'approve_session' | 'deny') => {
      if (!window.aiDesk?.respondToolApproval) return
      const res = await window.aiDesk.respondToolApproval(approvalId, decision)
      if (!res.ok && res.error) {
        showToast(res.error)
      }
    },
    [showToast],
  )

  const saveAutomations = useCallback((next: AutomationRule[]) => {
    setAutomations(next)
    try {
      localStorage.setItem('ai-desk-automations', JSON.stringify(next))
    } catch {
      // ignore
    }
  }, [])

  const pushNavEntry = useCallback(
    (entry: NavEntry) => {
      setNavHistory((prev) => {
        const sliced = prev.slice(0, navIndex + 1)
        const last = sliced[sliced.length - 1]
        if (
          last &&
          last.view === entry.view &&
          (last.view !== 'chat' ||
            (entry.view === 'chat' && last.threadId === entry.threadId))
        ) {
          return prev
        }
        const next = [...sliced, entry].slice(-40)
        setNavIndex(next.length - 1)
        return next
      })
    },
    [navIndex],
  )

  const applyNavEntry = useCallback((entry: NavEntry) => {
    if (entry.view === 'arena') {
      setArenaMode(true)
      setAutomationsMode(false)
    } else if (entry.view === 'automations') {
      setArenaMode(false)
      setAutomationsMode(true)
    } else {
      setArenaMode(false)
      setAutomationsMode(false)
      setActiveThreadId(entry.threadId)
      setManualArtifacts([])
      setSelectedArtifactId(null)
    }
  }, [])

  const handleGoBack = useCallback(() => {
    if (navIndex <= 0) return
    const nextIdx = navIndex - 1
    setNavIndex(nextIdx)
    applyNavEntry(navHistory[nextIdx])
  }, [navHistory, navIndex, applyNavEntry])

  const handleGoForward = useCallback(() => {
    if (navIndex < 0 || navIndex >= navHistory.length - 1) return
    const nextIdx = navIndex + 1
    setNavIndex(nextIdx)
    applyNavEntry(navHistory[nextIdx])
  }, [navHistory, navIndex, applyNavEntry])

  const handleNewThread = useCallback(
    (agentId?: AgentId) => {
      const next = createFreshThread(
        agentId || activeThread?.agentId || 'agy',
        currentWorkspace || defaultWorkspace,
      )
      setThreads((prev) => [next, ...prev])
      setActiveThreadId(next.id)
      setArenaMode(false)
      setAutomationsMode(false)
      setManualArtifacts([])
      setSelectedArtifactId(null)
      pushNavEntry({ view: 'chat', threadId: next.id })
    },
    [activeThread?.agentId, currentWorkspace, defaultWorkspace, pushNavEntry],
  )

  const openSaveDraftForCurrent = useCallback(() => {
    const content =
      activeThread && activeThread.messages.length > 0
        ? serializeThreadToMarkdown(activeThread)
        : input || ''
    const allAtts = (activeThread?.messages || []).flatMap(
      (m) => m.attachments || [],
    )
    setDraftModal({
      open: true,
      title: activeThread?.title || 'AI草稿',
      content,
      attachments: allAtts.length > 0 ? allAtts : attachments,
    })
  }, [activeThread, attachments, input])

  const handleRunAutomation = useCallback(
    async (rule: AutomationRule) => {
      if (!window.aiDesk) return
      const reqId = makeId('auto-run')
      automationOutputsRef.current[reqId] = ''
      setAutomations((prev) =>
        prev.map((r) =>
          r.id === rule.id
            ? { ...r, lastStatus: 'running', lastRunAt: Date.now(), lastError: undefined }
            : r,
        ),
      )

      const target: RequestTarget = {
        kind: 'automation',
        ruleId: rule.id,
        ruleName: rule.name,
        autoSaveDraft: rule.autoSaveDraft,
        agentId: rule.agentId,
      }
      requestTargetsRef.current[reqId] = target
      setRunningRequests((prev) => ({ ...prev, [reqId]: target }))
      addTaskRecord({
        id: makeId('tk'),
        requestId: reqId,
        title: `自动化 · ${rule.name}`,
        category: 'cli',
        status: 'running',
        detail: `${getAgentMeta(rule.agentId).shortLabel} · ${currentWorkspace}`,
        createdAt: Date.now(),
      })

      const res = await window.aiDesk.runPrompt({
        requestId: reqId,
        agentId: rule.agentId,
        prompt: rule.prompt,
        cwd: currentWorkspace || defaultWorkspace,
        mode: 'safe',
        model: preferredModels[rule.agentId]?.model ?? null,
        effort: preferredModels[rule.agentId]?.effort ?? null,
      })

      if (!res.ok) {
        clearFailedRequest(reqId, res.error)
        setAutomations((prev) =>
          prev.map((r) =>
            r.id === rule.id
              ? { ...r, lastStatus: 'error', lastError: res.error || '启动失败' }
              : r,
          ),
        )
        showToast(res.error || '自动化任务启动失败')
      } else {
        showToast(`已触发自动化：${rule.name}`)
      }
    },
    [addTaskRecord, clearFailedRequest, currentWorkspace, defaultWorkspace, preferredModels, showToast],
  )

  // 定时自动化轮询调度器（每 30 秒检查一次已开启的定时任务）
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now()
      for (const rule of automations) {
        if (!rule.enabled || rule.intervalMinutes <= 0 || rule.lastStatus === 'running') continue
        const last = rule.lastRunAt || 0
        if (now - last >= rule.intervalMinutes * 60 * 1000) {
          void handleRunAutomation(rule)
        }
      }
    }, 30000)
    return () => clearInterval(timer)
  }, [automations, handleRunAutomation])

  // 全局快捷键（Ctrl+K 搜索 / Ctrl+B 右侧栏 / Ctrl+\ 左侧栏 / Ctrl+N 新建 / Ctrl+S 存草稿 / Alt+←→ 历史导航）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setStudioOpen((v) => !v)
      } else if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault()
        setSidebarOpen((v) => !v)
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        handleNewThread()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        openSaveDraftForCurrent()
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        handleGoBack()
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault()
        handleGoForward()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleNewThread, openSaveDraftForCurrent, handleGoBack, handleGoForward])

  // 统一流式事件总线（驱动主对话、同行审稿、内联 Diff 审稿、Arena、Council Judge、并行子智能体与后台任务！）
  useEffect(() => {
    if (!window.aiDesk) return
    const unsubscribe = window.aiDesk.onStreamEvent((event: StreamEvent) => {
      if (event.type === 'raw' && event.text) {
        setRawLogs((prev) => [...prev.slice(-450), `[${event.agentId}] ${event.text}`])
        return
      }

      const target = requestTargetsRef.current[event.requestId]
      if (!target) return

      // --- 1. 主对话线程 ---
      if (target.kind === 'thread') {
        setThreads((prev) =>
          prev.map((th) => {
            if (th.id !== target.threadId) return th
            const nextSessionIds =
              event.type === 'session' && event.sessionId
                ? { ...th.sessionIds, [target.agentId]: event.sessionId }
                : th.sessionIds

            const nextMessages = th.messages.map((m) => {
              if (m.id !== target.messageId) return m
              if (event.type === 'delta' && event.text) {
                return { ...m, content: m.content + event.text }
              }
              if (event.type === 'step' && event.step) {
                const existing = m.steps || []
                const idx = existing.findIndex((s) => s.id === event.step!.id)
                const nextSteps =
                  idx >= 0
                    ? existing.map((s, i) => (i === idx ? { ...s, ...event.step! } : s))
                    : [...existing, event.step]
                return { ...m, steps: nextSteps }
              }
              if (event.type === 'usage' && event.usage) {
                return { ...m, usage: event.usage }
              }
              if (event.type === 'rate_limit' && event.rateLimit) {
                return { ...m, rateLimit: event.rateLimit }
              }
              if (event.type === 'approval_request' && event.approval) {
                const existing = m.approvals || []
                return {
                  ...m,
                  approvals: [...existing, event.approval],
                }
              }
              if (event.type === 'approval_resolved' && event.approvalId && event.decision) {
                return {
                  ...m,
                  approvals: (m.approvals || []).map((a) =>
                    a.id === event.approvalId ? { ...a, status: event.decision! } : a,
                  ),
                }
              }
              if (event.type === 'done') {
                return {
                  ...m,
                  status: m.status === 'stopped' ? ('stopped' as const) : ('done' as const),
                  elapsedMs: event.elapsedMs,
                }
              }
              if (event.type === 'error') {
                return {
                  ...m,
                  status: 'error' as const,
                  errorText: event.text || '执行失败',
                  rateLimit: event.rateLimit || m.rateLimit,
                  elapsedMs: event.elapsedMs,
                }
              }
              return m
            })

            return {
              ...th,
              sessionIds: nextSessionIds,
              messages: nextMessages,
              totalUsage: recomputeThreadUsage(nextMessages),
              updatedAt: Date.now(),
            }
          }),
        )

        // 可写轮次结束后自动检查时光机变更，把「本轮变动 N 个文件 · 查看 Diff · 一键回滚」胶囊挂到该消息下！
        if (event.type === 'done' && target.preCheckpointId && window.aiDesk) {
          const cpId = target.preCheckpointId
          window.aiDesk
            .diffCheckpoint(target.cwd, cpId)
            .then((diffRes) => {
              if (diffRes.changes.length === 0) return
              setThreads((prev) =>
                prev.map((th) =>
                  th.id === target.threadId
                    ? {
                        ...th,
                        messages: th.messages.map((m) =>
                          m.id === target.messageId
                            ? {
                                ...m,
                                checkpointRef: {
                                  checkpointId: cpId,
                                  changedFilesCount: diffRes.changes.length,
                                  changedPaths: diffRes.changes.map((c) => c.path),
                                },
                              }
                            : m,
                        ),
                      }
                    : th,
                ),
              )
            })
            .catch(() => {})
        }
      }

      // --- 2. 消息同行交叉审稿（同步更新 Subagents 列表） ---
      if (target.kind === 'audit') {
        setThreads((prev) =>
          prev.map((th) =>
            th.id !== target.threadId
              ? th
              : {
                  ...th,
                  messages: th.messages.map((m) =>
                    m.id !== target.messageId
                      ? m
                      : {
                          ...m,
                          audits: (m.audits || []).map((a) => {
                            if (a.id !== target.auditId) return a
                            if (event.type === 'delta' && event.text)
                              return { ...a, content: a.content + event.text }
                            if (event.type === 'done')
                              return { ...a, status: 'done' as const, elapsedMs: event.elapsedMs }
                            if (event.type === 'error')
                              return {
                                ...a,
                                status: 'error' as const,
                                errorText: event.text || '审稿失败',
                                elapsedMs: event.elapsedMs,
                              }
                            return a
                          }),
                        },
                  ),
                },
          ),
        )
      }

      // --- 3. 内联只读 Diff 审稿 ---
      if (target.kind === 'diff_audit') {
        setDiffAuditState((prev) => {
          if (event.type === 'delta' && event.text)
            return { ...prev, content: prev.content + event.text }
          if (event.type === 'done')
            return { ...prev, status: 'done', elapsedMs: event.elapsedMs }
          if (event.type === 'error')
            return {
              ...prev,
              status: 'error',
              errorText: event.text || '审计失败',
              elapsedMs: event.elapsedMs,
            }
          return prev
        })
      }

      // --- 4. 多 AI 竞技场（含步骤轨迹、限流与隔离区 Diff 拉取！） ---
      if (target.kind === 'arena') {
        setArenaSlots((prev) => {
          const cur = prev[target.agentId]
          if (!cur || !cur.message) return prev
          const msg = cur.message
          let nextMsg = msg
          let nextSession = cur.sessionId

          if (event.type === 'session' && event.sessionId) nextSession = event.sessionId
          if (event.type === 'delta' && event.text) {
            nextMsg = { ...msg, content: msg.content + event.text }
          } else if (event.type === 'step' && event.step) {
            const existing = msg.steps || []
            const idx = existing.findIndex((s) => s.id === event.step!.id)
            const nextSteps =
              idx >= 0
                ? existing.map((s, i) => (i === idx ? { ...s, ...event.step! } : s))
                : [...existing, event.step]
            nextMsg = { ...msg, steps: nextSteps }
          } else if (event.type === 'usage' && event.usage) {
            nextMsg = { ...msg, usage: event.usage }
          } else if (event.type === 'rate_limit' && event.rateLimit) {
            nextMsg = { ...msg, rateLimit: event.rateLimit }
          } else if (event.type === 'done') {
            nextMsg = {
              ...msg,
              status: msg.status === 'stopped' ? 'stopped' : 'done',
              elapsedMs: event.elapsedMs,
            }
          } else if (event.type === 'error') {
            nextMsg = {
              ...msg,
              status: 'error',
              errorText: event.text || '执行失败',
              elapsedMs: event.elapsedMs,
            }
          }

          return {
            ...prev,
            [target.agentId]: {
              ...cur,
              sessionId: nextSession,
              requestId:
                event.type === 'done' || event.type === 'error' ? null : cur.requestId,
              message: nextMsg,
            },
          }
        })

        // 隔离编码结束后拉取该选手独立工作区的完整 Diff（支持 Git untracked 新增文件与非 Git 临时沙箱！）
        if (event.type === 'done' && !event.cancelled && target.isolatedCwd && window.aiDesk) {
          const isoCwd = target.isolatedCwd
          const baseCwd = target.baseCwd
          const isWt = Boolean(target.isolatedIsWorktree)
          const aid = target.agentId
          window.aiDesk
            .diffArenaIsolatedWorkspace(baseCwd, isoCwd, isWt)
            .then((d) => {
              if (d.diff) {
                setArenaSlots((prev) =>
                  prev[aid] ? { ...prev, [aid]: { ...prev[aid]!, isolatedDiff: d.diff } } : prev,
                )
              }
            })
            .catch(() => {})
        }
      }

      // --- 5. 多模型综合裁决（Council Judge） ---
      if (target.kind === 'council_judge') {
        setJudgeState((prev) => {
          if (event.type === 'delta' && event.text)
            return { ...prev, content: prev.content + event.text }
          if (event.type === 'done')
            return { ...prev, status: 'done', elapsedMs: event.elapsedMs }
          if (event.type === 'error')
            return {
              ...prev,
              status: 'error',
              errorText: event.text || '综合裁决失败',
              elapsedMs: event.elapsedMs,
            }
          return prev
        })
      }

      // --- 自动化任务流式归档 ---
      if (target.kind === 'automation') {
        if (event.type === 'delta' && event.text) {
          automationOutputsRef.current[event.requestId] =
            (automationOutputsRef.current[event.requestId] || '') + event.text
        } else if (event.type === 'done' || event.type === 'error') {
          const finalOut = automationOutputsRef.current[event.requestId] || ''
          delete automationOutputsRef.current[event.requestId]
          setAutomations((prev) => {
            const next = prev.map((r) =>
              r.id === target.ruleId
                ? {
                    ...r,
                    lastStatus: event.type === 'error' ? ('error' as const) : ('done' as const),
                    lastOutput: event.type === 'done' ? finalOut : r.lastOutput,
                    lastError: event.type === 'error' ? event.text || '执行失败' : undefined,
                  }
                : r,
            )
            try {
              localStorage.setItem('ai-desk-automations', JSON.stringify(next))
            } catch {
              // ignore
            }
            return next
          })
          if (event.type === 'done' && target.autoSaveDraft && finalOut.trim()) {
            void window.aiDesk
              ?.saveLocalDraft?.({
                title: `自动化_${target.ruleName}`,
                content: finalOut,
                copyAttachments: false,
              })
              .then((saved) => {
                if (saved?.ok) showToast(`自动化产出已自动存草稿：${saved.fileName}`)
              })
              .catch(() => {})
          }
        }
      }

      // --- 同步更新「子智能体」注册表（保留手动停止的 stopped 状态！） ---
      if ('subagentId' in target && target.subagentId) {
        const subId = target.subagentId
        setSubagents((prev) =>
          prev.map((s) => {
            if (s.id !== subId) return s
            if (event.type === 'delta' && event.text)
              return { ...s, output: s.output + event.text }
            if (event.type === 'done')
              return {
                ...s,
                status: event.cancelled || s.status === 'stopped' ? 'stopped' : 'done',
                requestId: null,
                elapsedMs: event.elapsedMs,
              }
            if (event.type === 'error')
              return {
                ...s,
                status: 'error',
                requestId: null,
                errorText: event.text || '执行失败',
                elapsedMs: event.elapsedMs,
              }
            return s
          }),
        )
      }

      // --- 收尾：更新后台任务（保留手动停止状态）、清理活跃表、触发后台桌面通知 ---
      if (event.type === 'done' || event.type === 'error') {
        setTasks((prev) =>
          prev.map((t) =>
            t.requestId === event.requestId
              ? {
                  ...t,
                  status:
                    event.type === 'error'
                      ? 'error'
                      : event.cancelled || t.status === 'stopped'
                        ? 'stopped'
                        : 'done',
                  elapsedMs: event.elapsedMs,
                  output: event.type === 'error' ? event.text : t.output,
                }
              : t,
          ),
        )
        if (diffAuditReqIdRef.current === event.requestId) {
          diffAuditReqIdRef.current = null
        }
        delete requestTargetsRef.current[event.requestId]
        setRunningRequests((prev) => {
          const next = { ...prev }
          delete next[event.requestId]
          return next
        })
        setRefreshSignal((s) => s + 1)
        window.aiDesk?.checkAgents().then(applyHealthList)
        void refreshQuotas()

        // 后台完成 Windows 桌面通知（仅窗口未聚焦时弹出）
        const meta = getAgentMeta(event.agentId)
        void window.aiDesk?.notifyDesktop(
          event.type === 'done'
            ? `AI Desk · ${meta.shortLabel} 已完成回复`
            : `AI Desk · ${meta.shortLabel} 执行遇到异常`,
          event.type === 'done'
            ? `耗时 ${((event.elapsedMs || 0) / 1000).toFixed(1)}s，点击回到工作台查看`
            : (event.text || '请查看详情').slice(0, 100),
        )
      }
    })
    return unsubscribe
  }, [applyHealthList, refreshQuotas, updateTaskByRequestId])

  // 提取当前会话的全部 Artifact
  const threadArtifacts = useMemo(() => {
    const extracted = activeThread ? extractThreadArtifacts(activeThread.messages) : []
    const combined = [...manualArtifacts]
    for (const art of extracted) {
      if (!combined.some((c) => c.code === art.code && c.kind === art.kind)) {
        combined.push(art)
      }
    }
    return combined
  }, [activeThread, manualArtifacts])

  const handleOpenArtifact = useCallback((artifact: ArtifactItem) => {
    setManualArtifacts((prev) => [
      artifact,
      ...prev.filter((a) => a.code !== artifact.code),
    ])
    setSelectedArtifactId(artifact.id)
    setStudioTab('browser')
    setStudioOpen(true)
  }, [])

  const updateActiveThread = useCallback(
    (updater: (th: Thread) => Thread) => {
      if (!activeThread) return
      setThreads((prev) =>
        prev.map((th) => (th.id === activeThread.id ? updater(th) : th)),
      )
    },
    [activeThread],
  )

  // 发送单线程多模态消息（支持显式 overrideMode 隔离安全边界）
  const sendThreadPrompt = async (
    promptText: string,
    msgAttachments: AttachmentItem[] = [],
    options?: {
      overrideAgentId?: AgentId
      overrideMode?: ExecutionMode
      forceFreshSession?: boolean
      truncateBeforeMsgId?: string
    },
  ) => {
    if (!activeThread || !window.aiDesk) return
    const trimmed = promptText.trim()
    if (!trimmed && msgAttachments.length === 0) return

    const targetAgent = options?.overrideAgentId || activeThread.agentId
    const effectiveMode = options?.overrideMode || activeThread.mode
    const cwd = activeThread.workspace || defaultWorkspace

    let preCheckpointId: string | undefined
    if (effectiveMode !== 'safe' && cwd) {
      try {
        const turnNum = Math.floor(activeThread.messages.length / 2) + 1
        const cp = await window.aiDesk.createCheckpoint(
          cwd,
          `第 ${turnNum} 轮 · ${getAgentMeta(targetAgent).shortLabel} 执行前`,
          targetAgent,
        )
        preCheckpointId = cp.id
        addTaskRecord({
          id: makeId('tk'),
          title: `自动快照：${cp.label}`,
          category: 'checkpoint',
          status: 'done',
          detail: `追踪 ${cp.fileCount} 个文件`,
          createdAt: Date.now(),
        })
        setRefreshSignal((s) => s + 1)
      } catch {
        // ignore
      }
    }

    const requestId = makeId('req')
    const userMsg: ChatMessage = {
      id: makeId('u'),
      role: 'user',
      content: trimmed,
      attachments: msgAttachments.length > 0 ? msgAttachments : undefined,
      createdAt: Date.now(),
    }
    const assistantMsg: ChatMessage = {
      id: makeId('a'),
      role: 'assistant',
      agentId: targetAgent,
      content: '',
      steps: [],
      status: 'streaming',
      createdAt: Date.now(),
    }

    const nextTitle =
      activeThread.title === '新对话' && trimmed
        ? trimmed.replace(/\s+/g, ' ').slice(0, 26)
        : activeThread.title

    const existingSessionId = options?.forceFreshSession
      ? null
      : activeThread.sessionIds[targetAgent] || null

    const target: RequestTarget = {
      kind: 'thread',
      threadId: activeThread.id,
      messageId: assistantMsg.id,
      agentId: targetAgent,
      preCheckpointId,
      cwd,
    }
    requestTargetsRef.current[requestId] = target
    setRunningRequests((prev) => ({ ...prev, [requestId]: target }))
    addTaskRecord({
      id: makeId('tk'),
      requestId,
      title: `${getAgentMeta(targetAgent).shortLabel} 对话：${(trimmed || '多模态提问').slice(0, 28)}`,
      category: 'cli',
      status: 'running',
      detail: `工作区：${cwd} · 模式：${effectiveMode}`,
      createdAt: Date.now(),
    })

    setThreads((prev) =>
      prev.map((th) => {
        if (th.id !== activeThread.id) return th
        let baseMessages = th.messages
        if (options?.truncateBeforeMsgId) {
          const cut = baseMessages.findIndex((m) => m.id === options.truncateBeforeMsgId)
          if (cut >= 0) baseMessages = baseMessages.slice(0, cut)
        }
        return {
          ...th,
          title: nextTitle,
          agentId: targetAgent,
          messages: [...baseMessages, userMsg, assistantMsg],
          updatedAt: Date.now(),
        }
      }),
    )

    const savedPref = preferredModels[targetAgent]
    const useModel =
      targetAgent === activeThread.agentId
        ? activeThread.model ?? savedPref?.model ?? null
        : savedPref?.model ?? null
    const useEffort =
      targetAgent === activeThread.agentId
        ? activeThread.effort ?? savedPref?.effort ?? null
        : savedPref?.effort ?? null

    const res = await window.aiDesk.runPrompt({
      requestId,
      agentId: targetAgent,
      prompt: trimmed || '请结合我附上的多模态文件/截图进行分析与解答。',
      cwd,
      mode: effectiveMode,
      sessionId: existingSessionId,
      attachments: msgAttachments,
      model: useModel,
      effort: useEffort,
      skills: activeSkills.map((s) => s.path),
    })

    if (!res.ok) {
      delete requestTargetsRef.current[requestId]
      setRunningRequests((prev) => {
        const next = { ...prev }
        delete next[requestId]
        return next
      })
      updateTaskByRequestId(requestId, { status: 'error', output: res.error })
      setThreads((prev) =>
        prev.map((th) =>
          th.id === activeThread.id
            ? {
                ...th,
                messages: th.messages.map((m) =>
                  m.id === assistantMsg.id
                    ? { ...m, status: 'error', errorText: res.error || '启动失败' }
                    : m,
                ),
              }
            : th,
        ),
      )
    }
  }

  // 多 AI 并行竞技场（支持多轮续聊 + 可选隔离 Worktree 并行编码！）
  const sendArenaPrompt = async (promptText: string, msgAttachments: AttachmentItem[]) => {
    if (!window.aiDesk) return
    const trimmed = promptText.trim()
    if (!trimmed && msgAttachments.length === 0) return

    setArenaPrompt(trimmed || '多模态文件分析')
    setArenaAttachments(msgAttachments)
    setJudgeState({ status: 'idle', judgeAgentId: 'agy', content: '' })

    for (const agentId of arenaAgents) {
      let slotCwd = currentWorkspace
      let isWorktree = false
      const prevSlot = arenaSlots[agentId]

      // 隔离并行编码模式：为每位选手复用或创建独立 Worktree / 临时沙箱
      if (arenaIsolatedCoding && currentWorkspace) {
        if (prevSlot?.isolatedCwd) {
          slotCwd = prevSlot.isolatedCwd
          isWorktree = Boolean(prevSlot.isolatedIsWorktree)
        } else {
          try {
            const iso = await window.aiDesk.prepareArenaIsolatedWorkspace(
              currentWorkspace,
              agentId,
            )
            slotCwd = iso.cwd
            isWorktree = iso.isWorktree
            addTaskRecord({
              id: makeId('tk'),
              title: `Arena 隔离沙箱 (${getAgentMeta(agentId).shortLabel})`,
              category: 'worktree',
              status: 'done',
              detail: iso.branch ? `分支 ${iso.branch} · ${iso.cwd}` : iso.cwd,
              createdAt: Date.now(),
            })
          } catch {
            slotCwd = currentWorkspace
          }
        }
      }

      const requestId = makeId(`arena-${agentId}`)
      const subagentId = makeId('sub')
      const assistantMsg: ChatMessage = {
        id: makeId('am'),
        role: 'assistant',
        agentId,
        content: '',
        steps: [],
        status: 'streaming',
        createdAt: Date.now(),
      }
      const target: RequestTarget = {
        kind: 'arena',
        agentId,
        subagentId,
        baseCwd: currentWorkspace,
        isolatedCwd: arenaIsolatedCoding ? slotCwd : null,
        isolatedIsWorktree: isWorktree,
      }
      requestTargetsRef.current[requestId] = target
      setRunningRequests((prev) => ({ ...prev, [requestId]: target }))

      addSubagentRecord({
        id: subagentId,
        requestId,
        role: arenaIsolatedCoding ? 'Arena 隔离编码选手' : 'Arena 竞速选手',
        kind: 'arena',
        agentId,
        promptPreview: trimmed.slice(0, 60),
        status: 'running',
        output: '',
        createdAt: Date.now(),
      })
      addTaskRecord({
        id: makeId('tk'),
        requestId,
        title: `Arena · ${getAgentMeta(agentId).shortLabel}`,
        category: 'cli',
        status: 'running',
        detail: slotCwd,
        createdAt: Date.now(),
      })

      setArenaSlots((prev) => ({
        ...prev,
        [agentId]: {
          agentId,
          requestId,
          message: assistantMsg,
          sessionId: prevSlot?.sessionId || null,
          isolatedCwd: arenaIsolatedCoding ? slotCwd : null,
          isolatedIsWorktree: isWorktree,
          isolatedDiff: prevSlot?.isolatedDiff,
        },
      }))

      const slotPref = preferredModels[agentId]
      const res = await window.aiDesk.runPrompt({
        requestId,
        agentId,
        prompt: trimmed || '请结合我附上的多模态文件/截图进行分析与解答。',
        cwd: slotCwd,
        mode: arenaIsolatedCoding ? 'edit' : 'safe',
        sessionId: prevSlot?.sessionId || null,
        attachments: msgAttachments,
        model: slotPref?.model ?? null,
        effort: slotPref?.effort ?? null,
      })

      if (!res.ok) {
        clearFailedRequest(requestId, res.error, subagentId)
        setArenaSlots((prev) => ({
          ...prev,
          [agentId]: {
            ...(prev[agentId] || { agentId }),
            requestId: null,
            message: { ...assistantMsg, status: 'error', errorText: res.error },
          },
        }))
      }
    }
  }

  // 多模型综合裁决（Council Judge）
  const handleRunCouncilJudge = async (judgeAgentId: AgentId) => {
    if (!window.aiDesk) return
    const entries = arenaAgents
      .map((id) => ({
        agentId: id,
        answer: arenaSlots[id]?.message?.content || '',
        diff: arenaSlots[id]?.isolatedDiff,
      }))
      .filter((e) => e.answer.trim())
    if (entries.length < 2) return

    const requestId = makeId('judge')
    const subagentId = makeId('sub')
    const target: RequestTarget = { kind: 'council_judge', subagentId, judgeAgentId }
    requestTargetsRef.current[requestId] = target
    setRunningRequests((prev) => ({ ...prev, [requestId]: target }))
    setJudgeState({ status: 'streaming', judgeAgentId, content: '' })

    addSubagentRecord({
      id: subagentId,
      requestId,
      role: 'Arena 综合裁决官 (Judge)',
      kind: 'council_judge',
      agentId: judgeAgentId,
      promptPreview: `综合评审 ${entries.length} 位选手方案`,
      status: 'running',
      output: '',
      createdAt: Date.now(),
    })
    addTaskRecord({
      id: makeId('tk'),
      requestId,
      title: `Council Judge (${getAgentMeta(judgeAgentId).shortLabel})`,
      category: 'cli',
      status: 'running',
      createdAt: Date.now(),
    })

    const prompt = buildCouncilJudgePrompt({ question: arenaPrompt, entries })
    const res = await window.aiDesk.runPrompt({
      requestId,
      agentId: judgeAgentId,
      prompt,
      cwd: currentWorkspace,
      mode: 'safe',
    })
    if (!res.ok) {
      clearFailedRequest(requestId, res.error, subagentId)
      setJudgeState({
        status: 'error',
        judgeAgentId,
        content: '',
        errorText: res.error || '启动裁决失败',
      })
    }
  }

  const cleanupAllArenaIsolated = async () => {
    if (!window.aiDesk || !currentWorkspace) return
    const entries = Object.values(arenaSlots)
    for (const slot of entries) {
      if (slot?.isolatedCwd) {
        await window.aiDesk
          .cleanupArenaIsolatedWorkspace(
            currentWorkspace,
            slot.isolatedCwd,
            Boolean(slot.isolatedIsWorktree),
          )
          .catch(() => {})
      }
    }
  }

  const handlePromoteArenaWinner = async (winnerId: AgentId) => {
    const slot = arenaSlots[winnerId]
    if (!slot?.message) return

    // 若该选手在隔离沙箱写出了代码，自动安全备份主目录、应用胜出者改动并清理全部临时隔离沙箱！
    if (slot.isolatedCwd && window.aiDesk && currentWorkspace) {
      try {
        if (slot.isolatedDiff?.trim()) {
          await window.aiDesk.createCheckpoint(
            currentWorkspace,
            `合并 Arena 胜出者 (${getAgentMeta(winnerId).shortLabel}) 前自动备份`,
            winnerId,
          )
          const applied = await window.aiDesk.applyArenaWinnerToWorkspace(
            currentWorkspace,
            slot.isolatedCwd,
            Boolean(slot.isolatedIsWorktree),
          )
          showToast(
            `已将 ${getAgentMeta(winnerId).shortLabel} 隔离区改动合并回主目录（${applied.appliedFiles} 个文件）`,
          )
          setRefreshSignal((s) => s + 1)
        }
        await cleanupAllArenaIsolated()
      } catch (err) {
        showToast(err instanceof Error ? err.message : '合并隔离改动失败')
      }
    }

    const next = createFreshThread(winnerId, currentWorkspace)
    next.title = arenaPrompt
      ? arenaPrompt.slice(0, 26)
      : `${getAgentMeta(winnerId).shortLabel} 胜出方案`
    if (slot.sessionId) next.sessionIds[winnerId] = slot.sessionId
    next.messages = [
      {
        id: makeId('u'),
        role: 'user',
        content: arenaPrompt,
        attachments: arenaAttachments.length ? arenaAttachments : undefined,
        createdAt: Date.now() - 1000,
      },
      { ...slot.message, status: 'done' },
    ]
    next.totalUsage = recomputeThreadUsage(next.messages)
    setThreads((prev) => [next, ...prev])
    setActiveThreadId(next.id)
    setArenaMode(false)
    showToast(`已采纳 ${getAgentMeta(winnerId).name} 胜出并转为正式会话`)
  }

  const handlePromoteJudgeSynthesis = () => {
    if (!judgeState.content) return
    const next = createFreshThread(judgeState.judgeAgentId, currentWorkspace)
    next.title = `[综合最优] ${arenaPrompt.slice(0, 20)}`
    next.messages = [
      {
        id: makeId('u'),
        role: 'user',
        content: arenaPrompt,
        attachments: arenaAttachments.length ? arenaAttachments : undefined,
        createdAt: Date.now() - 1000,
      },
      {
        id: makeId('a'),
        role: 'assistant',
        agentId: judgeState.judgeAgentId,
        content: judgeState.content,
        status: 'done',
        elapsedMs: judgeState.elapsedMs,
        createdAt: Date.now(),
      },
    ]
    setThreads((prev) => [next, ...prev])
    setActiveThreadId(next.id)
    setArenaMode(false)
    showToast('已将综合裁决方案转为正式持久化会话')
  }

  // 跨 AI 一键热交接（Mid-Thread Handoff）
  const handleHandoffToAgent = async (targetAgentId: AgentId) => {
    if (!activeThread || !window.aiDesk) return
    const fromAgent = activeThread.agentId
    if (fromAgent === targetAgentId) return

    let changedFiles: string[] = []
    try {
      const git = await window.aiDesk.getGitStatus(currentWorkspace)
      if (git.isGitRepo) changedFiles = git.files.map((f) => `${f.status}: ${f.path}`)
    } catch {
      // ignore
    }

    const handoffDivider: ChatMessage = {
      id: makeId('ho'),
      role: 'system_handoff',
      content: `已从 ${getAgentMeta(fromAgent).name} 无缝热交接至 ${getAgentMeta(targetAgentId).name}`,
      createdAt: Date.now(),
    }

    const brief = buildHandoffPrompt({
      fromAgent,
      toAgent: targetAgentId,
      messages: activeThread.messages,
      workspace: currentWorkspace,
      changedFiles,
    })

    setThreads((prev) =>
      prev.map((th) =>
        th.id === activeThread.id
          ? {
              ...th,
              agentId: targetAgentId,
              messages: [...th.messages, handoffDivider],
              updatedAt: Date.now(),
            }
          : th,
      ),
    )

    showToast(`正在携带摘要热交接给 ${getAgentMeta(targetAgentId).shortLabel}…`)
    await sendThreadPrompt(brief, [], {
      overrideAgentId: targetAgentId,
      forceFreshSession: true,
    })
  }

  // 上下文压缩续聊（Compact Thread）
  const handleCompactThread = async () => {
    if (!activeThread || activeThread.messages.length === 0) return
    const brief = buildHandoffPrompt({
      fromAgent: activeThread.agentId,
      toAgent: activeThread.agentId,
      messages: activeThread.messages,
      workspace: currentWorkspace,
      userContinuation: '请将以上对话上下文承接为全新精简会话，用 3 个要点确认当前进展，随后等待我继续指示。',
    })
    const divider: ChatMessage = {
      id: makeId('cmp'),
      role: 'system_handoff',
      content: '已压缩上下文并开启低开销新会话记忆',
      createdAt: Date.now(),
    }
    setThreads((prev) =>
      prev.map((th) =>
        th.id === activeThread.id
          ? { ...th, messages: [...th.messages, divider] }
          : th,
      ),
    )
    await sendThreadPrompt(brief, [], {
      overrideMode: 'safe',
      forceFreshSession: true,
    })
  }

  // 1 键同行交叉审稿（同时兼容 Git Diff 与 非 Git 时光机检查点 Diff！）
  const handlePeerAuditMessage = async (
    messageId: string,
    reviewerAgentId: AgentId,
  ) => {
    if (!activeThread || !window.aiDesk) return
    const msgIdx = activeThread.messages.findIndex((m) => m.id === messageId)
    if (msgIdx < 0) return
    const targetMsg = activeThread.messages[msgIdx]
    const prevUser = [...activeThread.messages.slice(0, msgIdx)]
      .reverse()
      .find((m) => m.role === 'user')

    let diffContext = ''
    try {
      const d = await window.aiDesk.getGitDiff(currentWorkspace)
      if (d.isGitRepo && d.diff) {
        diffContext = d.diff
      } else {
        // 非 Git 目录自动喂入最新时光机检查点 Diff！
        const cps = await window.aiDesk.listCheckpoints(currentWorkspace)
        if (cps.length > 0) {
          const cpDiff = await window.aiDesk.diffCheckpoint(currentWorkspace, cps[0].id)
          if (cpDiff.changes.length > 0) {
            diffContext = cpDiff.changes.map((c) => c.patch).join('\n\n')
          }
        }
      }
    } catch {
      // ignore
    }

    const auditId = makeId('aud')
    const requestId = makeId('aud-req')
    const subagentId = makeId('sub')
    const target: RequestTarget = {
      kind: 'audit',
      threadId: activeThread.id,
      messageId,
      auditId,
      subagentId,
      reviewerAgentId,
    }
    requestTargetsRef.current[requestId] = target
    setRunningRequests((prev) => ({ ...prev, [requestId]: target }))

    addSubagentRecord({
      id: subagentId,
      requestId,
      role: '同行交叉审稿人 (只读)',
      kind: 'peer_audit',
      agentId: reviewerAgentId,
      promptPreview: `审阅 ${getAgentMeta(targetMsg.agentId || activeThread.agentId).shortLabel} 回复`,
      status: 'running',
      output: '',
      createdAt: Date.now(),
    })
    addTaskRecord({
      id: makeId('tk'),
      requestId,
      title: `同行审稿 (${getAgentMeta(reviewerAgentId).shortLabel})`,
      category: 'cli',
      status: 'running',
      createdAt: Date.now(),
    })

    setThreads((prev) =>
      prev.map((th) =>
        th.id === activeThread.id
          ? {
              ...th,
              messages: th.messages.map((m) =>
                m.id === messageId
                  ? {
                      ...m,
                      audits: [
                        ...(m.audits || []),
                        {
                          id: auditId,
                          reviewerAgentId,
                          status: 'streaming',
                          content: '',
                          createdAt: Date.now(),
                        },
                      ],
                    }
                  : m,
              ),
            }
          : th,
      ),
    )

    const auditPrompt = buildPeerAuditPrompt({
      authorAgent: targetMsg.agentId || activeThread.agentId,
      userQuestion: prevUser?.content || '',
      assistantAnswer: targetMsg.content,
      gitDiff: diffContext,
    })

    const res = await window.aiDesk.runPrompt({
      requestId,
      agentId: reviewerAgentId,
      prompt: auditPrompt,
      cwd: currentWorkspace,
      mode: 'safe',
    })

    if (!res.ok) {
      clearFailedRequest(requestId, res.error, subagentId)
      setThreads((prev) =>
        prev.map((th) =>
          th.id === activeThread.id
            ? {
                ...th,
                messages: th.messages.map((m) =>
                  m.id === messageId
                    ? {
                        ...m,
                        audits: (m.audits || []).map((a) =>
                          a.id === auditId
                            ? { ...a, status: 'error' as const, errorText: res.error || '启动审稿失败' }
                            : a,
                        ),
                      }
                    : m,
                ),
              }
            : th,
        ),
      )
    }
  }

  // 右侧 Git 审查面板的内联只读 Diff 审稿（严格 mode:'safe'，绝不修改主会话！）
  const handleStartInlineDiffAudit = async (
    diffText: string,
    reviewerAgentId: AgentId,
  ) => {
    if (!window.aiDesk) return
    if (diffAuditReqIdRef.current) {
      await window.aiDesk.cancelRun(diffAuditReqIdRef.current)
    }
    const requestId = makeId('diff-aud')
    const subagentId = makeId('sub')
    diffAuditReqIdRef.current = requestId
    const target: RequestTarget = { kind: 'diff_audit', subagentId, reviewerAgentId }
    requestTargetsRef.current[requestId] = target
    setRunningRequests((prev) => ({ ...prev, [requestId]: target }))
    setDiffAuditState({ status: 'streaming', reviewerAgentId, content: '' })

    addSubagentRecord({
      id: subagentId,
      requestId,
      role: 'Git Diff 独立审计员 (只读)',
      kind: 'diff_audit',
      agentId: reviewerAgentId,
      promptPreview: `审计 ${diffText.split('\n').length} 行工作区 Diff`,
      status: 'running',
      output: '',
      createdAt: Date.now(),
    })
    addTaskRecord({
      id: makeId('tk'),
      requestId,
      title: `Git Diff 独立审计 (${getAgentMeta(reviewerAgentId).shortLabel})`,
      category: 'cli',
      status: 'running',
      createdAt: Date.now(),
    })

    const prompt = [
      `[独立只读代码 Diff 审稿] 请严格审阅以下尚未提交的 Git Diff（绝对禁止修改任何文件），按 P0 阻断 / P1 隐患 / P2 优化 输出清晰结论：\n`,
      '```diff',
      diffText.slice(0, 12000),
      '```',
    ].join('\n')

    const res = await window.aiDesk.runPrompt({
      requestId,
      agentId: reviewerAgentId,
      prompt,
      cwd: currentWorkspace,
      mode: 'safe',
    })
    if (!res.ok) {
      diffAuditReqIdRef.current = null
      clearFailedRequest(requestId, res.error, subagentId)
      setDiffAuditState({
        status: 'error',
        reviewerAgentId,
        content: '',
        errorText: res.error,
      })
    }
  }

  // 右侧「子智能体」面板并行派遣后台只读子智能体
  const handleDispatchHelperSubagent = async (params: {
    agentId: AgentId
    role: string
    prompt: string
  }) => {
    if (!window.aiDesk) return
    const requestId = makeId('helper')
    const subagentId = makeId('sub')
    const target: RequestTarget = {
      kind: 'helper_subagent',
      subagentId,
      agentId: params.agentId,
    }
    requestTargetsRef.current[requestId] = target
    setRunningRequests((prev) => ({ ...prev, [requestId]: target }))

    addSubagentRecord({
      id: subagentId,
      requestId,
      role: params.role,
      kind: 'helper',
      agentId: params.agentId,
      promptPreview: params.prompt.slice(0, 60),
      status: 'running',
      output: '',
      createdAt: Date.now(),
    })
    addTaskRecord({
      id: makeId('tk'),
      requestId,
      title: `子智能体 · ${params.role} (${getAgentMeta(params.agentId).shortLabel})`,
      category: 'cli',
      status: 'running',
      detail: params.prompt.slice(0, 100),
      createdAt: Date.now(),
    })

    const res = await window.aiDesk.runPrompt({
      requestId,
      agentId: params.agentId,
      prompt: `[并行只读子智能体 · 角色：${params.role}] 请仅作只读分析与调研，不要修改任何文件：\n\n${params.prompt}`,
      cwd: currentWorkspace,
      mode: 'safe',
    })
    if (!res.ok) {
      clearFailedRequest(requestId, res.error, subagentId)
    }
  }

  // AI 一键生成规范 Git Commit Message（含 !res.ok 立即失败与 30s 超时保护，绝不假死！）
  const handleGenerateCommitMessage = async (diffText: string): Promise<string> => {
    if (!window.aiDesk) return ''
    const reqId = makeId('cmsg')
    let out = ''
    return new Promise((resolve, reject) => {
      let settled = false
      const done = (fn: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        unsub()
        fn()
      }
      const timer = setTimeout(() => {
        void window.aiDesk?.cancelRun(reqId)
        done(() => reject(new Error('生成提交说明超时（30s）')))
      }, 30000)

      const unsub = window.aiDesk!.onStreamEvent((ev) => {
        if (ev.requestId !== reqId) return
        if (ev.type === 'delta' && ev.text) out += ev.text
        if (ev.type === 'done') {
          done(() =>
            resolve(
              out.replace(/^```[^\n]*\n?|\n?```$/g, '').trim().split('\n')[0] || '',
            ),
          )
        }
        if (ev.type === 'error') {
          done(() => reject(new Error(ev.text || '生成失败')))
        }
      })

      window.aiDesk!
        .runPrompt({
          requestId: reqId,
          agentId: activeThread?.agentId || 'agy',
          prompt: `请根据下面 Git Diff 输出一行简明中文 Conventional Commit 提交说明（例如 feat: 新增窗口截屏标注功能），只输出这一行不要解释：\n\n${diffText.slice(0, 6000)}`,
          cwd: currentWorkspace,
          mode: 'safe',
        })
        .then((res) => {
          if (!res.ok) {
            done(() => reject(new Error(res.error || '无法启动本地 AI 生成提交说明')))
          }
        })
        .catch((err) => {
          done(() => reject(err instanceof Error ? err : new Error('启动失败')))
        })
    })
  }

  // 终端命令纳入后台任务实时追踪
  const handleTrackBackgroundCommand = async (commandLine: string, cwd: string) => {
    const taskId = makeId('tk-sh')
    addTaskRecord({
      id: taskId,
      title: `$ ${commandLine}`,
      category: 'shell',
      status: 'running',
      detail: cwd,
      createdAt: Date.now(),
    })
    if (!window.aiDesk) {
      return { ok: false, stdout: '', stderr: '未在 Electron 中运行', exitCode: 1 }
    }
    const res = await window.aiDesk.runWorkspaceCommand(cwd, commandLine)
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: res.ok ? 'done' : 'error',
              elapsedMs: res.elapsedMs,
              output: [res.stdout, res.stderr].filter(Boolean).join('\n').slice(0, 4000),
            }
          : t,
      ),
    )
    setRefreshSignal((s) => s + 1)
    return res
  }

  const handleStopRequestById = async (requestId: string) => {
    if (!window.aiDesk) return
    await window.aiDesk.cancelRun(requestId)
    updateTaskByRequestId(requestId, { status: 'stopped' })
    setSubagents((prev) =>
      prev.map((s) =>
        s.requestId === requestId ? { ...s, status: 'stopped', requestId: null } : s,
      ),
    )
  }

  const handleStopCurrent = async () => {
    if (!window.aiDesk) return
    for (const [reqId, target] of Object.entries(requestTargetsRef.current)) {
      if (arenaMode && target.kind === 'arena') {
        await handleStopRequestById(reqId)
      } else if (!arenaMode && target.kind === 'thread' && target.threadId === activeThread?.id) {
        setThreads((prev) =>
          prev.map((th) =>
            th.id === target.threadId
              ? {
                  ...th,
                  messages: th.messages.map((m) =>
                    m.id === target.messageId ? { ...m, status: 'stopped' } : m,
                  ),
                }
              : th,
          ),
        )
        await handleStopRequestById(reqId)
      }
    }
  }

  // 删除会话前先安全终止该会话可能仍在运行的 CLI 进程（零僵尸进程！）
  const handleDeleteThread = async (threadId: string) => {
    for (const [reqId, target] of Object.entries(requestTargetsRef.current)) {
      if (
        (target.kind === 'thread' || target.kind === 'audit') &&
        target.threadId === threadId
      ) {
        await handleStopRequestById(reqId)
      }
    }
    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== threadId)
      if (next.length === 0) {
        const fresh = createFreshThread('agy', defaultWorkspace)
        setActiveThreadId(fresh.id)
        return [fresh]
      }
      if (activeThreadId === threadId) setActiveThreadId(next[0].id)
      return next
    })
  }

  // 重置 Arena 前先终止所有运行中的参赛进程并清理临时隔离 Worktree/沙箱（零残留！）
  const handleClearArena = async () => {
    for (const [reqId, target] of Object.entries(requestTargetsRef.current)) {
      if (target.kind === 'arena' || target.kind === 'council_judge') {
        await handleStopRequestById(reqId)
      }
    }
    await cleanupAllArenaIsolated()
    setArenaSlots({})
    setArenaPrompt('')
    setArenaAttachments([])
    setJudgeState({ status: 'idle', judgeAgentId: 'agy', content: '' })
    setRefreshSignal((s) => s + 1)
  }

  // 消息级操作：重试 / 编辑重发 / 从此分叉
  const handleRegenerateMessage = (assistantMsgId: string) => {
    if (!activeThread) return
    const idx = activeThread.messages.findIndex((m) => m.id === assistantMsgId)
    if (idx <= 0) return
    const prevUser = [...activeThread.messages.slice(0, idx)]
      .reverse()
      .find((m) => m.role === 'user')
    if (!prevUser) return
    void sendThreadPrompt(prevUser.content, prevUser.attachments || [], {
      truncateBeforeMsgId: prevUser.id,
      forceFreshSession: true,
    })
  }

  const handleEditAndResend = (userMsgId: string, newContent: string) => {
    if (!activeThread) return
    const targetMsg = activeThread.messages.find((m) => m.id === userMsgId)
    void sendThreadPrompt(newContent, targetMsg?.attachments || [], {
      truncateBeforeMsgId: userMsgId,
      forceFreshSession: true,
    })
  }

  const handleForkFromMessage = (messageId: string) => {
    if (!activeThread) return
    const idx = activeThread.messages.findIndex((m) => m.id === messageId)
    if (idx < 0) return
    const forked = createFreshThread(activeThread.agentId, activeThread.workspace)
    forked.title = `[分叉] ${activeThread.title.slice(0, 20)}`
    forked.messages = activeThread.messages.slice(0, idx + 1)
    forked.totalUsage = recomputeThreadUsage(forked.messages)
    setThreads((prev) => [forked, ...prev])
    setActiveThreadId(forked.id)
    setManualArtifacts([])
    setSelectedArtifactId(null)
    showToast('已从此节点创建独立分叉会话')
  }

  // 斜杠命令处理器
  const handleSlashCommand = (cmd: SlashCmdId) => {
    if (cmd === 'arena') setArenaMode(true)
    else if (cmd === 'prompt') setPromptsOpen(true)
    else if (cmd === 'checkpoint') void handleQuickCheckpoint()
    else if (cmd === 'clear') {
      setInput('')
      setAttachments([])
    } else if (cmd === 'audit') {
      const latest = activeThread?.messages
        .slice()
        .reverse()
        .find((m) => m.role === 'assistant' && m.content)
      if (!latest) {
        showToast('当前会话还没有可审稿的 AI 回复')
        return
      }
      const reviewer =
        AGENTS.find((a) => a.id !== (latest.agentId || activeThread?.agentId))?.id ||
        'codex'
      void handlePeerAuditMessage(latest.id, reviewer)
    } else if (cmd === 'handoff') {
      const alt =
        AGENTS.find((a) => a.id !== (activeThread?.agentId || 'agy'))?.id || 'claude'
      void handleHandoffToAgent(alt)
    }
  }

  const handlePickWorkspace = async () => {
    if (!window.aiDesk) return
    const chosen = await window.aiDesk.pickWorkspace()
    if (!chosen) return
    if (activeThread) {
      updateActiveThread((th) => ({ ...th, workspace: chosen, updatedAt: Date.now() }))
    } else {
      setDefaultWorkspace(chosen)
    }
    setRefreshSignal((s) => s + 1)
    showToast(`已切换工作目录：${chosen.split(/[\\/]/).pop()}`)
  }

  const handleQuickCheckpoint = async () => {
    if (!window.aiDesk || !currentWorkspace) return
    try {
      const cp = await window.aiDesk.createCheckpoint(
        currentWorkspace,
        `手动快照 · ${new Date().toTimeString().slice(0, 8)}`,
        'manual',
      )
      addTaskRecord({
        id: makeId('tk'),
        title: `手动快照：${cp.label}`,
        category: 'checkpoint',
        status: 'done',
        detail: `追踪 ${cp.fileCount} 个文件`,
        createdAt: Date.now(),
      })
      setRefreshSignal((s) => s + 1)
      setFocusCheckpointId(cp.id)
      setStudioTab('review')
      setStudioOpen(true)
      showToast(`已创建时光机快照（追踪 ${cp.fileCount} 个文件）`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建快照失败')
    }
  }

  // 全窗口无闪烁文件拖拽处理
  const handleWindowDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current++
    if (e.dataTransfer?.types.includes('Files')) {
      setWindowDragging(true)
    }
  }

  const handleWindowDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setWindowDragging(false)
  }

  const handleWindowDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current = 0
    setWindowDragging(false)
    if (!window.aiDesk) return

    const files = Array.from(e.dataTransfer?.files || [])
    const saved: AttachmentItem[] = []
    for (const file of files) {
      const maybePath = (file as File & { path?: string }).path
      if (maybePath) {
        try {
          saved.push(await window.aiDesk.attachLocalFile(maybePath))
          continue
        } catch {
          // fallback
        }
      }
      const dataUrl = await readFileAsDataUrl(file)
      saved.push(
        await window.aiDesk.saveAttachmentDataUrl({
          dataUrl,
          name: file.name,
          mimeType: file.type,
        }),
      )
    }
    if (saved.length > 0) {
      setAttachments((prev) => [...prev, ...saved])
      showToast(`已附加 ${saved.length} 个多模态文件`)
    }
  }

  const handlePreviewAttachment = (att: AttachmentItem) => {
    if (att.kind === 'image' && (att.assetUrl || att.previewDataUrl)) {
      setLightbox({
        src: att.assetUrl || att.previewDataUrl!,
        title: att.name,
        localPath: att.path,
      })
      return
    }
    setPreviewAttachment(att)
    setStudioTab('files')
    setStudioOpen(true)
  }

  const startResizeStudio = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = studioWidth
    const onMove = (ev: MouseEvent) => {
      setStudioWidth(Math.min(760, Math.max(320, startW + (startX - ev.clientX))))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const runningThreadIds = useMemo(() => {
    const set = new Set<string>()
    for (const target of Object.values(runningRequests)) {
      if (target.kind === 'thread') set.add(target.threadId)
    }
    return set
  }, [runningRequests])

  const isCurrentRunning = arenaMode
    ? arenaAgents.some((id) => Boolean(arenaSlots[id]?.requestId))
    : Boolean(activeThread && runningThreadIds.has(activeThread.id))

  const composerTargetLabel = arenaMode
    ? arenaAgents.map((id) => getAgentMeta(id).shortLabel).join(' + ')
    : getAgentMeta(activeThread?.agentId || 'agy').name

  // Ctrl+K 全局命令面板（全量索引所有历史会话，不截断！）
  const commandActions: CommandAction[] = useMemo(
    () => [
      {
        id: 'act-new',
        group: '快捷操作',
        title: '新建对话',
        shortcut: 'Ctrl+N',
        onSelect: () => handleNewThread(),
      },
      {
        id: 'act-arena',
        group: '快捷操作',
        title: arenaMode ? '退出 Arena 竞技场' : '进入多 AI 竞技场（并行编码 & 综合裁决）',
        onSelect: () => {
          const next = !arenaMode
          setArenaMode(next)
          setAutomationsMode(false)
          if (next) pushNavEntry({ view: 'arena' })
        },
      },
      {
        id: 'act-automations',
        group: '快捷操作',
        title: '打开「自动化」工作流与定时任务中心',
        onSelect: () => {
          setArenaMode(false)
          setAutomationsMode(true)
          pushNavEntry({ view: 'automations' })
        },
      },
      {
        id: 'act-sidebar',
        group: '外观',
        title: sidebarOpen ? '收起左侧导航栏' : '展开左侧导航栏',
        shortcut: 'Ctrl+\\',
        onSelect: () => setSidebarOpen((v) => !v),
      },
      {
        id: 'act-wide',
        group: '外观',
        title: wideMode ? '切换标准阅读宽度' : '切换全宽阅读模式',
        onSelect: () =>
          setWideMode((v) => {
            const next = !v
            localStorage.setItem('ai-desk-wide', next ? '1' : '0')
            return next
          }),
      },
      {
        id: 'act-capture',
        group: '多模态工具',
        title: '屏幕/应用窗口截屏与红框标注',
        onSelect: () => setCaptureOpen(true),
      },
      {
        id: 'act-overview',
        group: '右侧工作台',
        title: '打开右侧「概览」辅助面板',
        shortcut: 'Ctrl+B',
        onSelect: () => {
          setStudioTab('overview')
          setStudioOpen(true)
        },
      },
      {
        id: 'act-subagents',
        group: '右侧工作台',
        title: `查看或派遣并行子智能体 (${subagents.length})`,
        onSelect: () => {
          setStudioTab('subagents')
          setStudioOpen(true)
        },
      },
      {
        id: 'act-browser',
        group: '右侧工作台',
        title: '打开内置预览浏览器 / Artifact 沙箱',
        onSelect: () => {
          setStudioTab('browser')
          setStudioOpen(true)
        },
      },
      {
        id: 'act-checkpoint',
        group: '安全与工作区',
        title: '立即创建时光机检查点快照',
        onSelect: () => void handleQuickCheckpoint(),
      },
      {
        id: 'act-workspace',
        group: '安全与工作区',
        title: '切换本地工作目录',
        subtitle: currentWorkspace,
        onSelect: () => void handlePickWorkspace(),
      },
      {
        id: 'act-save-draft',
        group: '快捷操作',
        title: '保存到本地草稿',
        subtitle: '将当前对话或草稿内容以 Markdown 保存到本地草稿目录',
        onSelect: () => {
          const content =
            activeThread && activeThread.messages.length > 0
              ? serializeThreadToMarkdown(activeThread)
              : input || ''
          const allAtts = (activeThread?.messages || []).flatMap(
            (m) => m.attachments || [],
          )
          setDraftModal({
            open: true,
            title: activeThread?.title || 'AI草稿',
            content,
            attachments: allAtts.length > 0 ? allAtts : attachments,
          })
        },
      },
      {
        id: 'act-quota',
        group: '系统工具',
        title: '查看订阅额度与用量全景（5h / 周剩余与重置倒计时）',
        onSelect: () => {
          setQuotaOpen(true)
          void refreshQuotas()
        },
      },
      {
        id: 'act-doctor',
        group: '系统工具',
        title: '打开本机 CLI 体检医生（Doctor）',
        onSelect: () => setDoctorOpen(true),
      },
      {
        id: 'act-gov',
        group: '系统工具',
        title: '打开统一规则、MCP 矩阵与 ACP 插件',
        onSelect: () => {
          setStudioTab('plugins')
          setStudioOpen(true)
        },
      },
      {
        id: 'act-prompts',
        group: '系统工具',
        title: '打开个人 Prompt 模板库',
        onSelect: () => setPromptsOpen(true),
      },
      {
        id: 'act-theme',
        group: '外观',
        title: darkMode ? '切换清爽浅色模式' : '切换深色模式',
        onSelect: () => setDarkMode((d) => !d),
      },
      ...AGENTS.map((a) => ({
        id: `switch-${a.id}`,
        group: '指定本地 CLI 新建对话',
        title: `用 ${a.name} (${a.shortLabel}) 新建对话`,
        subtitle: a.subtitle,
        onSelect: () => handleNewThread(a.id),
      })),
      ...customAcpAgents.map((acp) => ({
        id: `switch-acp-${acp.id}`,
        group: '已注册 ACP 扩展智能体',
        title: `用 ${acp.name} (ACP) 新建对话`,
        subtitle: `${acp.command} ${acp.args.join(' ')}`,
        onSelect: () => handleNewThread(acp.id),
      })),
      ...threads.map((th) => ({
        id: `th-${th.id}`,
        group: '全部历史会话',
        title: th.title,
        subtitle: `${getAgentMeta(th.agentId).shortLabel} · ${
          th.messages[th.messages.length - 1]?.content.slice(0, 48) || th.workspace
        }`,
        onSelect: () => {
          setActiveThreadId(th.id)
          setArenaMode(false)
          setAutomationsMode(false)
          setManualArtifacts([])
          setSelectedArtifactId(null)
          pushNavEntry({ view: 'chat', threadId: th.id })
        },
      })),
    ],
    [
      arenaMode,
      currentWorkspace,
      customAcpAgents,
      darkMode,
      handleNewThread,
      pushNavEntry,
      sidebarOpen,
      subagents.length,
      threads,
      wideMode,
    ],
  )

  return (
    <div
      onDragEnter={handleWindowDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleWindowDragLeave}
      onDrop={(e) => void handleWindowDrop(e)}
      className="relative flex h-screen w-screen flex-col overflow-hidden bg-white text-stone-900 dark:bg-[#0D0D10] dark:text-zinc-100"
    >
      {/* 全窗口磨砂拖拽接收遮罩层 */}
      {windowDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-white/75 backdrop-blur-sm dark:bg-zinc-950/80">
          <div className="flex flex-col items-center gap-2 rounded-3xl border-2 border-dashed border-indigo-400 bg-white/95 px-10 py-8 shadow-2xl dark:border-indigo-500 dark:bg-zinc-900">
            <Upload className="h-9 w-9 text-indigo-500" />
            <div className="text-base font-semibold text-stone-900 dark:text-zinc-100">
              松手立即附加到多模态提问
            </div>
            <div className="text-xs text-stone-500 dark:text-zinc-400">
              支持图片、PDF、音视频、CSV 表格与任意源码文件
            </div>
          </div>
        </div>
      )}

      {/* 三栏主界面（严格锁定 100% 视口高度，左/中/右三列各自独立滚动，绝不互相顶出视口） */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && (
          <Sidebar
            threads={threads}
            activeThreadId={activeThread?.id || null}
            activeView={
              arenaMode ? 'arena' : automationsMode ? 'automations' : 'chat'
            }
            agentsHealth={agentsHealth}
            runningThreadIds={runningThreadIds}
            canGoBack={navIndex > 0}
            canGoForward={navIndex >= 0 && navIndex < navHistory.length - 1}
            activeAutomationsCount={
              automations.filter((r) => r.enabled && r.intervalMinutes > 0).length
            }
            onGoBack={handleGoBack}
            onGoForward={handleGoForward}
            onCollapseSidebar={() => setSidebarOpen(false)}
            onSelectThread={(id) => {
              setActiveThreadId(id)
              setArenaMode(false)
              setAutomationsMode(false)
              setManualArtifacts([])
              setSelectedArtifactId(null)
              pushNavEntry({ view: 'chat', threadId: id })
            }}
            onNewThread={handleNewThread}
            onEnterArena={() => {
              setArenaMode(true)
              setAutomationsMode(false)
              pushNavEntry({ view: 'arena' })
            }}
            onEnterAutomations={() => {
              setArenaMode(false)
              setAutomationsMode(true)
              pushNavEntry({ view: 'automations' })
            }}
            onOpenPlugins={() => {
              setStudioTab('plugins')
              setStudioOpen(true)
            }}
            onOpenQuota={() => {
              setQuotaOpen(true)
              void refreshQuotas()
            }}
            onOpenDoctor={() => setDoctorOpen(true)}
            onOpenDraftsDir={async () => {
              const cfg = await window.aiDesk?.getDraftsConfig?.()
              if (cfg?.defaultDir) {
                void window.aiDesk?.revealInExplorer(cfg.defaultDir)
              }
            }}
            onOpenCommandPalette={() => setPaletteOpen(true)}
            onTogglePin={(id) =>
              setThreads((prev) =>
                prev.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t)),
              )
            }
            onToggleStar={(id) =>
              setThreads((prev) =>
                prev.map((t) => (t.id === id ? { ...t, starred: !t.starred } : t)),
              )
            }
            onToggleDone={(id) =>
              setThreads((prev) =>
                prev.map((t) =>
                  t.id === id
                    ? { ...t, status: t.status === 'done' ? 'active' : 'done' }
                    : t,
                ),
              )
            }
            onRenameThread={(id, nextTitle) =>
              setThreads((prev) =>
                prev.map((t) => (t.id === id ? { ...t, title: nextTitle } : t)),
              )
            }
            onDeleteThread={(id) => void handleDeleteThread(id)}
            onExportThread={async (id) => {
              const th = threads.find((t) => t.id === id)
              if (!th || !window.aiDesk) return
              const md = serializeThreadToMarkdown(th)
              const safeName = `${th.title.replace(/[\\/:*?"<>|]/g, '_') || 'conversation'}.md`
              const res = await window.aiDesk.exportMarkdown(safeName, md)
              if (res.ok) showToast(`已导出 Markdown：${res.path}`)
            }}
          />
        )}

        {/* 中央核心舞台（必须带 min-h-0 overflow-hidden，根治长文本撑爆视口/锁死滚动！） */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <TopBar
            activeView={
              arenaMode ? 'arena' : automationsMode ? 'automations' : 'chat'
            }
            sidebarOpen={sidebarOpen}
            canGoBack={navIndex > 0}
            canGoForward={navIndex >= 0 && navIndex < navHistory.length - 1}
            wideMode={wideMode}
            title={activeThread?.title || 'AI Desk'}
            activeAgent={activeThread?.agentId || 'agy'}
            agentsHealth={agentsHealth}
            workspace={currentWorkspace}
            execMode={activeThread?.mode || 'safe'}
            darkMode={darkMode}
            studioOpen={studioOpen}
            alwaysOnTop={alwaysOnTop}
            hasMessages={Boolean(activeThread && activeThread.messages.length > 0)}
            artifactBadgeCount={threadArtifacts.length}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onGoBack={handleGoBack}
            onGoForward={handleGoForward}
            onOpenCommandPalette={() => setPaletteOpen(true)}
            onNewThread={() => handleNewThread()}
            onToggleWideMode={() => {
              setWideMode((v) => {
                const next = !v
                localStorage.setItem('ai-desk-wide', next ? '1' : '0')
                return next
              })
            }}
            onSwitchAgent={(id) =>
              updateActiveThread((th) => ({ ...th, agentId: id, updatedAt: Date.now() }))
            }
            onHandoffToAgent={(id) => void handleHandoffToAgent(id)}
            onPickWorkspace={() => void handlePickWorkspace()}
            onCycleExecMode={() => {
              const order: ExecutionMode[] = ['safe', 'edit', 'auto']
              const cur = activeThread?.mode || 'safe'
              const next = order[(order.indexOf(cur) + 1) % order.length]
              updateActiveThread((th) => ({ ...th, mode: next }))
            }}
            onToggleStudio={() => setStudioOpen((v) => !v)}
            onSaveDraft={openSaveDraftForCurrent}
            onQuickCheckpoint={() => void handleQuickCheckpoint()}
            onOpenPrompts={() => setPromptsOpen(true)}
            onTogglePinWindow={() => {
              const next = !alwaysOnTop
              setAlwaysOnTop(next)
              void window.aiDesk?.setAlwaysOnTop(next)
            }}
            onToggleDarkMode={() => setDarkMode((d) => !d)}
          />

          {arenaMode ? (
            <ArenaView
              selectedAgents={arenaAgents}
              slots={arenaSlots}
              isolatedCoding={arenaIsolatedCoding}
              lastPrompt={arenaPrompt}
              lastAttachments={arenaAttachments}
              judgeState={judgeState}
              darkMode={darkMode}
              onToggleIsolatedCoding={() => setArenaIsolatedCoding((v) => !v)}
              onToggleContestant={(id) => {
                setArenaAgents((prev) => {
                  if (prev.includes(id)) {
                    return prev.length <= 2 ? prev : prev.filter((x) => x !== id)
                  }
                  return prev.length >= 3 ? [...prev.slice(1), id] : [...prev, id]
                })
              }}
              onStopAgent={(id) => {
                const reqId = arenaSlots[id]?.requestId
                if (reqId) void handleStopRequestById(reqId)
              }}
              onPromoteWinner={(id) => void handlePromoteArenaWinner(id)}
              onRunCouncilJudge={(jid) => void handleRunCouncilJudge(jid)}
              onPromoteJudgeSynthesis={handlePromoteJudgeSynthesis}
              onClearArena={() => void handleClearArena()}
              onOpenArtifact={handleOpenArtifact}
              onOpenLightbox={setLightbox}
            />
          ) : automationsMode ? (
            <AutomationsView
              rules={automations}
              workspace={currentWorkspace}
              darkMode={darkMode}
              onSaveRules={saveAutomations}
              onRunRule={(rule) => void handleRunAutomation(rule)}
              onSaveOutputToDraft={(title, content) =>
                setDraftModal({ open: true, title, content, attachments: [] })
              }
              onOpenInChat={(rule) => {
                handleNewThread(rule.agentId)
                setInput(rule.prompt)
              }}
            />
          ) : (
            <ChatPane
              agentId={activeThread?.agentId || 'agy'}
              messages={activeThread?.messages || []}
              isRunning={isCurrentRunning}
              darkMode={darkMode}
              wideMode={wideMode}
              jumpToMessageId={jumpToMessageId}
              onJumpHandled={() => setJumpToMessageId(null)}
              onStop={() => void handleStopCurrent()}
              onPickQuickPrompt={(p) => void sendThreadPrompt(p, [])}
              onOpenArtifact={handleOpenArtifact}
              onOpenLightbox={setLightbox}
              onPreviewAttachment={handlePreviewAttachment}
              onPeerAuditMessage={(msgId, rev) =>
                void handlePeerAuditMessage(msgId, rev)
              }
              onApplyAuditFeedback={(fb) => void sendThreadPrompt(fb, [])}
              onHandoffToAgent={(target) => void handleHandoffToAgent(target)}
              onRegenerateMessage={handleRegenerateMessage}
              onEditAndResend={handleEditAndResend}
              onForkFromMessage={handleForkFromMessage}
              onSaveMessageToDraft={(msgId) => {
                if (!activeThread) return
                const idx = activeThread.messages.findIndex((m) => m.id === msgId)
                if (idx < 0) return
                const targetMsg = activeThread.messages[idx]
                const prevUser =
                  idx > 0 && activeThread.messages[idx - 1].role === 'user'
                    ? activeThread.messages[idx - 1]
                    : null
                const atts = [
                  ...(prevUser?.attachments || []),
                  ...(targetMsg.attachments || []),
                ]
                setDraftModal({
                  open: true,
                  title: activeThread.title || 'AI草稿',
                  content: targetMsg.content,
                  attachments: atts,
                })
              }}
              onRespondApproval={(id, dec) => void handleRespondApproval(id, dec)}
              onInspectTurnCheckpoint={(cpId) => {
                setFocusCheckpointId(cpId)
                setStudioTab('review')
                setStudioOpen(true)
              }}
              onRewindTurnCheckpoint={async (cpId) => {
                if (!window.aiDesk || !currentWorkspace) return
                try {
                  const res = await window.aiDesk.restoreCheckpoint(currentWorkspace, cpId)
                  setRefreshSignal((s) => s + 1)
                  showToast(
                    `已一键撤回本轮修改：恢复 ${res.restoredCount} 个文件，清理 ${res.removedCount} 个新增文件`,
                  )
                } catch (err) {
                  showToast(err instanceof Error ? err.message : '回滚失败')
                }
              }}
            />
          )}

          {!automationsMode && (
          <Composer
            value={input}
            attachments={attachments}
            workspaceFiles={workspaceFiles}
            availableSkills={availableSkills}
            activeSkills={activeSkills}
            onToggleSkill={handleToggleActiveSkill}
            onOpenSkillsPanel={() => {
              setStudioTab('plugins')
              setStudioOpen(true)
            }}
            isRunning={isCurrentRunning}
            execMode={arenaMode ? (arenaIsolatedCoding ? 'edit' : 'safe') : activeThread?.mode || 'safe'}
            targetLabel={composerTargetLabel}
            activeAgent={activeAgentId}
            arenaMode={arenaMode}
            selectedModel={activeThread?.model ?? preferredModels[activeAgentId]?.model ?? null}
            selectedEffort={activeThread?.effort ?? preferredModels[activeAgentId]?.effort ?? null}
            modelsCatalog={modelsCatalogs[activeAgentId]}
            quotaInfo={quotasByAgent[activeAgentId]}
            modelsLoading={modelsLoadingAgent === activeAgentId}
            onRefreshModels={() => void fetchModelsForAgent(activeAgentId, true)}
            onOpenQuota={() => {
              setQuotaOpen(true)
              void refreshQuotas()
            }}
            onChangeModelEffort={(model, effort) => {
              updateActiveThread((th) => ({
                ...th,
                model,
                effort,
                updatedAt: Date.now(),
              }))
              setPreferredModels((prev) => {
                const next = { ...prev, [activeAgentId]: { model, effort } }
                localStorage.setItem('ai-desk-model-prefs', JSON.stringify(next))
                return next
              })
            }}
            onChange={setInput}
            onAddAttachments={(items) => setAttachments((prev) => [...prev, ...items])}
            onRemoveAttachment={(id) =>
              setAttachments((prev) => prev.filter((a) => a.id !== id))
            }
            onAttachWorkspaceFile={async (rel) => {
              if (!window.aiDesk || !currentWorkspace) return
              try {
                const sep = currentWorkspace.includes('\\') ? '\\' : '/'
                const normRel =
                  sep === '\\' ? rel.replace(/\//g, '\\') : rel.replace(/\\/g, '/')
                const full = `${currentWorkspace.replace(/[\\/]+$/, '')}${sep}${normRel}`
                const att = await window.aiDesk.attachLocalFile(full)
                setAttachments((prev) =>
                  prev.some((p) => p.path === att.path) ? prev : [...prev, att],
                )
              } catch {
                // ignore
              }
            }}
            onOpenCaptureModal={() => setCaptureOpen(true)}
            onOpenPrompts={() => setPromptsOpen(true)}
            onSlashCommand={handleSlashCommand}
            onOpenLightbox={setLightbox}
            onPreviewAttachment={handlePreviewAttachment}
            onSend={() => {
              const text = input
              const atts = attachments
              setInput('')
              setAttachments([])
              if (arenaMode) void sendArenaPrompt(text, atts)
              else void sendThreadPrompt(text, atts)
            }}
            onStop={() => void handleStopCurrent()}
          />
          )}
        </main>

        {/* 右侧可调宽「概览与多模态工作台」（严格 h-full min-h-0 满高锁定，永不随聊天滚动偏移） */}
        {studioOpen && (
          <>
            <div
              onMouseDown={startResizeStudio}
              title="左右拖动调整工作台宽度"
              className="w-1 shrink-0 cursor-col-resize bg-stone-200/70 transition hover:bg-indigo-400/70 dark:bg-zinc-800 dark:hover:bg-indigo-500/60"
            />
            <div
              style={{ width: studioWidth }}
              className="flex h-full min-h-0 shrink-0 flex-col overflow-hidden"
            >
              <StudioDrawer
                open={studioOpen}
                activeTab={studioTab}
                onChangeTab={setStudioTab}
                onClose={() => setStudioOpen(false)}
                workspace={currentWorkspace}
                darkMode={darkMode}
                artifacts={threadArtifacts}
                selectedArtifactId={selectedArtifactId}
                onSelectArtifact={setSelectedArtifactId}
                rawLogs={rawLogs}
                onClearLogs={() => setRawLogs([])}
                workspaceFileCount={workspaceFiles.filter((f) => !f.isDir).length}
                subagents={subagents}
                tasks={tasks}
                onDispatchHelperSubagent={(p) => void handleDispatchHelperSubagent(p)}
                onStopRequest={(reqId) => void handleStopRequestById(reqId)}
                onClearFinishedTasks={() =>
                  setTasks((prev) => prev.filter((t) => t.status === 'running'))
                }
                onQuoteToComposer={(text) =>
                  setInput((prev) => (prev ? `${prev}\n\n${text}` : text))
                }
                onTrackBackgroundCommand={handleTrackBackgroundCommand}
                onAttachWorkspaceFile={async (abs) => {
                  if (!window.aiDesk) return
                  try {
                    const att = await window.aiDesk.attachLocalFile(abs)
                    setAttachments((prev) =>
                      prev.some((p) => p.path === att.path) ? prev : [...prev, att],
                    )
                    showToast(`已附加文件：${att.name}`)
                  } catch {
                    // ignore
                  }
                }}
                onAttachCaptured={(att) => setAttachments((prev) => [...prev, att])}
                onSwitchWorkspace={(nextPath) => {
                  if (!nextPath) return
                  updateActiveThread((th) => ({
                    ...th,
                    workspace: nextPath,
                    updatedAt: Date.now(),
                  }))
                  setRefreshSignal((s) => s + 1)
                  showToast(`已切换工作目录：${nextPath.split(/[\\/]/).pop()}`)
                }}
                diffAuditState={diffAuditState}
                onStartInlineDiffAudit={(diff, rev) =>
                  void handleStartInlineDiffAudit(diff, rev)
                }
                onStopInlineDiffAudit={() => {
                  if (diffAuditReqIdRef.current) {
                    void handleStopRequestById(diffAuditReqIdRef.current)
                  }
                }}
                onGenerateCommitMessage={handleGenerateCommitMessage}
                onOpenImageLightbox={setLightbox}
                focusCheckpointId={focusCheckpointId}
                onClearFocusCheckpoint={() => setFocusCheckpointId(null)}
                previewAttachment={previewAttachment}
                onClearPreviewAttachment={() => setPreviewAttachment(null)}
                onStartAcpChat={(acp) => {
                  syncCustomAcpMetas([acp, ...customAcpAgents])
                  handleNewThread(acp.id)
                  showToast(`已开启 ACP 扩展对话：${acp.name}`)
                }}
                onAcpAgentsChanged={handleAcpAgentsChanged}
                refreshSignal={refreshSignal}
                isWide={studioWidth >= 560}
                onToggleWide={() => setStudioWidth((w) => (w >= 560 ? 420 : 620))}
                messages={activeThread?.messages || []}
                activeSkills={activeSkills}
                onToggleActiveSkill={handleToggleActiveSkill}
                onSkillsLoaded={setAvailableSkills}
                onJumpToMessage={(msgId) => {
                  setArenaMode(false)
                  setAutomationsMode(false)
                  setJumpToMessageId(msgId)
                }}
                onSaveDraft={openSaveDraftForCurrent}
                onOpenQuota={() => {
                  setQuotaOpen(true)
                  void refreshQuotas()
                }}
                onNotifyToast={showToast}
                onWorkspaceMutated={() => setRefreshSignal((s) => s + 1)}
              />
            </div>
          </>
        )}
      </div>

      {/* 底部常驻 Apple 风健康、上下文水位与额度 HUD */}
      <StatusHud
        agentsHealth={agentsHealth}
        quotasByAgent={quotasByAgent}
        activeAgent={activeThread?.agentId || 'agy'}
        activeSessionId={
          activeThread ? activeThread.sessionIds[activeThread.agentId] : null
        }
        hasMessages={Boolean(activeThread && activeThread.messages.length > 0)}
        totalUsage={
          activeThread?.totalUsage || {
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
          }
        }
        onOpenQuota={() => {
          setQuotaOpen(true)
          void refreshQuotas()
        }}
        onOpenDoctor={() => setDoctorOpen(true)}
        onOpenGovernance={() => {
          setStudioTab('plugins')
          setStudioOpen(true)
        }}
        onNewThreadWithAgent={(id) => {
          setArenaMode(false)
          setAutomationsMode(false)
          if (activeThread && activeThread.messages.length === 0) {
            updateActiveThread((th) => ({ ...th, agentId: id }))
          } else {
            handleNewThread(id)
          }
        }}
        onHandoffToAgent={(id) => {
          setArenaMode(false)
          setAutomationsMode(false)
          void handleHandoffToAgent(id)
        }}
        onCompactThread={() => void handleCompactThread()}
      />

      {/* 弹窗层 */}
      <CliDoctorModal
        open={doctorOpen}
        onClose={() => setDoctorOpen(false)}
        workspace={currentWorkspace}
        agentsHealth={agentsHealth}
        onHealthUpdated={applyHealthList}
      />

      <QuotaModal
        open={quotaOpen}
        onClose={() => setQuotaOpen(false)}
        snapshot={quotaSnapshot}
        loading={quotaLoading}
        threads={threads}
        onRefresh={() => void refreshQuotas()}
      />

      <SaveDraftModal
        open={draftModal.open}
        initialTitle={draftModal.title}
        initialContent={draftModal.content}
        initialAttachments={draftModal.attachments}
        onClose={() => setDraftModal((prev) => ({ ...prev, open: false }))}
        onSaved={(savedPath) => {
          showToast(`已保存到本地草稿：${savedPath}`)
        }}
      />

      <PromptLibraryModal
        open={promptsOpen}
        onClose={() => setPromptsOpen(false)}
        prompts={prompts}
        onSavePrompts={(next) => {
          setPrompts(next)
          void window.aiDesk?.savePrompts(next)
        }}
        onUsePrompt={(text) => {
          setInput((prev) => (prev ? `${prev}\n${text}` : text))
        }}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        actions={commandActions}
      />

      <ScreenCaptureModal
        open={captureOpen}
        onClose={() => setCaptureOpen(false)}
        onCaptured={(att) => {
          setAttachments((prev) => [...prev, att])
          showToast(`已附加标注截图：${att.name}`)
        }}
      />

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          title={lightbox.title}
          localPath={lightbox.localPath}
          onClose={() => setLightbox(null)}
        />
      )}

      {toast && (
        <div className="pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-full border border-stone-200/90 bg-stone-900/92 px-4 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-100 dark:text-zinc-900">
          {toast}
        </div>
      )}
    </div>
  )
}
