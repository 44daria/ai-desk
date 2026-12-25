const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const store = require('./store.cjs')
const systemProxy = require('./systemProxy.cjs')
const toolApproval = require('./toolApproval.cjs')
const cloudDriveEngine = require('./cloudDriveEngine.cjs')
const runtimeLog = require('./runtimeLog.cjs')

const MAX_INLINE_BYTES = 18 * 1024 * 1024

function detectMimeType(filePath, fallbackMime) {
  if (fallbackMime && fallbackMime !== 'application/octet-stream') {
    return fallbackMime
  }
  const ext = path.extname(filePath || '').toLowerCase()
  const map = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.flac': 'audio/flac',
  }
  return map[ext] || 'application/octet-stream'
}

function parseRateLimitInfo(message) {
  if (!message) return null
  const lower = String(message).toLowerCase()
  const isQuotaError =
    lower.includes('usage limit') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('too many requests') ||
    lower.includes('429')
  if (!isQuotaError) return null

  let resetAt = null
  let resetLabel = null
  const compactMatch = String(message).match(
    /resets?\s+in\s+(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?!s))?\s*(?:(\d+)\s*s)?/i,
  )
  if (compactMatch && (compactMatch[1] || compactMatch[2] || compactMatch[3])) {
    const h = Number(compactMatch[1] || 0)
    const m = Number(compactMatch[2] || 0)
    const s = Number(compactMatch[3] || 0)
    const totalMs = (h * 3600 + m * 60 + s) * 1000
    if (totalMs > 0) {
      resetAt = Date.now() + totalMs
      resetLabel = [h ? `${h}h` : '', m ? `${m}m` : '', s ? `${s}s` : '']
        .filter(Boolean)
        .join('')
    }
  }

  return {
    limited: true,
    reason: String(message).trim().slice(0, 260),
    resetAt,
    resetLabel,
  }
}

function isTransientNetworkError(msg) {
  return /eligibility check failed|unexpected eof|\beof\b|econnreset|connection reset|tls handshake timeout|dial tcp|broken pipe|worker exited/i.test(
    String(msg || ''),
  )
}

function killProcessTree(child) {
  if (!child || !child.pid) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    })
  } else {
    try {
      child.kill('SIGTERM')
    } catch {
      // ignore
    }
  }
}

function buildAcpPromptBlocks({ prompt, skillsBundle, attachments = [] }) {
  const blocks = []
  const filePathLines = []

  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (!att) continue

      // 支持内联 dataUrl 图片/音频
      if (att.dataUrl && typeof att.dataUrl === 'string') {
        const m = att.dataUrl.match(/^data:([^;]+);base64,(.+)$/)
        if (m) {
          const mime = m[1].toLowerCase()
          if (mime.startsWith('image/')) {
            blocks.push({ type: 'image', mimeType: mime, data: m[2] })
            continue
          }
          if (mime.startsWith('audio/')) {
            blocks.push({ type: 'audio', mimeType: mime, data: m[2] })
            continue
          }
        }
      }

      if (!att.path || !fs.existsSync(att.path)) continue
      try {
        const st = fs.statSync(att.path)
        const mime = detectMimeType(att.path, att.mimeType).toLowerCase()
        if (mime.startsWith('image/') && st.size <= MAX_INLINE_BYTES) {
          blocks.push({
            type: 'image',
            mimeType: mime,
            data: fs.readFileSync(att.path).toString('base64'),
          })
          continue
        }
        if (mime.startsWith('audio/') && st.size <= MAX_INLINE_BYTES) {
          blocks.push({
            type: 'audio',
            mimeType: mime,
            data: fs.readFileSync(att.path).toString('base64'),
          })
          continue
        }
        filePathLines.push(`- (${att.kind || 'file'}) ${att.name || path.basename(att.path)}: ${att.path}`)
      } catch {
        // ignore unreadable attachment
      }
    }
  }

  const textParts = []
  if (skillsBundle) {
    textParts.push(skillsBundle)
  }
  if (filePathLines.length > 0) {
    textParts.push(
      `[Attached local files — inspect directly with read_file if needed]\n${filePathLines.join('\n')}`,
    )
  }
  const userText = String(prompt || '').trim()
  if (userText) {
    textParts.push(skillsBundle ? `[User Request]\n${userText}` : userText)
  } else if (blocks.length > 0) {
    textParts.push('请详细分析我附上的图片/媒体内容。')
  }

  if (textParts.length > 0) {
    blocks.push({ type: 'text', text: textParts.join('\n\n---\n\n') })
  }

  return blocks
}

function summarizePermissionToolCall(toolCall) {
  const name = toolCall?.name || 'tool'
  const rawInput = toolCall?.rawInput || toolCall?.args || {}
  const toolSummary = rawInput?.toolSummary || toolCall?.title || ''

  if (name === 'run_command' || toolCall?.kind === 'execute') {
    const cmd = rawInput?.CommandLine || rawInput?.command || toolCall?.title || ''
    return {
      toolName: name,
      risk: 'exec',
      summary: toolSummary
        ? `AGY 请求执行命令：${String(toolSummary).slice(0, 120)}`
        : `AGY 请求执行命令：${String(cmd).slice(0, 120)}`,
      argsPreview: cmd
        ? `命令：\n${String(cmd).slice(0, 1000)}`
        : JSON.stringify(rawInput, null, 2).slice(0, 1000),
    }
  }

  if (/write|edit|replace|delete|remove/i.test(name) || toolCall?.kind === 'edit') {
    const targetPath =
      rawInput?.Path ||
      rawInput?.TargetFile ||
      rawInput?.path ||
      toolCall?.locations?.[0]?.path ||
      toolCall?.title ||
      ''
    return {
      toolName: name,
      risk: 'write',
      summary: `AGY 请求修改文件：${String(targetPath || name).slice(0, 120)}`,
      argsPreview: JSON.stringify(rawInput, null, 2).slice(0, 1000),
    }
  }

  return {
    toolName: name,
    risk: 'write',
    summary: toolSummary
      ? `AGY 请求调用工具 ${name}：${String(toolSummary).slice(0, 110)}`
      : `AGY 请求调用工具：${name}`,
    argsPreview: JSON.stringify(rawInput, null, 2).slice(0, 1000),
  }
}

/**
 * 官方 Antigravity ACP (`agy acp`) 常驻多路复用引擎：
 * - 彻底告别 `-p` 无头模式自动拒绝工具导致半句截断的缺陷
 * - 原生 `session/request_permission` 直连 AI Desk 交互式审批卡片（允许本次 / 本轮全部允许 / 拒绝）
 * - 原生多模态 `image` / `audio` 内联块直传
 * - 默认 `safe` 映射至官方 `default` 模式，绝不擅自触发 `/plan`
 * - 自动桥接 Windows/macOS 系统代理，首轮预热后次轮 <100ms 极速响应
 */
class AgyAcpWorker {
  constructor() {
    this.child = null
    this.binPath = null
    this.readyPromise = null
    this.nextRpcId = 1
    this.pendingRpc = new Map() // id -> { resolve, reject, timer }
    this.loadedSessions = new Set() // sessionIds already live in this worker
    this.activeRunsBySession = new Map() // sessionId -> runContext
    this.activeRunsByRequestId = new Map() // requestId -> runContext
    this.stderrRing = []
    this.stdoutRemainder = ''
  }

  async ensureReady(bin, { forceRestart = false, refreshProxy = false } = {}) {
    if (forceRestart) {
      this.destroyWorker('restarting')
    }
    if (this.child && !this.child.killed && this.readyPromise) {
      return this.readyPromise
    }

    const cliEnv = systemProxy.buildCliEnv({}, { refresh: refreshProxy })
    this.binPath = bin.command
    this.stderrRing = []
    this.stdoutRemainder = ''
    this.loadedSessions.clear()

    const child = spawn(bin.command, [...bin.prefixArgs, 'acp'], {
      cwd: process.cwd(),
      shell: false,
      windowsHide: true,
      env: cliEnv,
    })
    this.child = child

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => this._handleStdout(chunk))

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      const text = String(chunk || '').trim()
      if (!text) return
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        this.stderrRing.push(trimmed)
        if (this.stderrRing.length > 40) this.stderrRing.shift()
        for (const run of this.activeRunsByRequestId.values()) {
          run.emitRaw(`[agy-acp-stderr] ${trimmed}`)
        }
      }
    })

    child.on('error', (err) => {
      this._handleWorkerExit(err.message || 'agy acp 启动失败')
    })

    child.on('close', (code) => {
      const tail = this.stderrRing.slice(-3).join(' | ')
      this._handleWorkerExit(
        tail || `agy acp worker exited (code ${code})`,
      )
    })

    this.readyPromise = this.sendRequest(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
        },
        clientInfo: { name: 'ai-desk', version: '0.2.0' },
      },
      25000,
    ).catch((err) => {
      this.destroyWorker(err.message)
      throw err
    })

    return this.readyPromise
  }

  _handleWorkerExit(reason) {
    const oldChild = this.child
    this.child = null
    this.readyPromise = null
    this.loadedSessions.clear()

    for (const [, entry] of this.pendingRpc) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(new Error(reason))
    }
    this.pendingRpc.clear()

    if (oldChild && !oldChild.killed) {
      killProcessTree(oldChild)
    }
  }

  destroyWorker(reason = 'shutdown') {
    const oldChild = this.child
    this._handleWorkerExit(reason)
    if (oldChild) {
      killProcessTree(oldChild)
    }
  }

  sendRaw(obj) {
    if (!this.child || !this.child.stdin || this.child.stdin.destroyed) {
      throw new Error('agy acp worker stdin 不可用')
    }
    this.child.stdin.write(`${JSON.stringify(obj)}\n`, 'utf8')
  }

  sendRequest(method, params, timeoutMs = 0) {
    return new Promise((resolve, reject) => {
      const id = this.nextRpcId++
      let timer = null
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pendingRpc.delete(id)
          reject(new Error(`ACP RPC ${method} 超时 (${Math.round(timeoutMs / 1000)}s)`))
        }, timeoutMs)
      }
      this.pendingRpc.set(id, { resolve, reject, timer })
      try {
        this.sendRaw({ jsonrpc: '2.0', id, method, params })
      } catch (err) {
        if (timer) clearTimeout(timer)
        this.pendingRpc.delete(id)
        reject(err)
      }
    })
  }

  sendNotification(method, params) {
    try {
      this.sendRaw({ jsonrpc: '2.0', method, params })
    } catch {
      // ignore notification write error
    }
  }

  _handleStdout(chunk) {
    this.stdoutRemainder += chunk
    const lines = this.stdoutRemainder.split(/\r?\n/)
    this.stdoutRemainder = lines.pop() ?? ''

    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line) continue
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }

      // 1. Response to one of our outgoing RPC calls
      if (msg.id !== undefined && !msg.method) {
        const entry = this.pendingRpc.get(msg.id)
        if (entry) {
          this.pendingRpc.delete(msg.id)
          if (entry.timer) clearTimeout(entry.timer)
          if (msg.error) {
            const errMsg =
              msg.error.data?.message ||
              msg.error.message ||
              JSON.stringify(msg.error)
            entry.reject(new Error(String(errMsg)))
          } else {
            entry.resolve(msg.result)
          }
        }
        continue
      }

      // 2. Incoming server->client RPC request: session/request_permission
      if (msg.method === 'session/request_permission' && msg.id !== undefined) {
        void this._handlePermissionRequest(msg)
        continue
      }

      // 3. Incoming streaming notification: session/update
      if (msg.method === 'session/update' && msg.params?.sessionId) {
        const run = this.activeRunsBySession.get(msg.params.sessionId)
        if (run) {
          run.handleUpdate(msg.params.update, line)
        }
      }
    }
  }

  async _handlePermissionRequest(msg) {
    const sid = msg.params?.sessionId
    const toolCall = msg.params?.toolCall || {}
    const options = Array.isArray(msg.params?.options) ? msg.params.options : []
    const run = sid ? this.activeRunsBySession.get(sid) : null

    const allowOption =
      options.find((o) => o.kind === 'allow_once') ||
      options.find((o) => /^allow$/i.test(o.optionId || '')) ||
      options.find((o) => /allow/i.test(o.kind || o.name || '')) ||
      options[0]
    const denyOption =
      options.find((o) => o.kind === 'reject_once') ||
      options.find((o) => /^deny$/i.test(o.optionId || '')) ||
      options.find((o) => /reject|deny/i.test(o.kind || o.name || '')) ||
      options[options.length - 1]

    const replyOption = (opt) => {
      try {
        this.sendRaw({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            outcome: opt?.optionId
              ? { outcome: 'selected', optionId: opt.optionId }
              : { outcome: 'cancelled' },
          },
        })
      } catch {
        // ignore if worker died
      }
    }

    if (!run || run.cancelled) {
      replyOption(denyOption)
      return
    }

    const info = summarizePermissionToolCall(toolCall)
    run.emitRaw(`[agy-acp-permission] ${info.summary}`)

    const decision = await toolApproval.requestToolApproval(
      {
        requestId: run.requestId,
        agentId: 'agy',
        toolName: info.toolName,
        summary: info.summary,
        argsPreview: info.argsPreview,
        risk: info.risk,
      },
      run.onEvent,
      run.abortController.signal,
    )

    if (run.cancelled) {
      replyOption(denyOption)
      return
    }

    if (decision.approved) {
      replyOption(allowOption)
    } else {
      replyOption(denyOption)
    }
  }

  async runTurn(
    {
      requestId,
      bin,
      prompt,
      cwd,
      cloudWorkspaceUri = null,
      fallbackContext = '',
      mode = 'safe',
      sessionId = null,
      attachments = [],
      model = null,
      effort = null,
      skillsBundle = '',
      extraDirs = [],
    },
    onEvent,
  ) {
    const startedAt = Date.now()
    const workingDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd()
    const validExtraDirs = Array.isArray(extraDirs)
      ? extraDirs.filter((d) => d && fs.existsSync(d))
      : []

    // 核心修正：safe 默认模式映射为官方 `default`（常规对话 + 敏感工具弹窗审批），绝不擅自注入 `/plan`！
    const acpModeId =
      mode === 'auto'
        ? 'auto'
        : mode === 'edit'
          ? 'accept-edits'
          : 'default'

    const abortController = new AbortController()
    const run = {
      requestId,
      sessionId: null,
      cancelled: false,
      hasOutput: false,
      abortController,
      onEvent,
      openSteps: new Set(),
      stepTitles: new Map(),
      thinkingStepId: null,
      thinkingBuffer: '',
      lastThinkingEmitAt: 0,
      emitRaw: (text) => onEvent({ requestId, agentId: 'agy', type: 'raw', text }),
      emitStep: (step) => onEvent({ requestId, agentId: 'agy', type: 'step', step }),
      finalizeThinking: () => {
        if (!run.thinkingStepId) return
        const id = run.thinkingStepId
        run.thinkingStepId = null
        run.openSteps.delete(id)
        run.emitStep({
          id,
          kind: 'thinking',
          title: '深度思考',
          detail: run.thinkingBuffer ? run.thinkingBuffer.slice(0, 700) : undefined,
          status: 'done',
        })
      },
      finalizeOpenSteps: () => {
        run.finalizeThinking()
        for (const id of run.openSteps) {
          run.emitStep({
            id,
            kind: 'tool',
            title: run.stepTitles.get(id) || '步骤完成',
            status: 'done',
          })
        }
        run.openSteps.clear()
      },
      handleUpdate: (u, rawLine) => {
        if (!u || run.cancelled) return
        const kind = u.sessionUpdate || u.type

        if (kind === 'agent_message_chunk') {
          const text = u.content?.text
          if (typeof text === 'string' && text) {
            run.finalizeThinking()
            run.hasOutput = true
            onEvent({ requestId, agentId: 'agy', type: 'delta', text })
          }
          return
        }

        if (kind === 'agent_thought_chunk') {
          const t = u.content?.text
          if (typeof t === 'string' && t) {
            if (!run.thinkingStepId) {
              run.thinkingStepId = `agy-think-${Date.now()}`
              run.thinkingBuffer = ''
              run.openSteps.add(run.thinkingStepId)
              run.stepTitles.set(run.thinkingStepId, '深度思考')
            }
            if (run.thinkingBuffer.length < 1500) {
              run.thinkingBuffer += t
            }
            const now = Date.now()
            if (now - run.lastThinkingEmitAt > 250) {
              run.lastThinkingEmitAt = now
              run.emitStep({
                id: run.thinkingStepId,
                kind: 'thinking',
                title: '深度思考',
                detail: run.thinkingBuffer.slice(0, 700),
                status: 'running',
              })
            }
          }
          return
        }

        if (kind === 'tool_call' || kind === 'tool_call_update') {
          run.finalizeThinking()
          run.emitRaw(rawLine.slice(0, 1200))
          const stepId = u.toolCallId || `agy-tool-${Date.now()}`
          const rawInput = u.rawInput || u.args || {}
          const title = String(
            rawInput.toolSummary ||
              (u.name ? `${u.name}${u.title && u.title !== u.name ? ` · ${u.title}` : ''}` : u.title) ||
              'AGY 工具',
          ).slice(0, 120)
          const status =
            u.status === 'completed'
              ? 'done'
              : u.status === 'failed' || u.status === 'error' || u.status === 'cancelled'
                ? 'error'
                : 'running'

          let detail = ''
          if (rawInput.CommandLine) {
            detail = String(rawInput.CommandLine)
          } else if (rawInput.Path || rawInput.TargetFile) {
            detail = String(rawInput.Path || rawInput.TargetFile)
          } else if (u.rawOutput) {
            detail =
              typeof u.rawOutput === 'string'
                ? u.rawOutput
                : JSON.stringify(u.rawOutput)
          } else if (Object.keys(rawInput).length > 0) {
            detail = JSON.stringify(rawInput)
          }

          run.stepTitles.set(stepId, title)
          if (status === 'running') run.openSteps.add(stepId)
          else run.openSteps.delete(stepId)

          run.emitStep({
            id: stepId,
            kind: 'tool',
            title,
            detail: detail ? detail.slice(0, 600) : undefined,
            status,
          })
          return
        }

        if (kind === 'available_commands_update' && Array.isArray(u.availableCommands)) {
          onEvent({
            requestId,
            agentId: 'agy',
            type: 'commands',
            commands: u.availableCommands
              .filter((c) => c && c.name)
              .map((c) => ({
                name: String(c.name).replace(/^\/+/, ''),
                description: String(c.description || ''),
              })),
          })
          return
        }

        if (kind === 'plan' && Array.isArray(u.entries)) {
          onEvent({
            requestId,
            agentId: 'agy',
            type: 'plan',
            entries: u.entries.map((e) => ({
              content: String(e.content || e.title || ''),
              priority: e.priority ? String(e.priority) : undefined,
              status:
                e.status === 'completed' || e.status === 'done'
                  ? 'completed'
                  : e.status === 'in_progress'
                    ? 'in_progress'
                    : 'pending',
            })),
          })
          return
        }

        if (kind === 'usage_update') {
          const tu = u._meta?.antigravity?.turnUsage
          if (tu) {
            onEvent({
              requestId,
              agentId: 'agy',
              type: 'usage',
              usage: {
                inputTokens: tu.inputTokens || 0,
                outputTokens: tu.outputTokens || 0,
                thinkingTokens: tu.thoughtTokens || 0,
              },
            })
          }
          return
        }

        run.emitRaw(rawLine.slice(0, 600))
      },
    }

    this.activeRunsByRequestId.set(requestId, run)

    const executeAttempt = async (attempt) => {
      const initRes = await this.ensureReady(bin, {
        forceRestart: attempt > 0,
        refreshProxy: attempt > 0,
      })

      const proxyDesc = systemProxy.describeProxyStatus(false)
      run.emitRaw(
        `$ [AGY ACP] ${initRes?.agentInfo?.name || 'Antigravity ACP'} v${initRes?.agentInfo?.version || ''} | mode=${acpModeId}${model ? ` | model=${model}` : ''}${effort ? ` | effort=${effort}` : ''} | ${proxyDesc}`,
      )

      // 1. 恢复已有会话或创建新会话（恢复失败时透明告知而非静默失忆）
      let activeSessionId = null
      let sessionResumedFailed = false
      let sessionAvailableModels = []
      let sessionCurrentModelId = null
      if (sessionId && this.loadedSessions.has(sessionId)) {
        activeSessionId = sessionId
      } else if (sessionId) {
        try {
          const resumeParams = {
            sessionId,
            cwd: workingDir,
            mcpServers: [],
          }
          if (validExtraDirs.length > 0) {
            resumeParams.additionalDirectories = validExtraDirs
          }
          const resumed = await this.sendRequest('session/resume', resumeParams, 20000)
          activeSessionId = resumed?.sessionId || sessionId
          sessionAvailableModels = resumed?.models?.availableModels || []
          sessionCurrentModelId = resumed?.models?.currentModelId || null
          this.loadedSessions.add(activeSessionId)
        } catch {
          activeSessionId = null
          sessionResumedFailed = true
        }
      }

      if (!activeSessionId) {
        const newParams = {
          cwd: workingDir,
          mcpServers: [],
        }
        if (validExtraDirs.length > 0) {
          newParams.additionalDirectories = validExtraDirs
        }
        let created
        try {
          created = await this.sendRequest('session/new', newParams, 20000)
        } catch (err) {
          if (validExtraDirs.length > 0) {
            created = await this.sendRequest(
              'session/new',
              { cwd: workingDir, mcpServers: [] },
              20000,
            )
          } else {
            throw err
          }
        }
        activeSessionId = created?.sessionId
        if (!activeSessionId) {
          throw new Error('AGY ACP 未返回有效的 sessionId')
        }
        sessionAvailableModels = created?.models?.availableModels || []
        sessionCurrentModelId = created?.models?.currentModelId || null
        this.loadedSessions.add(activeSessionId)
      }

      run.sessionId = activeSessionId
      this.activeRunsBySession.set(activeSessionId, run)
      onEvent({ requestId, agentId: 'agy', type: 'session', sessionId: activeSessionId })

      run.emitStep({
        id: 'agy-acp-ready',
        kind: 'tool',
        title: sessionResumedFailed
          ? `原 AGY 会话句柄已过期，已自动重建会话并注入近期上下文续接（${acpModeId === 'default' ? '安全询问' : acpModeId === 'accept-edits' ? '受控可写' : '自动执行'}）`
          : `已直连官方 AGY ACP 引擎（${acpModeId === 'default' ? '安全询问' : acpModeId === 'accept-edits' ? '受控可写' : '自动执行'}）`,
        status: 'done',
      })

      if (sessionResumedFailed) {
        runtimeLog.warn('agyAcp', `session/resume failed for ${sessionId}; recreated ${activeSessionId} with fallback context`)
      }

      // 2. 设置模式（绝不擅自进入 /plan）
      try {
        await this.sendRequest(
          'session/set_mode',
          { sessionId: activeSessionId, modeId: acpModeId },
          10000,
        )
      } catch {
        // ignore if unchanged
      }

      // 3. 确保始终指定具体有效模型（规避部分账号默认回落到未配置 plan model 的 orchestrator 报错）
      const fallbackModelId =
        sessionAvailableModels.find((m) => m?.modelId && !/orchestrator/i.test(m.modelId))
          ?.modelId ||
        sessionAvailableModels[0]?.modelId ||
        'gemini-4-neon-high'
      const effectiveModel =
        model && model !== 'default'
          ? model
          : sessionCurrentModelId && !/orchestrator/i.test(sessionCurrentModelId)
            ? sessionCurrentModelId
            : fallbackModelId

      if (effectiveModel) {
        onEvent({ requestId, agentId: 'agy', type: 'model_used', model: effectiveModel })
        try {
          await this.sendRequest(
            'session/set_model',
            { sessionId: activeSessionId, modelId: effectiveModel },
            10000,
          )
        } catch {
          try {
            await this.sendRequest(
              'session/set_config_option',
              { sessionId: activeSessionId, configId: 'model', value: effectiveModel },
              10000,
            )
          } catch {
            // ignore
          }
        }
      }

      if (
        effort &&
        ['low', 'medium', 'high', 'xhigh'].includes(effort) &&
        (!effectiveModel || !/-(none|low|medium|high|xhigh|max)$/i.test(effectiveModel))
      ) {
        try {
          await this.sendRequest(
            'session/set_config_option',
            { sessionId: activeSessionId, configId: 'thought_level', value: effort },
            10000,
          )
        } catch {
          // ignore
        }
      }

      // 4. 发送多模态 prompt（支持原生 base64 image/audio + 文本 + Skill + 重启续接上下文）
      const effectivePrompt =
        sessionResumedFailed && fallbackContext && String(fallbackContext).trim()
          ? `[AI Desk 会话恢复上下文 — 原会话句柄重启后已失效，请自然承接以下近期对话]\n${String(fallbackContext).trim()}\n\n---\n\n[用户最新输入]\n${prompt}`
          : prompt

      const promptBlocks = buildAcpPromptBlocks({
        prompt: effectivePrompt,
        skillsBundle,
        attachments,
      })

      // P0-3：云端工作区模式下，运行前对本地缓存 _workspace 打快照
      const cloudBeforeSnap =
        cloudWorkspaceUri && cloudDriveEngine.isCloudPath(cloudWorkspaceUri)
          ? cloudDriveEngine.snapshotLocalCacheWorkspace(workingDir)
          : null

      const promptRes = await this.sendRequest('session/prompt', {
        sessionId: activeSessionId,
        prompt: promptBlocks,
      })

      // P0-3：本轮结束后自动检测 _workspace 改动并受控回传 Google Drive（大文件/压缩包自动拦截）
      if (cloudBeforeSnap && !run.cancelled) {
        try {
          const syncRes = await cloudDriveEngine.syncLocalWorkspaceChangesToCloud(
            cloudWorkspaceUri,
            workingDir,
            cloudBeforeSnap,
          )
          if (syncRes.uploaded.length > 0) {
            const detail = syncRes.uploaded
              .map(
                (u) =>
                  `${u.cloudUri} (${(u.size / 1024).toFixed(1)} KB · SHA256:${(u.sha256 || '').slice(0, 10)}${u.conflictRenamed ? ' · 已防冲突改名' : ''})`,
              )
              .join('\n')
            run.emitStep({
              id: `cloud-sync-${Date.now()}`,
              kind: 'tool',
              title: `☁️ 已自动同步 ${syncRes.uploaded.length} 个文件回传 Google Drive`,
              detail,
              status: 'done',
            })
            runtimeLog.info('cloudSync', `Auto-uploaded ${syncRes.uploaded.length} files to ${cloudWorkspaceUri}`)
          }
          if (syncRes.blocked.length > 0) {
            run.emitStep({
              id: `cloud-block-${Date.now()}`,
              kind: 'tool',
              title: `🛡️ 已拦截 ${syncRes.blocked.length} 个大文件/二进制上云（保留本地）`,
              detail: syncRes.blocked.map((b) => `${b.relPath}: ${b.reason}`).join('\n'),
              status: 'error',
            })
          }
          if (syncRes.failed.length > 0) {
            run.emitStep({
              id: `cloud-fail-${Date.now()}`,
              kind: 'tool',
              title: `⚠️ ${syncRes.failed.length} 个文件云端回传失败（已保留在本地缓存）`,
              detail: syncRes.failed.map((f) => `${f.relPath}: ${f.error}`).join('\n'),
              status: 'error',
            })
          }
        } catch (syncErr) {
          runtimeLog.error('cloudSync', syncErr instanceof Error ? syncErr.message : String(syncErr))
        }
      }

      if (promptRes?.usage) {
        onEvent({
          requestId,
          agentId: 'agy',
          type: 'usage',
          usage: {
            inputTokens: promptRes.usage.inputTokens || 0,
            outputTokens: promptRes.usage.outputTokens || 0,
            thinkingTokens: promptRes.usage.thoughtTokens || 0,
          },
        })
      }

      return promptRes
    }

    try {
      let attempt = 0
      while (true) {
        try {
          await executeAttempt(attempt)
          break
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (
            !run.cancelled &&
            !run.hasOutput &&
            attempt < 1 &&
            isTransientNetworkError(msg)
          ) {
            attempt += 1
            if (run.sessionId) {
              this.activeRunsBySession.delete(run.sessionId)
              run.sessionId = null
            }
            run.emitStep({
              id: `agy-retry-${attempt}`,
              kind: 'tool',
              title: `检测到瞬时连接波动，正在通过${systemProxy.describeProxyStatus(true)}自动重连...`,
              status: 'running',
            })
            await new Promise((r) => setTimeout(r, 350))
            continue
          }
          throw err
        }
      }

      run.finalizeOpenSteps()
      const elapsedMs = Date.now() - startedAt

      if (run.cancelled) {
        onEvent({
          requestId,
          agentId: 'agy',
          type: 'done',
          cancelled: true,
          elapsedMs,
          sessionId: run.sessionId,
        })
        return
      }

      store.updateAgentHealth('agy', {
        lastStatus: 'healthy',
        lastLatencyMs: elapsedMs,
        lastMessage: null,
        rateLimited: false,
        resetAt: null,
        resetLabel: null,
      })

      onEvent({
        requestId,
        agentId: 'agy',
        type: 'done',
        elapsedMs,
        exitCode: 0,
        sessionId: run.sessionId,
      })
    } catch (err) {
      run.finalizeOpenSteps()
      const elapsedMs = Date.now() - startedAt

      if (run.cancelled) {
        onEvent({
          requestId,
          agentId: 'agy',
          type: 'done',
          cancelled: true,
          elapsedMs,
          sessionId: run.sessionId,
        })
        return
      }

      const rawErr = err instanceof Error ? err.message : String(err)
      const rateInfo = parseRateLimitInfo(rawErr)
      const displayErr =
        !rateInfo && isTransientNetworkError(rawErr)
          ? `${rawErr}\n（当前网络通道：${systemProxy.describeProxyStatus(false)}；如使用代理软件请确认节点正常连通）`
          : rawErr

      if (rateInfo) {
        store.updateAgentHealth('agy', {
          lastStatus: 'rate_limited',
          lastMessage: rateInfo.reason,
          rateLimited: true,
          resetAt: rateInfo.resetAt,
          resetLabel: rateInfo.resetLabel,
        })
        onEvent({ requestId, agentId: 'agy', type: 'rate_limit', rateLimit: rateInfo })
      } else {
        store.updateAgentHealth('agy', {
          lastStatus: 'error',
          lastMessage: displayErr.slice(0, 260),
          rateLimited: false,
        })
      }

      onEvent({
        requestId,
        agentId: 'agy',
        type: 'error',
        text: displayErr,
        rateLimit: rateInfo,
        elapsedMs,
      })
    } finally {
      toolApproval.clearRequestApprovals(requestId)
      if (run.sessionId && this.activeRunsBySession.get(run.sessionId) === run) {
        this.activeRunsBySession.delete(run.sessionId)
      }
      this.activeRunsByRequestId.delete(requestId)
    }
  }

  cancelRun(requestId) {
    const run = this.activeRunsByRequestId.get(requestId)
    if (!run) return false
    run.cancelled = true
    try {
      run.abortController.abort()
    } catch {
      // ignore
    }
    toolApproval.clearRequestApprovals(requestId)
    if (run.sessionId) {
      this.sendNotification('session/cancel', { sessionId: run.sessionId })
    }
    return true
  }

  cancelAll() {
    for (const [reqId] of this.activeRunsByRequestId) {
      this.cancelRun(reqId)
    }
  }

  shutdown() {
    this.cancelAll()
    this.destroyWorker('shutdown')
  }
}

const singletonWorker = new AgyAcpWorker()

// 进程退出兜底，彻底杜绝 Windows 遗留僵尸 agy.exe acp 子进程
process.once('exit', () => {
  try {
    singletonWorker.shutdown()
  } catch {
    // ignore
  }
})

function startAgyAcpRun(params, onEvent) {
  void singletonWorker.runTurn(params, onEvent)
  return { ok: true }
}

module.exports = {
  startAgyAcpRun,
  cancelRun: (requestId) => singletonWorker.cancelRun(requestId),
  cancelAll: () => singletonWorker.cancelAll(),
  shutdown: () => singletonWorker.shutdown(),
}
