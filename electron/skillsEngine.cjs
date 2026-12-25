const { execFile } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const cliRunner = require('./cliRunner.cjs')
const { isPathSameOrInside } = require('./pathSafety.cjs')
const systemProxy = require('./systemProxy.cjs')

function parseFrontmatter(markdown) {
  const raw = String(markdown || '')
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return { name: '', description: '' }

  const block = match[1]
  const lines = block.split(/\r?\n/)
  let name = ''
  let description = ''
  let capturingDesc = false
  const descLines = []

  for (const line of lines) {
    if (capturingDesc) {
      if (/^\s+/.test(line)) {
        descLines.push(line.trim())
        continue
      } else {
        capturingDesc = false
      }
    }
    const nameMatch = line.match(/^name\s*:\s*(.+)$/i)
    if (nameMatch) {
      name = nameMatch[1].trim().replace(/^["']|["']$/g, '')
      continue
    }
    const descMatch = line.match(/^description\s*:\s*(.*)$/i)
    if (descMatch) {
      const val = descMatch[1].trim()
      if (!val || val === '>' || val === '|' || val === '>-' || val === '|-') {
        capturingDesc = true
      } else {
        description = val.replace(/^["']|["']$/g, '')
      }
    }
  }

  if (!description && descLines.length > 0) {
    description = descLines.join(' ').trim()
  }
  return { name, description }
}

function getSkillSearchRoots(cwd) {
  const home = os.homedir()
  const roots = []

  if (cwd && fs.existsSync(cwd)) {
    roots.push(
      { dir: path.join(cwd, '.agents', 'skills'), source: '工作区', scope: 'workspace' },
      { dir: path.join(cwd, '.gemini', 'skills'), source: '工作区 (AGY)', scope: 'workspace' },
      { dir: path.join(cwd, '.claude', 'skills'), source: '工作区 (Claude)', scope: 'workspace' },
    )
  }

  roots.push(
    { dir: path.join(home, '.gemini', 'config', 'skills'), source: 'AGY 技能', scope: 'agy' },
    { dir: path.join(home, '.agents', 'skills'), source: '共享技能库', scope: 'shared' },
    { dir: path.join(home, '.codex', 'skills'), source: 'Codex 技能', scope: 'codex' },
    { dir: path.join(home, '.claude', 'skills'), source: 'Claude 技能', scope: 'claude' },
  )

  // 自动扫描已安装的官方/第三方插件自带技能（如 github / chrome-devtools-plugin / pstack）
  const pluginsRoot = path.join(home, '.gemini', 'config', 'plugins')
  if (fs.existsSync(pluginsRoot)) {
    try {
      const pluginDirs = fs.readdirSync(pluginsRoot, { withFileTypes: true })
      for (const pd of pluginDirs) {
        if (!pd.isDirectory()) continue
        const pSkills = path.join(pluginsRoot, pd.name, 'skills')
        if (fs.existsSync(pSkills)) {
          roots.push({
            dir: pSkills,
            source: `插件 · ${pd.name}`,
            scope: 'plugin',
            pluginName: pd.name,
          })
        }
      }
    } catch {
      // ignore
    }
  }

  return roots
}

function scanSkillsInRoot(rootInfo) {
  const results = []
  if (!fs.existsSync(rootInfo.dir)) return results

  let entries
  try {
    entries = fs.readdirSync(rootInfo.dir, { withFileTypes: true })
  } catch {
    return results
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('.')) continue // 跳过 .system 等内部目录
    const skillDir = path.join(rootInfo.dir, entry.name)
    const skillMd = path.join(skillDir, 'SKILL.md')
    if (!fs.existsSync(skillMd)) continue

    try {
      const st = fs.statSync(skillMd)
      const head = fs.readFileSync(skillMd, 'utf8').slice(0, 4096)
      const fm = parseFrontmatter(head)
      const name = fm.name || entry.name
      const description =
        fm.description ||
        head
          .replace(/^---[\s\S]*?---/, '')
          .split(/\r?\n/)
          .map((l) => l.replace(/^#+\s*/, '').trim())
          .find((l) => l.length > 6) ||
        '本地技能模块'

      results.push({
        id: `${rootInfo.scope}:${rootInfo.pluginName || ''}:${entry.name}`,
        slug: entry.name,
        name,
        description: description.slice(0, 260),
        source: rootInfo.source,
        scope: rootInfo.scope,
        pluginName: rootInfo.pluginName || null,
        path: skillMd,
        dir: skillDir,
        size: st.size,
      })
    } catch {
      // ignore unreadable skill
    }
  }

  return results
}

/**
 * 扫描本机所有已安装的 Skills（工作区 + AGY + ~/.agents + Codex + Claude + 已装插件技能）
 */
function listAllSkills(cwd = '') {
  const roots = getSkillSearchRoots(cwd)
  const all = []
  const seenPath = new Set()

  for (const r of roots) {
    for (const item of scanSkillsInRoot(r)) {
      const norm = path.resolve(item.path).toLowerCase()
      if (seenPath.has(norm)) continue
      seenPath.add(norm)
      all.push(item)
    }
  }

  // 优先级排序：工作区 > AGY 技能 > 共享技能 > Codex > 插件技能
  const order = { workspace: 0, agy: 1, shared: 2, codex: 3, claude: 4, plugin: 5 }
  all.sort((a, b) => {
    const oa = order[a.scope] ?? 9
    const ob = order[b.scope] ?? 9
    if (oa !== ob) return oa - ob
    return a.name.localeCompare(b.name)
  })
  return all
}

function isAllowedSkillPath(targetPath, cwd = '') {
  if (!targetPath || typeof targetPath !== 'string') return false
  const resolved = path.resolve(targetPath)
  const roots = getSkillSearchRoots(cwd)
  for (const r of roots) {
    if (fs.existsSync(r.dir) && isPathSameOrInside(r.dir, resolved)) {
      return true
    }
  }
  return false
}

function readSkillContent(skillPath, cwd = '') {
  if (!isAllowedSkillPath(skillPath, cwd)) {
    throw new Error('越权拒绝：该路径不在本机已授权技能目录内')
  }
  if (!fs.existsSync(skillPath)) {
    throw new Error('技能文件不存在')
  }
  const content = fs.readFileSync(skillPath, 'utf8')
  return {
    path: path.resolve(skillPath),
    content,
    size: Buffer.byteLength(content, 'utf8'),
  }
}

function saveSkillContent(skillPath, content, cwd = '') {
  if (!isAllowedSkillPath(skillPath, cwd)) {
    throw new Error('越权拒绝：仅允许保存本机技能目录内的 SKILL.md')
  }
  const resolved = path.resolve(skillPath)
  if (!resolved.toLowerCase().endsWith('skill.md')) {
    throw new Error('仅支持编辑 SKILL.md 文件')
  }
  fs.writeFileSync(resolved, String(content ?? ''), 'utf8')
  return { ok: true, path: resolved }
}

function findSkillByNameOrPath(query, cwd = '') {
  const all = listAllSkills(cwd)
  const q = String(query || '').trim().toLowerCase()
  if (!q) return null
  return (
    all.find((s) => s.path.toLowerCase() === q) ||
    all.find((s) => s.slug.toLowerCase() === q) ||
    all.find((s) => s.name.toLowerCase() === q) ||
    all.find((s) => s.slug.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)) ||
    null
  )
}

/**
 * 读取并拼接用户选中的 Skills 内容，供跨引擎注入（让 Codex / Claude / Gemini API 都能复用 AGY 全套 Skill！）
 */
function buildSkillsPromptBundle(skillRefs = [], cwd = '') {
  if (!Array.isArray(skillRefs) || skillRefs.length === 0) return ''
  const blocks = []
  let totalChars = 0
  const MAX_TOTAL_CHARS = 24000

  for (const ref of skillRefs) {
    const query = typeof ref === 'string' ? ref : ref?.path || ref?.slug || ref?.name
    const skill = findSkillByNameOrPath(query, cwd)
    if (!skill) continue
    try {
      const full = fs.readFileSync(skill.path, 'utf8')
      const budget = Math.max(0, MAX_TOTAL_CHARS - totalChars)
      if (budget < 400) break
      const clipped =
        full.length > budget
          ? `${full.slice(0, budget)}\n\n...(Skill 正文已按上下文预算截断，完整文件路径：${skill.path})`
          : full
      totalChars += clipped.length
      blocks.push(
        `### Active Skill: ${skill.name} (${skill.source})\n- File: ${skill.path}\n- Skill Directory: ${skill.dir}\n\n${clipped}`,
      )
    } catch {
      // ignore
    }
  }

  if (blocks.length === 0) return ''
  return `[AI Desk Activated Skills — Follow these official SKILL.md instructions strictly]\n\n${blocks.join('\n\n---\n\n')}`
}

async function runAgySubcommand(args, timeoutMs = 15000) {
  const agents = await cliRunner.checkAllAgents()
  const agy = agents.find((a) => a.id === 'agy')
  if (!agy?.available || !agy.path) {
    return { ok: false, stdout: '', stderr: '本机未检测到 agy CLI' }
  }
  return new Promise((resolve) => {
    execFile(
      agy.path,
      args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
        env: systemProxy.buildCliEnv(),
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: stdout || '',
          stderr: stderr || (err ? err.message : ''),
        })
      },
    )
  })
}

/**
 * 解析 `agy plugin list` 真实输出，支持界面一键查看与启停
 */
async function listAgyPlugins() {
  const res = await runAgySubcommand(['plugin', 'list'])
  if (!res.ok && !res.stdout.trim()) {
    return { available: false, error: res.stderr.trim() || '查询插件失败', plugins: [] }
  }

  const plugins = []
  let current = null
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    const headerMatch = rawLine.match(/^-\s+([^\s(]+)\s+\((enabled|disabled)(?:,\s*([^)]+))?\)/i)
    if (headerMatch) {
      current = {
        name: headerMatch[1].trim(),
        enabled: headerMatch[2].toLowerCase() === 'enabled',
        version: (headerMatch[3] || '').trim() || null,
        source: '',
        components: '',
      }
      plugins.push(current)
      continue
    }
    if (current) {
      const srcMatch = rawLine.match(/^\s+Source:\s*(.+)$/i)
      if (srcMatch) current.source = srcMatch[1].trim()
      const compMatch = rawLine.match(/^\s+Components:\s*(.+)$/i)
      if (compMatch) current.components = compMatch[1].trim()
    }
  }

  return { available: true, plugins }
}

async function toggleAgyPlugin(name, enabled) {
  const safeName = String(name || '').trim()
  if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) {
    throw new Error('非法的插件名称')
  }
  const action = enabled ? 'enable' : 'disable'
  const res = await runAgySubcommand(['plugin', action, safeName])
  return {
    ok: res.ok,
    message: (res.stdout || res.stderr || '').trim(),
    list: await listAgyPlugins(),
  }
}

/**
 * 解析 `agy mcp list` 真实输出，支持界面一键启停官方 MCP 服务
 */
async function listAgyMcpServers() {
  const res = await runAgySubcommand(['mcp', 'list'])
  if (!res.ok && !res.stdout.trim()) {
    return { available: false, error: res.stderr.trim() || '查询 MCP 失败', servers: [] }
  }

  const servers = []
  const lines = res.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  for (const line of lines) {
    if (/^NAME\s+TYPE\s+STATUS/i.test(line)) continue
    if (/^No MCP servers/i.test(line)) continue
    const parts = line.split(/\s{2,}/)
    if (parts.length >= 3) {
      servers.push({
        name: parts[0],
        type: parts[1],
        enabled: parts[2].toLowerCase() === 'enabled',
        status: parts[2],
        command: parts.slice(3).join(' '),
      })
    }
  }

  return { available: true, servers }
}

async function toggleAgyMcpServer(name, enabled) {
  const safeName = String(name || '').trim()
  if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) {
    throw new Error('非法的 MCP 服务名称')
  }
  const action = enabled ? 'enable' : 'disable'
  const res = await runAgySubcommand(['mcp', action, safeName])
  return {
    ok: res.ok,
    message: (res.stdout || res.stderr || '').trim(),
    list: await listAgyMcpServers(),
  }
}

module.exports = {
  listAllSkills,
  readSkillContent,
  saveSkillContent,
  findSkillByNameOrPath,
  buildSkillsPromptBundle,
  listAgyPlugins,
  toggleAgyPlugin,
  listAgyMcpServers,
  toggleAgyMcpServer,
}
