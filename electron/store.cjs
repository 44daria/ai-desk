const fs = require('fs')
const path = require('path')
const os = require('os')
const crypto = require('crypto')
const { toAssetUrl } = require('./pathSafety.cjs')

let dataRootDir = path.join(os.homedir(), '.ai-desk-data')

const DEFAULT_PROMPTS = [
  {
    id: 'tpl-arch-walkthrough',
    title: '深度剖析项目架构',
    category: '代码理解',
    content:
      '请先阅读当前工作目录的核心文件，用清晰的架构图（Mermaid）+ 3 段大白话讲清：\n1. 模块划分与数据流\n2. 最关键的 3 个入口文件\n3. 如果要扩展 {{目标功能}}，最稳妥的改动切入点在哪里？',
  },
  {
    id: 'tpl-bug-root-cause',
    title: '根因定位与最小修复',
    category: '调试排错',
    content:
      '我遇到了如下报错或异常现象：\n```\n{{粘贴报错信息或现象}}\n```\n请先定位根因并给出证据链（具体到文件路径与行号），再给出最小侵入式修复方案，不要顺手重构无关代码。',
  },
  {
    id: 'tpl-peer-review',
    title: '严苛代码与方案审稿',
    category: '质量审查',
    content:
      '请你扮演严苛的资深架构师，对 {{审查对象或文件}} 进行只读审查，按严重级别（P0 阻断 / P1 隐患 / P2 优化建议）输出：\n- 潜在边界 Bug、并发/状态竞态、安全或跨平台坑\n- 每一条必须给出具体改法，不要泛泛而谈。',
  },
  {
    id: 'tpl-ui-from-screenshot',
    title: '看图还原高颜值 UI',
    category: '多模态前端',
    content:
      '请仔细观察我附上的截图/参考图，拆解它的色彩体系、排版层级、间距和交互细节，并帮我用 React + Tailwind CSS 写出等价且更清爽的组件代码，同时兼容浅色与深色模式。',
  },
  {
    id: 'tpl-doc-synthesis',
    title: '论文/长文档结构化精炼',
    category: '科研与文档',
    content:
      '请通读我引用的文档 {{文档路径或主题}}，提炼出：\n1. 核心结论与关键指标表格\n2. 方法论流程图（用 Mermaid 绘制）\n3. 潜在局限性与下一步可验证的实验/行动清单。',
  },
  {
    id: 'tpl-anime-multimodal-draft',
    title: '动漫图文解析与写作草稿',
    category: '动漫多模态',
    content:
      '请结合我附上的动漫插画/人设参考图，完成一份可直接保存为写作草稿的深度拆解：\n1. 角色外貌、服饰纹理、配色与光影氛围描写（适合轻小说/剧本正文）\n2. 画面构图、镜头语言与情绪张力分析\n3. 延伸 2 段可衔接剧情的场景描写或对话片段（{{补充剧情背景或风格要求}}）。',
  },
  {
    id: 'tpl-anime-storyboard',
    title: '二次元分镜与画面提示词',
    category: '动漫多模态',
    content:
      '请参考附图的画风与角色特征，围绕主题「{{场景或剧情片段}}」输出：\n- 4 格电影感分镜脚本（景别 / 机位 / 人物动作 / 台词）\n- 对应的高精度中英文画面氛围与光影描写，方便沉淀到草稿库。',
  },
  {
    id: 'tpl-compare-options',
    title: '多方案利弊矩阵对比',
    category: '决策分析',
    content:
      '围绕 {{需求目标}}，请给出 3 套不同取舍的技术/产品方案，用 Markdown 表格对比实现难度、长期可维护性、性能边界与最大风险，最后给出你唯一推荐的方案及理由。',
  },
]

const MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.js': 'text/javascript',
  '.py': 'text/x-python',
}

function setDataRoot(dir) {
  if (dir) dataRootDir = dir
  ensureDir(dataRootDir)
  ensureDir(getAttachmentsDir())
  ensureDir(getCheckpointsDir())
  ensureDir(getTmpDir())
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

function getDataRoot() {
  ensureDir(dataRootDir)
  return dataRootDir
}

function getAttachmentsDir() {
  const dir = path.join(dataRootDir, 'attachments')
  ensureDir(dir)
  return dir
}

function getCheckpointsDir() {
  const dir = path.join(dataRootDir, 'checkpoints')
  ensureDir(dir)
  return dir
}

function getTmpDir() {
  const dir = path.join(dataRootDir, 'tmp')
  ensureDir(dir)
  return dir
}

function getCloudCacheDir() {
  const dir = path.join(dataRootDir, 'cloud-cache')
  ensureDir(dir)
  return dir
}

const DEFAULT_CLOUD_CONFIG = {
  defaultMode: 'cloud', // 默认云端优先（可随时切换本地）
  remoteName: 'gdrive',
  defaultCloudRoot: '', // 空表示整个云端硬盘根目录，也可设为如 '科研写作工作区'
  defaultDraftsCloudDir: 'AI-Desk-Drafts',
  mirrorDraftsToLocal: true,
}

function loadCloudConfig() {
  const file = path.join(getDataRoot(), 'cloud-config.json')
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (parsed && typeof parsed === 'object') {
        return { ...DEFAULT_CLOUD_CONFIG, ...parsed }
      }
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_CLOUD_CONFIG }
}

function saveCloudConfig(patch) {
  const current = loadCloudConfig()
  const next = {
    ...current,
    ...(patch && typeof patch === 'object' ? patch : {}),
  }
  if (next.defaultMode !== 'cloud' && next.defaultMode !== 'local') {
    next.defaultMode = 'cloud'
  }
  next.remoteName = String(next.remoteName || 'gdrive')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .trim() || 'gdrive'
  next.defaultCloudRoot = String(next.defaultCloudRoot || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
  next.defaultDraftsCloudDir = String(next.defaultDraftsCloudDir || 'AI-Desk-Drafts')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
  next.mirrorDraftsToLocal = next.mirrorDraftsToLocal !== false

  const file = path.join(getDataRoot(), 'cloud-config.json')
  writeJsonAtomic(file, next)
  return next
}

/**
 * Windows 安全原子写入 JSON：带唯一后缀 + EPERM/EBUSY 退避重试，防止杀软/并发句柄占用报错
 */
function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath))
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`
  const tmpPath = `${filePath}.${suffix}.tmp`
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8')

  let lastErr = null
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmpPath, filePath)
      return
    } catch (err) {
      lastErr = err
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
        // 短暂自旋等待句柄释放
        const waitUntil = Date.now() + 25 * (attempt + 1)
        while (Date.now() < waitUntil) {
          // sync short backoff
        }
        continue
      }
      break
    }
  }

  try {
    fs.copyFileSync(tmpPath, filePath)
    fs.unlinkSync(tmpPath)
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      // ignore
    }
    if (lastErr) throw lastErr
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function inferAttachmentKind(mimeType, ext) {
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType === 'application/pdf' || ext === '.pdf') return 'pdf'
  if (mimeType.startsWith('audio/')) return 'audio'
  if (mimeType.startsWith('video/')) return 'video'
  return 'file'
}

/**
 * 落盘清洗：彻底剥离 threads.json 里的内联 Base64 previewDataUrl，改用轻量 aidesk-asset:// 路径引用，
 * 避免截图增多后序列化阻塞 Electron 主进程与界面卡顿！
 */
function sanitizeThreadsForDisk(threads) {
  if (!Array.isArray(threads)) return []
  return threads.map((th) => ({
    ...th,
    messages: Array.isArray(th.messages)
      ? th.messages.map((m) => ({
          ...m,
          attachments: Array.isArray(m.attachments)
            ? m.attachments.map((att) => {
                const { previewDataUrl: _drop, ...rest } = att
                return {
                  ...rest,
                  assetUrl: rest.assetUrl || (rest.path ? toAssetUrl(rest.path) : undefined),
                }
              })
            : undefined,
        }))
      : [],
  }))
}

function hydrateThreadsFromDisk(threads) {
  if (!Array.isArray(threads)) return []
  return threads.map((th) => ({
    ...th,
    messages: Array.isArray(th.messages)
      ? th.messages.map((m) => ({
          ...m,
          attachments: Array.isArray(m.attachments)
            ? m.attachments.map((att) => ({
                ...att,
                assetUrl: att.assetUrl || (att.path ? toAssetUrl(att.path) : undefined),
              }))
            : undefined,
        }))
      : [],
  }))
}

// --- 1. 会话持久化 ---
function getThreadsPath() {
  return path.join(getDataRoot(), 'threads.json')
}

function loadThreads() {
  return hydrateThreadsFromDisk(readJsonSafe(getThreadsPath(), []))
}

function saveThreads(threads, deletedIds = []) {
  const threadsFile = getThreadsPath()
  const sanitized = sanitizeThreadsForDisk(threads)
  const deletedSet = new Set(Array.isArray(deletedIds) ? deletedIds : [])
  let merged = sanitized

  // P1-7：多端并发保护 + 自动滚动备份
  // 若磁盘上存在另一端刚写入/更新的新会话且未在本次 deletedIds 中，则按 updatedAt 安全合并绝不误抹！
  try {
    if (fs.existsSync(threadsFile)) {
      const existing = readJsonSafe(threadsFile, [])
      if (Array.isArray(existing) && existing.length > 0) {
        if (sanitized.length === 0 || existing.length > sanitized.length) {
          writeJsonAtomic(path.join(getDataRoot(), 'threads.backup.json'), existing)
        }
        const incomingById = new Map(sanitized.map((t) => [t.id, t]))
        const extras = []
        for (const oldTh of existing) {
          if (!oldTh?.id || deletedSet.has(oldTh.id)) continue
          const inc = incomingById.get(oldTh.id)
          if (!inc) {
            // 仅在外部会话是最近 30 秒内新写入/更新时做并发保底，避免复活用户主动删除的老会话
            if ((oldTh.updatedAt || 0) > Date.now() - 30000) {
              extras.push(oldTh)
            }
          } else if (
            (oldTh.updatedAt || 0) > (inc.updatedAt || 0) + 2000 &&
            (oldTh.messages?.length || 0) > (inc.messages?.length || 0)
          ) {
            incomingById.set(oldTh.id, oldTh)
          }
        }
        merged = [...extras, ...Array.from(incomingById.values())].sort(
          (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
        )
      }
    }
  } catch {
    // ignore merge/backup error
  }
  writeJsonAtomic(threadsFile, merged)
  return true
}

// --- 2. 常用 Prompt 模板持久化 ---
function getPromptsPath() {
  return path.join(getDataRoot(), 'prompts.json')
}

function loadPrompts() {
  const filePath = getPromptsPath()
  if (!fs.existsSync(filePath)) {
    writeJsonAtomic(filePath, DEFAULT_PROMPTS)
    return DEFAULT_PROMPTS
  }
  const list = readJsonSafe(filePath, DEFAULT_PROMPTS)
  return Array.isArray(list) && list.length > 0 ? list : DEFAULT_PROMPTS
}

function savePrompts(prompts) {
  writeJsonAtomic(
    getPromptsPath(),
    Array.isArray(prompts) ? prompts : DEFAULT_PROMPTS,
  )
  return true
}

// --- 3. 各 CLI 健康 / 冷却额度记录 ---
function getHealthPath() {
  return path.join(getDataRoot(), 'health.json')
}

function loadHealthMap() {
  return readJsonSafe(getHealthPath(), {})
}

function updateAgentHealth(agentId, patch) {
  const current = loadHealthMap()
  current[agentId] = {
    ...(current[agentId] || {}),
    ...patch,
    updatedAt: Date.now(),
  }
  writeJsonAtomic(getHealthPath(), current)
  return current
}

// --- 4. 自定义 ACP 智能体注册表（打破 4 个内置 CLI 硬编码上限！） ---
function getCustomAcpPath() {
  return path.join(getDataRoot(), 'acp-agents.json')
}

function loadCustomAcpAgents() {
  const list = readJsonSafe(getCustomAcpPath(), [])
  return Array.isArray(list) ? list : []
}

function saveCustomAcpAgents(list) {
  writeJsonAtomic(getCustomAcpPath(), Array.isArray(list) ? list : [])
  return true
}

// --- 4b. Codex 风格项目文件夹持久化（同时支持 gdrive:// 云端目录与本地目录） ---
function getProjectsPath() {
  return path.join(getDataRoot(), 'projects.json')
}

function loadProjects() {
  const list = readJsonSafe(getProjectsPath(), [])
  return Array.isArray(list) ? list : []
}

function saveProjects(list) {
  writeJsonAtomic(getProjectsPath(), Array.isArray(list) ? list : [])
  return true
}

// --- 5. 多模态附件落盘（返回轻量 aidesk-asset:// URL，不再臃肿内联 Base64） ---
function saveAttachmentFromDataUrl({ dataUrl, name, mimeType }) {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl || '')
  if (!match) {
    throw new Error('无效的图片或文件数据格式')
  }
  const detectedMime = mimeType || match[1] || 'image/png'
  const buffer = Buffer.from(match[2], 'base64')
  const extFromMime = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/svg+xml': '.svg',
    'application/pdf': '.pdf',
    'audio/mpeg': '.mp3',
    'audio/wav': '.wav',
    'audio/webm': '.webm',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'text/plain': '.txt',
    'text/markdown': '.md',
  }
  const ext = (path.extname(name || '') || extFromMime[detectedMime] || '.bin').toLowerCase()
  const safeBase = (path.basename(name || 'capture', ext) || 'capture')
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_')
    .slice(0, 40)
  const id = `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  const fileName = `${safeBase}-${id.slice(-6)}${ext}`
  const absPath = path.join(getAttachmentsDir(), fileName)

  fs.writeFileSync(absPath, buffer)

  return {
    id,
    name: name || fileName,
    path: absPath,
    mimeType: detectedMime,
    size: buffer.length,
    kind: inferAttachmentKind(detectedMime, ext),
    assetUrl: toAssetUrl(absPath),
  }
}

function inspectLocalFileAsAttachment(absPath) {
  if (!absPath || !fs.existsSync(absPath)) {
    throw new Error('文件不存在')
  }
  const resolved = path.resolve(absPath)
  const stat = fs.statSync(resolved)
  const ext = path.extname(resolved).toLowerCase()
  const mimeType = MIME_MAP[ext] || 'application/octet-stream'
  return {
    id: `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    name: path.basename(resolved),
    path: resolved,
    mimeType,
    size: stat.size,
    kind: inferAttachmentKind(mimeType, ext),
    assetUrl: toAssetUrl(resolved),
  }
}

module.exports = {
  setDataRoot,
  getDataRoot,
  getAttachmentsDir,
  getCheckpointsDir,
  getTmpDir,
  getCloudCacheDir,
  writeJsonAtomic,
  loadCloudConfig,
  saveCloudConfig,
  loadThreads,
  saveThreads,
  loadProjects,
  saveProjects,
  loadPrompts,
  savePrompts,
  loadHealthMap,
  updateAgentHealth,
  loadCustomAcpAgents,
  saveCustomAcpAgents,
  saveAttachmentFromDataUrl,
  inspectLocalFileAsAttachment,
}
