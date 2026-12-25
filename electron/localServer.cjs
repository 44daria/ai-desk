const http = require('http')
const fs = require('fs')
const path = require('path')
const os = require('os')
const crypto = require('crypto')
const { spawn } = require('child_process')
const { hydrateMacLoginEnv } = require('./macEnv.cjs')
hydrateMacLoginEnv()
const store = require('./store.cjs')
const cliRunner = require('./cliRunner.cjs')
const geminiApi = require('./geminiApi.cjs')
const quotaEngine = require('./quotaEngine.cjs')
const draftsEngine = require('./draftsEngine.cjs')
const skillsEngine = require('./skillsEngine.cjs')
const toolApproval = require('./toolApproval.cjs')
const screenCapture = require('./screenCapture.cjs')
const workspaceEngine = require('./workspaceEngine.cjs')
const checkpointEngine = require('./checkpointEngine.cjs')
const cloudDriveEngine = require('./cloudDriveEngine.cjs')
const runtimeLog = require('./runtimeLog.cjs')
const { isPathSameOrInside, isSafeExistingLocalPath } = require('./pathSafety.cjs')

const pkgVersion = (() => {
  try {
    return require('../package.json').version || '0.3.2'
  } catch {
    return '0.3.2'
  }
})()
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = Number(process.env.AI_DESK_PORT || 3845)
const MAX_BODY_BYTES = 36 * 1024 * 1024 // 支持多张高分辨率动漫原图 base64 上传
// P0-6：每次启动随机生成会话鉴权令牌，防止本机恶意网页跨站调用执行/写接口
const SERVER_AUTH_TOKEN = crypto.randomBytes(24).toString('hex')
const allowedWorkspaceRoots = new Set()

function allowWorkspaceRoot(dirPath) {
  if (!dirPath || typeof dirPath !== 'string' || cloudDriveEngine.isCloudPath(dirPath)) return
  try {
    const resolved = path.resolve(dirPath)
    if (fs.existsSync(resolved)) {
      const stat = fs.statSync(resolved)
      allowedWorkspaceRoots.add(stat.isDirectory() ? resolved : path.dirname(resolved))
    }
  } catch {
    // ignore
  }
}

function seedAllowedWorkspaceRoots() {
  allowWorkspaceRoot(path.resolve(__dirname, '..'))
  allowWorkspaceRoot(draftsEngine.getDefaultDraftsDir())
  try {
    for (const th of store.loadThreads()) {
      if (th?.workspace) allowWorkspaceRoot(th.workspace)
    }
  } catch {
    // ignore
  }
}

function safeTokenEquals(candidate) {
  const token = String(candidate || '')
  if (!token || token.length !== SERVER_AUTH_TOKEN.length) return false
  try {
    return crypto.timingSafeEqual(
      Buffer.from(token, 'utf8'),
      Buffer.from(SERVER_AUTH_TOKEN, 'utf8'),
    )
  } catch {
    return false
  }
}

function parseCookieToken(req) {
  const raw = String(req.headers.cookie || '')
  if (!raw) return ''
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    if (k === 'ai_desk_sid') {
      return decodeURIComponent(part.slice(idx + 1).trim())
    }
  }
  return ''
}

function isAuthorizedHeader(req) {
  return safeTokenEquals(req.headers['x-aidesk-token'])
}

function isAuthorizedBrowserRead(req, parsedUrl) {
  if (isAuthorizedHeader(req)) return true
  if (safeTokenEquals(parseCookieToken(req))) return true
  const qToken = parsedUrl?.searchParams?.get('token') || ''
  if (safeTokenEquals(qToken)) return true
  return false
}

function normalizeRevealTarget(rawTarget) {
  if (typeof rawTarget !== 'string') return ''
  let target = rawTarget.trim()
  if (!target) return ''
  // 剥离行号锚点（如 #L12-L34）
  target = target.replace(/#L\d+(?:-L?\d+)?$/i, '')
  if (/^file:\/\//i.test(target)) {
    try {
      const parsed = new URL(target)
      target = decodeURIComponent(parsed.pathname || '')
      if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(target)) {
        target = target.slice(1)
      }
      if (process.platform === 'win32') {
        target = target.replace(/\//g, '\\')
      }
    } catch {
      return ''
    }
  }
  return target
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

// SSE 全局订阅连接池（用于 Web 端实时接收所有本地 AI / Gemini 流式输出）
const sseClients = new Set()
let activeServer = null
let activePort = DEFAULT_PORT

function broadcastSseEvent(payload) {
  const frame = `event: agent\ndata: ${JSON.stringify(payload)}\n\n`
  for (const res of sseClients) {
    try {
      res.write(frame)
    } catch {
      sseClients.delete(res)
    }
  }
}

function setCorsHeaders(req, res, allowCors = true) {
  if (!allowCors) return
  const origin = req.headers.origin || ''
  const allowedOrigins = new Set([
    `http://127.0.0.1:${activePort}`,
    `http://localhost:${activePort}`,
  ])
  if (process.argv.includes('--dev')) {
    allowedOrigins.add('http://127.0.0.1:5173')
    allowedOrigins.add('http://localhost:5173')
  }
  if (allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-AiDesk-Token')
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        reject(new Error('请求体超过 36MB 限制'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('JSON 格式解析失败'))
      }
    })
    req.on('error', reject)
  })
}

function getDefaultDataRoot() {
  if (process.platform === 'darwin') {
    return path.join(
      os.homedir(),
      'Library',
      'Application Support',
      'ai-desk',
      'ai-desk-data',
    )
  }
  if (process.platform === 'win32') {
    const appData =
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(appData, 'ai-desk', 'ai-desk-data')
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(xdg, 'ai-desk', 'ai-desk-data')
}

function getDistDir() {
  return path.resolve(__dirname, '..', 'dist')
}

function revealInOsExplorer(targetPath) {
  const normalized = normalizeRevealTarget(targetPath)
  if (!isSafeExistingLocalPath(normalized)) return false
  const resolved = path.resolve(normalized)
  const stat = fs.statSync(resolved)
  if (process.platform === 'win32') {
    if (stat.isDirectory()) {
      spawn('explorer.exe', [resolved], { detached: true, stdio: 'ignore' }).unref()
    } else {
      spawn('explorer.exe', ['/select,', resolved], {
        detached: true,
        stdio: 'ignore',
      }).unref()
    }
    return true
  }
  if (process.platform === 'darwin') {
    const args = stat.isDirectory() ? [resolved] : ['-R', resolved]
    spawn('open', args, { detached: true, stdio: 'ignore' }).unref()
    return true
  }
  const openDir = stat.isDirectory() ? resolved : path.dirname(resolved)
  spawn('xdg-open', [openDir], { detached: true, stdio: 'ignore' }).unref()
  return true
}

function rewriteAttachmentAssetUrl(att) {
  if (!att || !att.path) return att
  return {
    ...att,
    assetUrl: `/api/asset?path=${encodeURIComponent(att.path)}`,
  }
}

async function handleApiRequest(req, res, parsedUrl, distDir) {
  const pathname = parsedUrl.pathname
  const method = req.method || 'GET'
  const isApiRoute = pathname.startsWith('/api/')

  // P1-1：绝不对注入令牌的 HTML 页面输出 CORS 头，仅允许同端口 API 路由响应严格 CORS
  setCorsHeaders(req, res, isApiRoute)
  if (method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return true
  }

  // 1. 健康检查（唯一公开端点：绝不暴露 GEMINI_API_KEY、SERVER_AUTH_TOKEN 或本机敏感路径）
  if (pathname === '/api/health' && method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      version: pkgVersion,
      service: 'AI Desk Local Multimodal Backend',
      url: `http://${DEFAULT_HOST}:${activePort}`,
      port: activePort,
      geminiApiConfigured: geminiApi.hasGeminiApiKey(),
      authProtected: true,
      timestamp: Date.now(),
    })
    return true
  }

  // P0-6 安全鉴权网关（Default-Deny）：除 /api/health 外全部 /api/* 默认拦截
  // - 全部写/执行/数据接口强制校验 X-AiDesk-Token 请求头（彻底阻断 CSRF 与未授权截屏/读文件）
  // - 仅浏览器原生标签（EventSource /api/stream 与 <img>/<video>/<iframe> /api/asset）额外接受 SameSite=Strict HttpOnly Cookie
  if (isApiRoute) {
    const isBrowserTagStreamOrAsset =
      method === 'GET' && (pathname === '/api/stream' || pathname === '/api/asset')
    const authorized = isBrowserTagStreamOrAsset
      ? isAuthorizedBrowserRead(req, parsedUrl)
      : isAuthorizedHeader(req)
    if (!authorized) {
      runtimeLog.warn('localServer', `Rejected unauthorized request: ${method} ${pathname}`)
      sendJson(res, 401, {
        ok: false,
        error: '未授权请求：缺少或无效的 X-AiDesk-Token 会话令牌',
      })
      return true
    }
  }

  // 2. 专用 Gemini 多模态图文直连 SSE 接口（直读 process.env.GEMINI_API_KEY）
  if (pathname === '/api/gemini/models' && method === 'GET') {
    const catalog = await geminiApi.listGeminiApiModels()
    sendJson(res, 200, catalog)
    return true
  }

  if (pathname === '/api/gemini/chat' && method === 'POST') {
    const body = await readJsonBody(req)
    const requestId =
      body.requestId || `gem-http-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    })

    const abortController = new AbortController()
    req.on('close', () => abortController.abort())

    await geminiApi.streamGeminiChat(
      {
        requestId,
        prompt: body.prompt || '',
        model: body.model || null,
        effort: body.effort || null,
        sessionId: body.sessionId || null,
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
        images: Array.isArray(body.images) ? body.images : [],
        history: Array.isArray(body.history) ? body.history : null,
        systemPrompt: body.systemPrompt || null,
        signal: abortController.signal,
      },
      (ev) => {
        if (!res.writableEnded) {
          res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)
        }
      },
    )

    if (!res.writableEnded) res.end()
    return true
  }

  // 3. 保存草稿（默认云端优先 + 可选本地镜像 AI_DESK_DRAFTS_DIR）
  if (pathname === '/api/drafts/config' && method === 'GET') {
    const localCfg = draftsEngine.getDraftsConfig()
    const cloudSt = await cloudDriveEngine.getCloudStatus()
    sendJson(res, 200, {
      ...localCfg,
      cloudConnected: cloudSt.connected,
      defaultMode: cloudSt.defaultMode,
      defaultCloudDir: cloudDriveEngine.buildCloudUri(cloudSt.defaultDraftsCloudDir),
      mirrorDraftsToLocal: cloudSt.mirrorDraftsToLocal,
    })
    return true
  }

  if (pathname === '/api/drafts/list' && method === 'GET') {
    const dir = parsedUrl.searchParams.get('dir') || ''
    if (cloudDriveEngine.isCloudPath(dir)) {
      sendJson(res, 200, await cloudDriveEngine.listCloudDrafts(dir))
      return true
    }
    sendJson(res, 200, draftsEngine.listLocalDrafts(dir))
    return true
  }

  if (pathname === '/api/drafts/save' && method === 'POST') {
    const body = await readJsonBody(req)
    const dirPath = String(body.dirPath || '')
    if (body.saveToCloud || cloudDriveEngine.isCloudPath(dirPath)) {
      const result = await cloudDriveEngine.saveCloudDraft({
        title: body.title || '',
        filename: body.filename || '',
        content: body.content ?? '',
        cloudDir: cloudDriveEngine.isCloudPath(dirPath) ? dirPath : body.cloudDir || '',
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
        copyAttachments: body.copyAttachments !== false,
        mirrorToLocal: body.mirrorToLocal !== false,
        localMirrorDir: body.localMirrorDir || '',
      })
      sendJson(res, 200, result)
      return true
    }
    const result = draftsEngine.saveLocalDraft({
      title: body.title || '',
      filename: body.filename || '',
      content: body.content ?? '',
      dirPath,
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      copyAttachments: body.copyAttachments !== false,
      overwrite: Boolean(body.overwrite),
    })
    sendJson(res, 200, result)
    return true
  }

  // 3b. Google Drive 云端直连引擎（方案 A：rclone OAuth，跨平台默认云端优先）
  if (pathname === '/api/cloud/status' && method === 'GET') {
    sendJson(res, 200, await cloudDriveEngine.getCloudStatus())
    return true
  }

  if (pathname === '/api/cloud/config' && method === 'POST') {
    const body = await readJsonBody(req)
    cloudDriveEngine.updateCloudConfig(body || {})
    sendJson(res, 200, await cloudDriveEngine.getCloudStatus())
    return true
  }

  if (pathname === '/api/cloud/credentials' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(
      res,
      200,
      await cloudDriveEngine.updateRcloneClientCredentials(
        body.clientId || '',
        body.clientSecret || '',
      ),
    )
    return true
  }

  if (pathname === '/api/logs/info' && method === 'GET') {
    sendJson(res, 200, runtimeLog.getLogInfo())
    return true
  }

  if (pathname === '/api/logs/open' && method === 'POST') {
    const logPath = runtimeLog.getLogFilePath()
    if (!fs.existsSync(logPath)) {
      runtimeLog.info('localServer', 'Initialized runtime log file')
    }
    sendJson(res, 200, { ok: revealInOsExplorer(logPath), path: logPath })
    return true
  }

  if (pathname === '/api/cloud/auth/start' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await cloudDriveEngine.startCloudAuth(body.remoteName || ''))
    return true
  }

  if (pathname === '/api/cloud/auth/cancel' && method === 'POST') {
    sendJson(res, 200, cloudDriveEngine.cancelCloudAuth())
    return true
  }

  if (pathname === '/api/cloud/folders' && method === 'GET') {
    const uri = parsedUrl.searchParams.get('uri') || cloudDriveEngine.getDefaultCloudUri()
    const refresh = parsedUrl.searchParams.get('refresh') === '1'
    const items = await cloudDriveEngine.listCloudFiles(uri, {
      recursive: false,
      dirsOnly: true,
      forceRefresh: refresh,
    })
    sendJson(res, 200, { uri, folders: items })
    return true
  }

  if (pathname === '/api/cloud/mkdir' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(
      res,
      200,
      await cloudDriveEngine.createCloudFolder(
        body.uri || cloudDriveEngine.getDefaultCloudUri(),
        body.name || '',
      ),
    )
    return true
  }

  if (pathname === '/api/cloud/attach' && method === 'POST') {
    const body = await readJsonBody(req)
    const att = await cloudDriveEngine.attachCloudFile(body.cwd, body.relPath || '')
    sendJson(res, 200, rewriteAttachmentAssetUrl(att))
    return true
  }

  // 4. 全引擎 CLI / 模型 / 额度 / 流式事件总线（供浏览器访问 http://127.0.0.1:3845 完整复用 AI Desk 桌面界面）
  if (pathname === '/api/stream' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    })
    res.write(': connected\n\n')
    sseClients.add(res)
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n')
    }, 20000)
    req.on('close', () => {
      clearInterval(heartbeat)
      sseClients.delete(res)
    })
    return true
  }

  if (pathname === '/api/agents' && method === 'GET') {
    sendJson(res, 200, await cliRunner.checkAllAgents())
    return true
  }

  if (pathname === '/api/agents/diagnose' && method === 'GET') {
    sendJson(res, 200, await cliRunner.diagnoseAgents())
    return true
  }

  if (pathname === '/api/models' && method === 'GET') {
    const agentId = parsedUrl.searchParams.get('agentId') || 'gemini'
    const refresh = parsedUrl.searchParams.get('refresh') === '1'
    sendJson(res, 200, await cliRunner.listAgentModels(agentId, refresh))
    return true
  }

  if (pathname === '/api/quotas' && method === 'GET') {
    sendJson(res, 200, await quotaEngine.fetchAllQuotas())
    return true
  }

  if (pathname === '/api/agents/ping' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await cliRunner.pingAgent(body.agentId, body.cwd || draftsEngine.getDefaultDraftsDir()))
    return true
  }

  if (pathname === '/api/agent/run' && method === 'POST') {
    const body = await readJsonBody(req)
    if (body.cwd) allowWorkspaceRoot(body.cwd)
    const result = await cliRunner.startRun(body, (ev) => {
      broadcastSseEvent(ev)
    })
    sendJson(res, 200, result)
    return true
  }

  if (pathname === '/api/agent/cancel' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: cliRunner.cancelRun(body.requestId) })
    return true
  }

  if (pathname === '/api/agent/approval' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, toolApproval.respondToolApproval(body.approvalId, body.decision))
    return true
  }

  // 4b. 本机全技能库 (Skills) + AGY 官方插件/MCP 真机实时开关
  if (pathname === '/api/skills/list' && method === 'GET') {
    const cwd = parsedUrl.searchParams.get('cwd') || ''
    sendJson(res, 200, skillsEngine.listAllSkills(cwd))
    return true
  }

  if (pathname === '/api/skills/read' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, skillsEngine.readSkillContent(body.skillPath, body.cwd || ''))
    return true
  }

  if (pathname === '/api/skills/save' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, skillsEngine.saveSkillContent(body.skillPath, body.content, body.cwd || ''))
    return true
  }

  if (pathname === '/api/plugins/agy' && method === 'GET') {
    sendJson(res, 200, await skillsEngine.listAgyPlugins())
    return true
  }

  if (pathname === '/api/plugins/agy/toggle' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await skillsEngine.toggleAgyPlugin(body.name, Boolean(body.enabled)))
    return true
  }

  if (pathname === '/api/mcp/agy' && method === 'GET') {
    sendJson(res, 200, await skillsEngine.listAgyMcpServers())
    return true
  }

  if (pathname === '/api/mcp/agy/toggle' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await skillsEngine.toggleAgyMcpServer(body.name, Boolean(body.enabled)))
    return true
  }

  if (pathname === '/api/acp/test' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await cliRunner.testAcpAgent(body.agent, body.cwd || draftsEngine.getDefaultDraftsDir()))
    return true
  }

  // 4c. 跨平台真机屏幕截取（让 Web 浏览器模式点击「截屏/标注」也能直接拿到真实高清整屏画面！）
  if (pathname === '/api/capture/sources' && method === 'GET') {
    sendJson(res, 200, await screenCapture.listNativeCaptureSources())
    return true
  }

  if (pathname === '/api/capture/screen' && method === 'POST') {
    const att = await screenCapture.captureAndSaveNativeScreen()
    sendJson(res, 200, att ? rewriteAttachmentAssetUrl(att) : null)
    return true
  }

  // 5. 会话、模板、ACP 持久化
  if (pathname === '/api/threads' && method === 'GET') {
    const threads = store.loadThreads().map((th) => ({
      ...th,
      messages: (th.messages || []).map((m) => ({
        ...m,
        attachments: m.attachments
          ? m.attachments.map(rewriteAttachmentAssetUrl)
          : undefined,
      })),
    }))
    sendJson(res, 200, threads)
    return true
  }

  if (pathname === '/api/threads' && method === 'POST') {
    const body = await readJsonBody(req)
    const threads = Array.isArray(body) ? body : body.threads || []
    const deletedIds = Array.isArray(body?.deletedIds) ? body.deletedIds : []
    for (const th of threads) {
      if (th?.workspace) allowWorkspaceRoot(th.workspace)
    }
    sendJson(res, 200, { ok: store.saveThreads(threads, deletedIds) })
    return true
  }

  if (pathname === '/api/projects' && method === 'GET') {
    const list = store.loadProjects()
    for (const p of list) {
      if (p?.path) allowWorkspaceRoot(p.path)
    }
    sendJson(res, 200, list)
    return true
  }

  if (pathname === '/api/projects' && method === 'POST') {
    const body = await readJsonBody(req)
    const list = Array.isArray(body) ? body : body.projects || []
    for (const p of list) {
      if (p?.path) allowWorkspaceRoot(p.path)
    }
    sendJson(res, 200, { ok: store.saveProjects(list) })
    return true
  }

  if (pathname === '/api/prompts' && method === 'GET') {
    sendJson(res, 200, store.loadPrompts())
    return true
  }

  if (pathname === '/api/prompts' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: store.savePrompts(Array.isArray(body) ? body : body.prompts || []) })
    return true
  }

  if (pathname === '/api/acp' && method === 'GET') {
    sendJson(res, 200, store.loadCustomAcpAgents())
    return true
  }

  if (pathname === '/api/acp' && method === 'POST') {
    const body = await readJsonBody(req)
    const ok = store.saveCustomAcpAgents(Array.isArray(body) ? body : body.list || [])
    cliRunner.clearBinCache()
    sendJson(res, 200, { ok })
    return true
  }

  // 6. 多模态附件上传与本地安全读取（严格限制仅读取附件目录与草稿目录）
  if (pathname === '/api/attachments/upload' && method === 'POST') {
    const body = await readJsonBody(req)
    const att = store.saveAttachmentFromDataUrl({
      dataUrl: body.dataUrl,
      name: body.name || `upload-${Date.now()}.png`,
      mimeType: body.mimeType,
    })
    sendJson(res, 200, rewriteAttachmentAssetUrl(att))
    return true
  }

  if (pathname === '/api/attachments/fromPath' && method === 'POST') {
    const body = await readJsonBody(req)
    const att = store.inspectLocalFileAsAttachment(body.absPath)
    sendJson(res, 200, rewriteAttachmentAssetUrl(att))
    return true
  }

  if (pathname === '/api/asset' && method === 'GET') {
    const rawPath = parsedUrl.searchParams.get('path') || ''
    if (!rawPath || !isSafeExistingLocalPath(rawPath)) {
      res.writeHead(403)
      res.end('Forbidden')
      return true
    }
    const resolved = path.resolve(rawPath)
    const allowAttachments = isPathSameOrInside(store.getAttachmentsDir(), resolved)
    const allowCloudCache = isPathSameOrInside(store.getCloudCacheDir(), resolved)
    const allowDrafts = isPathSameOrInside(draftsEngine.getDefaultDraftsDir(), resolved)
    const allowProject = isPathSameOrInside(path.resolve(__dirname, '..'), resolved)
    let allowWorkspace = false
    for (const root of allowedWorkspaceRoots) {
      if (isPathSameOrInside(root, resolved)) {
        allowWorkspace = true
        break
      }
    }
    if (!allowAttachments && !allowCloudCache && !allowDrafts && !allowProject && !allowWorkspace) {
      res.writeHead(403)
      res.end('Forbidden')
      return true
    }
    const ext = path.extname(resolved).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
      'Cache-Control': 'private, max-age=300',
    })
    fs.createReadStream(resolved).pipe(res)
    return true
  }

  // 7. 工作区读写（透明支持 gdrive:// 云端优先工作区 与 本地目录）、Git、检查点、资源管理器定位
  if (pathname === '/api/workspace/default' && method === 'GET') {
    const def = cloudDriveEngine.getDefaultWorkspaceUriOrPath()
    sendJson(res, 200, { cwd: def })
    return true
  }

  if (pathname === '/api/workspace/register' && method === 'POST') {
    const body = await readJsonBody(req)
    allowWorkspaceRoot(body.cwd)
    sendJson(res, 200, { ok: true })
    return true
  }

  if (pathname === '/api/workspace/files' && method === 'GET') {
    const cwd =
      parsedUrl.searchParams.get('cwd') ||
      cloudDriveEngine.getDefaultWorkspaceUriOrPath()
    if (cloudDriveEngine.isCloudPath(cwd)) {
      const refresh = parsedUrl.searchParams.get('refresh') === '1'
      const depth = Number(parsedUrl.searchParams.get('depth') || 2)
      sendJson(
        res,
        200,
        await cloudDriveEngine.listCloudFiles(cwd, {
          recursive: depth > 1,
          maxDepth: depth > 1 ? Math.min(depth, 3) : 1,
          forceRefresh: refresh,
        }),
      )
      return true
    }
    // P0-1 安全修正：绝不在 GET 请求中擅自扩展 allowedWorkspaceRoots 白名单（仅由显式鉴权 POST 注册）
    sendJson(res, 200, await workspaceEngine.listWorkspaceFiles(cwd))
    return true
  }

  if (pathname === '/api/workspace/read' && method === 'POST') {
    const body = await readJsonBody(req)
    if (body.cwd && !cloudDriveEngine.isCloudPath(body.cwd)) {
      allowWorkspaceRoot(body.cwd)
    }
    const file = cloudDriveEngine.isCloudPath(body.cwd)
      ? await cloudDriveEngine.readCloudFile(body.cwd, body.relPath)
      : await workspaceEngine.readWorkspaceFile(body.cwd, body.relPath)
    if (file.absPath && file.assetUrl) {
      file.assetUrl = `/api/asset?path=${encodeURIComponent(file.absPath)}`
    }
    sendJson(res, 200, file)
    return true
  }

  if (pathname === '/api/workspace/save' && method === 'POST') {
    const body = await readJsonBody(req)
    if (cloudDriveEngine.isCloudPath(body.cwd)) {
      sendJson(
        res,
        200,
        await cloudDriveEngine.writeCloudFile(body.cwd, body.relPath, body.content),
      )
      return true
    }
    sendJson(res, 200, await workspaceEngine.saveWorkspaceFile(body.cwd, body.relPath, body.content))
    return true
  }

  if (pathname === '/api/git/status' && method === 'GET') {
    const cwd = parsedUrl.searchParams.get('cwd') || ''
    if (cloudDriveEngine.isCloudPath(cwd)) {
      sendJson(res, 200, { isGitRepo: false, branch: null, files: [], worktrees: [] })
      return true
    }
    sendJson(res, 200, await workspaceEngine.getGitStatus(cwd))
    return true
  }

  if (pathname === '/api/git/diff' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await workspaceEngine.getGitDiff(body.cwd, body.relPath))
    return true
  }

  if (pathname === '/api/git/stage' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await workspaceEngine.stageGitFiles(body.cwd, body.relPaths))
    return true
  }

  if (pathname === '/api/git/unstage' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await workspaceEngine.unstageGitFiles(body.cwd, body.relPaths))
    return true
  }

  if (pathname === '/api/git/discard' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await workspaceEngine.discardGitFile(body.cwd, body.relPath))
    return true
  }

  if (pathname === '/api/git/commit' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await workspaceEngine.commitGitChanges(body.cwd, body.message))
    return true
  }

  if (pathname === '/api/git/worktree/create' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await workspaceEngine.createGitWorktree(body.cwd, body.branchName))
    return true
  }

  if (pathname === '/api/git/worktree/remove' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await workspaceEngine.removeGitWorktree(body.cwd, body.worktreePath))
    return true
  }

  if (pathname === '/api/checkpoints/list' && method === 'GET') {
    const cwd = parsedUrl.searchParams.get('cwd') || ''
    sendJson(res, 200, await checkpointEngine.listCheckpoints(cwd))
    return true
  }

  if (pathname === '/api/checkpoints/create' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await checkpointEngine.createCheckpoint(body.cwd, body.label, body.agentId))
    return true
  }

  if (pathname === '/api/checkpoints/diff' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await checkpointEngine.diffCheckpoint(body.cwd, body.checkpointId))
    return true
  }

  if (pathname === '/api/checkpoints/restore' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await checkpointEngine.restoreCheckpoint(body.cwd, body.checkpointId))
    return true
  }

  if (pathname === '/api/governance/inspect' && method === 'GET') {
    const cwd = parsedUrl.searchParams.get('cwd') || ''
    sendJson(res, 200, await workspaceEngine.inspectGovernance(cwd))
    return true
  }

  if (pathname === '/api/governance/saveRule' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await workspaceEngine.saveRuleFile(body.cwd, body.fileName, body.content))
    return true
  }

  if (pathname === '/api/terminal/run' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await cliRunner.runWorkspaceShellCommand(body.cwd, body.commandLine))
    return true
  }

  if (pathname === '/api/shell/reveal' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: revealInOsExplorer(body.targetPath) })
    return true
  }

  // 非 /api/* 路由交给静态 GUI 托管
  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { ok: false, error: `未知接口：${pathname}` })
    return true
  }

  // 8. 静态托管已构建的 AI Desk 桌面 GUI（dist/）
  if (!fs.existsSync(distDir)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(
      '<h1>AI Desk Local Backend Running</h1><p>Frontend dist/ not built yet. Run <code>npm run build</code>.</p>',
    )
    return true
  }

  const relUrlPath = pathname === '/' ? '/index.html' : pathname
  const candidate = path.resolve(distDir, `.${relUrlPath}`)
  if (!isPathSameOrInside(distDir, candidate)) {
    res.writeHead(403)
    res.end('Forbidden')
    return true
  }

  const finalFile =
    fs.existsSync(candidate) && fs.statSync(candidate).isFile()
      ? candidate
      : path.join(distDir, 'index.html')

  const ext = path.extname(finalFile).toLowerCase()
  if (ext === '.html') {
    // P0-6 + P1-1：向同源 index.html 注入本次启动的随机会话令牌，并下发 HttpOnly SameSite=Strict Cookie 供 <img>/EventSource 鉴权
    let html = fs.readFileSync(finalFile, 'utf8')
    const tokenScript = `<script>window.__AI_DESK_TOKEN__=${JSON.stringify(SERVER_AUTH_TOKEN)};</script>`
    if (html.includes('</head>')) {
      html = html.replace('</head>', `${tokenScript}</head>`)
    } else {
      html = `${tokenScript}${html}`
    }
    res.writeHead(200, {
      'Content-Type': MIME_MAP['.html'],
      'Cache-Control': 'no-store',
      'Set-Cookie': `ai_desk_sid=${SERVER_AUTH_TOKEN}; HttpOnly; SameSite=Strict; Path=/`,
    })
    res.end(html)
    return true
  }

  res.writeHead(200, {
    'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000',
  })
  fs.createReadStream(finalFile).pipe(res)
  return true
}

/**
 * 启动本地轻量后端 HTTP + SSE 服务（仅监听 127.0.0.1，支持内嵌于 Electron 或独立命令行运行）
 */
function startLocalServer(options = {}) {
  if (activeServer) {
    return Promise.resolve({
      ok: true,
      url: `http://${DEFAULT_HOST}:${activePort}`,
      port: activePort,
      reused: true,
    })
  }

  const port = Number(options.port || DEFAULT_PORT)
  const distDir = options.distDir || getDistDir()
  if (options.dataRoot) {
    store.setDataRoot(options.dataRoot)
    runtimeLog.setLogRoot(options.dataRoot)
  } else if (!store.getDataRoot || !fs.existsSync(store.getAttachmentsDir())) {
    try {
      const defRoot = getDefaultDataRoot()
      store.setDataRoot(defRoot)
      runtimeLog.setLogRoot(defRoot)
    } catch {
      // ignore if already initialized
    }
  }
  seedAllowedWorkspaceRoots()

  // 启动时确保检查一次环境变量（不打印密钥）
  geminiApi.hasGeminiApiKey()

  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const parsedUrl = new URL(req.url || '/', `http://${DEFAULT_HOST}:${port}`)
        await handleApiRequest(req, res, parsedUrl, distDir)
      } catch (err) {
        runtimeLog.error('localServer', `Request error on ${req.method} ${req.url}`, err)
        if (!res.headersSent) {
          sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        } else if (!res.writableEnded) {
          res.end()
        }
      }
    })

    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        runtimeLog.warn('localServer', `Port ${port} already in use; reusing existing backend`)
        activePort = port
        resolve({
          ok: true,
          url: `http://${DEFAULT_HOST}:${port}`,
          port,
          alreadyRunning: true,
        })
      } else {
        runtimeLog.error('localServer', 'Server listen error', err)
        resolve({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          url: null,
          port,
        })
      }
    })

    server.listen(port, DEFAULT_HOST, () => {
      activeServer = server
      activePort = port
      runtimeLog.info(
        'localServer',
        `Started AI Desk v${pkgVersion} local backend on http://${DEFAULT_HOST}:${port}`,
      )
      resolve({
        ok: true,
        url: `http://${DEFAULT_HOST}:${port}`,
        port,
        alreadyRunning: false,
      })
    })
  })
}

function stopLocalServer() {
  cliRunner.shutdown()
  if (!activeServer) return
  for (const res of sseClients) {
    try {
      res.end()
    } catch {
      // ignore
    }
  }
  sseClients.clear()
  try {
    activeServer.close()
  } catch {
    // ignore
  }
  activeServer = null
}

function getServerInfo() {
  return {
    running: Boolean(activeServer),
    version: pkgVersion,
    url: `http://${DEFAULT_HOST}:${activePort}`,
    port: activePort,
    geminiApiConfigured: geminiApi.hasGeminiApiKey(),
    defaultDraftsDir: draftsEngine.getDefaultDraftsDir(),
  }
}

// 支持作为独立轻量后端直接运行：`node electron/localServer.cjs`
if (require.main === module) {
  const gracefulShutdown = () => {
    stopLocalServer()
    process.exit(0)
  }
  process.once('SIGINT', gracefulShutdown)
  process.once('SIGTERM', gracefulShutdown)
  process.once('exit', () => cliRunner.shutdown())

  store.setDataRoot(getDefaultDataRoot())
  startLocalServer().then((info) => {
    if (!info.ok) {
      console.error(`[AI Desk Local Server] 启动失败: ${info.error}`)
      process.exit(1)
    }
    const status = getServerInfo()
    console.log(
      `[AI Desk Local Server v${pkgVersion}] 已启动: ${info.url} | GEMINI_API_KEY=${status.geminiApiConfigured ? 'OK' : 'MISSING'} | Drafts=${status.defaultDraftsDir}`,
    )
  })
}

module.exports = {
  DEFAULT_PORT,
  startLocalServer,
  stopLocalServer,
  getServerInfo,
}
