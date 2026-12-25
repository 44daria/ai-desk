const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { isPathSameOrInside } = require('./pathSafety.cjs')

let envDraftsChecked = false

/**
 * 解析「保存到本地草稿」默认目录：
 * 1. 优先读取环境变量 process.env.AI_DESK_DRAFTS_DIR（Windows 下如尚未继承则同步一次用户环境变量）
 * 2. 未配置时优雅回退到当前用户的 Documents/AI-Desk-Drafts，保证任意开源用户的电脑开箱即用
 */
function getDefaultDraftsDir() {
  let configured = (process.env.AI_DESK_DRAFTS_DIR || '').trim()
  if (!configured && process.platform === 'win32' && !envDraftsChecked) {
    envDraftsChecked = true
    try {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$d = [Environment]::GetEnvironmentVariable("AI_DESK_DRAFTS_DIR","User"); if (-not $d) { $d = [Environment]::GetEnvironmentVariable("AI_DESK_DRAFTS_DIR","Machine") }; if ($d) { [Console]::Out.Write($d.Trim()) }',
        ],
        { timeout: 2500, windowsHide: true, encoding: 'utf8' },
      )
      if (out && out.trim()) {
        process.env.AI_DESK_DRAFTS_DIR = out.trim()
        configured = process.env.AI_DESK_DRAFTS_DIR
      }
    } catch {
      // ignore
    }
  }
  if (configured) return path.resolve(configured)
  return path.join(os.homedir(), 'Documents', 'AI-Desk-Drafts')
}

function sanitizeFileName(rawName, fallbackPrefix = 'draft') {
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

function resolveDraftsDir(customDir) {
  const candidate =
    typeof customDir === 'string' && customDir.trim()
      ? customDir.trim()
      : getDefaultDraftsDir()
  return path.resolve(candidate)
}

function getDraftsConfig() {
  const dir = resolveDraftsDir()
  return {
    defaultDir: dir,
    resolvedDir: dir,
    exists: fs.existsSync(dir),
  }
}

function ensureUniquePath(dir, fileName, overwrite = false) {
  const target = path.join(dir, fileName)
  if (overwrite || !fs.existsSync(target)) return target
  const ext = path.extname(fileName)
  const stem = fileName.slice(0, -ext.length)
  for (let i = 2; i <= 999; i++) {
    const candidate = path.join(dir, `${stem}-${i}${ext}`)
    if (!fs.existsSync(candidate)) return candidate
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`)
}

/**
 * 保存多模态草稿到本地目录（优先使用 AI_DESK_DRAFTS_DIR，默认 Documents/AI-Desk-Drafts）
 * 支持可选同步复制附图到 <targetDir>/assets/ 并在 Markdown 顶部自动插入图片链接
 */
function saveLocalDraft({
  title = '',
  filename = '',
  content = '',
  dirPath = '',
  attachments = [],
  copyAttachments = true,
  overwrite = false,
}) {
  const targetDir = resolveDraftsDir(dirPath)
  fs.mkdirSync(targetDir, { recursive: true })

  const defaultBase = title
    ? `${formatDatePrefix()}_${title}`
    : `${formatDatePrefix()}_AI草稿`
  const safeName = sanitizeFileName(filename || defaultBase, defaultBase)
  const absTarget = ensureUniquePath(targetDir, safeName, Boolean(overwrite))

  // 安全边界校验：确保目标文件严格位于草稿输出目录之内
  if (!isPathSameOrInside(targetDir, absTarget)) {
    throw new Error('非法的草稿文件名或路径越界')
  }

  let finalMarkdown = String(content ?? '')

  // 若包含图片附件且勾选同步导出附图，则把图片复制到 <targetDir>/assets/ 并在草稿中引用
  const copiedImages = []
  if (copyAttachments && Array.isArray(attachments) && attachments.length > 0) {
    const assetsDir = path.join(targetDir, 'assets')
    for (const att of attachments) {
      if (!att) continue
      const isImg =
        att.kind === 'image' ||
        (att.mimeType && String(att.mimeType).startsWith('image/'))
      if (!isImg) continue

      try {
        fs.mkdirSync(assetsDir, { recursive: true })
        const rawImgName = String(att.name || `image-${Date.now()}.png`).replace(
          /[\\/:*?"<>|\x00-\x1f]/g,
          '_',
        )
        const destName = `${formatDatePrefix()}_${rawImgName}`
        const destAbs = ensureUniquePath(assetsDir, destName, false)

        if (att.path && fs.existsSync(att.path)) {
          fs.copyFileSync(att.path, destAbs)
          copiedImages.push({ name: rawImgName, rel: `assets/${path.basename(destAbs)}` })
        } else if (att.previewDataUrl) {
          const m = String(att.previewDataUrl).match(/^data:[^;]+;base64,(.+)$/)
          if (m) {
            fs.writeFileSync(destAbs, Buffer.from(m[1], 'base64'))
            copiedImages.push({ name: rawImgName, rel: `assets/${path.basename(destAbs)}` })
          }
        }
      } catch {
        // ignore single attachment copy error
      }
    }
  }

  if (copiedImages.length > 0) {
    const imgSection = copiedImages
      .map((img) => `![${img.name}](${img.rel})`)
      .join('\n')
    finalMarkdown = `${imgSection}\n\n${finalMarkdown}`
  }

  // 原子落盘写入 UTF-8
  const tmpPath = `${absTarget}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmpPath, finalMarkdown, 'utf8')
  try {
    fs.renameSync(tmpPath, absTarget)
  } catch {
    fs.writeFileSync(absTarget, finalMarkdown, 'utf8')
    try {
      fs.unlinkSync(tmpPath)
    } catch {
      // ignore
    }
  }

  return {
    ok: true,
    path: absTarget,
    fileName: path.basename(absTarget),
    dir: targetDir,
    bytes: Buffer.byteLength(finalMarkdown, 'utf8'),
    copiedImagesCount: copiedImages.length,
  }
}

/**
 * 列出草稿目录下最近的草稿文件
 */
function listLocalDrafts(dirPath = '', limit = 30) {
  const targetDir = resolveDraftsDir(dirPath)
  if (!fs.existsSync(targetDir)) {
    return { dir: targetDir, exists: false, files: [] }
  }
  const entries = fs.readdirSync(targetDir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (!/\.(md|markdown|txt)$/i.test(entry.name)) continue
    const full = path.join(targetDir, entry.name)
    try {
      const st = fs.statSync(full)
      files.push({
        name: entry.name,
        path: full,
        size: st.size,
        updatedAt: st.mtimeMs,
      })
    } catch {
      // ignore
    }
  }
  files.sort((a, b) => b.updatedAt - a.updatedAt)
  return {
    dir: targetDir,
    exists: true,
    files: files.slice(0, limit),
  }
}

module.exports = {
  getDefaultDraftsDir,
  getDraftsConfig,
  saveLocalDraft,
  listLocalDrafts,
}
