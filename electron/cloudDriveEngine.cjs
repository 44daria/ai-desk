const { execFile, spawn } = require('child_process')
const fs = require('fs')
const fsp = fs.promises
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const store = require('./store.cjs')
const systemProxy = require('./systemProxy.cjs')
const draftsEngine = require('./draftsEngine.cjs')
const { toAssetUrl } = require('./pathSafety.cjs')

const CLOUD_SCHEME = 'gdrive://'
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024
const MAX_CLOUD_UPLOAD_BYTES = 10 * 1024 * 1024 // 控制面交互文件单文件硬上限 10 MiB
const MAX_TEXT_READ_BYTES = 512 * 1024
const LIST_CACHE_TTL_MS = 25 * 1000
const DISK_CACHE_STALE_MS = 12 * 60 * 1000 // 磁盘目录缓存 12 分钟内秒开 + 后台静默刷新

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'])
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac'])
const VIDEO_EXTS = new Set(['.mp4', '.webm'])
const CSV_EXTS = new Set(['.csv', '.tsv'])

// 严禁把大型仿真求解二进制、安装包与压缩包通过任何云端回传或直写误传到云盘交互区
const BLOCKED_CLOUD_UPLOAD_EXTS = new Set([
  '.mph',
  '.mphbin',
  '.p2sav',
  '.p3sav',
  '.sav',
  '.exe',
  '.msi',
  '.dmg',
  '.zip',
  '.7z',
  '.rar',
  '.tar',
  '.gz',
  '.bz2',
  '.xz',
  '.class',
  '.iso',
  '.bin',
  '.dll',
  '.so',
  '.dylib',
])

let cachedRclonePath = null
const listCache = new Map() // cacheKey -> { ts, items }
const inflightListRefreshes = new Map() // cacheKey -> Promise
let diskCacheLoaded = false

function getDiskCachePath() {
  return path.join(store.getDataRoot(), 'cloud-tree-cache.json')
}

function hydrateDiskCacheOnce() {
  if (diskCacheLoaded) return
  diskCacheLoaded = true
  try {
    const file = getDiskCachePath()
    if (!fs.existsSync(file)) return
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (v && Array.isArray(v.items) && typeof v.ts === 'number') {
          listCache.set(k, { ts: v.ts, items: v.items })
        }
      }
    }
  } catch {
    // ignore corrupt cache
  }
}

function persistDiskCache() {
  try {
    const obj = {}
    let count = 0
    for (const [k, v] of listCache.entries()) {
      if (count >= 40) break
      if (v && Array.isArray(v.items)) {
        obj[k] = { ts: v.ts, items: v.items.slice(0, 600) }
        count++
      }
    }
    store.writeJsonAtomic(getDiskCachePath(), obj)
  } catch {
    // ignore
  }
}

function validateCloudUploadFile(relPath, byteLength) {
  // P2-1：剥离 Windows NTFS 会静默截掉的末尾空格与点号，防止 `model.mph ` / `payload.exe.` 绕过扩展名黑名单
  const normalizedName = String(relPath || '').trim().replace(/[. ]+$/, '')
  const ext = path.extname(normalizedName).toLowerCase()
  if (BLOCKED_CLOUD_UPLOAD_EXTS.has(ext)) {
    return {
      ok: false,
      reason: `安全拦截：禁止上传大型二进制/模型/压缩包文件 (${ext}) 至云端交互区`,
    }
  }
  let size = byteLength
  if (typeof size !== 'number' && relPath && fs.existsSync(relPath)) {
    try {
      size = fs.statSync(relPath).size
    } catch {
      size = undefined
    }
  }
  if (typeof size === 'number' && size > MAX_CLOUD_UPLOAD_BYTES) {
    return {
      ok: false,
      reason: `安全拦截：文件体积 ${(size / 1024 / 1024).toFixed(2)} MiB 超过云端交互区单文件 10 MiB 上限`,
    }
  }
  return { ok: true }
}

// 进行中的 OAuth 浏览器授权状态
const authSession = {
  state: 'idle', // idle | authorizing | connected | error
  remoteName: 'gdrive',
  authUrl: null,
  message: '',
  startedAt: 0,
  child: null,
}

function isCloudPath(rawPath) {
  return /^gdrive:\/\//i.test(String(rawPath || '').trim())
}

function normalizeCloudRel(rawRel) {
  const cleaned = String(rawRel || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
  if (!cleaned) return ''
  const parts = cleaned.split('/').filter(Boolean)
  for (const seg of parts) {
    if (seg === '..' || seg === '.') {
      throw new Error('非法的云端相对路径')
    }
  }
  return parts.join('/')
}

function parseCloudUri(uri) {
  const raw = String(uri || '').trim()
  if (!isCloudPath(raw)) {
    throw new Error(`不是有效的 Google Drive 云端路径：${raw}`)
  }
  const rest = raw.slice(CLOUD_SCHEME.length)
  const relPath = normalizeCloudRel(rest)
  const cfg = store.loadCloudConfig()
  return {
    remoteName: cfg.remoteName || 'gdrive',
    relPath,
    rcloneSpec: relPath ? `${cfg.remoteName || 'gdrive'}:${relPath}` : `${cfg.remoteName || 'gdrive'}:`,
    uri: relPath ? `${CLOUD_SCHEME}${relPath}` : CLOUD_SCHEME,
  }
}

function buildCloudUri(relPath = '') {
  const norm = normalizeCloudRel(relPath)
  return norm ? `${CLOUD_SCHEME}${norm}` : CLOUD_SCHEME
}

function joinCloudUri(baseUri, relPath) {
  const parsed = parseCloudUri(baseUri)
  const rel = normalizeCloudRel(relPath)
  const combined = [parsed.relPath, rel].filter(Boolean).join('/')
  return buildCloudUri(combined)
}

function getDefaultCloudUri() {
  const cfg = store.loadCloudConfig()
  return buildCloudUri(cfg.defaultCloudRoot || '')
}

function getDefaultWorkspaceUriOrPath() {
  const cfg = store.loadCloudConfig()
  if (cfg.defaultMode === 'cloud') {
    return getDefaultCloudUri()
  }
  return draftsEngine.getDefaultDraftsDir()
}

function invalidateCloudCache(prefix = '') {
  if (!prefix) {
    listCache.clear()
    return
  }
  for (const key of listCache.keys()) {
    if (key.includes(prefix)) listCache.delete(key)
  }
}

/**
 * 跨平台查找本机 rclone 可执行文件（自动兼容 Windows WinGet 安装后无需重启 shell 即可发现！）
 */
async function findRcloneBinary(forceRefresh = false) {
  if (!forceRefresh && cachedRclonePath && fs.existsSync(cachedRclonePath)) {
    return cachedRclonePath
  }

  const candidates = []
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    candidates.push(
      path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'rclone.exe'),
      path.join(localApp, 'rclone', 'rclone.exe'),
      path.join(os.homedir(), 'bin', 'rclone.exe'),
      'C:\\Program Files\\rclone\\rclone.exe',
    )
    // 扫描 WinGet Packages 目录下的 rclone.exe
    const wingetPkgDir = path.join(localApp, 'Microsoft', 'WinGet', 'Packages')
    if (fs.existsSync(wingetPkgDir)) {
      try {
        for (const d of fs.readdirSync(wingetPkgDir)) {
          if (!/^Rclone\.Rclone/i.test(d)) continue
          const fullD = path.join(wingetPkgDir, d)
          candidates.push(path.join(fullD, 'rclone.exe'))
          for (const sub of fs.readdirSync(fullD)) {
            candidates.push(path.join(fullD, sub, 'rclone.exe'))
          }
        }
      } catch {
        // ignore
      }
    }
  } else {
    candidates.push(
      '/opt/homebrew/bin/rclone',
      '/usr/local/bin/rclone',
      '/usr/bin/rclone',
      path.join(os.homedir(), '.local', 'bin', 'rclone'),
    )
  }

  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      cachedRclonePath = p
      return p
    }
  }

  const locator = process.platform === 'win32' ? 'where.exe' : 'which'
  const found = await new Promise((resolve) => {
    execFile(
      locator,
      ['rclone'],
      { timeout: 4000, windowsHide: true, encoding: 'utf8' },
      (err, stdout) => {
        if (!err && stdout) {
          const first = stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l && fs.existsSync(l))
          if (first) return resolve(first)
        }
        resolve(null)
      },
    )
  })

  if (found) cachedRclonePath = found
  return found
}

async function execRclone(args, { timeoutMs = 25000 } = {}) {
  const bin = await findRcloneBinary()
  if (!bin) {
    throw new Error('本机未检测到 rclone，请先安装 rclone（Windows 可运行 winget install Rclone.Rclone，macOS 可运行 brew install rclone）')
  }
  const fullArgs = [
    ...args,
    '--contimeout',
    '10s',
    '--timeout',
    '20s',
    '--retries',
    '2',
    '--low-level-retries',
    '3',
  ]
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      fullArgs,
      {
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 20 * 1024 * 1024,
        env: systemProxy.buildCliEnv(),
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = String(stderr || err.message || 'rclone 执行失败').trim()
          reject(new Error(msg))
        } else {
          resolve({ stdout: stdout || '', stderr: stderr || '' })
        }
      },
    )
  })
}

async function listDriveRemotes() {
  try {
    const { stdout } = await execRclone(['listremotes', '--long'], { timeoutMs: 8000 })
    const remotes = []
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^([^:]+):\s+(\S+)$/)
      if (m) {
        remotes.push({ name: m[1].trim(), type: m[2].trim() })
      }
    }
    return remotes
  } catch {
    return []
  }
}

async function getCloudStatus() {
  const cfg = store.loadCloudConfig()
  const bin = await findRcloneBinary()
  let version = null
  let remotes = []

  if (bin) {
    try {
      const { stdout } = await execRclone(['version'], { timeoutMs: 6000 })
      const first = stdout.split(/\r?\n/).find((l) => l.trim())
      version = first ? first.trim() : null
    } catch {
      // ignore
    }
    remotes = await listDriveRemotes()
  }

  const driveRemotes = remotes.filter((r) => r.type === 'drive')
  const matchedRemote =
    driveRemotes.find((r) => r.name === cfg.remoteName) || driveRemotes[0] || null

  // 如果用户已有配置好的 drive remote 但名字不是 gdrive，自动对齐
  let effectiveConfig = cfg
  if (matchedRemote && matchedRemote.name !== cfg.remoteName) {
    effectiveConfig = store.saveCloudConfig({ remoteName: matchedRemote.name })
  }

  const connected = Boolean(bin && matchedRemote)
  if (connected && authSession.state === 'authorizing' && !authSession.child) {
    authSession.state = 'connected'
  }

  let hasCustomClientId = false
  if (connected) {
    try {
      const { stdout } = await execRclone(['config', 'dump'], { timeoutMs: 5000 })
      const dump = JSON.parse(stdout || '{}')
      hasCustomClientId = Boolean(dump?.[effectiveConfig.remoteName]?.client_id)
    } catch {
      hasCustomClientId = false
    }
  }

  return {
    provider: 'google-drive',
    rcloneInstalled: Boolean(bin),
    rclonePath: bin,
    rcloneVersion: version,
    connected,
    remoteName: effectiveConfig.remoteName,
    remotes: driveRemotes,
    defaultMode: effectiveConfig.defaultMode,
    defaultCloudRoot: effectiveConfig.defaultCloudRoot,
    defaultCloudUri: buildCloudUri(effectiveConfig.defaultCloudRoot),
    defaultDraftsCloudDir: effectiveConfig.defaultDraftsCloudDir,
    mirrorDraftsToLocal: effectiveConfig.mirrorDraftsToLocal,
    localMirrorDir: draftsEngine.getDefaultDraftsDir(),
    hasCustomClientId,
    proxyStatus: systemProxy.describeProxyStatus(),
    authState: authSession.state,
    authUrl: authSession.authUrl,
    authMessage: authSession.message,
  }
}

function updateCloudConfig(patch) {
  const next = store.saveCloudConfig(patch)
  invalidateCloudCache()
  return next
}

function cancelCloudAuth() {
  if (authSession.child) {
    try {
      authSession.child.kill()
    } catch {
      // ignore
    }
    authSession.child = null
  }
  if (authSession.state === 'authorizing') {
    authSession.state = 'idle'
    authSession.authUrl = null
    authSession.message = '已取消授权'
  }
  return { ok: true }
}

/**
 * 一键拉起浏览器 Google Drive OAuth 授权（无需手动去 Google Cloud 控制台创建应用！）
 * 运行 `rclone config create <remoteName> drive config_is_local=true`，自动桥接本机系统代理并提取回调 URL。
 */
async function startCloudAuth(remoteNameInput = '') {
  const bin = await findRcloneBinary(true)
  if (!bin) {
    return {
      ok: false,
      error: '本机未检测到 rclone，请先安装 rclone 后重试',
    }
  }

  cancelCloudAuth()

  const cfg = store.loadCloudConfig()
  const remoteName =
    String(remoteNameInput || cfg.remoteName || 'gdrive')
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .trim() || 'gdrive'

  authSession.state = 'authorizing'
  authSession.remoteName = remoteName
  authSession.authUrl = null
  authSession.message = '正在拉起浏览器进行 Google 账号安全授权...'
  authSession.startedAt = Date.now()

  const child = spawn(
    bin,
    [
      'config',
      'create',
      remoteName,
      'drive',
      'scope=drive',
      'config_is_local=true',
    ],
    {
      shell: false,
      windowsHide: true,
      env: systemProxy.buildCliEnv({}, { refresh: true }),
    },
  )
  authSession.child = child

  let combinedLog = ''
  const inspectLog = (chunk) => {
    const text = String(chunk || '')
    combinedLog += text
    const urlMatch = combinedLog.match(/https?:\/\/127\.0\.0\.1:\d+\/auth[^\s"'<>]*/i)
    if (urlMatch && !authSession.authUrl) {
      authSession.authUrl = urlMatch[0]
      authSession.message = '浏览器已弹出 Google 登录授权页，请在浏览器中点击「允许」完成连接。'
    }
  }

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', inspectLog)
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', inspectLog)

  // 自动超时兜底（3 分钟）
  const timeout = setTimeout(() => {
    if (authSession.child === child) {
      cancelCloudAuth()
      authSession.state = 'error'
      authSession.message = 'Google 授权等待超时（3 分钟），请重新点击授权。'
    }
  }, 3 * 60 * 1000)

  child.on('error', (err) => {
    clearTimeout(timeout)
    if (authSession.child === child) authSession.child = null
    authSession.state = 'error'
    authSession.message = `启动 rclone 授权失败：${err.message}`
  })

  child.on('close', (code) => {
    clearTimeout(timeout)
    if (authSession.child === child) authSession.child = null
    if (code === 0) {
      store.saveCloudConfig({ remoteName, defaultMode: 'cloud' })
      invalidateCloudCache()
      authSession.state = 'connected'
      authSession.authUrl = null
      authSession.message = `Google Drive (${remoteName}:) 云端直连授权成功！`
    } else if (authSession.state === 'authorizing') {
      authSession.state = 'error'
      authSession.message =
        combinedLog.trim().slice(-240) || `授权未完成（退出码 ${code}）`
    }
  })

  // 等待最多 2.5s 捕获 authUrl 返回给前端，方便前端同时显示“如浏览器未自动弹出可点此打开”按钮
  await new Promise((resolve) => {
    const started = Date.now()
    const tick = setInterval(() => {
      if (authSession.authUrl || authSession.state !== 'authorizing' || Date.now() - started > 2500) {
        clearInterval(tick)
        resolve()
      }
    }, 120)
  })

  return {
    ok: authSession.state !== 'error',
    state: authSession.state,
    remoteName,
    authUrl: authSession.authUrl,
    message: authSession.message,
  }
}

/**
 * 列出 Google Drive 云端目录内容（兼容 WorkspaceFileEntry 格式）：
 * - 磁盘缓存秒开（Stale-While-Revalidate）：有缓存时 10ms 内秒出列表并在后台静默刷新，彻底根治弹窗转圈 35 秒！
 * - 单次并发去重，避免弹窗 + 侧栏同时触发重复 rclone 进程撞限速
 */
async function fetchCloudFilesLive(parsed, cacheKey, { recursive, maxDepth, dirsOnly }) {
  if (inflightListRefreshes.has(cacheKey)) {
    return inflightListRefreshes.get(cacheKey)
  }

  const promise = (async () => {
    const args = ['lsjson', parsed.rcloneSpec]
    if (recursive) {
      args.push('--recursive', '--max-depth', String(maxDepth))
    }
    if (dirsOnly) {
      args.push('--dirs-only', '--no-modtime', '--no-mimetype')
    }

    const { stdout } = await execRclone(args, { timeoutMs: 25000 })
    let raw = []
    try {
      raw = JSON.parse(stdout || '[]')
    } catch {
      raw = []
    }

    const items = raw
      .filter((item) => item && item.Name)
      .map((item) => {
        const relPath = String(item.Path || item.Name).replace(/\\/g, '/')
        const isDir = Boolean(item.IsDir)
        const ext = isDir ? undefined : path.extname(item.Name).toLowerCase()
        return {
          name: item.Name,
          relPath,
          isDir,
          size: typeof item.Size === 'number' && item.Size > 0 ? item.Size : 0,
          ext,
          modTime: item.ModTime || null,
          mimeType: item.MimeType || null,
          cloudUri: joinCloudUri(parsed.uri, relPath),
        }
      })
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
        return a.relPath.localeCompare(b.relPath)
      })

    listCache.set(cacheKey, { ts: Date.now(), items })
    persistDiskCache()
    return items
  })().finally(() => {
    inflightListRefreshes.delete(cacheKey)
  })

  inflightListRefreshes.set(cacheKey, promise)
  return promise
}

async function listCloudFiles(
  cloudUri,
  { recursive = false, maxDepth = 2, dirsOnly = false, forceRefresh = false } = {},
) {
  hydrateDiskCacheOnce()
  const parsed = parseCloudUri(cloudUri)
  const cacheKey = `${parsed.rcloneSpec}|r=${recursive}|d=${maxDepth}|do=${dirsOnly}`
  const cached = listCache.get(cacheKey)

  if (!forceRefresh && cached) {
    const age = Date.now() - cached.ts
    if (age < LIST_CACHE_TTL_MS) {
      return cached.items
    }
    if (age < DISK_CACHE_STALE_MS) {
      // 立即返回磁盘缓存（秒开零转圈），同时后台静默刷新最新云端目录
      void fetchCloudFilesLive(parsed, cacheKey, { recursive, maxDepth, dirsOnly }).catch(
        () => {},
      )
      return cached.items
    }
  }

  try {
    return await fetchCloudFilesLive(parsed, cacheKey, { recursive, maxDepth, dirsOnly })
  } catch (err) {
    if (!forceRefresh && cached?.items) {
      return cached.items
    }
    throw err
  }
}

/**
 * 可选提速配置：允许用户把自己的免费 Google Cloud client_id / client_secret 写入 rclone，
 * 永久摆脱公共 client_id 高峰期限速退避（让每次云端操作稳定 <1 秒）。
 */
async function updateRcloneClientCredentials(clientId, clientSecret) {
  const cfg = store.loadCloudConfig()
  const remoteName = cfg.remoteName || 'gdrive'
  const cid = String(clientId || '').trim()
  const csec = String(clientSecret || '').trim()
  if ((cid && !csec) || (!cid && csec)) {
    return { ok: false, error: '请同时填写 client_id 和 client_secret（或同时留空还原默认）' }
  }
  await execRclone(
    ['config', 'update', remoteName, 'client_id', cid, 'client_secret', csec],
    { timeoutMs: 15000 },
  )
  invalidateCloudCache(remoteName)
  return {
    ok: true,
    remoteName,
    hasCustomClientId: Boolean(cid),
    message: cid
      ? '专属 Google Drive client_id 已配置，云端请求将不再受公共额度限速！'
      : '已还原 rclone 默认公共凭据',
  }
}

/**
 * 将云端文件下载到受控本地缓存目录，返回本地绝对路径与文件信息
 */
async function downloadCloudFileToCache(cloudUri, relPath = '') {
  const targetUri = relPath ? joinCloudUri(cloudUri, relPath) : cloudUri
  const parsed = parseCloudUri(targetUri)
  if (!parsed.relPath) {
    throw new Error('缺少云端文件路径')
  }

  // 先查体积与真实元数据（防止误拉取几百 MB 的大型模型）
  let meta = null
  try {
    const { stdout } = await execRclone(['lsjson', '--stat', parsed.rcloneSpec], {
      timeoutMs: 15000,
    })
    meta = JSON.parse(stdout || 'null')
  } catch {
    // fallback: copyto will report real error if missing
  }

  if (meta?.IsDir) {
    throw new Error('所选云端路径是文件夹，无法按文件读取')
  }
  if (meta && typeof meta.Size === 'number' && meta.Size > MAX_DOWNLOAD_BYTES) {
    throw new Error(
      `云端文件过大（${(meta.Size / 1024 / 1024).toFixed(1)} MB），为保护性能单次直读上限为 25 MB`,
    )
  }

  const cacheRoot = path.join(store.getCloudCacheDir(), parsed.remoteName)
  const localPath = path.join(cacheRoot, ...parsed.relPath.split('/'))
  fs.mkdirSync(path.dirname(localPath), { recursive: true })

  await execRclone(['copyto', parsed.rcloneSpec, localPath], { timeoutMs: 45000 })
  if (!fs.existsSync(localPath)) {
    throw new Error('云端文件拉取失败，文件未落盘')
  }

  const stat = fs.statSync(localPath)
  return {
    localPath,
    size: stat.size,
    relPath: relPath || parsed.relPath,
    cloudUri: parsed.uri,
    rcloneSpec: parsed.rcloneSpec,
  }
}

/**
 * 读取云端文件并返回与本地 workspaceEngine.readWorkspaceFile 完全一致的结构（支持图片/PDF/音频/视频/CSV/代码）
 */
async function readCloudFile(cloudUri, relPath) {
  const downloaded = await downloadCloudFileToCache(cloudUri, relPath)
  const absTarget = downloaded.localPath
  const ext = path.extname(absTarget).toLowerCase()
  const assetUrl = toAssetUrl(absTarget)

  if (IMAGE_EXTS.has(ext)) {
    return {
      relPath: downloaded.relPath,
      absPath: absTarget,
      cloudUri: downloaded.cloudUri,
      kind: 'image',
      ext,
      size: downloaded.size,
      assetUrl,
    }
  }
  if (ext === '.pdf') {
    return {
      relPath: downloaded.relPath,
      absPath: absTarget,
      cloudUri: downloaded.cloudUri,
      kind: 'pdf',
      ext,
      size: downloaded.size,
      assetUrl,
    }
  }
  if (AUDIO_EXTS.has(ext)) {
    return {
      relPath: downloaded.relPath,
      absPath: absTarget,
      cloudUri: downloaded.cloudUri,
      kind: 'audio',
      ext,
      size: downloaded.size,
      assetUrl,
    }
  }
  if (VIDEO_EXTS.has(ext)) {
    return {
      relPath: downloaded.relPath,
      absPath: absTarget,
      cloudUri: downloaded.cloudUri,
      kind: 'video',
      ext,
      size: downloaded.size,
      assetUrl,
    }
  }

  const rawBuf = await fsp.readFile(absTarget)
  const sample = rawBuf.subarray(0, 4096)
  if (sample.includes(0)) {
    return {
      relPath: downloaded.relPath,
      absPath: absTarget,
      cloudUri: downloaded.cloudUri,
      kind: 'binary',
      ext,
      size: downloaded.size,
      note: `云端二进制文件（${(downloaded.size / 1024).toFixed(1)} KB），已同步至本地缓存：${absTarget}`,
    }
  }

  const truncated = rawBuf.length > MAX_TEXT_READ_BYTES
  const content = rawBuf
    .subarray(0, MAX_TEXT_READ_BYTES)
    .toString('utf8')

  return {
    relPath: downloaded.relPath,
    absPath: absTarget,
    cloudUri: downloaded.cloudUri,
    kind: CSV_EXTS.has(ext) ? 'csv' : 'text',
    ext,
    size: downloaded.size,
    truncated,
    content,
  }
}

/**
 * 将云端文件下载并封装为标准 AttachmentItem，可直接附给多模态对话框（AGY / Gemini / Codex 看图分析）
 */
async function attachCloudFile(cloudUri, relPath) {
  const downloaded = await downloadCloudFileToCache(cloudUri, relPath)
  const att = store.inspectLocalFileAsAttachment(downloaded.localPath)
  return {
    ...att,
    cloudUri: downloaded.cloudUri,
  }
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

/**
 * 云端优先写入文件：直接上传到 Google Drive，并可选按相同文件名镜像一份到本地目录且校验 SHA-256
 */
async function writeCloudFile(cloudUri, relPath, content, { mirrorLocalDir = '' } = {}) {
  const targetUri = relPath ? joinCloudUri(cloudUri, relPath) : cloudUri
  const parsed = parseCloudUri(targetUri)
  if (!parsed.relPath) {
    throw new Error('缺少云端目标文件路径')
  }

  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), 'utf8')
  const gate = validateCloudUploadFile(parsed.relPath, buf.length)
  if (!gate.ok) {
    throw new Error(gate.reason)
  }
  const hash = sha256Buffer(buf)

  const cacheRoot = path.join(store.getCloudCacheDir(), parsed.remoteName)
  const localCachePath = path.join(cacheRoot, ...parsed.relPath.split('/'))
  fs.mkdirSync(path.dirname(localCachePath), { recursive: true })
  fs.writeFileSync(localCachePath, buf)

  await execRclone(['copyto', localCachePath, parsed.rcloneSpec], { timeoutMs: 45000 })
  invalidateCloudCache(parsed.remoteName)

  let localMirrorPath = null
  let mirrorSha256Match = null
  if (mirrorLocalDir && String(mirrorLocalDir).trim()) {
    const mirrorRoot = path.resolve(String(mirrorLocalDir).trim())
    const fileName = path.basename(parsed.relPath)
    fs.mkdirSync(mirrorRoot, { recursive: true })
    localMirrorPath = path.join(mirrorRoot, fileName)
    fs.writeFileSync(localMirrorPath, buf)
    const mirrorHash = sha256Buffer(fs.readFileSync(localMirrorPath))
    mirrorSha256Match = mirrorHash === hash
  }

  return {
    ok: true,
    cloudUri: parsed.uri,
    rcloneSpec: parsed.rcloneSpec,
    localCachePath,
    localMirrorPath,
    sha256: hash,
    mirrorSha256Match,
    size: buf.length,
  }
}

async function createCloudFolder(cloudUri, folderName) {
  const cleanName = normalizeCloudRel(folderName)
  if (!cleanName) throw new Error('请输入有效的云端文件夹名称')
  const targetUri = joinCloudUri(cloudUri, cleanName)
  const parsed = parseCloudUri(targetUri)
  await execRclone(['mkdir', parsed.rcloneSpec], { timeoutMs: 20000 })
  invalidateCloudCache(parsed.remoteName)
  return { ok: true, cloudUri: parsed.uri, rcloneSpec: parsed.rcloneSpec }
}

function sanitizeDraftFileName(rawName, fallbackPrefix = 'draft') {
  const cleaned = String(rawName || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90)
  let base = cleaned || fallbackPrefix
  if (base === '.' || base === '..') base = fallbackPrefix
  if (!/\.(md|markdown|txt)$/i.test(base)) {
    base = `${base}.md`
  }
  return base
}

function formatDatePrefix(ts = Date.now()) {
  const d = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`
}

/**
 * 云端优先保存草稿（先入 Google Drive 云端，可选同时镜像一份到本地草稿目录并校验 SHA-256）
 */
async function saveCloudDraft({
  title = '',
  filename = '',
  content = '',
  cloudDir = '',
  attachments = [],
  copyAttachments = true,
  mirrorToLocal = true,
  localMirrorDir = '',
}) {
  const cfg = store.loadCloudConfig()
  const baseUri = isCloudPath(cloudDir)
    ? parseCloudUri(cloudDir).uri
    : buildCloudUri(cloudDir || cfg.defaultDraftsCloudDir || 'AI-Desk-Drafts')

  const defaultBase = title
    ? `${formatDatePrefix()}_${title}`
    : `${formatDatePrefix()}_AI草稿`
  const safeName = sanitizeDraftFileName(filename || defaultBase, defaultBase)

  let finalMarkdown = String(content ?? '')
  const uploadedImages = []

  // 若包含图片附件，同步上传到云端 <cloudDir>/assets/
  if (copyAttachments && Array.isArray(attachments) && attachments.length > 0) {
    const assetsUri = joinCloudUri(baseUri, 'assets')
    for (const att of attachments) {
      if (!att) continue
      const isImg =
        att.kind === 'image' ||
        (att.mimeType && String(att.mimeType).startsWith('image/'))
      if (!isImg) continue
      try {
        let buf = null
        if (att.path && fs.existsSync(att.path)) {
          buf = fs.readFileSync(att.path)
        } else if (att.previewDataUrl) {
          const m = String(att.previewDataUrl).match(/^data:[^;]+;base64,(.+)$/)
          if (m) buf = Buffer.from(m[1], 'base64')
        }
        if (!buf) continue
        const rawImgName = String(att.name || `image-${Date.now()}.png`).replace(
          /[\\/:*?"<>|\x00-\x1f]/g,
          '_',
        )
        const destName = `${formatDatePrefix()}_${rawImgName}`
        await writeCloudFile(assetsUri, destName, buf)
        uploadedImages.push({ name: rawImgName, rel: `assets/${destName}` })
      } catch {
        // ignore single attachment upload failure
      }
    }
  }

  if (uploadedImages.length > 0) {
    const imgSection = uploadedImages
      .map((img) => `![${img.name}](${img.rel})`)
      .join('\n')
    finalMarkdown = `${imgSection}\n\n${finalMarkdown}`
  }

  // 1. 先写入云端 Google Drive
  const cloudResult = await writeCloudFile(baseUri, safeName, finalMarkdown)

  // 2. 如勾选镜像本地，则同时保存到本地草稿目录（AI_DESK_DRAFTS_DIR / 默认草稿目录）并严格比对 SHA-256
  let localSaved = null
  let mirrorSha256Match = null
  if (mirrorToLocal) {
    try {
      localSaved = draftsEngine.saveLocalDraft({
        title,
        filename: safeName,
        content,
        dirPath: localMirrorDir || draftsEngine.getDefaultDraftsDir(),
        attachments,
        copyAttachments,
        overwrite: true,
      })
      if (localSaved?.path && fs.existsSync(localSaved.path)) {
        const localHash = sha256Buffer(fs.readFileSync(localSaved.path))
        mirrorSha256Match = localHash === cloudResult.sha256
      }
    } catch {
      // 云端已保存成功，本地镜像失败不阻断云端主流程
    }
  }

  return {
    ok: true,
    isCloud: true,
    path: cloudResult.cloudUri,
    cloudUri: cloudResult.cloudUri,
    fileName: safeName,
    dirPath: baseUri,
    localMirrorPath: localSaved?.path || null,
    sha256: cloudResult.sha256,
    mirrorSha256Match,
    bytes: cloudResult.size,
    copiedImages: uploadedImages.length,
    savedAt: Date.now(),
  }
}

async function listCloudDrafts(cloudDir = '') {
  const cfg = store.loadCloudConfig()
  const baseUri = isCloudPath(cloudDir)
    ? parseCloudUri(cloudDir).uri
    : buildCloudUri(cloudDir || cfg.defaultDraftsCloudDir || 'AI-Desk-Drafts')

  try {
    const entries = await listCloudFiles(baseUri, {
      recursive: false,
      dirsOnly: false,
      forceRefresh: true,
    })
    const files = entries
      .filter((e) => !e.isDir && /\.(md|markdown|txt)$/i.test(e.name))
      .map((e) => ({
        name: e.name,
        path: e.cloudUri,
        size: e.size,
        updatedAt: e.modTime ? Date.parse(e.modTime) || Date.now() : Date.now(),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 40)
    return { dirPath: baseUri, exists: true, files, isCloud: true }
  } catch (err) {
    return {
      dirPath: baseUri,
      exists: false,
      files: [],
      isCloud: true,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

/**
 * 为本地 CLI / AGY / Codex 提供有效的本地进程工作目录（当用户选择 gdrive:// 云端工作区时）
 */
function getEffectiveLocalCwd(workspace) {
  if (!isCloudPath(workspace)) {
    return workspace && fs.existsSync(workspace)
      ? workspace
      : draftsEngine.getDefaultDraftsDir()
  }
  const dir = path.join(store.getCloudCacheDir(), '_workspace')
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return dir
}

/**
 * 当处于 gdrive:// 云端工作区时，向任意引擎（AGY / Codex / Claude / Gemini）注入云端上下文
 */
function buildCloudPromptContext(workspace) {
  if (!isCloudPath(workspace)) return ''
  try {
    const parsed = parseCloudUri(workspace)
    const rclonePath = cachedRclonePath || 'rclone'
    return [
      '[AI Desk Cloud-First Workspace Active]',
      `- 当前工作区位于 Google Drive 云端：${parsed.uri}（rclone 目标：\`${parsed.rcloneSpec}\`）`,
      `- 本机云端直连工具已就绪（\`${rclonePath}\`，系统代理已自动桥接）；如需读写云端文件，请优先操作云端 \`${parsed.rcloneSpec}\`（例如 \`rclone lsjson "${parsed.rcloneSpec}"\`、\`rclone cat\`、\`rclone copyto\`）或调用内置云端工具。`,
      `- 严禁将大型仿真二进制（.mph/.p3sav/.exe/.zip）上传至云端交互区；常规文稿、代码、图表优先云端落盘。`,
    ].join('\n')
  } catch {
    return ''
  }
}

/**
 * P0-3：云端缓存目录快照与本轮结束自动受控回传（含黑名单/10 MiB 拦截、远程冲突改名保护、2 次重试与 SHA-256 校验）
 */
function snapshotLocalCacheWorkspace(localDir = getEffectiveLocalCwd('gdrive://')) {
  const snap = new Map()
  if (!localDir || !fs.existsSync(localDir)) return snap
  const skip = new Set(['node_modules', '.git', '.tmp', '__pycache__'])

  function walk(dir, depth) {
    if (depth > 5 || snap.size >= 400) return
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name.endsWith('.tmp') || e.name.endsWith('.lock')) continue
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (!skip.has(e.name)) walk(full, depth + 1)
      } else if (e.isFile()) {
        try {
          const st = fs.statSync(full)
          const rel = path.relative(localDir, full).replace(/\\/g, '/')
          let sha256 = null
          if (st.size <= MAX_CLOUD_UPLOAD_BYTES) {
            sha256 = sha256Buffer(fs.readFileSync(full))
          }
          snap.set(rel, { mtimeMs: st.mtimeMs, size: st.size, sha256 })
        } catch {
          // ignore unreadable
        }
      }
    }
  }

  walk(localDir, 0)
  return snap
}

async function syncLocalWorkspaceChangesToCloud(cloudUri, localDirOrSnap, maybeSnap) {
  const result = { uploaded: [], blocked: [], failed: [] }
  const isTwoArg = localDirOrSnap instanceof Map
  const localDir = isTwoArg
    ? getEffectiveLocalCwd('gdrive://')
    : localDirOrSnap || getEffectiveLocalCwd('gdrive://')
  const beforeSnap = isTwoArg ? localDirOrSnap : maybeSnap || new Map()
  if (!isCloudPath(cloudUri) || !localDir || !fs.existsSync(localDir)) return result

  const afterSnap = snapshotLocalCacheWorkspace(localDir)
  const changed = []
  for (const [rel, meta] of afterSnap.entries()) {
    const prev = beforeSnap.get(rel)
    if (!prev || prev.size !== meta.size || prev.sha256 !== meta.sha256 || Math.abs(prev.mtimeMs - meta.mtimeMs) > 500) {
      changed.push({ rel, meta })
    }
  }
  if (changed.length === 0) return result

  const parsedBase = parseCloudUri(cloudUri)
  for (const { rel, meta } of changed) {
    const gate = validateCloudUploadFile(rel, meta.size)
    if (!gate.ok) {
      result.blocked.push({ relPath: rel, reason: gate.reason })
      continue
    }

    const absLocal = path.join(localDir, ...rel.split('/'))
    let targetRel = rel
    let conflictRenamed = false

    // 冲突检测：若远端已存在同名文件且远端哈希既不等于本地旧快照也不等于本次新内容，则写冲突副本绝不静默覆盖
    try {
      const checkSpec = parseCloudUri(joinCloudUri(cloudUri, rel)).rcloneSpec
      const { stdout } = await execRclone(['lsjson', '--stat', '--hash', checkSpec], {
        timeoutMs: 12000,
      })
      const remoteMeta = JSON.parse(stdout || 'null')
      const remoteSha = remoteMeta?.Hashes?.sha256 || remoteMeta?.Hashes?.SHA256 || null
      const prevLocalSha = beforeSnap.get(rel)?.sha256 || null
      if (remoteSha && remoteSha !== meta.sha256 && (!prevLocalSha || remoteSha !== prevLocalSha)) {
        const ext = path.extname(rel)
        const stem = rel.slice(0, rel.length - ext.length)
        targetRel = `${stem}-conflict-${formatDatePrefix()}${ext}`
        conflictRenamed = true
      }
    } catch {
      // 远端不存在同名文件（正常新建路径）
    }

    const targetParsed = parseCloudUri(joinCloudUri(cloudUri, targetRel))
    let uploadedOk = false
    let lastErr = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await execRclone(['copyto', absLocal, targetParsed.rcloneSpec], { timeoutMs: 35000 })
        uploadedOk = true
        break
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err)
        if (attempt === 0) await new Promise((r) => setTimeout(r, 800))
      }
    }

    if (uploadedOk) {
      result.uploaded.push({
        relPath: targetRel,
        cloudUri: targetParsed.uri,
        sha256: meta.sha256,
        size: meta.size,
        conflictRenamed,
      })
    } else {
      const friendlyErr = /RATE_LIMIT_EXCEEDED|rateLimitExceeded|Quota exceeded/i.test(lastErr)
        ? 'Google Drive 公共 OAuth 限速（请在「工作区切换 → 云端提速设置」填写免费专属 Client ID 永久提速）'
        : (lastErr || '回传失败').slice(0, 220)
      result.failed.push({ relPath: rel, error: friendlyErr })
    }
  }

  if (result.uploaded.length > 0) {
    invalidateCloudCache(parsedBase.remoteName)
  }
  return result
}

module.exports = {
  CLOUD_SCHEME,
  MAX_CLOUD_UPLOAD_BYTES,
  isCloudPath,
  normalizeCloudRel,
  parseCloudUri,
  buildCloudUri,
  joinCloudUri,
  getDefaultCloudUri,
  getDefaultWorkspaceUriOrPath,
  findRcloneBinary,
  getCloudStatus,
  updateCloudConfig,
  updateRcloneClientCredentials,
  startCloudAuth,
  cancelCloudAuth,
  listCloudFiles,
  readCloudFile,
  writeCloudFile,
  validateCloudUploadFile,
  createCloudFolder,
  attachCloudFile,
  saveCloudDraft,
  listCloudDrafts,
  getEffectiveLocalCwd,
  buildCloudPromptContext,
  snapshotLocalCacheWorkspace,
  syncLocalWorkspaceChangesToCloud,
  invalidateCloudCache,
}
