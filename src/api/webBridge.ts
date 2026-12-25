import type { AiDeskBridge, AttachmentItem, StreamEvent } from '../types'

/**
 * 浏览器直访适配层（当通过 http://127.0.0.1:3845 在普通浏览器打开 AI Desk 时自动激活）：
 * 无缝复用本地轻量 HTTP + SSE 后端，支持 Gemini API 图文多模态流式对话、全 CLI 调度、额度查看与保存本地草稿。
 */
export function ensureWebBridge() {
  if (typeof window === 'undefined' || window.aiDesk) return

  const base =
    window.location.origin.startsWith('http://127.0.0.1') ||
    window.location.origin.startsWith('http://localhost')
      ? window.location.port === '5173'
        ? 'http://127.0.0.1:3845'
        : window.location.origin
      : 'http://127.0.0.1:3845'

  const listeners = new Set<(event: StreamEvent) => void>()
  let eventSource: EventSource | null = null

  function connectSse() {
    if (eventSource) return
    try {
      eventSource = new EventSource(`${base}/api/stream`)
      eventSource.addEventListener('agent', (e: MessageEvent) => {
        try {
          const payload = JSON.parse(e.data) as StreamEvent
          for (const cb of listeners) cb(payload)
        } catch {
          // ignore
        }
      })
      eventSource.onerror = () => {
        // 浏览器内置 EventSource 会自动重连
      }
    } catch {
      // ignore
    }
  }

  function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
    const token =
      (window as unknown as { __AI_DESK_TOKEN__?: string }).__AI_DESK_TOKEN__ || ''
    return {
      ...(extra || {}),
      ...(token ? { 'X-AiDesk-Token': token } : {}),
    }
  }

  async function apiGet<T>(url: string): Promise<T> {
    const res = await fetch(`${base}${url}`, {
      headers: getAuthHeaders(),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as T
  }

  async function apiPost<T>(url: string, body: unknown): Promise<T> {
    const res = await fetch(`${base}${url}`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body ?? {}),
    })
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw new Error(txt || `HTTP ${res.status}`)
    }
    return (await res.json()) as T
  }

  function pickBrowserFiles(): Promise<AttachmentItem[]> {
    return new Promise((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      input.accept =
        'image/*,.pdf,.md,.txt,.csv,.json,.mp3,.wav,.mp4,.webm,.ts,.tsx,.js,.py'
      input.onchange = async () => {
        const files = Array.from(input.files || [])
        const uploaded: AttachmentItem[] = []
        for (const f of files) {
          try {
            const dataUrl = await new Promise<string>((res, rej) => {
              const reader = new FileReader()
              reader.onload = () => res(String(reader.result || ''))
              reader.onerror = () => rej(reader.error)
              reader.readAsDataURL(f)
            })
            const item = await apiPost<AttachmentItem>('/api/attachments/upload', {
              dataUrl,
              name: f.name,
              mimeType: f.type,
            })
            uploaded.push(item)
          } catch {
            // ignore
          }
        }
        resolve(uploaded)
      }
      input.click()
    })
  }

  const bridge: AiDeskBridge = {
    checkAgents: () => apiGet('/api/agents'),
    diagnoseAgents: () => apiGet('/api/agents/diagnose'),
    listAgentModels: (agentId, forceRefresh = false) =>
      apiGet(
        `/api/models?agentId=${encodeURIComponent(agentId)}&refresh=${forceRefresh ? '1' : '0'}`,
      ),
    fetchAllQuotas: () => apiGet('/api/quotas'),
    getServerInfo: async () => {
      const h = await apiGet<{
        url: string
        port: number
        geminiApiConfigured: boolean
        defaultDraftsDir: string
      }>('/api/health')
      return {
        running: true,
        url: h.url,
        port: h.port,
        geminiApiConfigured: h.geminiApiConfigured,
        defaultDraftsDir: h.defaultDraftsDir,
      }
    },
    getDraftsConfig: () => apiGet('/api/drafts/config'),
    listLocalDrafts: (dirPath = '') =>
      apiGet(`/api/drafts/list?dir=${encodeURIComponent(dirPath)}`),
    saveLocalDraft: (payload) => apiPost('/api/drafts/save', payload),
    pickDraftsDir: async () => null,
    getCloudStatus: () => apiGet('/api/cloud/status'),
    updateCloudConfig: (patch) => apiPost('/api/cloud/config', patch),
    updateCloudCredentials: (clientId, clientSecret) =>
      apiPost('/api/cloud/credentials', { clientId, clientSecret }),
    getLogInfo: () => apiGet('/api/logs/info'),
    openLogFile: () => apiPost('/api/logs/open', {}),
    startCloudAuth: (remoteName = '') => apiPost('/api/cloud/auth/start', { remoteName }),
    cancelCloudAuth: () => apiPost('/api/cloud/auth/cancel', {}),
    listCloudFolders: (uri = '', refresh = false) =>
      apiGet(
        `/api/cloud/folders?uri=${encodeURIComponent(uri)}&refresh=${refresh ? '1' : '0'}`,
      ),
    createCloudFolder: (uri, name) => apiPost('/api/cloud/mkdir', { uri, name }),
    attachCloudFile: (cwd, relPath) => apiPost('/api/cloud/attach', { cwd, relPath }),

    pingAgent: (agentId, cwd) => apiPost('/api/agents/ping', { agentId, cwd }),
    loadCustomAcpAgents: () => apiGet('/api/acp'),
    saveCustomAcpAgents: async (list) => {
      const r = await apiPost<{ ok: boolean }>('/api/acp', list)
      return r.ok
    },
    testAcpAgent: (agent, cwd) => apiPost('/api/acp/test', { agent, cwd }),
    runPrompt: (params) => {
      connectSse()
      return apiPost('/api/agent/run', params)
    },
    cancelRun: async (requestId) => {
      const r = await apiPost<{ ok: boolean }>('/api/agent/cancel', { requestId })
      return r.ok
    },
    respondToolApproval: (approvalId, decision) =>
      apiPost('/api/agent/approval', { approvalId, decision }),
    listSkills: (cwd = '') =>
      apiGet(`/api/skills/list?cwd=${encodeURIComponent(cwd)}`),
    readSkill: (skillPath, cwd = '') =>
      apiPost('/api/skills/read', { skillPath, cwd }),
    saveSkill: (skillPath, content, cwd = '') =>
      apiPost('/api/skills/save', { skillPath, content, cwd }),
    listAgyPlugins: () => apiGet('/api/plugins/agy'),
    toggleAgyPlugin: (name, enabled) =>
      apiPost('/api/plugins/agy/toggle', { name, enabled }),
    listAgyMcpServers: () => apiGet('/api/mcp/agy'),
    toggleAgyMcpServer: (name, enabled) =>
      apiPost('/api/mcp/agy/toggle', { name, enabled }),
    runWorkspaceCommand: (cwd, commandLine) =>
      apiPost('/api/terminal/run', { cwd, commandLine }),
    onStreamEvent: (callback) => {
      connectSse()
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },

    loadThreads: () => apiGet('/api/threads'),
    saveThreads: async (threads, deletedIds = []) => {
      const r = await apiPost<{ ok: boolean }>('/api/threads', { threads, deletedIds })
      return r.ok
    },
    loadProjects: () => apiGet('/api/projects'),
    saveProjects: async (projects) => {
      const r = await apiPost<{ ok: boolean }>('/api/projects', { projects })
      return r.ok
    },
    loadPrompts: () => apiGet('/api/prompts'),
    savePrompts: async (prompts) => {
      const r = await apiPost<{ ok: boolean }>('/api/prompts', prompts)
      return r.ok
    },

    saveAttachmentDataUrl: (payload) => apiPost('/api/attachments/upload', payload),
    pickAttachments: () => pickBrowserFiles(),
    attachLocalFile: (absPath) => apiPost('/api/attachments/fromPath', { absPath }),
    listCaptureSources: () => apiGet('/api/capture/sources'),
    captureScreen: () => apiPost('/api/capture/screen', {}),

    getDefaultWorkspace: async () => {
      const r = await apiGet<{ cwd: string }>('/api/workspace/default')
      return r.cwd
    },
    pickWorkspace: async () => {
      const entered = window.prompt(
        '请输入要切换的本机工作区绝对路径（例如 D:\\Projects\\my-app 或 ~/Projects/my-app）：',
      )
      return entered && entered.trim() ? entered.trim() : null
    },
    registerWorkspace: async (cwd) => {
      try {
        const r = await apiPost<{ ok: boolean }>('/api/workspace/register', { cwd })
        return r.ok
      } catch {
        return false
      }
    },
    listWorkspaceFiles: (cwd, options) => {
      const params = new URLSearchParams({ cwd })
      if (options?.depth) params.set('depth', String(options.depth))
      if (options?.refresh) params.set('refresh', '1')
      return apiGet(`/api/workspace/files?${params.toString()}`)
    },
    readWorkspaceFile: (cwd, relPath) =>
      apiPost('/api/workspace/read', { cwd, relPath }),
    saveWorkspaceFile: (cwd, relPath, content) =>
      apiPost('/api/workspace/save', { cwd, relPath, content }),
    getGitStatus: (cwd) => apiGet(`/api/git/status?cwd=${encodeURIComponent(cwd)}`),
    getGitDiff: (cwd, relPath) => apiPost('/api/git/diff', { cwd, relPath }),
    stageGitFiles: (cwd, relPaths) => apiPost('/api/git/stage', { cwd, relPaths }),
    unstageGitFiles: (cwd, relPaths) => apiPost('/api/git/unstage', { cwd, relPaths }),
    discardGitFile: (cwd, relPath) => apiPost('/api/git/discard', { cwd, relPath }),
    commitGitChanges: (cwd, message) => apiPost('/api/git/commit', { cwd, message }),
    createGitWorktree: (cwd, branchName) =>
      apiPost('/api/git/worktree/create', { cwd, branchName }),
    removeGitWorktree: (cwd, worktreePath) =>
      apiPost('/api/git/worktree/remove', { cwd, worktreePath }),
    prepareArenaIsolatedWorkspace: async (baseCwd) => ({
      cwd: baseCwd,
      isWorktree: false,
      branch: null,
    }),
    diffArenaIsolatedWorkspace: async () => ({ diff: '', changedFiles: [] }),
    applyArenaWinnerToWorkspace: async () => ({ ok: false, appliedFiles: 0 }),
    cleanupArenaIsolatedWorkspace: async () => ({ ok: true }),
    inspectGovernance: (cwd) =>
      apiGet(`/api/governance/inspect?cwd=${encodeURIComponent(cwd)}`),
    saveRuleFile: (cwd, fileName, content) =>
      apiPost('/api/governance/saveRule', { cwd, fileName, content }),

    createCheckpoint: (cwd, label, agentId) =>
      apiPost('/api/checkpoints/create', { cwd, label, agentId }),
    listCheckpoints: (cwd) =>
      apiGet(`/api/checkpoints/list?cwd=${encodeURIComponent(cwd)}`),
    diffCheckpoint: (cwd, checkpointId) =>
      apiPost('/api/checkpoints/diff', { cwd, checkpointId }),
    restoreCheckpoint: (cwd, checkpointId) =>
      apiPost('/api/checkpoints/restore', { cwd, checkpointId }),

    setAlwaysOnTop: async () => false,
    notifyDesktop: async () => false,
    exportMarkdown: async (suggestedName, content) => {
      const saved = await apiPost<{ ok: boolean; path: string }>('/api/drafts/save', {
        filename: suggestedName,
        content,
      })
      return { ok: saved.ok, path: saved.path }
    },
    revealInExplorer: async (targetPath) => {
      const r = await apiPost<{ ok: boolean }>('/api/shell/reveal', { targetPath })
      return r.ok
    },
    openInExplorer: async (targetPath) => {
      const r = await apiPost<{ ok: boolean }>('/api/shell/reveal', { targetPath })
      return r.ok
    },
    openExternalUrl: async (url) => {
      window.open(url, '_blank', 'noopener,noreferrer')
      return true
    },
  }

  window.aiDesk = bridge
}
