const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execFileSync, spawn } = require('child_process')
const { isPathSameOrInside } = require('./pathSafety.cjs')
const draftsEngine = require('./draftsEngine.cjs')
const toolApproval = require('./toolApproval.cjs')
const systemProxy = require('./systemProxy.cjs')
const cloudDriveEngine = require('./cloudDriveEngine.cjs')

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta'

// 维护多轮对话历史（按 sessionId 隔离，单进程内存上限保护）
const sessionHistories = new Map()
const MAX_SESSIONS = 40
const MAX_TURNS_PER_SESSION = 30
const MAX_INLINE_BYTES = 18 * 1024 * 1024
const MAX_TOOL_ROUNDS = 10

let envRefreshedOnce = false

/**
 * 优先直接读取 process.env.GEMINI_API_KEY；
 * 若在 Windows 刚配置完系统/用户环境变量、但当前父终端尚未重启继承，则做一次标准 .NET 环境变量同步。
 * 严格禁止打印或返回任何密钥原文。
 */
function getGeminiApiKey() {
  let key = (process.env.GEMINI_API_KEY || '').trim()
  if (key) return key

  if (process.platform === 'win32' && !envRefreshedOnce) {
    envRefreshedOnce = true
    try {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$k = [Environment]::GetEnvironmentVariable("GEMINI_API_KEY","User"); if (-not $k) { $k = [Environment]::GetEnvironmentVariable("GEMINI_API_KEY","Machine") }; if ($k) { [Console]::Out.Write($k.Trim()) }',
        ],
        { timeout: 3000, windowsHide: true, encoding: 'utf8' },
      )
      if (out && out.trim()) {
        process.env.GEMINI_API_KEY = out.trim()
        key = process.env.GEMINI_API_KEY
      }
    } catch {
      // ignore
    }
  }
  return key
}

function hasGeminiApiKey() {
  return Boolean(getGeminiApiKey())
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
    '.bmp': 'image/bmp',
    '.pdf': 'application/pdf',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.json': 'application/json',
    '.csv': 'text/csv',
  }
  return map[ext] || 'application/octet-stream'
}

function isBinaryMultimodalMime(mime) {
  return (
    mime.startsWith('image/') ||
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    mime === 'application/pdf'
  )
}

function parseDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/)
  if (!m) return null
  return { mimeType: m[1], data: m[2] }
}

function buildUserParts(prompt, attachments = [], inlineImages = []) {
  const parts = []

  if (Array.isArray(inlineImages)) {
    for (const img of inlineImages) {
      if (!img) continue
      if (img.dataUrl) {
        const parsed = parseDataUrl(img.dataUrl)
        if (parsed && parsed.data) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType || parsed.mimeType,
              data: parsed.data,
            },
          })
        }
      } else if (img.data && img.mimeType) {
        parts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: String(img.data),
          },
        })
      }
    }
  }

  const extraTextBlocks = []
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (!att) continue

      if ((!att.path || !fs.existsSync(att.path)) && att.previewDataUrl) {
        const parsed = parseDataUrl(att.previewDataUrl)
        if (parsed && isBinaryMultimodalMime(parsed.mimeType)) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType || parsed.mimeType,
              data: parsed.data,
            },
          })
          continue
        }
      }

      if (!att.path || !fs.existsSync(att.path)) continue
      try {
        const stat = fs.statSync(att.path)
        const mime = detectMimeType(att.path, att.mimeType)

        if (isBinaryMultimodalMime(mime) && stat.size <= MAX_INLINE_BYTES) {
          const buf = fs.readFileSync(att.path)
          parts.push({
            inlineData: {
              mimeType: mime,
              data: buf.toString('base64'),
            },
          })
        } else if (stat.size <= 300 * 1024) {
          const txt = fs.readFileSync(att.path, 'utf8')
          extraTextBlocks.push(`--- 附件：${att.name || path.basename(att.path)} ---\n${txt}`)
        } else {
          extraTextBlocks.push(
            `[附件 ${att.name || path.basename(att.path)} 体积过大 (${(stat.size / 1024 / 1024).toFixed(1)} MB)，未内联传输]`,
          )
        }
      } catch {
        // ignore
      }
    }
  }

  const finalText = [...extraTextBlocks, String(prompt || '').trim()]
    .filter(Boolean)
    .join('\n\n')

  if (finalText) {
    parts.push({ text: finalText })
  } else if (parts.length > 0) {
    parts.push({ text: '请详细分析这张图片的内容、构图、色彩与细节。' })
  }

  return parts
}

function getOrCreateSession(sessionId) {
  const sid = sessionId || `gem-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  if (!sessionHistories.has(sid)) {
    if (sessionHistories.size >= MAX_SESSIONS) {
      const oldestKey = sessionHistories.keys().next().value
      if (oldestKey) sessionHistories.delete(oldestKey)
    }
    sessionHistories.set(sid, [])
  }
  return { sessionId: sid, history: sessionHistories.get(sid) }
}

/**
 * 动态拉取当前 GEMINI_API_KEY 可调用的真实多模态模型列表
 */
async function listGeminiApiModels() {
  const key = getGeminiApiKey()
  const fallback = {
    agentId: 'gemini',
    defaultModel: 'gemini-3.5-flash-lite',
    defaultEffort: 'medium',
    models: [
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'gemini-3.5-flash',
        label: 'Gemini 3.5 Flash',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'gemini-flash-lite-latest',
        label: 'Gemini Flash-Lite Latest',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'gemini-pro-latest',
        label: 'Gemini Pro Latest',
        efforts: ['low', 'medium', 'high'],
      },
    ],
  }

  if (!key) return fallback

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12000)
    const res = await fetch(`${GEMINI_API_BASE}/models?pageSize=100`, {
      method: 'GET',
      headers: { 'x-goog-api-key': key },
      signal: controller.signal,
    })
    clearTimeout(timer)
    if (!res.ok) return fallback

    const data = await res.json()
    const rawList = Array.isArray(data?.models) ? data.models : []

    const filtered = rawList
      .filter((m) => {
        const name = String(m.name || '')
        const methods = Array.isArray(m.supportedGenerationMethods)
          ? m.supportedGenerationMethods
          : []
        if (!methods.includes('generateContent')) return false
        const id = name.replace(/^models\//, '')
        if (!/^gemini-/i.test(id)) return false
        if (/^gemini-2\./i.test(id)) return false
        if (
          /embedding|imagen|veo|tts|transcribe|native-audio|live|aqa|bisociat|robotics|computer-use|customtools|-image(-preview)?$/i.test(
            id,
          )
        ) {
          return false
        }
        return true
      })
      .map((m) => {
        const id = String(m.name || '').replace(/^models\//, '')
        const displayName = m.displayName || id
        const supportsThinking = /gemini-(3|4|flash-latest|pro-latest)/i.test(id)
        return {
          id,
          label: displayName,
          efforts: supportsThinking ? ['low', 'medium', 'high'] : [],
        }
      })

    if (filtered.length === 0) return fallback

    const score = (id) => {
      if (id === 'gemini-3.5-flash-lite') return 112
      if (id === 'gemini-3.5-flash') return 110
      if (id === 'gemini-flash-lite-latest') return 108
      if (id === 'gemini-3.1-flash-lite') return 106
      if (id === 'gemini-pro-latest') return 104
      if (id === 'gemini-4-neon') return 102
      if (id === 'gemini-4-carbon') return 100
      if (id === 'gemini-4-helium') return 98
      if (id === 'gemini-4-hydrogen') return 96
      if (id === 'gemini-4-argon') return 94
      if (id === 'gemini-3.8-flash') return 92
      if (id === 'gemini-3.7-flash') return 90
      if (id === 'gemini-3.6-flash') return 88
      if (id === 'gemini-3.1-pro-preview') return 86
      if (id === 'gemini-flash-latest') return 84
      if (id === 'gemini-3-flash-preview') return 80
      if (/^gemini-nano-banana/i.test(id)) return 60
      return 50
    }

    filtered.sort((a, b) => score(b.id) - score(a.id) || a.id.localeCompare(b.id))
    const dedup = filtered.slice(0, 16)

    const preferredDefault =
      dedup.find((m) => m.id === 'gemini-3.5-flash-lite')?.id ||
      dedup.find((m) => m.id === 'gemini-3.5-flash')?.id ||
      dedup.find((m) => m.id === 'gemini-flash-lite-latest')?.id ||
      dedup[0].id

    return {
      agentId: 'gemini',
      defaultModel: preferredDefault,
      defaultEffort: /gemini-(3|4|flash-latest|pro-latest)/i.test(preferredDefault)
        ? 'medium'
        : null,
      models: dedup,
    }
  } catch {
    return fallback
  }
}

function mapEffortToThinkingBudget(effort) {
  if (effort === 'low') return 1024
  if (effort === 'medium') return 4096
  if (effort === 'high' || effort === 'xhigh' || effort === 'max') return 12288
  return null
}

/**
 * 本地 Agent 工具声明（让 Gemini API 真正具备读写工作区、搜索代码、读取本机任意 SKILL.md、执行命令与落盘草稿的全工具能力）
 */
function buildGeminiToolDeclarations(mode) {
  const decls = [
    {
      name: 'list_directory',
      description: 'List files and subdirectories inside the active workspace directory.',
      parameters: {
        type: 'OBJECT',
        properties: {
          relPath: {
            type: 'STRING',
            description: 'Relative path inside workspace (empty string or "." for workspace root).',
          },
        },
      },
    },
    {
      name: 'read_file',
      description: 'Read text content of a file inside the active workspace (or mounted extra directories).',
      parameters: {
        type: 'OBJECT',
        properties: {
          relPath: {
            type: 'STRING',
            description: 'Relative file path inside the workspace.',
          },
          startLine: {
            type: 'INTEGER',
            description: 'Optional 1-indexed start line.',
          },
          endLine: {
            type: 'INTEGER',
            description: 'Optional 1-indexed end line.',
          },
        },
        required: ['relPath'],
      },
    },
    {
      name: 'search_in_workspace',
      description: 'Search for a text pattern across text/code files in the active workspace.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: {
            type: 'STRING',
            description: 'Case-insensitive text substring to search for.',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'list_skills',
      description: 'List installed local AI skills (SKILL.md) available on this computer.',
      parameters: {
        type: 'OBJECT',
        properties: {
          keyword: {
            type: 'STRING',
            description: 'Optional filter keyword.',
          },
        },
      },
    },
    {
      name: 'read_skill',
      description: 'Read the full instructions of an installed local Skill (SKILL.md) by name or slug.',
      parameters: {
        type: 'OBJECT',
        properties: {
          skillName: {
            type: 'STRING',
            description: 'Skill slug or name, e.g. scientific-visualization or comsol-agy-exec.',
          },
        },
        required: ['skillName'],
      },
    },
    {
      name: 'save_local_draft',
      description: 'Save a Markdown draft (defaults to Google Drive cloud when connected, with optional local mirror to AI_DESK_DRAFTS_DIR).',
      parameters: {
        type: 'OBJECT',
        properties: {
          filename: {
            type: 'STRING',
            description: 'Suggested Markdown filename, e.g. chapter1-draft.md.',
          },
          content: {
            type: 'STRING',
            description: 'Full Markdown content to save.',
          },
        },
        required: ['content'],
      },
    },
    {
      name: 'cloud_list_dir',
      description: 'List folders and files inside Google Drive cloud workspace (e.g. gdrive:// or gdrive://科研写作工作区).',
      parameters: {
        type: 'OBJECT',
        properties: {
          cloudUri: {
            type: 'STRING',
            description: 'Cloud URI starting with gdrive:// (defaults to active cloud workspace or gdrive://).',
          },
        },
      },
    },
    {
      name: 'cloud_read_file',
      description: 'Read a text/Markdown/code/CSV file directly from Google Drive cloud workspace.',
      parameters: {
        type: 'OBJECT',
        properties: {
          cloudUri: {
            type: 'STRING',
            description: 'Cloud URI of the file, e.g. gdrive://AI-Desk-Drafts/note.md.',
          },
        },
        required: ['cloudUri'],
      },
    },
  ]

  // 仅在受控可写 (edit) 或自动执行 (auto) 模式下暴露写文件、写云端与终端执行工具
  if (mode !== 'safe') {
    decls.push(
      {
        name: 'write_file',
        description: 'Create or overwrite a text/code file inside the active workspace (works on both gdrive:// cloud workspaces and local folders).',
        parameters: {
          type: 'OBJECT',
          properties: {
            relPath: {
              type: 'STRING',
              description: 'Relative path inside workspace.',
            },
            content: {
              type: 'STRING',
              description: 'Full UTF-8 file content to write.',
            },
          },
          required: ['relPath', 'content'],
        },
      },
      {
        name: 'cloud_write_file',
        description: 'Create or overwrite a lightweight text/Markdown/code file directly in Google Drive cloud storage.',
        parameters: {
          type: 'OBJECT',
          properties: {
            cloudUri: {
              type: 'STRING',
              description: 'Target cloud URI, e.g. gdrive://AI-Desk-Drafts/report.md.',
            },
            content: {
              type: 'STRING',
              description: 'Full UTF-8 content to upload to Google Drive.',
            },
          },
          required: ['cloudUri', 'content'],
        },
      },
      {
        name: 'run_shell_command',
        description: 'Run a shell command inside the active workspace directory (PowerShell on Windows, sh on macOS/Linux).',
        parameters: {
          type: 'OBJECT',
          properties: {
            command: {
              type: 'STRING',
              description: 'Shell command to execute.',
            },
          },
          required: ['command'],
        },
      },
    )
  }

  return [{ functionDeclarations: decls }]
}

function runShellOnce(cwd, command, signal) {
  return new Promise((resolve) => {
    const shellExe = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || '/bin/sh'
    const shellArgs =
      process.platform === 'win32'
        ? ['-NoProfile', '-NonInteractive', '-Command', command]
        : ['-c', command]

    const child = spawn(shellExe, shellArgs, {
      cwd,
      shell: false,
      windowsHide: true,
      env: systemProxy.buildCliEnv(),
    })

    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      resolve({ ok: false, exitCode: -1, stdout, stderr: `${stderr}\n命令执行超时 (25s)` })
    }, 25000)

    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          try {
            child.kill()
          } catch {
            // ignore
          }
          resolve({ ok: false, exitCode: -1, stdout, stderr: '已取消' })
        },
        { once: true },
      )
    }

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c) => {
      if (stdout.length < 16000) stdout += c
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c) => {
      if (stderr.length < 8000) stderr += c
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, exitCode: -1, stdout, stderr: err.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, exitCode: code, stdout, stderr })
    })
  })
}

function resolveWorkspaceSafePath(baseCwd, relPath, extraDirs = []) {
  const raw = String(relPath || '').trim()
  if (!raw || raw === '.') return path.resolve(baseCwd)

  if (path.isAbsolute(raw)) {
    const abs = path.resolve(raw)
    if (isPathSameOrInside(baseCwd, abs)) return abs
    for (const dir of extraDirs || []) {
      if (dir && fs.existsSync(dir) && isPathSameOrInside(dir, abs)) return abs
    }
    throw new Error(`路径越界：${raw} 不在当前工作区或附加目录内`)
  }

  const target = path.resolve(baseCwd, raw)
  if (!isPathSameOrInside(baseCwd, target)) {
    throw new Error(`路径越界：${raw}`)
  }
  return target
}

function searchWorkspaceText(baseCwd, query, maxMatches = 35) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return []
  const matches = []
  const skipDirs = new Set(['node_modules', '.git', 'dist', 'release', '.next', '.vite', 'build'])
  let scannedFiles = 0

  function walk(dir, depth) {
    if (depth > 5 || matches.length >= maxMatches || scannedFiles >= 350) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (matches.length >= maxMatches || scannedFiles >= 350) break
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name) || entry.name.startsWith('release-')) continue
        walk(path.join(dir, entry.name), depth + 1)
      } else if (entry.isFile()) {
        const full = path.join(dir, entry.name)
        try {
          const st = fs.statSync(full)
          if (st.size > 256 * 1024) continue
          scannedFiles++
          const txt = fs.readFileSync(full, 'utf8')
          if (txt.includes('\0')) continue
          const lines = txt.split(/\r?\n/)
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(q)) {
              matches.push({
                file: path.relative(baseCwd, full).replace(/\\/g, '/'),
                line: i + 1,
                snippet: lines[i].trim().slice(0, 180),
              })
              if (matches.length >= maxMatches) break
            }
          }
        } catch {
          // ignore unreadable
        }
      }
    }
  }

  walk(baseCwd, 0)
  return matches
}

async function executeGeminiLocalTool({
  fc,
  cwd,
  mode,
  extraDirs,
  requestId,
  onEvent,
  signal,
  skillsModule,
}) {
  const name = fc.name
  const args = fc.args && typeof fc.args === 'object' ? fc.args : {}
  const isCloudWorkspace = cloudDriveEngine.isCloudPath(cwd)
  const baseCwd = isCloudWorkspace
    ? cloudDriveEngine.getEffectiveLocalCwd(cwd)
    : cwd && fs.existsSync(cwd)
      ? path.resolve(cwd)
      : process.cwd()

  if (name === 'cloud_list_dir') {
    const uri = cloudDriveEngine.isCloudPath(args.cloudUri)
      ? args.cloudUri
      : isCloudWorkspace
        ? cwd
        : cloudDriveEngine.getDefaultCloudUri()
    const items = await cloudDriveEngine.listCloudFiles(uri, { recursive: false })
    return {
      cloudUri: uri,
      items: items.slice(0, 120).map((it) => ({
        name: it.name,
        type: it.isDir ? 'dir' : 'file',
        size: it.size,
        cloudUri: it.cloudUri,
      })),
    }
  }

  if (name === 'cloud_read_file') {
    const uri = String(args.cloudUri || '').trim()
    if (!cloudDriveEngine.isCloudPath(uri)) {
      return { error: '请提供 gdrive:// 开头的云端文件路径' }
    }
    const file = await cloudDriveEngine.readCloudFile(uri, '')
    return {
      cloudUri: file.cloudUri,
      kind: file.kind,
      size: file.size,
      content: (file.content || file.note || '').slice(0, 24000),
    }
  }

  if (name === 'cloud_write_file') {
    if (mode === 'safe') {
      return { error: '当前处于「安全询问」只读保护，请切换至「受控可写」或「自动执行」后再写入云端。' }
    }
    const uri = String(args.cloudUri || '').trim()
    if (!cloudDriveEngine.isCloudPath(uri)) {
      return { error: '请提供 gdrive:// 开头的云端文件路径' }
    }
    if (mode === 'edit') {
      const verdict = await toolApproval.requestToolApproval(
        {
          requestId,
          agentId: 'gemini',
          toolName: 'cloud_write_file',
          summary: `上传并写入 Google Drive 云端文件：${uri}`,
          argsPreview: String(args.content || '').slice(0, 900),
          risk: 'write',
        },
        onEvent,
        signal,
      )
      if (!verdict.approved) {
        return { denied: true, reason: verdict.reason || '用户拒绝了云端写入操作' }
      }
    }
    return cloudDriveEngine.writeCloudFile(uri, '', String(args.content ?? ''))
  }

  if (name === 'list_directory') {
    if (isCloudWorkspace) {
      const rel = String(args.relPath || '').trim()
      const targetUri =
        rel && rel !== '.' ? cloudDriveEngine.joinCloudUri(cwd, rel) : cwd
      const items = await cloudDriveEngine.listCloudFiles(targetUri, { recursive: false })
      return {
        dir: targetUri,
        items: items.slice(0, 120).map((it) => ({
          name: it.name,
          type: it.isDir ? 'dir' : 'file',
          size: it.size,
        })),
      }
    }
    const targetDir = resolveWorkspaceSafePath(baseCwd, args.relPath || '.', extraDirs)
    if (!fs.existsSync(targetDir)) return { error: `目录不存在：${args.relPath || '.'}` }
    const entries = fs.readdirSync(targetDir, { withFileTypes: true }).slice(0, 120)
    return {
      dir: targetDir,
      items: entries.map((e) => ({
        name: e.name,
        type: e.isDirectory() ? 'dir' : 'file',
      })),
    }
  }

  if (name === 'read_file') {
    if (isCloudWorkspace && !path.isAbsolute(String(args.relPath || ''))) {
      const file = await cloudDriveEngine.readCloudFile(cwd, args.relPath)
      return {
        path: file.cloudUri,
        kind: file.kind,
        size: file.size,
        content: (file.content || file.note || '').slice(0, 24000),
      }
    }
    const target = resolveWorkspaceSafePath(baseCwd, args.relPath, extraDirs)
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      return { error: `文件不存在或为目录：${args.relPath}` }
    }
    const raw = fs.readFileSync(target, 'utf8')
    const lines = raw.split(/\r?\n/)
    const start = Math.max(1, Number(args.startLine || 1))
    const end = Math.min(lines.length, Number(args.endLine || Math.min(lines.length, start + 240)))
    const content = lines.slice(start - 1, end).join('\n').slice(0, 24000)
    return {
      path: path.relative(baseCwd, target).replace(/\\/g, '/'),
      totalLines: lines.length,
      startLine: start,
      endLine: end,
      content,
    }
  }

  if (name === 'search_in_workspace') {
    const hits = searchWorkspaceText(baseCwd, args.query)
    return { query: args.query, count: hits.length, matches: hits }
  }

  if (name === 'list_skills') {
    const all = skillsModule ? skillsModule.listAllSkills(baseCwd) : []
    const kw = String(args.keyword || '').trim().toLowerCase()
    const filtered = kw
      ? all.filter(
          (s) =>
            s.name.toLowerCase().includes(kw) ||
            s.slug.toLowerCase().includes(kw) ||
            s.description.toLowerCase().includes(kw),
        )
      : all
    return {
      total: filtered.length,
      skills: filtered.slice(0, 40).map((s) => ({
        slug: s.slug,
        name: s.name,
        source: s.source,
        description: s.description.slice(0, 120),
      })),
    }
  }

  if (name === 'read_skill') {
    if (!skillsModule) return { error: '技能模块不可用' }
    const found = skillsModule.findSkillByNameOrPath(args.skillName, baseCwd)
    if (!found) return { error: `未找到名为「${args.skillName}」的本地技能` }
    const text = fs.readFileSync(found.path, 'utf8').slice(0, 20000)
    return {
      name: found.name,
      slug: found.slug,
      source: found.source,
      path: found.path,
      content: text,
    }
  }

  if (name === 'save_local_draft') {
    const cloudSt = await cloudDriveEngine.getCloudStatus()
    const useCloud = cloudSt.connected && cloudSt.defaultMode === 'cloud'
    const targetDesc = useCloud
      ? `Google Drive 云端 (${cloudDriveEngine.buildCloudUri(cloudSt.defaultDraftsCloudDir)})`
      : draftsEngine.getDefaultDraftsDir()

    if (mode !== 'auto') {
      const verdict = await toolApproval.requestToolApproval(
        {
          requestId,
          agentId: 'gemini',
          toolName: 'save_local_draft',
          summary: `保存草稿到 ${targetDesc}：${args.filename || '自动命名.md'}`,
          argsPreview: String(args.content || '').slice(0, 600),
          risk: 'write',
        },
        onEvent,
        signal,
      )
      if (!verdict.approved) {
        return { denied: true, reason: verdict.reason || '用户拒绝了草稿保存请求' }
      }
    }
    if (useCloud) {
      return cloudDriveEngine.saveCloudDraft({
        filename: args.filename || '',
        content: args.content || '',
        copyAttachments: false,
        mirrorToLocal: cloudSt.mirrorDraftsToLocal,
      })
    }
    const saved = draftsEngine.saveLocalDraft({
      filename: args.filename || '',
      content: args.content || '',
      copyAttachments: false,
    })
    return saved
  }

  if (name === 'write_file') {
    if (mode === 'safe') {
      return { error: '当前处于「安全询问」模式，禁止修改文件。请切换至「受控可写」或「自动执行」模式。' }
    }
    if (isCloudWorkspace) {
      if (mode === 'edit') {
        const verdict = await toolApproval.requestToolApproval(
          {
            requestId,
            agentId: 'gemini',
            toolName: 'write_file',
            summary: `写入 Google Drive 云端文件：${cloudDriveEngine.joinCloudUri(cwd, args.relPath)}`,
            argsPreview: String(args.content || '').slice(0, 900),
            risk: 'write',
          },
          onEvent,
          signal,
        )
        if (!verdict.approved) {
          return { denied: true, reason: verdict.reason || '用户拒绝了云端文件写入操作' }
        }
      }
      return cloudDriveEngine.writeCloudFile(cwd, args.relPath, String(args.content ?? ''))
    }
    const target = resolveWorkspaceSafePath(baseCwd, args.relPath, [])
    if (mode === 'edit') {
      const verdict = await toolApproval.requestToolApproval(
        {
          requestId,
          agentId: 'gemini',
          toolName: 'write_file',
          summary: `写入工作区文件：${args.relPath}`,
          argsPreview: String(args.content || '').slice(0, 900),
          risk: 'write',
        },
        onEvent,
        signal,
      )
      if (!verdict.approved) {
        return { denied: true, reason: verdict.reason || '用户拒绝了文件写入操作' }
      }
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, String(args.content ?? ''), 'utf8')
    return { ok: true, path: target, bytes: Buffer.byteLength(String(args.content ?? ''), 'utf8') }
  }

  if (name === 'run_shell_command') {
    if (mode === 'safe') {
      return { error: '当前处于「只读规划」模式，禁止执行终端命令。请切换至「受控可写」或「自动执行」模式。' }
    }
    const cmd = String(args.command || '').trim()
    if (!cmd) return { error: '命令为空' }
    if (mode === 'edit') {
      const verdict = await toolApproval.requestToolApproval(
        {
          requestId,
          agentId: 'gemini',
          toolName: 'run_shell_command',
          summary: `在工作区执行终端命令`,
          argsPreview: `$ ${cmd}\n[cwd: ${baseCwd}]`,
          risk: 'exec',
        },
        onEvent,
        signal,
      )
      if (!verdict.approved) {
        return { denied: true, reason: verdict.reason || '用户拒绝执行该命令' }
      }
    }
    return runShellOnce(baseCwd, cmd, signal)
  }

  return { error: `未知工具：${name}` }
}

/**
 * 流式调用 Google Gemini REST API（直读 process.env.GEMINI_API_KEY）
 * 升级为完整本地多模态 Agent：支持多模态图文/PDF/音视频、Function Calling 本地工具箱循环、
 * 受控模式交互式审批卡片、Skill 注入、思考轨迹、Token 统计与随时中断
 */
async function streamGeminiChat(
  {
    requestId,
    prompt,
    cwd = '',
    mode = 'safe',
    extraDirs = [],
    skillsBundle = '',
    enableTools = true,
    model = null,
    effort = null,
    sessionId = null,
    attachments = [],
    images = [],
    history = null,
    systemPrompt = null,
    signal = null,
  },
  onEvent,
) {
  const startedAt = Date.now()
  const apiKey = getGeminiApiKey()
  if (!apiKey) {
    onEvent({
      requestId,
      agentId: 'gemini',
      type: 'error',
      text: '未检测到系统环境变量 GEMINI_API_KEY。请配置后重启 AI Desk 或本地后端服务。',
      elapsedMs: 0,
    })
    return { ok: false, error: 'GEMINI_API_KEY 未配置' }
  }

  let skillsModule = null
  try {
    skillsModule = require('./skillsEngine.cjs')
  } catch {
    // optional
  }

  const resolvedModel =
    model && model !== 'default' && model !== 'auto'
      ? String(model).replace(/^models\//, '')
      : 'gemini-3.5-flash-lite'

  const session = getOrCreateSession(sessionId)
  onEvent({
    requestId,
    agentId: 'gemini',
    type: 'session',
    sessionId: session.sessionId,
  })

  const userParts = buildUserParts(prompt, attachments, images)
  if (userParts.length === 0) {
    onEvent({
      requestId,
      agentId: 'gemini',
      type: 'error',
      text: '请输入文本或附加图片后再发送。',
      elapsedMs: 0,
    })
    return { ok: false, error: '内容为空' }
  }

  const baseHistory = Array.isArray(history)
    ? history
        .filter((h) => h && (h.role === 'user' || h.role === 'model' || h.role === 'assistant'))
        .map((h) => ({
          role: h.role === 'assistant' ? 'model' : h.role,
          parts: Array.isArray(h.parts)
            ? h.parts
            : [{ text: String(h.content || h.text || '') }],
        }))
    : session.history

  const workContents = [...baseHistory, { role: 'user', parts: userParts }]

  const isCloudWs = cloudDriveEngine.isCloudPath(cwd)
  const workspaceDir = isCloudWs
    ? cwd
    : cwd && fs.existsSync(cwd)
      ? path.resolve(cwd)
      : ''
  const useTools = Boolean(enableTools && workspaceDir)
  const systemSegments = [
    systemPrompt ? String(systemPrompt).trim() : '',
    useTools
      ? `You are AI Desk's local & cloud multimodal agent powered by Gemini API.\nActive workspace: ${workspaceDir}${isCloudWs ? ' (Google Drive Cloud-First Workspace)' : ''}\nExecution mode: ${mode} (${mode === 'safe' ? 'read-only tools only' : mode === 'edit' ? 'writes/commands require user approval card' : 'auto-approved tools'}).\nUse the provided tools (list_directory, read_file, search_in_workspace, cloud_list_dir, cloud_read_file, list_skills, read_skill${mode !== 'safe' ? ', write_file, cloud_write_file, run_shell_command' : ''}, save_local_draft) whenever the user asks about files, cloud Drive content, workspace code, skills, or saving drafts.`
      : '',
    skillsBundle ? String(skillsBundle).trim() : '',
  ].filter(Boolean)

  const combinedSystemPrompt = systemSegments.join('\n\n')
  const toolDecls = useTools ? buildGeminiToolDeclarations(mode) : null

  const buildRequestBody = (includeThinking, includeTools) => {
    const body = { contents: workContents }
    if (combinedSystemPrompt) {
      body.systemInstruction = { parts: [{ text: combinedSystemPrompt }] }
    }
    if (includeTools && toolDecls) {
      body.tools = toolDecls
    }
    const genConfig = {}
    if (includeThinking && /gemini-(3|4|flash-latest|pro-latest)/i.test(resolvedModel)) {
      const budget = mapEffortToThinkingBudget(effort)
      if (budget !== null) {
        genConfig.thinkingConfig = {
          thinkingBudget: budget,
          includeThoughts: true,
        }
      }
    }
    if (Object.keys(genConfig).length > 0) {
      body.generationConfig = genConfig
    }
    return body
  }

  onEvent({
    requestId,
    agentId: 'gemini',
    type: 'raw',
    text: `$ [Gemini Agent Direct] POST /v1beta/models/${resolvedModel}:streamGenerateContent?alt=sse (parts=${userParts.length}, tools=${useTools ? mode : 'off'}, skills=${skillsBundle ? 'injected' : 'none'})`,
  })

  const doFetch = async (includeThinking, includeTools, targetModel) => {
    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(targetModel)}:streamGenerateContent?alt=sse`
    const payload = JSON.stringify(buildRequestBody(includeThinking, includeTools))
    let lastErr
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: payload,
          signal: signal || undefined,
        })
      } catch (err) {
        lastErr = err
        if (err?.name === 'AbortError' || signal?.aborted || attempt === 1) throw err
        await new Promise((r) => setTimeout(r, 450))
      }
    }
    throw lastErr
  }

  let activeModel = resolvedModel
  let allowThinking = Boolean(effort)
  let allowTools = useTools
  let fullAssistantText = ''

  onEvent({ requestId, agentId: 'gemini', type: 'model_used', model: activeModel })

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let response = await doFetch(allowThinking, allowTools, activeModel)

      if (
        (response.status === 503 || response.status === 429) &&
        round === 0 &&
        activeModel !== 'gemini-3.5-flash-lite'
      ) {
        const reasonLabel = response.status === 429 ? '当前 API Key 额度受限 (429)' : '临时高负载 (503)'
        const prevModel = activeModel
        activeModel = 'gemini-3.5-flash-lite'
        onEvent({ requestId, agentId: 'gemini', type: 'model_used', model: activeModel })
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'step',
          step: {
            id: `gem-fallback-${Date.now()}`,
            kind: 'tool',
            title: `${prevModel} ${reasonLabel}，已自动无缝切换至 ${activeModel}`,
            status: 'done',
          },
        })
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'raw',
          text: `[Gemini API] ${prevModel} ${reasonLabel}，已自动切换至 ${activeModel} 重试`,
        })
        response = await doFetch(allowThinking, allowTools, activeModel)
      }

      if (response.status === 400 && (allowThinking || allowTools)) {
        const errPreview = await response.text()
        if (/thinking/i.test(errPreview) && allowThinking) {
          allowThinking = false
          response = await doFetch(false, allowTools, activeModel)
        } else if (/tool|function|declaration/i.test(errPreview) && allowTools) {
          allowTools = false
          response = await doFetch(allowThinking, false, activeModel)
        } else {
          throw new Error(formatGeminiHttpError(response.status, errPreview))
        }
      }

      if (!response.ok) {
        const errText = await response.text()
        const msg = formatGeminiHttpError(response.status, errText)
        const is429 = response.status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(errText)
        if (is429) {
          onEvent({
            requestId,
            agentId: 'gemini',
            type: 'rate_limit',
            rateLimit: {
              limited: true,
              reason: msg,
              resetAt: Date.now() + 60 * 1000,
              resetLabel: '1 minute',
            },
          })
        }
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'error',
          text: msg,
          elapsedMs: Date.now() - startedAt,
        })
        return { ok: false, error: msg }
      }

      if (!response.body) {
        throw new Error('Gemini API 未返回响应流')
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let buffer = ''
      let thinkingBuf = ''
      let thinkingStepEmitted = false
      const thinkStepId = `gemini-think-${Date.now()}-${round}`
      const roundRawModelParts = []
      const roundFunctionCalls = []

      const processSseData = (rawJson) => {
        if (!rawJson || rawJson === '[DONE]') return
        let chunk
        try {
          chunk = JSON.parse(rawJson)
        } catch {
          return
        }

        const candidates = chunk?.candidates
        if (Array.isArray(candidates) && candidates[0]?.content?.parts) {
          for (const p of candidates[0].content.parts) {
            if (p.functionCall) {
              // 完整保留原 part（包含 Gemini 3/4 必须回传的 thoughtSignature！）
              roundRawModelParts.push(p)
              roundFunctionCalls.push(p.functionCall)
              continue
            }

            if (typeof p.text === 'string' && p.text) {
              if (p.thought) {
                thinkingBuf += p.text
                thinkingStepEmitted = true
                onEvent({
                  requestId,
                  agentId: 'gemini',
                  type: 'step',
                  step: {
                    id: thinkStepId,
                    kind: 'thinking',
                    title: 'Gemini 深度思考',
                    detail: thinkingBuf.slice(-1000),
                    status: 'running',
                  },
                })
              } else {
                if (thinkingStepEmitted) {
                  onEvent({
                    requestId,
                    agentId: 'gemini',
                    type: 'step',
                    step: {
                      id: thinkStepId,
                      kind: 'thinking',
                      title: 'Gemini 深度思考',
                      detail: thinkingBuf.slice(-1000),
                      status: 'done',
                    },
                  })
                  thinkingStepEmitted = false
                }
                fullAssistantText += p.text
                roundRawModelParts.push({ text: p.text })
                onEvent({
                  requestId,
                  agentId: 'gemini',
                  type: 'delta',
                  text: p.text,
                })
              }
            }
          }
        }

        if (chunk?.usageMetadata) {
          const u = chunk.usageMetadata
          onEvent({
            requestId,
            agentId: 'gemini',
            type: 'usage',
            usage: {
              inputTokens: u.promptTokenCount || 0,
              outputTokens: u.candidatesTokenCount || 0,
              thinkingTokens: u.thoughtsTokenCount || 0,
            },
          })
        }
      }

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (trimmed.startsWith('data:')) {
            processSseData(trimmed.slice(5).trim())
          }
        }
      }
      if (buffer.trim().startsWith('data:')) {
        processSseData(buffer.trim().slice(5).trim())
      }

      if (thinkingStepEmitted) {
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'step',
          step: {
            id: thinkStepId,
            kind: 'thinking',
            title: 'Gemini 深度思考',
            detail: thinkingBuf.slice(-1000),
            status: 'done',
          },
        })
      }

      // 如果本轮模型没有请求工具，循环结束！
      if (roundFunctionCalls.length === 0) {
        break
      }

      // 将模型带 functionCall（及 thoughtSignature）的原样 turn 压入上下文
      workContents.push({ role: 'model', parts: roundRawModelParts })

      const toolResponseParts = []
      for (let i = 0; i < roundFunctionCalls.length; i++) {
        const fc = roundFunctionCalls[i]
        const stepId = `gemini-tool-${round}-${i}-${Date.now()}`
        const argsStr = JSON.stringify(fc.args || {})
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'step',
          step: {
            id: stepId,
            kind: 'tool',
            title: `本地工具：${fc.name}`,
            detail: argsStr.slice(0, 400),
            status: 'running',
          },
        })
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'raw',
          text: `[Gemini Tool Call] ${fc.name}(${argsStr.slice(0, 300)})`,
        })

        let toolOut
        let failed = false
        try {
          toolOut = await executeGeminiLocalTool({
            fc,
            cwd: workspaceDir,
            mode,
            extraDirs,
            requestId,
            onEvent,
            signal,
            skillsModule,
          })
          failed = Boolean(toolOut?.error || toolOut?.denied)
        } catch (err) {
          failed = true
          toolOut = { error: err instanceof Error ? err.message : String(err) }
        }

        const resultPreview = JSON.stringify(toolOut).slice(0, 600)
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'step',
          step: {
            id: stepId,
            kind: 'tool',
            title: `本地工具：${fc.name}`,
            detail: `${argsStr.slice(0, 200)}\n→ ${resultPreview}`,
            status: failed ? 'error' : 'done',
          },
        })

        toolResponseParts.push({
          functionResponse: {
            name: fc.name,
            response: { result: toolOut },
          },
        })
      }

      workContents.push({ role: 'user', parts: toolResponseParts })
    }

    const lightweightUserParts = userParts.map((p) =>
      p.inlineData
        ? { text: `[已附带多模态媒体：${p.inlineData.mimeType}]` }
        : p,
    )
    session.history.push({ role: 'user', parts: lightweightUserParts })
    if (fullAssistantText) {
      session.history.push({ role: 'model', parts: [{ text: fullAssistantText }] })
    }
    if (session.history.length > MAX_TURNS_PER_SESSION * 2) {
      session.history.splice(0, session.history.length - MAX_TURNS_PER_SESSION * 2)
    }

    toolApproval.clearRequestApprovals(requestId)
    onEvent({
      requestId,
      agentId: 'gemini',
      type: 'done',
      elapsedMs: Date.now() - startedAt,
      sessionId: session.sessionId,
      exitCode: 0,
    })
    return { ok: true, sessionId: session.sessionId, text: fullAssistantText }
  } catch (err) {
    toolApproval.clearRequestApprovals(requestId)
    if (err?.name === 'AbortError' || signal?.aborted) {
      onEvent({
        requestId,
        agentId: 'gemini',
        type: 'done',
        cancelled: true,
        elapsedMs: Date.now() - startedAt,
        exitCode: 0,
      })
      return { ok: true, cancelled: true }
    }
    const msg = err instanceof Error ? err.message : String(err)
    onEvent({
      requestId,
      agentId: 'gemini',
      type: 'error',
      text: `Gemini API 请求失败：${msg}`,
      elapsedMs: Date.now() - startedAt,
    })
    return { ok: false, error: msg }
  }
}

function formatGeminiHttpError(status, rawBody) {
  try {
    const parsed = JSON.parse(rawBody)
    const msg = parsed?.error?.message || rawBody
    return `Gemini API (${status})：${String(msg).slice(0, 320)}`
  } catch {
    return `Gemini API (${status})：${String(rawBody || '未知错误').slice(0, 320)}`
  }
}

module.exports = {
  getGeminiApiKey,
  hasGeminiApiKey,
  listGeminiApiModels,
  streamGeminiChat,
}
