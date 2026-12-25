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

  function openWebInputDialog(options: {
    title: string
    description?: string
    placeholder?: string
    initialValue?: string
    confirmLabel?: string
  }): Promise<string | null> {
    return new Promise((resolve) => {
      if (typeof document === 'undefined') {
        resolve(null)
        return
      }
      const isDark = document.documentElement.classList.contains('dark')
      const overlay = document.createElement('div')
      overlay.setAttribute('role', 'dialog')
      overlay.setAttribute('aria-modal', 'true')
      overlay.className =
        'fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]'

      const card = document.createElement('div')
      card.className = isDark
        ? 'w-full max-w-md overflow-hidden rounded-2xl border border-zinc-700/90 bg-zinc-900 text-zinc-100 shadow-2xl'
        : 'w-full max-w-md overflow-hidden rounded-2xl border border-stone-200/90 bg-white text-stone-900 shadow-2xl'

      const body = document.createElement('div')
      body.className = 'px-5 pt-4 pb-3'

      const heading = document.createElement('h3')
      heading.className = 'text-[14.5px] font-semibold tracking-tight'
      heading.textContent = options.title
      body.appendChild(heading)

      if (options.description) {
        const desc = document.createElement('p')
        desc.className = isDark
          ? 'mt-1 text-xs leading-relaxed text-zinc-400'
          : 'mt-1 text-xs leading-relaxed text-stone-500'
        desc.textContent = options.description
        body.appendChild(desc)
      }

      const input = document.createElement('input')
      input.type = 'text'
      input.value = options.initialValue || ''
      input.placeholder = options.placeholder || ''
      input.className = isDark
        ? 'mt-3 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-[13.5px] text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/20'
        : 'mt-3 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-[13.5px] text-stone-900 outline-none placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20'
      body.appendChild(input)

      const footer = document.createElement('div')
      footer.className = isDark
        ? 'flex items-center justify-between border-t border-zinc-800 bg-zinc-950/50 px-5 py-3'
        : 'flex items-center justify-between border-t border-stone-100 bg-stone-50/70 px-5 py-3'

      const hint = document.createElement('span')
      hint.className = isDark ? 'text-[11px] text-zinc-500' : 'text-[11px] text-stone-400'
      hint.textContent = 'Enter 确认 · Esc 取消'
      footer.appendChild(hint)

      const actions = document.createElement('div')
      actions.className = 'flex items-center gap-2'

      const cancelBtn = document.createElement('button')
      cancelBtn.type = 'button'
      cancelBtn.textContent = '取消'
      cancelBtn.className = isDark
        ? 'rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800'
        : 'rounded-xl border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100'

      const okBtn = document.createElement('button')
      okBtn.type = 'button'
      okBtn.textContent = options.confirmLabel || '确定'
      okBtn.className = isDark
        ? 'rounded-xl bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-900 hover:bg-white'
        : 'rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800'

      actions.appendChild(cancelBtn)
      actions.appendChild(okBtn)
      footer.appendChild(actions)
      card.appendChild(body)
      card.appendChild(footer)
      overlay.appendChild(card)

      let settled = false
      const cleanup = (result: string | null) => {
        if (settled) return
        settled = true
        window.removeEventListener('keydown', onKeyDown, true)
        overlay.remove()
        resolve(result)
      }

      const submit = () => {
        const val = input.value.trim()
        cleanup(val ? val : null)
      }

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          cleanup(null)
        }
      }

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault()
          submit()
        }
      })
      cancelBtn.addEventListener('click', () => cleanup(null))
      okBtn.addEventListener('click', submit)
      overlay.addEventListener('mousedown', (e) => {
        if (e.target === overlay) cleanup(null)
      })

      window.addEventListener('keydown', onKeyDown, true)
      document.body.appendChild(overlay)
      window.requestAnimationFrame(() => {
        input.focus()
        input.select()
      })
    })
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
      const [h, d] = await Promise.all([
        apiGet<{
          url: string
          port: number
          geminiApiConfigured: boolean
        }>('/api/health'),
        apiGet<{ defaultDir?: string }>('/api/drafts/config').catch(() => ({
          defaultDir: '',
        })),
      ])
      return {
        running: true,
        url: h.url,
        port: h.port,
        geminiApiConfigured: h.geminiApiConfigured,
        defaultDraftsDir: d.defaultDir || '',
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
      return openWebInputDialog({
        title: '切换本机工作区目录',
        description: '请输入要切换的本机工作区绝对路径（例如 D:\\Projects\\my-app 或 ~/Projects/my-app）。',
        placeholder: 'D:\\Projects\\my-app',
        confirmLabel: '切换目录',
      })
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
