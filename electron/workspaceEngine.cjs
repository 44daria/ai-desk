const { execFile } = require('child_process')
const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const os = require('os')
const { createTwoFilesPatch } = require('diff')
const { isPathInside, toAssetUrl } = require('./pathSafety.cjs')

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.vite',
  '.turbo',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.cache',
  'coverage',
  '.idea',
])

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'])
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac'])
const VIDEO_EXTS = new Set(['.mp4', '.webm'])
const CSV_EXTS = new Set(['.csv', '.tsv'])

function runGitAsync(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 12 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || '').trim()
          reject(new Error(msg || `git ${args[0]} 执行失败`))
        } else {
          resolve(stdout || '')
        }
      },
    )
  })
}

async function listWorkspaceFiles(cwd, maxFiles = 2500) {
  if (!cwd || !fs.existsSync(cwd)) return []
  const rootAbs = path.resolve(cwd)
  const results = []

  async function walk(dir, depth) {
    if (results.length >= maxFiles || depth > 8) return
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }

    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
      return a.name.localeCompare(b.name)
    })

    for (const entry of entries) {
      if (results.length >= maxFiles) break
      if (entry.isSymbolicLink()) continue

      const full = path.join(dir, entry.name)
      if (!isPathInside(rootAbs, full)) continue

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        const rel = path.relative(rootAbs, full).replace(/\\/g, '/')
        results.push({ name: entry.name, relPath: rel, isDir: true, size: 0 })
        await walk(full, depth + 1)
      } else if (entry.isFile()) {
        const rel = path.relative(rootAbs, full).replace(/\\/g, '/')
        let size = 0
        try {
          size = (await fsp.stat(full)).size
        } catch {
          size = 0
        }
        results.push({
          name: entry.name,
          relPath: rel,
          isDir: false,
          size,
          ext: path.extname(entry.name).toLowerCase(),
        })
      }
    }
  }

  await walk(rootAbs, 0)
  return results
}

/**
 * 多模态安全读取工作区文件（支持文本/代码、图片、原生 PDF、音频、视频、CSV 表格）
 */
async function readWorkspaceFile(cwd, relPath) {
  if (!cwd || !relPath) throw new Error('缺少文件路径')
  const absRoot = path.resolve(cwd)
  const absTarget = path.resolve(absRoot, relPath)
  if (!isPathInside(absRoot, absTarget)) {
    throw new Error('安全拦截：不允许读取工作区以外的文件')
  }
  if (!fs.existsSync(absTarget)) {
    throw new Error('文件不存在')
  }
  const stat = await fsp.stat(absTarget)
  if (stat.isDirectory()) {
    throw new Error('所选路径是文件夹')
  }

  const ext = path.extname(absTarget).toLowerCase()
  const assetUrl = toAssetUrl(absTarget)

  if (IMAGE_EXTS.has(ext)) {
    return {
      relPath,
      absPath: absTarget,
      kind: 'image',
      ext,
      size: stat.size,
      assetUrl,
    }
  }

  if (ext === '.pdf') {
    return {
      relPath,
      absPath: absTarget,
      kind: 'pdf',
      ext,
      size: stat.size,
      assetUrl,
    }
  }

  if (AUDIO_EXTS.has(ext)) {
    return {
      relPath,
      absPath: absTarget,
      kind: 'audio',
      ext,
      size: stat.size,
      assetUrl,
    }
  }

  if (VIDEO_EXTS.has(ext)) {
    return {
      relPath,
      absPath: absTarget,
      kind: 'video',
      ext,
      size: stat.size,
      assetUrl,
    }
  }

  // 读取文本/CSV/代码（上限 400KB）
  const maxBytes = 400 * 1024
  const handle = await fsp.open(absTarget, 'r')
  const readLen = Math.min(stat.size, maxBytes)
  const buf = Buffer.alloc(readLen)
  await handle.read(buf, 0, readLen, 0)
  await handle.close()

  const sampleLen = Math.min(readLen, 2048)
  let nullBytes = 0
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) nullBytes++
  }
  if (nullBytes > 0) {
    return {
      relPath,
      absPath: absTarget,
      kind: 'binary',
      ext,
      size: stat.size,
      assetUrl,
      note: '二进制文件（可点击「附加到提问」交给 AI 分析）',
    }
  }

  return {
    relPath,
    absPath: absTarget,
    kind: CSV_EXTS.has(ext) ? 'csv' : 'text',
    ext,
    size: stat.size,
    truncated: stat.size > maxBytes,
    content: buf.toString('utf8'),
    assetUrl,
  }
}

/**
 * 将 AI 生成的 Artifact（HTML / SVG / Mermaid / 代码）直接保存到工作区指定相对路径
 */
async function saveWorkspaceFile(cwd, relPath, content) {
  if (!cwd || !relPath) throw new Error('缺少保存路径')
  const absRoot = path.resolve(cwd)
  const absTarget = path.resolve(absRoot, relPath)
  if (!isPathInside(absRoot, absTarget)) {
    throw new Error('安全拦截：不允许写入工作区以外的文件')
  }
  await fsp.mkdir(path.dirname(absTarget), { recursive: true })
  await fsp.writeFile(absTarget, content ?? '', 'utf8')
  return { ok: true, absPath: absTarget, relPath }
}

// --- 完整 Git & Worktree 引擎（全异步不阻塞 UI！） ---

async function listGitWorktrees(cwd) {
  try {
    const raw = await runGitAsync(cwd, ['worktree', 'list', '--porcelain'])
    const blocks = raw.trim().split(/\r?\n\r?\n/)
    return blocks
      .map((block) => {
        const lines = block.split(/\r?\n/)
        const wt = { path: '', head: '', branch: '' }
        for (const l of lines) {
          if (l.startsWith('worktree ')) wt.path = l.slice(9).trim()
          else if (l.startsWith('HEAD ')) wt.head = l.slice(5).trim().slice(0, 7)
          else if (l.startsWith('branch '))
            wt.branch = l.slice(7).trim().replace('refs/heads/', '')
        }
        return wt
      })
      .filter((w) => w.path)
  } catch {
    return []
  }
}

async function getGitStatus(cwd) {
  if (!cwd || !fs.existsSync(cwd)) {
    return { isGitRepo: false, branch: null, files: [], worktrees: [] }
  }
  try {
    const inside = (await runGitAsync(cwd, ['rev-parse', '--is-inside-work-tree'])).trim()
    if (inside !== 'true') {
      return { isGitRepo: false, branch: null, files: [], worktrees: [] }
    }
  } catch {
    return { isGitRepo: false, branch: null, files: [], worktrees: [] }
  }

  let branch = 'HEAD'
  try {
    branch = (await runGitAsync(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim() || 'HEAD'
  } catch {
    branch = 'HEAD'
  }

  const files = []
  try {
    const porcelain = await runGitAsync(cwd, ['status', '--porcelain=v1', '-uall'])
    for (const line of porcelain.split(/\r?\n/)) {
      if (!line || line.length < 4) continue
      const x = line[0]
      const y = line[1]
      let filePath = line.slice(3).trim()
      if (filePath.includes(' -> ')) {
        filePath = filePath.split(' -> ').pop().trim()
      }
      if (filePath.startsWith('"') && filePath.endsWith('"')) {
        filePath = filePath.slice(1, -1)
      }
      const staged = x !== ' ' && x !== '?'
      let status = 'modified'
      if (x === '?' && y === '?') status = 'untracked'
      else if (x === 'A' || y === 'A') status = 'added'
      else if (x === 'D' || y === 'D') status = 'deleted'
      else if (x === 'R' || y === 'R') status = 'renamed'
      files.push({
        path: filePath,
        code: `${x}${y}`.trim(),
        status,
        staged,
        unstaged: y !== ' ',
      })
    }
  } catch {
    // ignore
  }

  const worktrees = await listGitWorktrees(cwd)
  return { isGitRepo: true, branch, files, worktrees }
}

async function getGitDiff(cwd, relPath) {
  const statusInfo = await getGitStatus(cwd)
  if (!statusInfo.isGitRepo) {
    return { isGitRepo: false, diff: '' }
  }

  try {
    const args = ['diff', 'HEAD', '--unified=3']
    if (relPath) args.push('--', relPath)
    let diffText = ''
    try {
      diffText = await runGitAsync(cwd, args)
    } catch {
      const fallbackArgs = ['diff', '--unified=3']
      if (relPath) fallbackArgs.push('--', relPath)
      diffText = await runGitAsync(cwd, fallbackArgs)
    }

    if (!diffText && relPath) {
      const target = statusInfo.files.find((f) => f.path === relPath)
      if (target && target.status === 'untracked') {
        const fileData = await readWorkspaceFile(cwd, relPath)
        if (fileData.kind === 'text' || fileData.kind === 'csv') {
          const lines = (fileData.content || '').split(/\r?\n/)
          diffText = [
            `diff --git a/${relPath} b/${relPath}`,
            `new file (untracked)`,
            `--- /dev/null`,
            `+++ b/${relPath}`,
            `@@ -0,0 +1,${lines.length} @@`,
            ...lines.map((l) => `+${l}`),
          ].join('\n')
        }
      }
    }

    return { isGitRepo: true, branch: statusInfo.branch, diff: diffText }
  } catch (err) {
    return { isGitRepo: true, diff: '', error: err.message }
  }
}

async function stageGitFiles(cwd, relPaths) {
  if (!relPaths || relPaths.length === 0) {
    await runGitAsync(cwd, ['add', '-A'])
  } else {
    await runGitAsync(cwd, ['add', '--', ...relPaths])
  }
  return getGitStatus(cwd)
}

async function unstageGitFiles(cwd, relPaths) {
  if (!relPaths || relPaths.length === 0) {
    await runGitAsync(cwd, ['reset', 'HEAD'])
  } else {
    await runGitAsync(cwd, ['reset', 'HEAD', '--', ...relPaths])
  }
  return getGitStatus(cwd)
}

async function discardGitFile(cwd, relPath) {
  if (!relPath) throw new Error('缺少文件路径')
  const absRoot = path.resolve(cwd)
  const absTarget = path.resolve(absRoot, relPath)
  if (!isPathInside(absRoot, absTarget)) {
    throw new Error('安全拦截：路径超出当前工作区')
  }
  const status = await getGitStatus(cwd)
  const item = status.files.find((f) => f.path === relPath)
  if (item?.status === 'untracked') {
    await fsp.unlink(absTarget)
  } else {
    await runGitAsync(cwd, ['checkout', '--', relPath])
  }
  return getGitStatus(cwd)
}

async function commitGitChanges(cwd, message) {
  const trimmed = (message || '').trim()
  if (!trimmed) throw new Error('请先输入提交说明（Commit Message）')
  const status = await getGitStatus(cwd)
  const hasStaged = status.files.some((f) => f.staged)
  if (!hasStaged) {
    await runGitAsync(cwd, ['add', '-A'])
  }
  const out = await runGitAsync(cwd, ['commit', '-m', trimmed])
  return { ok: true, output: out.trim(), status: await getGitStatus(cwd) }
}

async function createGitWorktree(cwd, branchName) {
  const safeName = (branchName || `ai-task-${Date.now().toString(36)}`)
    .replace(/[^a-zA-Z0-9/_-]/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!safeName) throw new Error('分支名无效')

  const repoName = path.basename(path.resolve(cwd))
  const parentDir = path.dirname(path.resolve(cwd))
  const worktreeDir = path.join(
    parentDir,
    `${repoName}-wt-${safeName.replace(/\//g, '-')}`,
  )

  await runGitAsync(cwd, ['worktree', 'add', '-b', safeName, worktreeDir])
  return { path: worktreeDir, branch: safeName }
}

async function removeGitWorktree(cwd, worktreePath) {
  if (!worktreePath) throw new Error('缺少 Worktree 路径')
  await runGitAsync(cwd, ['worktree', 'remove', '--force', worktreePath])
  return listGitWorktrees(cwd)
}

/**
 * 为 Arena 隔离并行编码创建安全隔离沙箱（Git 目录建独立 Worktree，非 Git 目录建轻量克隆目录）
 */
async function prepareArenaIsolatedWorkspace(baseCwd, agentId) {
  const status = await getGitStatus(baseCwd)
  const stamp = Date.now().toString(36).slice(-5)
  if (status.isGitRepo) {
    const branch = `arena/${agentId}-${stamp}`
    const wt = await createGitWorktree(baseCwd, branch)
    return { cwd: wt.path, isWorktree: true, branch: wt.branch }
  }

  // 非 Git 目录：克隆到系统临时沙箱（跳过 node_modules 等大目录）
  const tmpDir = path.join(os.tmpdir(), `ai-desk-arena-${agentId}-${stamp}`)
  await fsp.mkdir(tmpDir, { recursive: true })
  const entries = await listWorkspaceFiles(baseCwd, 600)
  for (const item of entries) {
    if (item.isDir || item.size > 2 * 1024 * 1024) continue
    const src = path.join(baseCwd, item.relPath)
    const dst = path.join(tmpDir, item.relPath)
    await fsp.mkdir(path.dirname(dst), { recursive: true })
    await fsp.copyFile(src, dst).catch(() => {})
  }
  return { cwd: tmpDir, isWorktree: false, branch: null }
}

/**
 * 完整计算 Arena 隔离工作区差异（R2-3 修复）：
 * - Git Worktree：返回 git diff HEAD + 全部 untracked 新增文件的合成 Unified Diff
 * - 非 Git 临时沙箱：使用 createTwoFilesPatch 对比主目录与隔离沙箱的新增/修改/删除文件
 */
async function diffArenaIsolatedWorkspace(baseCwd, isolatedCwd, isWorktree) {
  if (!isolatedCwd || !fs.existsSync(isolatedCwd)) {
    return { diff: '', changedFiles: [] }
  }

  if (isWorktree) {
    const status = await getGitStatus(isolatedCwd)
    const tracked = await getGitDiff(isolatedCwd)
    const parts = []
    if (tracked.diff && tracked.diff.trim()) {
      parts.push(tracked.diff.trimEnd())
    }
    const changedFiles = status.files.map((f) => f.path)
    // 把新创建的 untracked 文件也合并进统一 Diff！
    for (const f of status.files) {
      if (f.status !== 'untracked') continue
      try {
        const fileData = await readWorkspaceFile(isolatedCwd, f.path)
        if (fileData.kind === 'text' || fileData.kind === 'csv') {
          parts.push(
            createTwoFilesPatch(
              '/dev/null',
              f.path,
              '',
              fileData.content || '',
              '主工作区',
              '隔离沙箱 (新增)',
            ),
          )
        }
      } catch {
        // ignore binary/unreadable
      }
    }
    return { diff: parts.join('\n\n'), changedFiles }
  }

  // 非 Git 隔离沙箱对比主目录
  const [baseEntries, isoEntries] = await Promise.all([
    listWorkspaceFiles(baseCwd, 600),
    listWorkspaceFiles(isolatedCwd, 600),
  ])
  const baseMap = new Map(baseEntries.filter((e) => !e.isDir).map((e) => [e.relPath, e]))
  const isoMap = new Map(isoEntries.filter((e) => !e.isDir).map((e) => [e.relPath, e]))
  const allPaths = Array.from(new Set([...baseMap.keys(), ...isoMap.keys()])).sort()
  const patches = []
  const changedFiles = []

  for (const rel of allPaths) {
    const inBase = baseMap.has(rel)
    const inIso = isoMap.has(rel)
    try {
      if (!inBase && inIso) {
        const isoFile = await readWorkspaceFile(isolatedCwd, rel)
        if (isoFile.kind === 'text' || isoFile.kind === 'csv') {
          changedFiles.push(rel)
          patches.push(
            createTwoFilesPatch('/dev/null', rel, '', isoFile.content || '', '主工作区', '隔离沙箱'),
          )
        }
      } else if (inBase && !inIso) {
        const baseFile = await readWorkspaceFile(baseCwd, rel)
        if (baseFile.kind === 'text' || baseFile.kind === 'csv') {
          changedFiles.push(rel)
          patches.push(
            createTwoFilesPatch(rel, '/dev/null', baseFile.content || '', '', '主工作区', '隔离沙箱'),
          )
        }
      } else if (inBase && inIso) {
        const [bFile, iFile] = await Promise.all([
          readWorkspaceFile(baseCwd, rel),
          readWorkspaceFile(isolatedCwd, rel),
        ])
        if (
          (bFile.kind === 'text' || bFile.kind === 'csv') &&
          (iFile.kind === 'text' || iFile.kind === 'csv') &&
          bFile.content !== iFile.content
        ) {
          changedFiles.push(rel)
          patches.push(
            createTwoFilesPatch(rel, rel, bFile.content || '', iFile.content || '', '主工作区', '隔离沙箱'),
          )
        }
      }
    } catch {
      // skip binary or unreadable
    }
  }

  return { diff: patches.join('\n\n'), changedFiles }
}

/**
 * 清理 Arena 临时隔离 Worktree / 沙箱目录，防止残留孤儿分支或临时目录
 */
async function cleanupArenaIsolatedWorkspace(baseCwd, isolatedCwd, isWorktree) {
  if (!isolatedCwd || !fs.existsSync(isolatedCwd)) return { ok: true }
  if (isWorktree) {
    let branchToDelete = null
    try {
      const wts = await listGitWorktrees(baseCwd)
      const normIso = path.resolve(isolatedCwd).toLowerCase()
      const hit = wts.find((w) => path.resolve(w.path).toLowerCase() === normIso)
      if (hit?.branch && hit.branch.startsWith('arena/')) {
        branchToDelete = hit.branch
      }
    } catch {
      // ignore
    }
    try {
      await removeGitWorktree(baseCwd, isolatedCwd)
    } catch {
      // best effort
    }
    if (branchToDelete) {
      await runGitAsync(baseCwd, ['branch', '-D', branchToDelete]).catch(() => {})
    }
    return { ok: true }
  }

  // 非 Git 沙箱：仅允许清理 os.tmpdir() 下带有 ai-desk-arena- 前缀的目录
  const resolvedIso = path.resolve(isolatedCwd)
  const baseName = path.basename(resolvedIso)
  if (isPathInside(os.tmpdir(), resolvedIso) && baseName.startsWith('ai-desk-arena-')) {
    await fsp.rm(resolvedIso, { recursive: true, force: true }).catch(() => {})
  }
  return { ok: true }
}

/**
 * 将 Arena 隔离编码胜出者的修改应用回真实主工作区（同时支持 Git untracked 与非 Git 沙箱）
 */
async function applyArenaWinnerToWorkspace(baseCwd, isolatedCwd, isWorktree) {
  if (isWorktree) {
    const status = await getGitStatus(isolatedCwd)
    if (status.files.length === 0) {
      return { ok: true, appliedFiles: 0, note: '该选手未改动工作区文件' }
    }
    let copied = 0
    for (const f of status.files) {
      const src = path.resolve(isolatedCwd, f.path)
      const dst = path.resolve(baseCwd, f.path)
      if (!isPathInside(isolatedCwd, src) || !isPathInside(baseCwd, dst)) continue
      if (f.status === 'deleted') {
        await fsp.unlink(dst).catch(() => {})
        copied++
      } else if (fs.existsSync(src)) {
        await fsp.mkdir(path.dirname(dst), { recursive: true })
        await fsp.copyFile(src, dst)
        copied++
      }
    }
    return { ok: true, appliedFiles: copied }
  }

  const [baseFiles, isolatedFiles] = await Promise.all([
    listWorkspaceFiles(baseCwd, 600),
    listWorkspaceFiles(isolatedCwd, 600),
  ])
  const isoSet = new Set(isolatedFiles.filter((f) => !f.isDir).map((f) => f.relPath))
  let copied = 0
  for (const f of isolatedFiles) {
    if (f.isDir) continue
    const src = path.resolve(isolatedCwd, f.relPath)
    const dst = path.resolve(baseCwd, f.relPath)
    if (!isPathInside(isolatedCwd, src) || !isPathInside(baseCwd, dst)) continue
    let same = false
    if (fs.existsSync(dst)) {
      try {
        const [b1, b2] = await Promise.all([fsp.readFile(src), fsp.readFile(dst)])
        same = b1.equals(b2)
      } catch {
        same = false
      }
    }
    if (!same) {
      await fsp.mkdir(path.dirname(dst), { recursive: true })
      await fsp.copyFile(src, dst)
      copied++
    }
  }
  for (const bf of baseFiles) {
    if (bf.isDir || isoSet.has(bf.relPath)) continue
    const dst = path.resolve(baseCwd, bf.relPath)
    if (isPathInside(baseCwd, dst) && fs.existsSync(dst)) {
      await fsp.unlink(dst).catch(() => {})
      copied++
    }
  }
  return { ok: true, appliedFiles: copied }
}

// --- 统一规则与精准 MCP 矩阵扫描（含精确配置文件路径与 disabled/command 解析） ---

function parseTomlMcpServers(tomlText, configPath) {
  const servers = []
  const lines = tomlText.split(/\r?\n/)
  let current = null

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    const secMatch = line.match(/^\[mcp_servers\.([^\]]+)\]$/)
    if (secMatch) {
      const name = secMatch[1].trim().replace(/^["']|["']$/g, '')
      if (!name.includes('.')) {
        current = {
          name,
          source: 'Codex (~/.codex/config.toml)',
          configPath,
          cli: 'codex',
          command: 'configured',
          disabled: false,
        }
        servers.push(current)
      } else {
        current = null
      }
      continue
    }

    if (line.startsWith('[')) {
      current = null
      continue
    }

    if (current) {
      const cmdMatch = line.match(/^(?:command|url)\s*=\s*["']([^"']+)["']/)
      if (cmdMatch) current.command = cmdMatch[1]
      const disMatch = line.match(/^disabled\s*=\s*(true|false)/)
      if (disMatch) current.disabled = disMatch[1] === 'true'
      const enMatch = line.match(/^enabled\s*=\s*(true|false)/)
      if (enMatch) current.disabled = enMatch[1] === 'false'
    }
  }
  return servers
}

function parseJsonMcpServers(filePath, sourceLabel, cli) {
  if (!fs.existsSync(filePath)) return []
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    const map = data.mcpServers || data.servers || {}
    return Object.entries(map).map(([name, cfg]) => ({
      name,
      source: sourceLabel,
      configPath: filePath,
      cli,
      command: cfg?.command || cfg?.url || cfg?.serverUrl || 'configured',
      disabled: Boolean(cfg?.disabled),
    }))
  } catch {
    return []
  }
}

function inspectGovernance(cwd) {
  const home = os.homedir()
  const ruleCandidates = [
    { name: 'AGENTS.md', scope: '通用多代理规则（Codex / AGY / 通用）' },
    { name: 'CLAUDE.md', scope: 'Claude Code 项目规则' },
    { name: 'GEMINI.md', scope: 'Gemini / AGY 项目规则' },
  ]

  const rules = ruleCandidates.map((item) => {
    const absPath = cwd ? path.join(cwd, item.name) : ''
    const exists = Boolean(absPath && fs.existsSync(absPath))
    let content = ''
    if (exists) {
      try {
        content = fs.readFileSync(absPath, 'utf8').slice(0, 80000)
      } catch {
        content = ''
      }
    }
    return { ...item, path: absPath, exists, content }
  })

  const configFiles = [
    {
      cli: 'agy',
      label: 'AGY / Gemini',
      path: path.join(home, '.gemini', 'config', 'mcp_config.json'),
    },
    {
      cli: 'gemini',
      label: 'Gemini CLI',
      path: path.join(home, '.gemini', 'settings.json'),
    },
    {
      cli: 'claude',
      label: 'Claude Code',
      path: path.join(home, '.claude.json'),
    },
    {
      cli: 'codex',
      label: 'Codex CLI',
      path: path.join(home, '.codex', 'config.toml'),
    },
    ...(cwd
      ? [{ cli: 'workspace', label: '当前工作区', path: path.join(cwd, '.mcp.json') }]
      : []),
  ].map((c) => ({ ...c, exists: fs.existsSync(c.path) }))

  const mcpServers = [
    ...parseJsonMcpServers(
      path.join(home, '.gemini', 'config', 'mcp_config.json'),
      'AGY / Gemini (~/.gemini/config/mcp_config.json)',
      'agy',
    ),
    ...parseJsonMcpServers(
      path.join(home, '.gemini', 'settings.json'),
      'Gemini CLI (~/.gemini/settings.json)',
      'gemini',
    ),
    ...parseJsonMcpServers(
      path.join(home, '.claude.json'),
      'Claude Code (~/.claude.json)',
      'claude',
    ),
    ...(cwd
      ? parseJsonMcpServers(
          path.join(cwd, '.mcp.json'),
          '当前工作区 (.mcp.json)',
          'workspace',
        )
      : []),
  ]

  const codexToml = path.join(home, '.codex', 'config.toml')
  if (fs.existsSync(codexToml)) {
    try {
      mcpServers.push(...parseTomlMcpServers(fs.readFileSync(codexToml, 'utf8'), codexToml))
    } catch {
      // ignore
    }
  }

  return { rules, mcpServers, configFiles }
}

function saveRuleFile(cwd, fileName, content) {
  const allowed = new Set(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'])
  if (!allowed.has(fileName)) {
    throw new Error('仅允许编辑 AGENTS.md / CLAUDE.md / GEMINI.md')
  }
  if (!cwd || !fs.existsSync(cwd)) {
    throw new Error('工作目录不存在')
  }
  const absPath = path.resolve(cwd, fileName)
  if (!isPathInside(cwd, absPath)) {
    throw new Error('安全拦截：路径非法')
  }
  fs.writeFileSync(absPath, content ?? '', 'utf8')
  return { ok: true, path: absPath }
}

module.exports = {
  listWorkspaceFiles,
  readWorkspaceFile,
  saveWorkspaceFile,
  getGitStatus,
  getGitDiff,
  stageGitFiles,
  unstageGitFiles,
  discardGitFile,
  commitGitChanges,
  listGitWorktrees,
  createGitWorktree,
  removeGitWorktree,
  prepareArenaIsolatedWorkspace,
  diffArenaIsolatedWorkspace,
  applyArenaWinnerToWorkspace,
  cleanupArenaIsolatedWorkspace,
  inspectGovernance,
  saveRuleFile,
}
