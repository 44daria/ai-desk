const { execFile, spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const store = require('./store.cjs')
const systemProxy = require('./systemProxy.cjs')
const toolApproval = require('./toolApproval.cjs')
const cloudDriveEngine = require('./cloudDriveEngine.cjs')
const runtimeLog = require('./runtimeLog.cjs')

const MAX_INLINE_BYTES = 18 * 1024 * 1024

let cachedInstall = null
let cachedKasRoute = null
let cachedLiveModels = null

function stripAnsi(str) {
  // eslint-disable-next-line no-control-regex
  return String(str || '').replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
}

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
    lower.includes('credit limit') ||
    lower.includes('insufficient credits') ||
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

function isSignInRequiredError(msg) {
  return /sign in to kiro|signinrequirederror|not signed in|authentication required/i.test(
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

/**
 * 动态枚举可能的 KiroCrew 安装根目录（零硬编码版本号，跨平台兼容）
 */
function getCandidateKiroRoots() {
  const home = os.homedir()
  const roots = []
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) {
      roots.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'KiroCrew'))
    }
    roots.push(path.join(home, 'AppData', 'Local', 'Programs', 'KiroCrew'))
    if (process.env.ProgramFiles) {
      roots.push(path.join(process.env.ProgramFiles, 'KiroCrew'))
    }
  } else if (process.platform === 'darwin') {
    roots.push('/Applications/KiroCrew.app/Contents')
    roots.push(path.join(home, 'Applications', 'KiroCrew.app', 'Contents'))
  } else {
    roots.push('/opt/KiroCrew')
    roots.push(path.join(home, '.local', 'share', 'KiroCrew'))
  }
  return Array.from(new Set(roots))
}

function findNodeBinaryRecursive(dir, depth = 0) {
  if (!dir || depth > 3 || !fs.existsSync(dir)) return null
  const targetName = process.platform === 'win32' ? 'node.exe' : 'node'
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isFile() && e.name.toLowerCase() === targetName) {
      return full
    }
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const found = findNodeBinaryRecursive(path.join(dir, e.name), depth + 1)
    if (found) return found
  }
  return null
}

function inspectKasVersionDir(verDir) {
  if (!verDir || !fs.existsSync(verDir)) return null
  const installJsonPath = path.join(verDir, 'install.json')
  if (fs.existsSync(installJsonPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(installJsonPath, 'utf8'))
      const nodePath = meta.node_bin ? path.resolve(verDir, meta.node_bin) : null
      const acpServerPath = meta.acp_server ? path.resolve(verDir, meta.acp_server) : null
      if (nodePath && acpServerPath && fs.existsSync(nodePath) && fs.existsSync(acpServerPath)) {
        return {
          kasVersion: String(meta.version || path.basename(verDir)),
          nodeVersion: meta.node_version ? String(meta.node_version) : null,
          nodePath,
          acpServerPath,
          installJsonPath,
        }
      }
    } catch {
      // fallback to directory scan below
    }
  }

  const fallbackAcp = path.join(
    verDir,
    'bundle',
    'node_modules',
    '@kiro',
    'agent',
    'dist',
    'server',
    'acp-server.js',
  )
  const fallbackNode = findNodeBinaryRecursive(path.join(verDir, 'node'))
  if (fallbackNode && fs.existsSync(fallbackAcp)) {
    return {
      kasVersion: path.basename(verDir),
      nodeVersion: null,
      nodePath: fallbackNode,
      acpServerPath: fallbackAcp,
      installJsonPath: null,
    }
  }

  return null
}

/**
 * 动态定位 KAS (Kiro Agent Server) 的 node.exe 与 acp-server.js：
 * 优先读取 kas/BUNDLED-VERSION + install.json，失败时按目录回退扫描（绝不硬编码版本号）。
 */
function resolveKasFromRoot(kasRoot) {
  if (!kasRoot || !fs.existsSync(kasRoot)) return null

  const bundledVersionFile = path.join(kasRoot, 'BUNDLED-VERSION')
  if (fs.existsSync(bundledVersionFile)) {
    try {
      const ver = fs.readFileSync(bundledVersionFile, 'utf8').trim()
      if (ver) {
        const hit = inspectKasVersionDir(path.join(kasRoot, ver))
        if (hit) return hit
      }
    } catch {
      // continue to directory scan
    }
  }

  let entries = []
  try {
    entries = fs.readdirSync(kasRoot, { withFileTypes: true })
  } catch {
    return null
  }
  const subdirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))

  for (const name of subdirs) {
    const hit = inspectKasVersionDir(path.join(kasRoot, name))
    if (hit) return hit
  }

  return null
}

/**
 * 仅读取非敏感的 ~/.kiro/agents/*.json 代理定义获取模型名回退提示（严禁触碰 identities 或任何凭据文件）
 */
function readNonSecretAgentModelHints() {
  const agentsDir = path.join(os.homedir(), '.kiro', 'agents')
  if (!fs.existsSync(agentsDir)) {
    return { defaultModel: null, models: [] }
  }

  const foundModels = new Map()
  let configuredDefault = null

  let entries = []
  try {
    entries = fs.readdirSync(agentsDir, { withFileTypes: true })
  } catch {
    return { defaultModel: null, models: [] }
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(agentsDir, entry.name), 'utf8'))
      const m = typeof parsed?.model === 'string' ? parsed.model.trim() : ''
      if (!m) continue
      if (entry.name === 'kirocrew.json') {
        configuredDefault = m
      }
      if (!foundModels.has(m)) {
        foundModels.set(m, {
          id: m,
          label: m === 'auto' ? 'Auto' : m,
          efforts: [],
        })
      }
    } catch {
      // ignore malformed agent file
    }
  }

  const list = Array.from(foundModels.values())
  list.sort((a, b) => {
    if (a.id === 'auto') return -1
    if (b.id === 'auto') return 1
    return a.id.localeCompare(b.id)
  })

  return {
    defaultModel: foundModels.has('auto') ? 'auto' : configuredDefault || list[0]?.id || null,
    models: list,
  }
}

function buildKiroCliEnv(extraEnv = {}, { refresh = false } = {}) {
  const base = systemProxy.buildCliEnv(extraEnv, { refresh })
  return {
    ...base,
    PYTHONPATH: '',
    PYTHONHOME: '',
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  }
}

function runKiroCliCommand(install, args, { timeoutMs = 15000, refreshProxy = false } = {}) {
  return new Promise((resolve) => {
    if (!install || (!install.pythonPath && !install.cliPath)) {
      return resolve({ ok: false, exitCode: -1, stdout: '', stderr: 'KiroCrew CLI 未安装' })
    }
    const command = install.pythonPath || install.cliPath
    const fullArgs = install.pythonPath
      ? ['-s', '-P', '-m', 'kiro_crew', ...args]
      : args
    execFile(
      command,
      fullArgs,
      {
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
        env: buildKiroCliEnv({}, { refresh: refreshProxy }),
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: stripAnsi(stdout || ''),
          stderr: stripAnsi(stderr || ''),
          error: err ? err.message : null,
        })
      },
    )
  })
}

/**
 * 动态检测本机 KiroCrew 安装状态（KAS ACP 引擎 + KiroCrew CLI + 非敏感模型清单）
 */
function detectKiroInstallation(forceRefresh = false) {
  if (!forceRefresh && cachedInstall) {
    return {
      ...cachedInstall,
      defaultModel: cachedLiveModels?.defaultModel || cachedInstall.defaultModel,
      models:
        cachedLiveModels?.models?.length > 0
          ? cachedLiveModels.models
          : cachedInstall.models,
    }
  }

  let kasInfo = null
  let installRoot = null
  let cliPath = null
  let pythonPath = null

  const candidateRoots = getCandidateKiroRoots()
  for (const root of candidateRoots) {
    if (!fs.existsSync(root)) continue
    const backendDirs = [
      path.join(root, 'resources', 'backend-dist'),
      path.join(root, 'Resources', 'backend-dist'),
      path.join(root, 'backend-dist'),
    ]
    for (const bd of backendDirs) {
      if (!fs.existsSync(bd)) continue
      installRoot = root

      if (!kasInfo) {
        kasInfo = resolveKasFromRoot(path.join(bd, 'kas'))
      }

      const kcBackend = path.join(bd, 'kirocrew-backend')
      if (fs.existsSync(kcBackend)) {
        const candidateCli =
          process.platform === 'win32'
            ? path.join(kcBackend, 'bin', 'kirocrew.cmd')
            : path.join(kcBackend, 'bin', 'kirocrew')
        if (fs.existsSync(candidateCli)) {
          cliPath = candidateCli
        }
        const candidatePy =
          process.platform === 'win32'
            ? path.join(kcBackend, 'python.exe')
            : path.join(kcBackend, 'bin', 'python3')
        if (fs.existsSync(candidatePy)) {
          pythonPath = candidatePy
        }
      }
      if (kasInfo || cliPath) break
    }
    if (kasInfo || cliPath) break
  }

  // 回退检查用户目录中安装的 KAS 引擎（~/.kiro/crew/engines/kas）
  if (!kasInfo) {
    kasInfo = resolveKasFromRoot(path.join(os.homedir(), '.kiro', 'crew', 'engines', 'kas'))
  }

  const hints = readNonSecretAgentModelHints()
  const available = Boolean((kasInfo?.nodePath && kasInfo?.acpServerPath) || cliPath || pythonPath)
  const kasVersion = kasInfo?.kasVersion || null

  cachedInstall = {
    available,
    path: kasInfo?.acpServerPath || cliPath || pythonPath || null,
    installRoot,
    version: kasVersion ? `KAS ${kasVersion}` : available ? 'KiroCrew' : null,
    kasVersion,
    nodePath: kasInfo?.nodePath || null,
    acpServerPath: kasInfo?.acpServerPath || null,
    cliPath,
    pythonPath,
    defaultModel: cachedLiveModels?.defaultModel || hints.defaultModel || 'auto',
    models: cachedLiveModels?.models?.length > 0 ? cachedLiveModels.models : hints.models,
  }

  return cachedInstall
}

function clearDiscoveryCache() {
  cachedInstall = null
  cachedKasRoute = null
  cachedLiveModels = null
}

/**
 * 读取官方 `kirocrew kas route` 路由模式（kas-bundle | kiro-cli）
 */
async function getKasRoute(install = detectKiroInstallation(), forceRefresh = false) {
  if (!forceRefresh && cachedKasRoute) return cachedKasRoute
  if (!install?.pythonPath && !install?.cliPath) return 'direct-acp'
  const res = await runKiroCliCommand(install, ['kas', 'route'], { timeoutMs: 8000 })
  const text = (res.stdout || '').trim().split(/\r?\n/).pop()?.trim() || ''
  if (text === 'kas-bundle' || text === 'kiro-cli') {
    cachedKasRoute = text
    return text
  }
  return 'direct-acp'
}

/**
 * 动态获取本机 KiroCrew 账户真实可用的模型列表（优先官方 `kirocrew models`，回退非敏感 agent 配置）
 */
async function listKiroModels(forceRefresh = false) {
  if (!forceRefresh && cachedLiveModels && cachedLiveModels.models.length > 0) {
    return cachedLiveModels
  }

  const install = detectKiroInstallation(forceRefresh)
  if (!install.available) {
    return { agentId: 'kiro', defaultModel: null, defaultEffort: null, models: [] }
  }

  const models = []
  const seen = new Set()

  if (install.pythonPath || install.cliPath) {
    const res = await runKiroCliCommand(install, ['models'], { timeoutMs: 15000 })
    if (res.stdout) {
      for (const rawLine of res.stdout.split(/\r?\n/)) {
        if (!rawLine || !/^\s+/.test(rawLine)) continue
        const m = rawLine.match(
          /^\s+([a-zA-Z0-9][a-zA-Z0-9._:-]*)\s{2,}(.+?)(?:\s{2,}\(([^)]*)\))?\s*$/,
        )
        if (!m) continue
        const id = m[1].trim()
        const label = m[2].trim() || id
        if (!id || seen.has(id)) continue
        seen.add(id)
        models.push({
          id,
          label,
          efforts: [],
        })
      }
    }
  }

  if (models.length === 0) {
    const hints = readNonSecretAgentModelHints()
    for (const item of hints.models) {
      if (!seen.has(item.id)) {
        seen.add(item.id)
        models.push(item)
      }
    }
  }

  if (models.length === 0) {
    models.push({ id: 'auto', label: 'Auto', efforts: [] })
  }

  const defaultModel = models.find((m) => m.id === 'auto')?.id || models[0]?.id || 'auto'
  const catalog = {
    agentId: 'kiro',
    defaultModel,
    defaultEffort: null,
    models,
  }
  cachedLiveModels = catalog
  return catalog
}

/**
 * 体检 KiroCrew 版本（官方 `kirocrew --version` + KAS 版本号）
 */
async function diagnoseKiro() {
  const install = detectKiroInstallation(true)
  if (!install.available) {
    return { available: false, version: null, kasRoute: null }
  }
  let cliVer = null
  if (install.pythonPath || install.cliPath) {
    const res = await runKiroCliCommand(install, ['--version'], { timeoutMs: 8000 })
    const first = (res.stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean)
    if (first) cliVer = first.slice(0, 60)
  }
  const route = await getKasRoute(install, true)
  const parts = []
  if (cliVer) parts.push(cliVer)
  if (install.kasVersion) parts.push(`KAS ${install.kasVersion}`)
  const version = parts.join(' · ') || install.version || 'KiroCrew'
  return {
    available: true,
    version,
    kasRoute: route,
  }
}

/**
 * 通过官方非敏感 CLI 命令读取 KiroCrew 登录状态与近 7 天本地实耗统计（绝不读取任何凭据/token 文件）
 */
async function getKiroQuotaInfo() {
  const install = detectKiroInstallation()
  if (!install.available) {
    return {
      installed: false,
      signedIn: false,
      accountType: null,
      kasRoute: null,
      usage7d: null,
      todayCredits: null,
    }
  }

  const kasRoute = await getKasRoute(install)
  let signedIn = false
  let accountType = null
  let usage7d = null
  let todayCredits = null

  if (install.pythonPath || install.cliPath) {
    const [whoamiRes, usageRes] = await Promise.all([
      runKiroCliCommand(install, ['kas', 'whoami', '--format', 'json'], { timeoutMs: 8000 }),
      runKiroCliCommand(install, ['usage', '--days', '7', '--json'], { timeoutMs: 8000 }),
    ])

    if (whoamiRes.ok && whoamiRes.stdout.trim()) {
      try {
        const parsed = JSON.parse(whoamiRes.stdout.trim())
        signedIn = true
        accountType = parsed?.accountType ? String(parsed.accountType) : 'Kiro Account'
      } catch {
        signedIn = true
        accountType = 'Kiro Account'
      }
    }

    if (usageRes.ok && usageRes.stdout.trim()) {
      try {
        const parsed = JSON.parse(usageRes.stdout.trim())
        if (parsed?.totals) {
          usage7d = {
            credits: Number(parsed.totals.credits || 0),
            turns: Number(parsed.totals.turns || 0),
            from: parsed.from || null,
            to: parsed.to || null,
          }
        }
        if (Array.isArray(parsed?.rows) && parsed.rows.length > 0) {
          const lastRow = parsed.rows[parsed.rows.length - 1]
          if (lastRow && typeof lastRow.credits === 'number') {
            todayCredits = lastRow.credits
          }
        }
      } catch {
        // ignore malformed usage json
      }
    }
  }

  return {
    installed: true,
    signedIn,
    accountType,
    kasRoute,
    usage7d,
    todayCredits,
  }
}

function buildKiroPromptBlocks({ prompt, skillsBundle, attachments = [] }) {
  const blocks = []
  const filePathLines = []

  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (!att) continue

      if (att.dataUrl && typeof att.dataUrl === 'string') {
        const m = att.dataUrl.match(/^data:([^;]+);base64,(.+)$/)
        if (m) {
          const mime = m[1].toLowerCase()
          if (mime.startsWith('image/')) {
            blocks.push({ type: 'image', mimeType: mime, data: m[2] })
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
        filePathLines.push(
          `- (${att.kind || 'file'}) ${att.name || path.basename(att.path)}: ${att.path}`,
        )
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
      `[Attached local files — inspect directly if needed]\n${filePathLines.join('\n')}`,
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

function buildCliPromptText({ prompt, skillsBundle, attachments = [], fallbackContext = '' }) {
  const parts = []
  if (skillsBundle) {
    parts.push(skillsBundle)
  }
  if (fallbackContext && String(fallbackContext).trim()) {
    parts.push(
      `[AI Desk 会话上下文 — 请自然承接以下近期对话]\n${String(fallbackContext).trim()}`,
    )
  }
  if (Array.isArray(attachments) && attachments.length > 0) {
    const lines = []
    for (const att of attachments) {
      if (!att || !att.path || !fs.existsSync(att.path)) continue
      lines.push(`- (${att.kind || 'file'}) ${att.name || path.basename(att.path)}: ${att.path}`)
    }
    if (lines.length > 0) {
      parts.push(`[Attached local files — inspect directly if needed]\n${lines.join('\n')}`)
    }
  }
  const userText = String(prompt || '').trim()
  if (userText) {
    parts.push(parts.length > 0 ? `[User Request]\n${userText}` : userText)
  }
  return parts.join('\n\n---\n\n')
}

function summarizePermissionToolCall(toolCall) {
  const name = toolCall?.name || toolCall?.title || 'tool'
  const rawInput = toolCall?.rawInput || toolCall?.args || {}
  const toolSummary = rawInput?.toolSummary || toolCall?.title || ''

  if (/bash|shell|command|exec/i.test(name) || toolCall?.kind === 'execute') {
    const cmd = rawInput?.command || rawInput?.CommandLine || toolCall?.title || ''
    return {
      toolName: name,
      risk: 'exec',
      summary: toolSummary
        ? `Kiro 请求执行命令：${String(toolSummary).slice(0, 120)}`
        : `Kiro 请求执行命令：${String(cmd).slice(0, 120)}`,
      argsPreview: cmd
        ? `命令：\n${String(cmd).slice(0, 1000)}`
        : JSON.stringify(rawInput, null, 2).slice(0, 1000),
    }
  }

  if (/write|edit|replace|delete|remove/i.test(name) || toolCall?.kind === 'edit') {
    const targetPath =
      rawInput?.path ||
      rawInput?.Path ||
      rawInput?.TargetFile ||
      toolCall?.locations?.[0]?.path ||
      toolCall?.title ||
      ''
    return {
      toolName: name,
      risk: 'write',
      summary: `Kiro 请求修改文件：${String(targetPath || name).slice(0, 120)}`,
      argsPreview: JSON.stringify(rawInput, null, 2).slice(0, 1000),
    }
  }

  return {
    toolName: name,
    risk: 'write',
    summary: toolSummary
      ? `Kiro 请求调用工具 ${name}：${String(toolSummary).slice(0, 110)}`
      : `Kiro 请求调用工具：${name}`,
    argsPreview: JSON.stringify(rawInput, null, 2).slice(0, 1000),
  }
}

async function emitCloudPostSync(cloudWorkspaceUri, workingDir, cloudBeforeSnap, emitStep) {
  if (!cloudBeforeSnap || !cloudWorkspaceUri) return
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
      emitStep({
        id: `cloud-sync-${Date.now()}`,
        kind: 'tool',
        title: `☁️ 已自动同步 ${syncRes.uploaded.length} 个文件回传 Google Drive`,
        detail,
        status: 'done',
      })
      runtimeLog.info('cloudSync', `[kiro] Auto-uploaded ${syncRes.uploaded.length} files to ${cloudWorkspaceUri}`)
    }
    if (syncRes.blocked.length > 0) {
      emitStep({
        id: `cloud-block-${Date.now()}`,
        kind: 'tool',
        title: `🛡️ 已拦截 ${syncRes.blocked.length} 个大文件/二进制上云（保留本地）`,
        detail: syncRes.blocked.map((b) => `${b.relPath}: ${b.reason}`).join('\n'),
        status: 'error',
      })
    }
    if (syncRes.failed.length > 0) {
      emitStep({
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

/**
 * Kiro KAS (Kiro Agent Server) 常驻 ACP JSON-RPC 2.0 引擎：
 * - 严格按官方 ACP 协议驱动 node.exe + acp-server.js（initialize / session/new / session/load / session/set_config_option / session/prompt）
 * - 支持 Supervised 模式下原生 session/request_permission 接入 AI Desk 审批卡片
 * - 支持原生多模态图片内联块、思考流、工具步骤、Plan 与云端工作区自动回传
 */
class KiroAcpWorker {
  constructor() {
    this.child = null
    this.readyPromise = null
    this.nextRpcId = 1
    this.pendingRpc = new Map()
    this.loadedSessions = new Set()
    this.activeRunsBySession = new Map()
    this.activeRunsByRequestId = new Map()
    this.stderrRing = []
    this.stdoutRemainder = ''
  }

  async ensureReady(install, { forceRestart = false, refreshProxy = false } = {}) {
    if (forceRestart) {
      this.destroyWorker('restarting')
    }
    if (this.child && !this.child.killed && this.readyPromise) {
      return this.readyPromise
    }

    if (!install?.nodePath || !install?.acpServerPath) {
      throw new Error('未找到 KiroCrew KAS ACP 运行时（node.exe / acp-server.js）')
    }

    const cliEnv = systemProxy.buildCliEnv({}, { refresh: refreshProxy })
    this.stderrRing = []
    this.stdoutRemainder = ''
    this.loadedSessions.clear()

    const child = spawn(install.nodePath, [install.acpServerPath], {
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
      const text = stripAnsi(chunk || '').trim()
      if (!text) return
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.includes('ExperimentalWarning')) continue
        this.stderrRing.push(trimmed)
        if (this.stderrRing.length > 40) this.stderrRing.shift()
        for (const run of this.activeRunsByRequestId.values()) {
          run.emitRaw(`[kiro-acp-stderr] ${trimmed}`)
        }
      }
    })

    child.on('error', (err) => {
      this._handleWorkerExit(err.message || 'Kiro ACP 启动失败')
    })

    child.on('close', (code) => {
      const tail = this.stderrRing.slice(-3).join(' | ')
      this._handleWorkerExit(tail || `Kiro ACP worker exited (code ${code})`)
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
      throw new Error('Kiro ACP worker stdin 不可用')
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
          reject(new Error(`Kiro ACP RPC ${method} 超时 (${Math.round(timeoutMs / 1000)}s)`))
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
            const err = new Error(String(errMsg))
            if (msg.error.data?.errorType) err.kiroErrorType = msg.error.data.errorType
            entry.reject(err)
          } else {
            entry.resolve(msg.result)
          }
        }
        continue
      }

      if (msg.method === 'session/request_permission' && msg.id !== undefined) {
        void this._handlePermissionRequest(msg)
        continue
      }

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
    run.emitRaw(`[kiro-acp-permission] ${info.summary}`)

    const decision = await toolApproval.requestToolApproval(
      {
        requestId: run.requestId,
        agentId: 'kiro',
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

    replyOption(decision.approved ? allowOption : denyOption)
  }

  async runDirectAcpTurn(
    {
      requestId,
      install,
      prompt,
      cwd,
      cloudWorkspaceUri = null,
      fallbackContext = '',
      mode = 'safe',
      sessionId = null,
      attachments = [],
      model = null,
      skillsBundle = '',
    },
    onEvent,
  ) {
    const startedAt = Date.now()
    const workingDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd()
    const autopilotValue = mode === 'auto' ? 'on' : 'off'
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
      emitRaw: (text) => onEvent({ requestId, agentId: 'kiro', type: 'raw', text }),
      emitStep: (step) => onEvent({ requestId, agentId: 'kiro', type: 'step', step }),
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
            onEvent({ requestId, agentId: 'kiro', type: 'delta', text })
          }
          return
        }

        if (kind === 'agent_thought_chunk') {
          const t = u.content?.text
          if (typeof t === 'string' && t) {
            if (!run.thinkingStepId) {
              run.thinkingStepId = `kiro-think-${Date.now()}`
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
          const stepId = u.toolCallId || `kiro-tool-${Date.now()}`
          const rawInput = u.rawInput || u.args || {}
          const title = String(
            rawInput.toolSummary ||
              (u.name ? `${u.name}${u.title && u.title !== u.name ? ` · ${u.title}` : ''}` : u.title) ||
              'Kiro 工具',
          ).slice(0, 120)
          const status =
            u.status === 'completed'
              ? 'done'
              : u.status === 'failed' || u.status === 'error' || u.status === 'cancelled'
                ? 'error'
                : 'running'

          let detail = ''
          if (rawInput.command || rawInput.CommandLine) {
            detail = String(rawInput.command || rawInput.CommandLine)
          } else if (rawInput.path || rawInput.Path) {
            detail = String(rawInput.path || rawInput.Path)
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
            agentId: 'kiro',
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
            agentId: 'kiro',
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
          const tu = u.usage || u._meta?.kiro?.usage || u._meta?.kiro?.turnUsage
          if (tu) {
            onEvent({
              requestId,
              agentId: 'kiro',
              type: 'usage',
              usage: {
                inputTokens: tu.inputTokens || tu.input_tokens || 0,
                outputTokens: tu.outputTokens || tu.output_tokens || 0,
                thinkingTokens: tu.thoughtTokens || tu.thinking_tokens || 0,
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
      await this.ensureReady(install, {
        forceRestart: attempt > 0,
        refreshProxy: attempt > 0,
      })

      const proxyDesc = systemProxy.describeProxyStatus(false)
      run.emitRaw(
        `$ [Kiro KAS ACP] KAS ${install.kasVersion || ''} | autopilot=${autopilotValue}${model ? ` | model=${model}` : ''} | ${proxyDesc}`,
      )

      let activeSessionId = null
      let sessionResumedFailed = false

      if (sessionId && this.loadedSessions.has(sessionId)) {
        activeSessionId = sessionId
      } else if (sessionId) {
        try {
          const loaded = await this.sendRequest(
            'session/load',
            { sessionId, cwd: workingDir, mcpServers: [] },
            20000,
          )
          activeSessionId = loaded?.sessionId || sessionId
          this.loadedSessions.add(activeSessionId)
        } catch {
          try {
            const resumed = await this.sendRequest(
              'session/resume',
              { sessionId, cwd: workingDir, mcpServers: [] },
              20000,
            )
            activeSessionId = resumed?.sessionId || sessionId
            this.loadedSessions.add(activeSessionId)
          } catch {
            activeSessionId = null
            sessionResumedFailed = true
          }
        }
      }

      if (!activeSessionId) {
        const created = await this.sendRequest(
          'session/new',
          { cwd: workingDir, mcpServers: [] },
          20000,
        )
        activeSessionId = created?.sessionId
        if (!activeSessionId) {
          throw new Error('Kiro ACP 未返回有效的 sessionId')
        }
        this.loadedSessions.add(activeSessionId)
      }

      run.sessionId = activeSessionId
      this.activeRunsBySession.set(activeSessionId, run)
      onEvent({ requestId, agentId: 'kiro', type: 'session', sessionId: activeSessionId })

      run.emitStep({
        id: 'kiro-acp-ready',
        kind: 'tool',
        title: sessionResumedFailed
          ? `原 Kiro 会话句柄已失效，已重建会话并续接上下文（${autopilotValue === 'on' ? '自动执行' : '安全审批'}）`
          : `已直连 Kiro KAS ACP 引擎（${autopilotValue === 'on' ? '自动执行' : '安全审批'}）`,
        status: 'done',
      })

      // 保持默认 vibe 对话模式，不擅自进入 plan
      try {
        await this.sendRequest(
          'session/set_mode',
          { sessionId: activeSessionId, modeId: 'vibe' },
          8000,
        )
      } catch {
        // ignore if already vibe
      }

      // 通过官方 configOption 设置 Supervised (off) / Autopilot (on)
      try {
        await this.sendRequest(
          'session/set_config_option',
          { sessionId: activeSessionId, configId: 'autopilot', value: autopilotValue },
          8000,
        )
      } catch {
        // ignore if unsupported
      }

      const effectiveModel = model && model !== 'default' ? model : 'auto'
      onEvent({ requestId, agentId: 'kiro', type: 'model_used', model: effectiveModel })
      if (effectiveModel && effectiveModel !== 'auto') {
        try {
          await this.sendRequest(
            'session/set_model',
            { sessionId: activeSessionId, modelId: effectiveModel },
            8000,
          )
        } catch {
          try {
            await this.sendRequest(
              'session/set_config_option',
              { sessionId: activeSessionId, configId: 'model', value: effectiveModel },
              8000,
            )
          } catch {
            // ignore if model picker not active
          }
        }
      }

      const effectivePrompt =
        sessionResumedFailed && fallbackContext && String(fallbackContext).trim()
          ? `[AI Desk 会话恢复上下文 — 原会话句柄重启后已失效，请自然承接以下近期对话]\n${String(fallbackContext).trim()}\n\n---\n\n[用户最新输入]\n${prompt}`
          : prompt

      const promptBlocks = buildKiroPromptBlocks({
        prompt: effectivePrompt,
        skillsBundle,
        attachments,
      })

      const cloudBeforeSnap =
        cloudWorkspaceUri && cloudDriveEngine.isCloudPath(cloudWorkspaceUri)
          ? cloudDriveEngine.snapshotLocalCacheWorkspace(workingDir)
          : null

      const promptRes = await this.sendRequest('session/prompt', {
        sessionId: activeSessionId,
        prompt: promptBlocks,
      })

      if (!run.cancelled) {
        await emitCloudPostSync(cloudWorkspaceUri, workingDir, cloudBeforeSnap, run.emitStep)
      }

      if (promptRes?.usage) {
        onEvent({
          requestId,
          agentId: 'kiro',
          type: 'usage',
          usage: {
            inputTokens: promptRes.usage.inputTokens || promptRes.usage.input_tokens || 0,
            outputTokens: promptRes.usage.outputTokens || promptRes.usage.output_tokens || 0,
            thinkingTokens: promptRes.usage.thoughtTokens || promptRes.usage.thinking_tokens || 0,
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
              id: `kiro-retry-${attempt}`,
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
          agentId: 'kiro',
          type: 'done',
          cancelled: true,
          elapsedMs,
          sessionId: run.sessionId,
        })
        return { handedOff: false }
      }

      store.updateAgentHealth('kiro', {
        lastStatus: 'healthy',
        lastLatencyMs: elapsedMs,
        lastMessage: null,
        rateLimited: false,
        resetAt: null,
        resetLabel: null,
      })

      onEvent({
        requestId,
        agentId: 'kiro',
        type: 'done',
        elapsedMs,
        exitCode: 0,
        sessionId: run.sessionId,
      })
      return { handedOff: false }
    } catch (err) {
      run.finalizeOpenSteps()
      const rawErr = err instanceof Error ? err.message : String(err)

      // 若直连 KAS ACP 因默认 token 文件未登录返回 SignInRequiredError，且本机存在官方 kirocrew CLI，则交回上层走官方 kirocrew CLI 通道
      if (
        !run.cancelled &&
        !run.hasOutput &&
        (err?.kiroErrorType === 'SignInRequiredError' || isSignInRequiredError(rawErr)) &&
        (install.pythonPath || install.cliPath)
      ) {
        return { handedOff: true, reason: rawErr }
      }

      const elapsedMs = Date.now() - startedAt
      if (run.cancelled) {
        onEvent({
          requestId,
          agentId: 'kiro',
          type: 'done',
          cancelled: true,
          elapsedMs,
          sessionId: run.sessionId,
        })
        return { handedOff: false }
      }

      const rateInfo = parseRateLimitInfo(rawErr)
      const displayErr =
        !rateInfo && isTransientNetworkError(rawErr)
          ? `${rawErr}\n（当前网络通道：${systemProxy.describeProxyStatus(false)}；如使用代理软件请确认节点正常连通）`
          : rawErr

      if (rateInfo) {
        store.updateAgentHealth('kiro', {
          lastStatus: 'rate_limited',
          lastMessage: rateInfo.reason,
          rateLimited: true,
          resetAt: rateInfo.resetAt,
          resetLabel: rateInfo.resetLabel,
        })
        onEvent({ requestId, agentId: 'kiro', type: 'rate_limit', rateLimit: rateInfo })
      } else {
        store.updateAgentHealth('kiro', {
          lastStatus: 'error',
          lastMessage: displayErr.slice(0, 260),
          rateLimited: false,
        })
      }

      onEvent({
        requestId,
        agentId: 'kiro',
        type: 'error',
        text: displayErr,
        rateLimit: rateInfo,
        elapsedMs,
      })
      return { handedOff: false }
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

const singletonWorker = new KiroAcpWorker()
const activeCliRuns = new Map() // requestId -> { child, cancelled }

function parseLatestSessionIdFromList(listStdout, targetCwd) {
  if (!listStdout) return null
  const normTarget = path.resolve(targetCwd || process.cwd()).toLowerCase()
  for (const rawLine of listStdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line.startsWith('sess_')) continue
    const parts = line.split(/\s{2,}/)
    const sid = parts[0]?.trim()
    const dir = parts[2]?.trim()
    if (!sid) continue
    if (!dir) return sid
    try {
      if (path.resolve(dir).toLowerCase() === normTarget) {
        return sid
      }
    } catch {
      // continue
    }
  }
  return null
}

/**
 * 官方 KiroCrew CLI (`python.exe -s -P -m kiro_crew chat -m - --json`) 通道：
 * 供 `kas-bundle` 路由（KiroCrew 自管登录态）使用，完全经由官方 CLI 与 KAS 引擎通信，零触碰凭据文件。
 */
async function runViaKiroCrewCli(
  {
    requestId,
    install,
    prompt,
    cwd,
    cloudWorkspaceUri = null,
    fallbackContext = '',
    mode = 'safe',
    sessionId = null,
    attachments = [],
    model = null,
    skillsBundle = '',
  },
  onEvent,
) {
  const startedAt = Date.now()
  const workingDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd()
  const effectiveModel = model && model !== 'default' ? model : 'auto'

  const emitRaw = (text) => onEvent({ requestId, agentId: 'kiro', type: 'raw', text })
  const emitStep = (step) => onEvent({ requestId, agentId: 'kiro', type: 'step', step })

  onEvent({ requestId, agentId: 'kiro', type: 'model_used', model: effectiveModel })

  const promptText = buildCliPromptText({
    prompt,
    skillsBundle,
    attachments,
    fallbackContext: sessionId ? '' : fallbackContext,
  })

  const command = install.pythonPath || install.cliPath
  const basePrefix = install.pythonPath ? ['-s', '-P', '-m', 'kiro_crew'] : []
  const chatArgs = ['chat', '-m', '-', '--model', effectiveModel, '--json']
  if (sessionId) {
    chatArgs.push('--resume', sessionId, '--or-new')
  }

  const cliEnv = buildKiroCliEnv({}, { refresh: false })
  const proxyDesc = systemProxy.describeProxyStatus(false)
  emitRaw(
    `$ [KiroCrew CLI -> KAS] kirocrew ${chatArgs.join(' ')}  [cwd: ${workingDir} | mode=${mode} | ${proxyDesc}]`,
  )

  const readyStepId = `kiro-cli-run-${Date.now()}`
  emitStep({
    id: readyStepId,
    kind: 'tool',
    title: `正在调用本机 KiroCrew KAS 引擎（模型：${effectiveModel}${sessionId ? ' · 续接会话' : ''}）`,
    status: 'running',
  })

  const cloudBeforeSnap =
    cloudWorkspaceUri && cloudDriveEngine.isCloudPath(cloudWorkspaceUri)
      ? cloudDriveEngine.snapshotLocalCacheWorkspace(workingDir)
      : null

  const child = spawn(command, [...basePrefix, ...chatArgs], {
    cwd: workingDir,
    shell: false,
    windowsHide: true,
    env: cliEnv,
  })

  const state = { child, cancelled: false }
  activeCliRuns.set(requestId, state)

  let stdoutBuf = ''
  let stderrBuf = ''

  if (child.stdin) {
    child.stdin.write(promptText, 'utf8')
    child.stdin.end()
  }

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    stdoutBuf += stripAnsi(chunk)
  })

  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    const clean = stripAnsi(chunk)
    stderrBuf += clean
    for (const l of clean.split(/\r?\n/)) {
      if (l.trim()) emitRaw(`[kiro-stderr] ${l.trim()}`)
    }
  })

  const exitResult = await new Promise((resolve) => {
    child.on('error', (err) => resolve({ code: -1, spawnError: err }))
    child.on('close', (code) => resolve({ code: code ?? 0, spawnError: null }))
  })

  activeCliRuns.delete(requestId)
  const elapsedMs = Date.now() - startedAt

  if (state.cancelled) {
    emitStep({
      id: readyStepId,
      kind: 'tool',
      title: 'KiroCrew 执行已取消',
      status: 'done',
    })
    onEvent({
      requestId,
      agentId: 'kiro',
      type: 'done',
      cancelled: true,
      elapsedMs,
      sessionId,
    })
    return
  }

  if (exitResult.spawnError) {
    const errText = `启动 KiroCrew 失败：${exitResult.spawnError.message}`
    emitStep({ id: readyStepId, kind: 'tool', title: 'KiroCrew 启动失败', detail: errText, status: 'error' })
    store.updateAgentHealth('kiro', { lastStatus: 'error', lastMessage: errText.slice(0, 260), rateLimited: false })
    onEvent({ requestId, agentId: 'kiro', type: 'error', text: errText, elapsedMs })
    return
  }

  // 解析最后一行 JSON 结果（过滤前缀提示行）
  let parsed = null
  const outLines = stdoutBuf
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  for (let i = outLines.length - 1; i >= 0; i--) {
    const line = outLines[i]
    emitRaw(line.slice(0, 1200))
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        const obj = JSON.parse(line)
        if (typeof obj?.ok === 'boolean' || obj?.schema === 1) {
          parsed = obj
          break
        }
      } catch {
        // continue scanning
      }
    }
  }

  if (!parsed || !parsed.ok) {
    const rawErr =
      parsed?.error?.message ||
      (typeof parsed?.error === 'string' ? parsed.error : null) ||
      outLines.find((l) => !l.startsWith('{')) ||
      stderrBuf
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !/WARNING kiro_crew\.sandbox:/i.test(l))
        .slice(-3)
        .join('\n') ||
      `KiroCrew 执行失败（退出码 ${exitResult.code}）`

    const rateInfo = parseRateLimitInfo(rawErr)
    emitStep({
      id: readyStepId,
      kind: 'tool',
      title: 'KiroCrew 执行失败',
      detail: String(rawErr).slice(0, 500),
      status: 'error',
    })

    if (rateInfo) {
      store.updateAgentHealth('kiro', {
        lastStatus: 'rate_limited',
        lastMessage: rateInfo.reason,
        rateLimited: true,
        resetAt: rateInfo.resetAt,
        resetLabel: rateInfo.resetLabel,
      })
      onEvent({ requestId, agentId: 'kiro', type: 'rate_limit', rateLimit: rateInfo })
    } else {
      store.updateAgentHealth('kiro', {
        lastStatus: 'error',
        lastMessage: String(rawErr).slice(0, 260),
        rateLimited: false,
      })
    }

    onEvent({
      requestId,
      agentId: 'kiro',
      type: 'error',
      text: String(rawErr),
      rateLimit: rateInfo,
      elapsedMs,
      exitCode: exitResult.code,
    })
    return
  }

  const resolvedModel = parsed.model || effectiveModel
  if (resolvedModel && resolvedModel !== effectiveModel) {
    onEvent({ requestId, agentId: 'kiro', type: 'model_used', model: resolvedModel })
  }

  const credits = Number(parsed.usage?.credits || 0)
  emitStep({
    id: readyStepId,
    kind: 'tool',
    title: `KiroCrew KAS 响应完成（模型：${resolvedModel}${credits > 0 ? ` · 消耗 ${credits.toFixed(4)} credits` : ''}）`,
    status: 'done',
  })

  const replyText = typeof parsed.text === 'string' ? parsed.text : ''
  if (replyText) {
    onEvent({ requestId, agentId: 'kiro', type: 'delta', text: replyText })
  }

  if (parsed.usage) {
    const inTok = Number(parsed.usage.input_tokens || 0)
    const outTok = Number(parsed.usage.output_tokens || 0)
    const costUsd = typeof parsed.usage.cost_usd === 'number' && parsed.usage.cost_usd > 0
      ? parsed.usage.cost_usd
      : undefined
    if (inTok > 0 || outTok > 0 || costUsd !== undefined) {
      onEvent({
        requestId,
        agentId: 'kiro',
        type: 'usage',
        usage: {
          inputTokens: inTok,
          outputTokens: outTok,
          thinkingTokens: 0,
          ...(costUsd !== undefined ? { costUsd } : {}),
        },
      })
    }
  }

  // 首轮自动捕获新创建的 Kiro sessionId，供后续轮次原生 --resume 续聊
  let resolvedSessionId = sessionId || null
  if (!resolvedSessionId) {
    try {
      const listRes = await runKiroCliCommand(install, ['chat', '--list'], { timeoutMs: 4000 })
      const captured = parseLatestSessionIdFromList(listRes.stdout, workingDir)
      if (captured) {
        resolvedSessionId = captured
        onEvent({ requestId, agentId: 'kiro', type: 'session', sessionId: resolvedSessionId })
      }
    } catch {
      // non-fatal
    }
  }

  await emitCloudPostSync(cloudWorkspaceUri, workingDir, cloudBeforeSnap, emitStep)

  store.updateAgentHealth('kiro', {
    lastStatus: 'healthy',
    lastLatencyMs: elapsedMs,
    lastMessage: null,
    rateLimited: false,
    resetAt: null,
    resetLabel: null,
  })

  onEvent({
    requestId,
    agentId: 'kiro',
    type: 'done',
    elapsedMs,
    exitCode: 0,
    sessionId: resolvedSessionId,
  })
}

async function runTurnOrchestrated(params, onEvent) {
  const install = detectKiroInstallation()
  if (!install.available) {
    onEvent({
      requestId: params.requestId,
      agentId: 'kiro',
      type: 'error',
      text: '本机未检测到 KiroCrew 安装（请确认 KiroCrew 已安装在本地）。',
      elapsedMs: 0,
    })
    return
  }

  const route = await getKasRoute(install)
  // 当 KiroCrew 使用自带 kas-bundle 认证路由时，优先经由官方 KiroCrew CLI 驱动 KAS（复用 KiroCrew 已登录账户，零触碰凭据文件）
  if (route === 'kas-bundle' && (install.pythonPath || install.cliPath)) {
    await runViaKiroCrewCli({ ...params, install }, onEvent)
    return
  }

  // 否则优先直连常驻 KAS ACP JSON-RPC 2.0 引擎；若因未配置 kiro-cli 默认 token 返回 SignInRequiredError 且本机有官方 kirocrew CLI，则自动转交官方 CLI
  if (install.nodePath && install.acpServerPath) {
    const res = await singletonWorker.runDirectAcpTurn({ ...params, install }, onEvent)
    if (res?.handedOff && (install.pythonPath || install.cliPath)) {
      cachedKasRoute = 'kas-bundle'
      await runViaKiroCrewCli({ ...params, install }, onEvent)
    }
    return
  }

  await runViaKiroCrewCli({ ...params, install }, onEvent)
}

function startKiroAcpRun(params, onEvent) {
  void runTurnOrchestrated(params, onEvent)
  return { ok: true }
}

function cancelRun(requestId) {
  const acpCancelled = singletonWorker.cancelRun(requestId)
  const cliEntry = activeCliRuns.get(requestId)
  if (!cliEntry) return acpCancelled
  cliEntry.cancelled = true
  if (cliEntry.child) {
    killProcessTree(cliEntry.child)
  }
  activeCliRuns.delete(requestId)
  return true
}

function cancelAll() {
  singletonWorker.cancelAll()
  for (const [reqId] of activeCliRuns) {
    cancelRun(reqId)
  }
}

function shutdown() {
  cancelAll()
  singletonWorker.shutdown()
}

process.once('exit', () => {
  try {
    shutdown()
  } catch {
    // ignore
  }
})

module.exports = {
  detectKiroInstallation,
  clearDiscoveryCache,
  listKiroModels,
  diagnoseKiro,
  getKiroQuotaInfo,
  startKiroAcpRun,
  cancelRun,
  cancelAll,
  shutdown,
}
