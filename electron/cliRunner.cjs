const { execFile, spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const store = require('./store.cjs')
const geminiApi = require('./geminiApi.cjs')
const systemProxy = require('./systemProxy.cjs')
const agyAcpEngine = require('./agyAcpEngine.cjs')
const kiroAcpEngine = require('./kiroAcpEngine.cjs')
const cloudDriveEngine = require('./cloudDriveEngine.cjs')

const BUILTIN_AGENTS = ['agy', 'codex', 'claude', 'gemini', 'kiro']
const activeRuns = new Map()
const binCache = new Map()
const modelsCache = new Map()
let cachedNodeExe = null

function stripAnsi(str) {
  // eslint-disable-next-line no-control-regex
  return String(str || '').replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
}

function findExecutableAsync(names) {
  const locator = process.platform === 'win32' ? 'where.exe' : 'which'
  return new Promise((resolve) => {
    let idx = 0
    function next() {
      if (idx >= names.length) return resolve(null)
      const name = names[idx++]
      execFile(
        locator,
        [name],
        { timeout: 4000, windowsHide: true, encoding: 'utf8' },
        (err, stdout) => {
          if (!err && stdout) {
            const first = stdout
              .split(/\r?\n/)
              .map((l) => l.trim())
              .find(Boolean)
            if (first) return resolve(first)
          }
          next()
        },
      )
    }
    next()
  })
}

async function getSystemNodePath() {
  if (cachedNodeExe) return cachedNodeExe
  cachedNodeExe = (await findExecutableAsync(['node.exe', 'node'])) || 'node'
  return cachedNodeExe
}

/**
 * 解析 Windows npm .cmd 包装脚本，直接提取底层原生 .exe 或 node + .js 入口
 */
async function unwrapWindowsCmdShim(cmdPath) {
  if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(cmdPath)) {
    return { command: cmdPath, prefixArgs: [], runtimeKind: 'native-exe' }
  }
  try {
    const content = fs.readFileSync(cmdPath, 'utf8')
    const dp0 = path.dirname(cmdPath)

    const exeMatch = content.match(/"%dp0%\\([^"]+\.exe)"/i)
    if (exeMatch) {
      const resolvedExe = path.join(dp0, exeMatch[1])
      if (fs.existsSync(resolvedExe)) {
        return { command: resolvedExe, prefixArgs: [], runtimeKind: 'native-exe' }
      }
    }

    const jsMatch = content.match(/"%dp0%\\([^"]+\.(?:c?js|mjs))"/i)
    if (jsMatch) {
      const resolvedJs = path.join(dp0, jsMatch[1])
      if (fs.existsSync(resolvedJs)) {
        const nodePath = await getSystemNodePath()
        return {
          command: nodePath,
          prefixArgs: [resolvedJs],
          runtimeKind: 'node-script',
        }
      }
    }
  } catch {
    // fallback
  }
  return {
    command: process.env.ComSpec || 'cmd.exe',
    prefixArgs: ['/d', '/s', '/c', cmdPath],
    runtimeKind: 'cmd-shim',
  }
}

async function findAgentBinary(agentId, bypassCache = false) {
  if (!bypassCache && binCache.has(agentId)) {
    return binCache.get(agentId)
  }

  // 支持用户注册的自定义 ACP 智能体
  const customAcp = store.loadCustomAcpAgents().find((a) => a.id === agentId)
  if (customAcp) {
    const resolved = path.isAbsolute(customAcp.command)
      ? fs.existsSync(customAcp.command)
        ? customAcp.command
        : null
      : await findExecutableAsync(
          process.platform === 'win32'
            ? [`${customAcp.command}.exe`, `${customAcp.command}.cmd`, customAcp.command]
            : [customAcp.command],
        )
    if (!resolved) {
      binCache.set(agentId, null)
      return null
    }
    const unwrapped = await unwrapWindowsCmdShim(resolved)
    const entry = {
      resolvedPath: resolved,
      ...unwrapped,
      isAcp: true,
      acpArgs: Array.isArray(customAcp.args) ? customAcp.args : [],
    }
    binCache.set(agentId, entry)
    return entry
  }

  const candidates =
    process.platform === 'win32'
      ? agentId === 'agy'
        ? ['agy.exe', 'agy']
        : [`${agentId}.cmd`, `${agentId}.exe`, agentId]
      : [agentId]
  const resolved = await findExecutableAsync(candidates)
  if (!resolved) {
    binCache.set(agentId, null)
    return null
  }
  const unwrapped = await unwrapWindowsCmdShim(resolved)
  const entry = { resolvedPath: resolved, ...unwrapped, isAcp: false }
  binCache.set(agentId, entry)
  return entry
}

function parseRateLimitInfo(message) {
  if (!message) return null
  const lower = message.toLowerCase()
  const isQuotaError =
    lower.includes('usage limit') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('too many requests') ||
    lower.includes('429')
  if (!isQuotaError) return null

  let resetAt = null
  let resetLabel = null

  const dateMatch = message.match(
    /try again at ([A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\s+\d{1,2}:\d{2}\s*(?:AM|PM))/i,
  )
  if (dateMatch) {
    resetLabel = dateMatch[1]
    const normalized = dateMatch[1].replace(/(\d+)(st|nd|rd|th)/i, '$1')
    const parsed = Date.parse(normalized)
    if (!Number.isNaN(parsed)) resetAt = parsed
  }

  if (!resetAt) {
    // 兼容 "Resets in 1m50s" / "Resets in 2h15m" 紧凑倒计时格式
    const compactMatch = message.match(
      /resets?\s+in\s+(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?!s))?\s*(?:(\d+)\s*s)?/i,
    )
    if (compactMatch && (compactMatch[1] || compactMatch[2] || compactMatch[3])) {
      const h = Number(compactMatch[1] || 0)
      const m = Number(compactMatch[2] || 0)
      const s = Number(compactMatch[3] || 0)
      const totalMs = (h * 3600 + m * 60 + s) * 1000
      if (totalMs > 0) {
        resetAt = Date.now() + totalMs
        resetLabel = [h ? `${h}h` : '', m ? `${m}m` : '', s ? `${s}s` : ''].filter(Boolean).join('')
      }
    }
  }

  if (!resetAt) {
    const relMatch = message.match(/(\d+)\s*(second|minute|min|hour|hr)s?/i)
    if (relMatch) {
      const amount = Number(relMatch[1])
      const unit = relMatch[2].toLowerCase()
      const multiplier = unit.startsWith('s')
        ? 1000
        : unit.startsWith('m')
          ? 60 * 1000
          : 3600 * 1000
      resetAt = Date.now() + amount * multiplier
      resetLabel = `${amount} ${unit}`
    }
  }

  return {
    limited: true,
    reason: message.trim().slice(0, 260),
    resetAt,
    resetLabel,
  }
}

async function checkAllAgents(bypassCache = false) {
  const healthMap = store.loadHealthMap()
  const results = await Promise.all(
    BUILTIN_AGENTS.map(async (id) => {
      if (id === 'gemini' && geminiApi.hasGeminiApiKey()) {
        const health = healthMap[id] || {}
        const isStillLimited =
          Boolean(health.rateLimited) &&
          (!health.resetAt || health.resetAt > Date.now())
        return {
          id,
          available: true,
          path: 'process.env.GEMINI_API_KEY',
          runtimeKind: 'api-direct',
          version: 'Gemini API 直连 (GEMINI_API_KEY)',
          lastLatencyMs: health.lastLatencyMs || null,
          lastStatus: isStillLimited ? 'rate_limited' : health.lastStatus === 'error' ? 'error' : 'ready',
          lastMessage: health.lastMessage || null,
          rateLimited: isStillLimited,
          resetAt: isStillLimited ? health.resetAt || null : null,
          resetLabel: isStillLimited ? health.resetLabel || null : null,
        }
      }

      if (id === 'kiro') {
        const info = kiroAcpEngine.detectKiroInstallation(bypassCache)
        const health = healthMap[id] || {}
        const isStillLimited =
          Boolean(health.rateLimited) &&
          (!health.resetAt || health.resetAt > Date.now())
        return {
          id,
          available: Boolean(info.available),
          path: info.path || null,
          runtimeKind: info.available ? 'node-script' : null,
          version: health.version || info.version || null,
          lastLatencyMs: health.lastLatencyMs || null,
          lastStatus: isStillLimited
            ? 'rate_limited'
            : health.lastStatus || (info.available ? 'ready' : 'missing'),
          lastMessage: health.lastMessage || null,
          rateLimited: isStillLimited,
          resetAt: isStillLimited ? health.resetAt || null : null,
          resetLabel: isStillLimited ? health.resetLabel || null : null,
        }
      }

      const bin = await findAgentBinary(id, bypassCache)
      const health = healthMap[id] || {}
      const isStillLimited =
        Boolean(health.rateLimited) &&
        (!health.resetAt || health.resetAt > Date.now())

      return {
        id,
        available: Boolean(bin),
        path: bin?.resolvedPath || null,
        runtimeKind: bin?.runtimeKind || null,
        version: health.version || null,
        lastLatencyMs: health.lastLatencyMs || null,
        lastStatus: health.lastStatus || (bin ? 'ready' : 'missing'),
        lastMessage: health.lastMessage || null,
        rateLimited: isStillLimited,
        resetAt: isStillLimited ? health.resetAt || null : null,
        resetLabel: isStillLimited ? health.resetLabel || null : null,
      }
    }),
  )
  return results
}

function probeVersionAsync(bin) {
  return new Promise((resolve) => {
    if (!bin) return resolve(null)
    execFile(
      bin.command,
      [...bin.prefixArgs, '--version'],
      { timeout: 5000, windowsHide: true, encoding: 'utf8' },
      (err, stdout, stderr) => {
        const text = stripAnsi((stdout || '') + '\n' + (stderr || '')).trim()
        if (err && !text) return resolve(null)
        const firstLine = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l && !l.startsWith('Warning:'))
        resolve(firstLine ? firstLine.slice(0, 80) : null)
      },
    )
  })
}

async function diagnoseAgents() {
  binCache.clear()
  kiroAcpEngine.clearDiscoveryCache()
  const base = await checkAllAgents(true)
  return Promise.all(
    base.map(async (item) => {
      if (!item.available) return item
      if (item.id === 'gemini' && item.runtimeKind === 'api-direct') {
        return { ...item, version: 'Gemini API 直连 (GEMINI_API_KEY)' }
      }
      if (item.id === 'kiro') {
        const diag = await kiroAcpEngine.diagnoseKiro()
        if (diag?.version) {
          store.updateAgentHealth('kiro', { version: diag.version })
        }
        return { ...item, version: diag?.version || item.version }
      }
      const bin = await findAgentBinary(item.id)
      const version = await probeVersionAsync(bin)
      if (version) {
        store.updateAgentHealth(item.id, { version })
      }
      return { ...item, version: version || item.version }
    }),
  )
}

function buildMultimodalPrompt(agentId, rawPrompt, attachments = []) {
  if (!attachments || attachments.length === 0) {
    return { finalPrompt: rawPrompt, imagePaths: [] }
  }

  const imagePaths = attachments
    .filter((a) => a.kind === 'image' && a.path && fs.existsSync(a.path))
    .map((a) => a.path)

  const lines = []
  if (agentId === 'codex') {
    const nonImages = attachments.filter((a) => a.kind !== 'image')
    if (nonImages.length > 0) {
      lines.push('[Attached local files — inspect directly if needed]')
      for (const f of nonImages) {
        lines.push(`- (${f.kind}) ${f.name}: ${f.path}`)
      }
    }
  } else {
    lines.push('[Attached multimodal files/images/PDF/audio — read/inspect these local paths directly]')
    for (const a of attachments) {
      lines.push(`- (${a.kind}) ${a.name}: ${a.path}`)
    }
  }

  if (lines.length === 0) {
    return { finalPrompt: rawPrompt, imagePaths }
  }

  return {
    finalPrompt: `${lines.join('\n')}\n\n${rawPrompt}`,
    imagePaths,
  }
}

/**
 * 防止 Windows CreateProcessW 32KB 命令行长度上限导致 agy 大 Diff/交接包崩溃：
 * 当 prompt 超过 12KB 时自动落盘到临时文件并让 agy 直接读取，结束后立即清理
 */
function guardLargeArgPrompt(finalPrompt) {
  if (finalPrompt.length <= 12000) {
    return { argPrompt: finalPrompt, tempFile: null }
  }
  const tmpFile = path.join(
    store.getTmpDir(),
    `prompt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.md`,
  )
  fs.writeFileSync(tmpFile, finalPrompt, 'utf8')
  return {
    argPrompt: `请立即读取并严格执行此临时提示词文件中的完整指令与上下文（不要复述文件路径）：${tmpFile}`,
    tempFile: tmpFile,
  }
}

/**
 * 动态发现每个本机 CLI 真实可用的模型列表与思考强度（零编造）：
 * - agy: 实时调用 `agy models` 并按模型家族折叠出低/中/高/极高档位
 * - codex: 读取 `~/.codex/models_cache.json` 与 `~/.codex/config.toml`
 * - claude: 返回官方 CLI 支持的模型别名 + `--effort` 档位
 * - gemini: 实时调用 `gemini --list-models`
 */
async function listAgentModels(agentId, forceRefresh = false) {
  if (!forceRefresh && modelsCache.has(agentId)) {
    return modelsCache.get(agentId)
  }

  const catalog = await fetchAgentModelsUncached(agentId)
  // 仅缓存非空模型列表，避免偶发超时把空列表锁死在缓存里
  if (catalog.models && catalog.models.length > 0) {
    modelsCache.set(agentId, catalog)
  }
  return catalog
}

async function fetchAgentModelsUncached(agentId) {
  if (agentId === 'agy') {
    const bin = await findAgentBinary('agy')
    if (!bin) return { agentId, defaultModel: null, defaultEffort: 'high', models: [] }

    const raw = await new Promise((resolve) => {
      execFile(
        bin.command,
        [...bin.prefixArgs, 'models'],
        {
          timeout: 25000,
          windowsHide: true,
          encoding: 'utf8',
          env: systemProxy.buildCliEnv(),
        },
        (_err, stdout) => resolve(stdout || ''),
      )
    })

    // 解析形如: gemini-4-neon-xhigh\tGemini Neon (XHigh)
    const familyMap = new Map()
    const EFFORT_TAG_MAP = {
      low: 'low',
      medium: 'medium',
      high: 'high',
      xhigh: 'xhigh',
      max: 'max',
    }

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || !trimmed.includes('\t')) continue
      const [idRaw, labelRaw] = trimmed.split('\t')
      const id = idRaw.trim()
      const label = (labelRaw || id).trim()
      const effortMatch = label.match(/^(.+?)\s*\((Low|Medium|High|XHigh|Max)\)$/i)
      if (effortMatch) {
        const familyName = effortMatch[1].trim()
        const effortKey = EFFORT_TAG_MAP[effortMatch[2].toLowerCase()]
        let entry = familyMap.get(familyName)
        if (!entry) {
          entry = {
            id: id,
            label: familyName,
            efforts: [],
            effortModelIds: {},
          }
          familyMap.set(familyName, entry)
        }
        if (effortKey && !entry.efforts.includes(effortKey)) {
          entry.efforts.push(effortKey)
          entry.effortModelIds[effortKey] = id
        }
      } else {
        familyMap.set(label, {
          id,
          label,
          efforts: [],
          effortModelIds: {},
        })
      }
    }

    const order = ['low', 'medium', 'high', 'xhigh', 'max']
    const models = Array.from(familyMap.values()).map((m) => ({
      ...m,
      efforts: m.efforts.sort((a, b) => order.indexOf(a) - order.indexOf(b)),
      id:
        m.effortModelIds?.xhigh ||
        m.effortModelIds?.high ||
        m.effortModelIds?.medium ||
        m.id,
    }))

    return {
      agentId: 'agy',
      defaultModel: models[0]?.id || null,
      defaultEffort: models[0]?.efforts.includes('xhigh') ? 'xhigh' : 'high',
      models,
    }
  }

  if (agentId === 'codex') {
    const home = os.homedir()
    let defaultModel = null
    let defaultEffort = 'medium'

    const tomlPath = path.join(home, '.codex', 'config.toml')
    if (fs.existsSync(tomlPath)) {
      try {
        const text = fs.readFileSync(tomlPath, 'utf8')
        const mMatch = text.match(/^\s*model\s*=\s*["']([^"']+)["']/m)
        if (mMatch) defaultModel = mMatch[1]
        const eMatch = text.match(/^\s*model_reasoning_effort\s*=\s*["']([^"']+)["']/m)
        if (eMatch) defaultEffort = eMatch[1]
      } catch {
        // ignore
      }
    }

    const models = []
    const cachePath = path.join(home, '.codex', 'models_cache.json')
    if (fs.existsSync(cachePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
        const rawList = Array.isArray(parsed)
          ? parsed
          : parsed.models || parsed.data || []
        for (const item of rawList.slice(0, 18)) {
          const slug = item?.slug || item?.id
          if (!slug) continue
          const efforts = Array.isArray(item.supported_reasoning_levels)
            ? item.supported_reasoning_levels
                .map((x) => (typeof x === 'string' ? x : x?.effort))
                .filter(Boolean)
            : ['low', 'medium', 'high', 'xhigh']
          models.push({
            id: slug,
            label: item.display_name || slug,
            efforts,
          })
        }
      } catch {
        // ignore
      }
    }

    if (models.length === 0 && defaultModel) {
      models.push({
        id: defaultModel,
        label: defaultModel,
        efforts: ['low', 'medium', 'high', 'xhigh'],
      })
    }

    return {
      agentId: 'codex',
      defaultModel: defaultModel || models[0]?.id || null,
      defaultEffort,
      models,
    }
  }

  if (agentId === 'claude') {
    return {
      agentId: 'claude',
      defaultModel: 'default',
      defaultEffort: 'high',
      models: [
        {
          id: 'default',
          label: 'Claude 默认订阅模型',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        },
        {
          id: 'opus',
          label: 'Claude Opus (旗舰推理)',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        },
        {
          id: 'sonnet',
          label: 'Claude Sonnet (均衡高速)',
          efforts: ['low', 'medium', 'high', 'xhigh'],
        },
        {
          id: 'haiku',
          label: 'Claude Haiku (极速轻量)',
          efforts: ['low', 'medium', 'high'],
        },
      ],
    }
  }

  if (agentId === 'gemini') {
    if (geminiApi.hasGeminiApiKey()) {
      return geminiApi.listGeminiApiModels()
    }
    const bin = await findAgentBinary('gemini')
    const models = []
    if (bin) {
      const raw = await new Promise((resolve) => {
        execFile(
          bin.command,
          [...bin.prefixArgs, '--list-models'],
          {
            timeout: 10000,
            windowsHide: true,
            encoding: 'utf8',
            env: systemProxy.buildCliEnv(),
          },
          (_err, stdout) => resolve(stdout || ''),
        )
      })
      for (const line of raw.split(/\r?\n/)) {
        const m = line.match(/^([a-zA-Z0-9._-]+)\s+\(([^)]+)\)\s*$/)
        if (m) {
          models.push({
            id: m[1],
            label: m[2],
            efforts: [],
          })
        }
      }
    }
    if (models.length === 0) {
      models.push({ id: 'auto', label: 'Gemini Auto', efforts: [] })
    }
    return {
      agentId: 'gemini',
      defaultModel: models[0]?.id || 'auto',
      defaultEffort: null,
      models,
    }
  }

  if (agentId === 'kiro') {
    return kiroAcpEngine.listKiroModels(true)
  }

  return { agentId, defaultModel: null, defaultEffort: null, models: [] }
}

function buildSpawnSpec({
  agentId,
  bin,
  prompt,
  mode,
  sessionId,
  attachments,
  model,
  effort,
  skillsBundle = '',
  extraDirs = [],
}) {
  const promptWithSkills = skillsBundle
    ? `${skillsBundle}\n\n---\n\n[User Request]\n${prompt}`
    : prompt
  const { finalPrompt, imagePaths } = buildMultimodalPrompt(
    agentId,
    promptWithSkills,
    attachments,
  )

  if (agentId === 'agy') {
    const agyMode =
      mode === 'auto' ? 'auto' : mode === 'edit' ? 'accept-edits' : 'plan'
    const { argPrompt, tempFile } = guardLargeArgPrompt(finalPrompt)
    const args = ['--output-format', 'stream-json', '--mode', agyMode]
    if (Array.isArray(extraDirs)) {
      for (const dir of extraDirs) {
        if (dir && fs.existsSync(dir)) {
          args.push('--add-dir', dir)
        }
      }
    }
    if (model && model !== 'default') {
      args.push('--model', model)
    }
    // 如果所选 agy 模型本身未自带 -low/-medium/-high/-xhigh 后缀，则额外附带 --effort
    if (
      effort &&
      (!model || !/-(none|low|medium|high|xhigh|max)$/i.test(model))
    ) {
      args.push('--effort', effort)
    }
    if (sessionId) args.push('-r', sessionId)
    args.push('-p', argPrompt)
    return {
      command: bin.command,
      args: [...bin.prefixArgs, ...args],
      stdinText: null,
      tempFile,
      displayCmd: `agy --output-format stream-json --mode ${agyMode}${model ? ` --model ${model}` : ''}${effort ? ` --effort ${effort}` : ''}${sessionId ? ` -r ${sessionId.slice(0, 8)}...` : ''} -p ${tempFile ? '<temp-prompt-file>' : '<prompt>'}`,
    }
  }

  if (agentId === 'codex') {
    // 安全保障：codex exec resume 不支持降级覆盖 --sandbox，因此 safe 只读模式始终强制开启全新 --sandbox read-only
    const allowResume = Boolean(sessionId && mode !== 'safe')
    const sandbox = mode === 'safe' ? 'read-only' : 'workspace-write'
    const modelArgs = []
    if (model && model !== 'default') {
      modelArgs.push('-m', model)
    }
    if (effort) {
      modelArgs.push('-c', `model_reasoning_effort="${effort}"`)
    }
    const imageArgs = []
    for (const img of imagePaths) {
      imageArgs.push('-i', img)
    }
    const args = allowResume
      ? [
          'exec',
          'resume',
          '--skip-git-repo-check',
          '--json',
          ...modelArgs,
          ...imageArgs,
          sessionId,
          '-',
        ]
      : [
          'exec',
          '--skip-git-repo-check',
          '--sandbox',
          sandbox,
          ...(mode === 'auto' ? ['--approve-for-me'] : []),
          '--json',
          ...modelArgs,
          ...imageArgs,
          '-',
        ]
    return {
      command: bin.command,
      args: [...bin.prefixArgs, ...args],
      stdinText: finalPrompt,
      tempFile: null,
      displayCmd: allowResume
        ? `codex exec resume --json${model ? ` -m ${model}` : ''}${effort ? ` effort=${effort}` : ''} ${imagePaths.length ? `(${imagePaths.length} images) ` : ''}${sessionId.slice(0, 8)}... -`
        : `codex exec --sandbox ${sandbox}${mode === 'auto' ? ' --approve-for-me' : ''}${model ? ` -m ${model}` : ''}${effort ? ` effort=${effort}` : ''} --json ${imagePaths.length ? `(${imagePaths.length} images) ` : ''}-`,
    }
  }

  if (agentId === 'claude') {
    // 彻底消除 safe 默认模式误触发 /plan 的问题：safe 映射为 default，仅 edit/auto 放宽权限
    const permMode =
      mode === 'auto' ? 'auto' : mode === 'edit' ? 'acceptEdits' : 'default'
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      permMode,
    ]
    if (model && model !== 'default') {
      args.push('--model', model)
    }
    if (effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) {
      args.push('--effort', effort)
    }
    if (sessionId) args.push('-r', sessionId)
    return {
      command: bin.command,
      args: [...bin.prefixArgs, ...args],
      stdinText: finalPrompt,
      tempFile: null,
      displayCmd: `claude -p --output-format stream-json --permission-mode ${permMode}${model && model !== 'default' ? ` --model ${model}` : ''}${effort ? ` --effort ${effort}` : ''}${sessionId ? ` -r ${sessionId.slice(0, 8)}...` : ''}`,
    }
  }

  if (agentId === 'gemini') {
    const approvalMode =
      mode === 'auto' ? 'yolo' : mode === 'edit' ? 'auto_edit' : 'default'
    const args = [
      '--skip-trust',
      '--approval-mode',
      approvalMode,
      '-o',
      'stream-json',
    ]
    if (model && model !== 'default' && model !== 'auto') {
      args.push('-m', model)
    }
    if (sessionId) args.push('-r', sessionId)
    args.push('-p', ' ')
    return {
      command: bin.command,
      args: [...bin.prefixArgs, ...args],
      stdinText: finalPrompt,
      tempFile: null,
      displayCmd: `gemini --skip-trust --approval-mode ${approvalMode}${model ? ` -m ${model}` : ''} -o stream-json${sessionId ? ` -r ${sessionId}` : ''}`,
    }
  }

  throw new Error(`不支持的本地 AI 类型：${agentId}`)
}

function finalizeRunningSteps(state) {
  for (const stepId of state.openSteps) {
    state.emitStep({
      id: stepId,
      kind: stepId.includes('think') ? 'thinking' : 'tool',
      title: state.stepTitles.get(stepId) || '步骤完成',
      status: 'done',
    })
  }
  state.openSteps.clear()
}

function parseJsonEvent(agentId, rawLine, state) {
  const line = stripAnsi(rawLine).trim()
  if (!line) return

  state.emitRaw(line)

  let evt
  try {
    evt = JSON.parse(line)
  } catch {
    if (
      !line.startsWith('Loaded cached credentials') &&
      !line.startsWith('Warning: Basic terminal') &&
      !line.startsWith('Warning: 256-color') &&
      !line.startsWith('Ripgrep is not available')
    ) {
      state.emitDelta(`${line}\n`)
    }
    return
  }

  // ============== 1. AGY ==============
  if (agentId === 'agy') {
    if (evt.conversation_id) state.emitSession(evt.conversation_id)
    if (evt.event === 'init') {
      const toolsCount = Array.isArray(evt.init?.tools) ? evt.init.tools.length : 0
      const initStepId = 'agy-init'
      const title =
        toolsCount > 0
          ? `已连接本机 AGY 服务（就绪 ${toolsCount} 项工具）`
          : '已连接本机 AGY 服务'
      state.trackStep(initStepId, title, 'done')
      state.emitStep({
        id: initStepId,
        kind: 'tool',
        title,
        status: 'done',
      })
      return
    }
    if (evt.event === 'error' || evt.type === 'error') {
      state.fatalError =
        evt.error?.message || evt.message || JSON.stringify(evt.error || evt)
      return
    }
    if (evt.event === 'step_update' && evt.step_update) {
      const su = evt.step_update
      if (su.conversation_id) state.emitSession(su.conversation_id)
      if (su.usage) {
        state.emitUsage({
          inputTokens: su.usage.input_tokens || 0,
          outputTokens: su.usage.output_tokens || 0,
          thinkingTokens: su.usage.thinking_tokens || 0,
        })
      }

      if (su.step_type === 'agent_response') {
        if (typeof su.text_delta === 'string' && su.text_delta) {
          state.sawDelta = true
          state.emitDelta(su.text_delta)
        }
        return
      }

      if (su.step_type && su.step_type !== 'user_input') {
        const stepId = `agy-step-${su.step_index ?? state.stepCounter++}`
        const title = String(su.tool_name || su.command || su.step_type)
        const status =
          su.state === 'DONE'
            ? 'done'
            : su.state === 'ERROR' || su.state === 'FAILED'
              ? 'error'
              : 'running'
        const detail =
          su.summary ||
          su.thinking ||
          su.output ||
          (su.args ? JSON.stringify(su.args).slice(0, 300) : '')
        state.trackStep(stepId, title, status)
        state.emitStep({
          id: stepId,
          kind: su.step_type.includes('think') ? 'thinking' : 'tool',
          title,
          detail: detail ? String(detail).slice(0, 600) : undefined,
          status,
        })
      }
      return
    }
    if (evt.event === 'result' && evt.result) {
      const res = evt.result
      if (res.conversation_id) state.emitSession(res.conversation_id)
      if (res.usage) {
        state.emitUsage({
          inputTokens: res.usage.input_tokens || 0,
          outputTokens: res.usage.output_tokens || 0,
          thinkingTokens: res.usage.thinking_tokens || 0,
        })
      }
      if (res.status && res.status !== 'SUCCESS') {
        state.fatalError = res.error || res.message || `AGY 返回状态：${res.status}`
        return
      }
      if (!state.sawDelta && typeof res.response === 'string' && res.response) {
        state.emitDelta(res.response)
      }
      return
    }
    return
  }

  // ============== 2. CODEX ==============
  if (agentId === 'codex') {
    if (evt.type === 'thread.started' && evt.thread_id) {
      state.emitSession(evt.thread_id)
      return
    }
    if (evt.type === 'turn.failed' && evt.error?.message) {
      state.fatalError = evt.error.message
      return
    }
    if (evt.type === 'error' && evt.message) {
      state.fatalError = evt.message
      return
    }
    if (evt.type === 'turn.completed' && evt.usage) {
      state.emitUsage({
        inputTokens: evt.usage.input_tokens || 0,
        outputTokens: evt.usage.output_tokens || 0,
        thinkingTokens: evt.usage.reasoning_tokens || 0,
      })
      return
    }
    if (
      (evt.type === 'agent_message.delta' || evt.type === 'item.delta') &&
      typeof evt.delta === 'string'
    ) {
      state.sawDelta = true
      state.emitDelta(evt.delta)
      return
    }
    if (evt.type === 'item.started' || evt.type === 'item.completed') {
      const item = evt.item
      if (!item || item.type === 'error') return

      // 仅在 item.completed 时做文本兜底，彻底消除 item.started + item.completed 重复输出 Bug！
      if (item.type === 'agent_message') {
        if (evt.type === 'item.completed' && typeof item.text === 'string' && !state.sawDelta) {
          state.sawDelta = true
          state.emitDelta(item.text)
        }
        return
      }

      if (
        item.type === 'reasoning' ||
        item.type === 'command_execution' ||
        item.type === 'file_change' ||
        item.type === 'mcp_tool_call'
      ) {
        const stepId = item.id || `codex-${state.stepCounter++}`
        const title =
          item.type === 'reasoning'
            ? '推理思考'
            : item.type === 'command_execution'
              ? `执行命令：${(item.command || '').slice(0, 60)}`
              : item.type === 'file_change'
                ? `修改文件 (${item.changes?.length || 1})`
                : `MCP 工具：${item.tool || item.name || 'call'}`
        const status =
          evt.type === 'item.completed'
            ? item.status === 'failed'
              ? 'error'
              : 'done'
            : 'running'
        const detail =
          item.text ||
          item.aggregated_output ||
          (item.changes ? item.changes.map((c) => `${c.kind}: ${c.path}`).join('\n') : '')
        state.trackStep(stepId, title, status)
        state.emitStep({
          id: stepId,
          kind: item.type === 'reasoning' ? 'thinking' : 'tool',
          title,
          detail: detail ? String(detail).slice(0, 800) : undefined,
          status,
        })
      }
      return
    }
    return
  }

  // ============== 3. CLAUDE CODE ==============
  if (agentId === 'claude') {
    if (evt.session_id) state.emitSession(evt.session_id)
    if (evt.type === 'stream_event' && evt.event) {
      const inner = evt.event
      if (inner.type === 'content_block_start' && inner.content_block) {
        const blk = inner.content_block
        if (blk.type === 'tool_use') {
          const stepId = blk.id || `claude-block-${inner.index ?? state.stepCounter++}`
          const title = `调用工具：${blk.name || 'tool'}`
          state.blockIndexToStepId.set(inner.index, stepId)
          state.trackStep(stepId, title, 'running')
          state.emitStep({ id: stepId, kind: 'tool', title, status: 'running' })
        } else if (blk.type === 'thinking') {
          const stepId = `claude-think-${inner.index ?? state.stepCounter++}`
          const title = '深度思考'
          state.blockIndexToStepId.set(inner.index, stepId)
          state.trackStep(stepId, title, 'running')
          state.emitStep({ id: stepId, kind: 'thinking', title, status: 'running' })
        }
        return
      }
      // 修复 Claude thinking 旋转图标永远不停的 Bug：content_block_stop 时立即标记为 done！
      if (inner.type === 'content_block_stop' && typeof inner.index === 'number') {
        const stepId = state.blockIndexToStepId.get(inner.index)
        if (stepId) {
          const title = state.stepTitles.get(stepId) || '步骤完成'
          state.trackStep(stepId, title, 'done')
          state.emitStep({
            id: stepId,
            kind: stepId.includes('think') ? 'thinking' : 'tool',
            title,
            status: 'done',
          })
        }
        return
      }
      if (inner.type === 'content_block_delta' && inner.delta) {
        if (inner.delta.type === 'text_delta' && typeof inner.delta.text === 'string') {
          state.sawDelta = true
          state.emitDelta(inner.delta.text)
        }
        return
      }
      return
    }
    if (evt.type === 'assistant' && evt.message?.content) {
      const blocks = Array.isArray(evt.message.content) ? evt.message.content : []
      for (const blk of blocks) {
        if (blk.type === 'tool_use') {
          const stepId = blk.id || `claude-tool-${state.stepCounter++}`
          const title = `调用工具：${blk.name || 'tool'}`
          state.trackStep(stepId, title, 'done')
          state.emitStep({
            id: stepId,
            kind: 'tool',
            title,
            detail: blk.input ? JSON.stringify(blk.input, null, 2).slice(0, 600) : undefined,
            status: 'done',
          })
        } else if (blk.type === 'text' && blk.text && !state.sawDelta) {
          state.sawDelta = true
          state.emitDelta(blk.text)
        }
      }
      if (evt.message.usage) {
        state.emitUsage({
          inputTokens: evt.message.usage.input_tokens || 0,
          outputTokens: evt.message.usage.output_tokens || 0,
          thinkingTokens: 0,
        })
      }
      return
    }
    if (evt.type === 'result') {
      finalizeRunningSteps(state)
      if (evt.usage) {
        state.emitUsage({
          inputTokens: evt.usage.input_tokens || 0,
          outputTokens: evt.usage.output_tokens || 0,
          thinkingTokens: 0,
          costUsd: evt.total_cost_usd,
        })
      }
      if (evt.is_error) {
        state.fatalError = evt.result || evt.error || 'Claude Code 执行失败'
        return
      }
      if (!state.sawDelta && typeof evt.result === 'string' && evt.result) {
        state.emitDelta(evt.result)
      }
      return
    }
    return
  }

  // ============== 4. GEMINI ==============
  if (agentId === 'gemini') {
    if (evt.session_id) state.emitSession(evt.session_id)
    if (evt.type === 'error' && (evt.message || evt.error?.message)) {
      state.fatalError = evt.message || evt.error.message
      return
    }
    if (evt.type === 'result') {
      finalizeRunningSteps(state)
      if (evt.stats) {
        state.emitUsage({
          inputTokens: evt.stats.input_tokens || 0,
          outputTokens: evt.stats.output_tokens || 0,
          thinkingTokens: 0,
        })
      }
      if (evt.status === 'error' && evt.error?.message) {
        state.fatalError = evt.error.message
      }
      return
    }
    if (evt.type === 'tool_use' || evt.type === 'tool_result') {
      const stepId = evt.tool_id || `gemini-tool-${state.stepCounter++}`
      const title = `工具：${evt.tool_name || evt.type}`
      const status = evt.type === 'tool_result' ? 'done' : 'running'
      state.trackStep(stepId, title, status)
      state.emitStep({
        id: stepId,
        kind: 'tool',
        title,
        detail: evt.parameters ? JSON.stringify(evt.parameters).slice(0, 400) : undefined,
        status,
      })
      return
    }
    if (evt.type === 'message' && evt.role === 'assistant' && typeof evt.content === 'string') {
      if (evt.delta) {
        state.sawDelta = true
        state.emitDelta(evt.content)
      } else if (!state.sawDelta) {
        state.emitDelta(evt.content)
      }
    }
  }
}

function cleanStderr(raw) {
  return stripAnsi(raw)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !l.startsWith('Warning: Basic terminal detected') &&
        !l.startsWith('Warning: 256-color support not detected') &&
        !l.startsWith('Ripgrep is not available'),
    )
    .join('\n')
}

async function startRun(
  {
    requestId,
    agentId,
    prompt,
    cwd,
    mode = 'safe',
    sessionId = null,
    attachments = [],
    model = null,
    effort = null,
    skills = [],
    extraDirs = [],
    fallbackContext = '',
  },
  onEvent,
) {
  let skillsBundle = ''
  if (Array.isArray(skills) && skills.length > 0) {
    try {
      const skillsEngine = require('./skillsEngine.cjs')
      skillsBundle = skillsEngine.buildSkillsPromptBundle(skills, cloudDriveEngine.isCloudPath(cwd) ? '' : cwd || '')
    } catch {
      // ignore
    }
  }

  // 若当前工作区位于 Google Drive 云端 (gdrive://...)，自动向所有引擎注入云端工作区上下文
  const cloudCtx = cloudDriveEngine.buildCloudPromptContext(cwd)
  const combinedContextBundle = [cloudCtx, skillsBundle].filter(Boolean).join('\n\n---\n\n')

  // Gemini 优先走本机环境变量 GEMINI_API_KEY 直连官方多模态 Agent（支持云端/本地工具调用 + 审批卡片 + 跨引擎 Skill 注入！）
  if (agentId === 'gemini' && geminiApi.hasGeminiApiKey()) {
    const abortController = new AbortController()
    const apiState = {
      child: null,
      abortController,
      cancelled: false,
    }
    activeRuns.set(requestId, apiState)

    void geminiApi
      .streamGeminiChat(
        {
          requestId,
          prompt,
          cwd,
          mode,
          extraDirs,
          skillsBundle: combinedContextBundle,
          enableTools: true,
          model,
          effort,
          sessionId,
          attachments,
          signal: abortController.signal,
        },
        (ev) => {
          if (ev.type === 'done' && !ev.cancelled) {
            store.updateAgentHealth('gemini', {
              lastStatus: 'healthy',
              lastLatencyMs: ev.elapsedMs || null,
              lastMessage: null,
              rateLimited: false,
              resetAt: null,
              resetLabel: null,
            })
          } else if (ev.type === 'rate_limit' && ev.rateLimit) {
            store.updateAgentHealth('gemini', {
              lastStatus: 'rate_limited',
              lastMessage: ev.rateLimit.reason,
              rateLimited: true,
              resetAt: ev.rateLimit.resetAt,
              resetLabel: ev.rateLimit.resetLabel,
            })
          } else if (ev.type === 'error') {
            store.updateAgentHealth('gemini', {
              lastStatus: 'error',
              lastMessage: String(ev.text || '').slice(0, 260),
              rateLimited: false,
            })
          }
          onEvent(ev)
        },
      )
      .finally(() => {
        activeRuns.delete(requestId)
      })

    return { ok: true }
  }

  // KiroCrew（KAS ACP + 官方 KiroCrew CLI 双路由）：动态探测安装路径，免配置 PATH
  if (agentId === 'kiro') {
    const install = kiroAcpEngine.detectKiroInstallation()
    if (!install.available) {
      return {
        ok: false,
        error: '本机未检测到 KiroCrew 安装，请确认已安装 KiroCrew 后点击底部「CLI 体检」刷新。',
      }
    }
    const workingDir = cloudDriveEngine.getEffectiveLocalCwd(cwd)
    return kiroAcpEngine.startKiroAcpRun(
      {
        requestId,
        prompt,
        cwd: workingDir,
        cloudWorkspaceUri: cloudDriveEngine.isCloudPath(cwd) ? cwd : null,
        fallbackContext,
        mode,
        sessionId,
        attachments,
        model,
        effort,
        skillsBundle: combinedContextBundle,
        extraDirs,
      },
      onEvent,
    )
  }

  const bin = await findAgentBinary(agentId)
  if (!bin) {
    return {
      ok: false,
      error: `本机未找到 ${agentId} 命令，请点击底部「CLI 体检」查看安装状态。`,
    }
  }

  const workingDir = cloudDriveEngine.getEffectiveLocalCwd(cwd)

  // 通用 ACP（Agent Client Protocol）标准 JSON-RPC 2.0 驱动，支持用户自定义任意 ACP CLI！
  if (bin.isAcp) {
    return startAcpRun({ requestId, agentId, bin, prompt, cwd: workingDir, attachments }, onEvent)
  }

  // 官方 Antigravity (agy) 优先走持久化交互式 ACP 引擎：
  // 原生支持工具审批卡片（彻底消除 -p 无头自动拒权半句截断）、原生多模态图片/音频直传、绝不擅自触发 /plan！
  if (agentId === 'agy') {
    return agyAcpEngine.startAgyAcpRun(
      {
        requestId,
        bin,
        prompt,
        cwd: workingDir,
        cloudWorkspaceUri: cloudDriveEngine.isCloudPath(cwd) ? cwd : null,
        fallbackContext,
        mode,
        sessionId,
        attachments,
        model,
        effort,
        skillsBundle: combinedContextBundle,
        extraDirs,
      },
      onEvent,
    )
  }

  const startedAt = Date.now()
  const cloudWorkspaceUri = cloudDriveEngine.isCloudPath(cwd) ? cwd : null
  const preCloudSnapshot =
    cloudWorkspaceUri && mode !== 'safe'
      ? cloudDriveEngine.snapshotLocalCacheWorkspace()
      : null
  if (model && model !== 'default') {
    onEvent({ requestId, agentId, type: 'model_used', model })
  }
  let spec
  try {
    spec = buildSpawnSpec({
      agentId,
      bin,
      prompt,
      mode,
      sessionId,
      attachments,
      model,
      effort,
      skillsBundle: combinedContextBundle,
      extraDirs,
    })
  } catch (err) {
    return { ok: false, error: err.message }
  }

  const cleanupTemp = () => {
    if (spec.tempFile && fs.existsSync(spec.tempFile)) {
      fs.unlink(spec.tempFile, () => {})
    }
  }

  const isTransientNetworkError = (msg) =>
    /eligibility check failed|unexpected eof|\beof\b|econnreset|connection reset|tls handshake timeout|dial tcp/i.test(
      String(msg || ''),
    )

  const launchAttempt = (attempt) => {
    const cliEnv = systemProxy.buildCliEnv({}, { refresh: attempt > 0 })
    const child = spawn(spec.command, spec.args, {
      cwd: workingDir,
      shell: false,
      windowsHide: true,
      env: cliEnv,
    })

    const state = {
      child,
      tempFile: spec.tempFile,
      cancelled: false,
      sawDelta: false,
      hasOutput: false,
      stepCounter: 0,
      openSteps: new Set(),
      stepTitles: new Map(),
      blockIndexToStepId: new Map(),
      capturedSessionId: sessionId || null,
      fatalError: null,
      stderrBuffer: '',
      trackStep(id, title, status) {
        state.stepTitles.set(id, title)
        if (status === 'running') state.openSteps.add(id)
        else state.openSteps.delete(id)
      },
      emitDelta(text) {
        if (!text) return
        state.hasOutput = true
        onEvent({ requestId, agentId, type: 'delta', text })
      },
      emitStep(step) {
        onEvent({ requestId, agentId, type: 'step', step })
      },
      emitSession(sid) {
        if (!sid || sid === state.capturedSessionId) return
        state.capturedSessionId = sid
        onEvent({ requestId, agentId, type: 'session', sessionId: sid })
      },
      emitUsage(usage) {
        onEvent({ requestId, agentId, type: 'usage', usage })
      },
      emitRaw(line) {
        onEvent({ requestId, agentId, type: 'raw', text: line })
      },
    }

    activeRuns.set(requestId, state)
    const proxyHint = cliEnv.HTTPS_PROXY || cliEnv.HTTP_PROXY
    state.emitRaw(
      `$ ${spec.displayCmd}  [cwd: ${workingDir}${proxyHint ? ` | proxy: ${proxyHint}` : ''}${attempt > 0 ? ` | retry #${attempt}` : ''}]`,
    )

    if (spec.stdinText !== null && child.stdin) {
      child.stdin.write(spec.stdinText, 'utf8')
    }
    if (child.stdin) {
      child.stdin.end()
    }

    let stdoutRemainder = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdoutRemainder += chunk
      const lines = stdoutRemainder.split(/\r?\n/)
      stdoutRemainder = lines.pop() ?? ''
      for (const line of lines) {
        parseJsonEvent(agentId, line, state)
      }
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      const text = stripAnsi(chunk)
      state.stderrBuffer += text
      for (const l of text.split(/\r?\n/)) {
        if (l.trim()) state.emitRaw(`[stderr] ${l.trim()}`)
      }
    })

    child.on('error', (err) => {
      cleanupTemp()
      activeRuns.delete(requestId)
      onEvent({
        requestId,
        agentId,
        type: 'error',
        text: `启动 ${agentId} 失败：${err.message}`,
        elapsedMs: Date.now() - startedAt,
      })
    })

    child.on('close', async (code) => {
      if (stdoutRemainder.trim()) {
        parseJsonEvent(agentId, stdoutRemainder, state)
      }
      finalizeRunningSteps(state)

      const elapsedMs = Date.now() - startedAt

      if (state.cancelled) {
        cleanupTemp()
        activeRuns.delete(requestId)
        onEvent({
          requestId,
          agentId,
          type: 'done',
          cancelled: true,
          elapsedMs,
          exitCode: code,
        })
        return
      }

      const finalErr =
        state.fatalError ||
        (code !== 0 && !state.hasOutput
          ? cleanStderr(state.stderrBuffer) || `进程异常退出（退出码 ${code}）`
          : null)

      // 偶发 TLS/代理 EOF 抖动且尚无正文输出时，刷新系统代理后自动无感重连 1 次
      if (finalErr && !state.hasOutput && attempt < 1 && isTransientNetworkError(finalErr)) {
        state.emitStep({
          id: `retry-net-${attempt + 1}`,
          kind: 'tool',
          title: `检测到瞬时连接波动，正在通过${systemProxy.describeProxyStatus(true)}自动重连...`,
          status: 'running',
        })
        setTimeout(() => {
          if (state.cancelled) return
          launchAttempt(attempt + 1)
        }, 350)
        return
      }

      cleanupTemp()
      activeRuns.delete(requestId)

      if (finalErr) {
        const rateInfo = parseRateLimitInfo(finalErr)
        const displayErr =
          !rateInfo && isTransientNetworkError(finalErr)
            ? `${finalErr}\n（当前网络通道：${systemProxy.describeProxyStatus(false)}；如使用代理软件请确认节点正常连通）`
            : finalErr

        if (rateInfo) {
          store.updateAgentHealth(agentId, {
            lastStatus: 'rate_limited',
            lastMessage: rateInfo.reason,
            rateLimited: true,
            resetAt: rateInfo.resetAt,
            resetLabel: rateInfo.resetLabel,
          })
          onEvent({ requestId, agentId, type: 'rate_limit', rateLimit: rateInfo })
        } else {
          store.updateAgentHealth(agentId, {
            lastStatus: 'error',
            lastMessage: displayErr.slice(0, 260),
            rateLimited: false,
          })
        }

        onEvent({
          requestId,
          agentId,
          type: 'error',
          text: displayErr,
          rateLimit: rateInfo,
          elapsedMs,
          exitCode: code,
        })
        return
      }

      // P0-3：非 AGY 引擎在云端可写模式下同样自动校验回传本地缓存改动至 Google Drive
      if (cloudWorkspaceUri && preCloudSnapshot) {
        try {
          const syncRes = await cloudDriveEngine.syncLocalWorkspaceChangesToCloud(
            cloudWorkspaceUri,
            preCloudSnapshot,
          )
          if (syncRes.uploaded.length > 0 || syncRes.blocked.length > 0 || syncRes.failed.length > 0) {
            const parts = []
            if (syncRes.uploaded.length > 0) parts.push(`已回传 ${syncRes.uploaded.length} 个文件`)
            if (syncRes.blocked.length > 0) parts.push(`拦截 ${syncRes.blocked.length} 个大/禁传文件`)
            if (syncRes.failed.length > 0) parts.push(`失败 ${syncRes.failed.length} 个`)
            onEvent({
              requestId,
              agentId,
              type: 'step',
              step: {
                id: `cloud-sync-${Date.now()}`,
                kind: 'tool',
                title: `Google Drive 自动同步：${parts.join(' · ')}`,
                detail: [
                  ...syncRes.uploaded.map((u) => `✓ ${u.relPath}${u.conflictRenamed ? '（冲突已改名保留）' : ''}`),
                  ...syncRes.blocked.map((b) => `⛔ ${b.relPath}（${b.reason}）`),
                  ...syncRes.failed.map((f) => `✗ ${f.relPath}（${f.error}）`),
                ].join('\n'),
                status: syncRes.failed.length > 0 ? 'error' : 'done',
              },
            })
          }
        } catch {
          // ignore non-fatal sync error
        }
      }

      store.updateAgentHealth(agentId, {
        lastStatus: 'healthy',
        lastLatencyMs: elapsedMs,
        lastMessage: null,
        rateLimited: false,
        resetAt: null,
        resetLabel: null,
      })

      onEvent({
        requestId,
        agentId,
        type: 'done',
        elapsedMs,
        exitCode: code,
        sessionId: state.capturedSessionId,
      })
    })
  }

  launchAttempt(0)

  return { ok: true }
}

/**
 * 标准 ACP（Agent Client Protocol）JSON-RPC 2.0 适配器：
 * 可直接驱动任意遵循 ACP 协议的本地智能体（如 agy acp / codex-acp / gemini --acp / opencode acp）
 */
function startAcpRun({ requestId, agentId, bin, prompt, cwd, attachments }, onEvent) {
  const startedAt = Date.now()
  const { finalPrompt } = buildMultimodalPrompt(agentId, prompt, attachments)
  const child = spawn(bin.command, [...bin.prefixArgs, ...(bin.acpArgs || [])], {
    cwd,
    shell: false,
    windowsHide: true,
    env: systemProxy.buildCliEnv(),
  })

  const state = {
    child,
    cancelled: false,
    sessionId: null,
    finished: false,
    stderrBuffer: '',
  }
  activeRuns.set(requestId, state)

  const sendRpc = (obj) => {
    if (child.stdin && !child.stdin.destroyed) {
      try {
        child.stdin.write(`${JSON.stringify(obj)}\n`, 'utf8')
      } catch {
        // ignore broken pipe
      }
    }
  }

  onEvent({
    requestId,
    agentId,
    type: 'raw',
    text: `$ [ACP JSON-RPC] ${bin.resolvedPath} ${(bin.acpArgs || []).join(' ')}`,
  })

  child.on('error', (err) => {
    if (state.finished) return
    state.finished = true
    activeRuns.delete(requestId)
    onEvent({
      requestId,
      agentId,
      type: 'error',
      text: `启动 ACP 进程失败：${err.message}`,
      elapsedMs: Date.now() - startedAt,
    })
  })

  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    const clean = stripAnsi(chunk)
    state.stderrBuffer += clean
    for (const l of clean.split(/\r?\n/)) {
      if (l.trim()) {
        onEvent({ requestId, agentId, type: 'raw', text: `[acp-stderr] ${l.trim()}` })
      }
    }
  })

  let remainder = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    remainder += chunk
    const lines = remainder.split(/\r?\n/)
    remainder = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      onEvent({ requestId, agentId, type: 'raw', text: trimmed })
      let msg
      try {
        msg = JSON.parse(trimmed)
      } catch {
        continue
      }
      if (msg.id === 1 && msg.result) {
        sendRpc({
          jsonrpc: '2.0',
          id: 2,
          method: 'session/new',
          params: { cwd, mcpServers: [] },
        })
      } else if (msg.id === 2 && msg.result?.sessionId) {
        state.sessionId = msg.result.sessionId
        onEvent({ requestId, agentId, type: 'session', sessionId: state.sessionId })
        sendRpc({
          jsonrpc: '2.0',
          id: 3,
          method: 'session/prompt',
          params: {
            sessionId: state.sessionId,
            prompt: [{ type: 'text', text: finalPrompt }],
          },
        })
      } else if (msg.method === 'session/update' && msg.params?.update) {
        const u = msg.params.update
        if (u.sessionUpdate === 'agent_message_chunk' && u.content?.text) {
          onEvent({ requestId, agentId, type: 'delta', text: u.content.text })
        } else if (u.sessionUpdate === 'tool_call') {
          onEvent({
            requestId,
            agentId,
            type: 'step',
            step: {
              id: u.toolCallId || `acp-${Date.now()}`,
              kind: 'tool',
              title: u.title || u.kind || 'ACP Tool',
              status: u.status === 'completed' ? 'done' : 'running',
            },
          })
        }
      } else if (msg.id === 3) {
        state.finished = true
        killProcessTree(child)
        activeRuns.delete(requestId)
        if (msg.error) {
          onEvent({
            requestId,
            agentId,
            type: 'error',
            text: msg.error.message || 'ACP 执行失败',
            elapsedMs: Date.now() - startedAt,
          })
        } else {
          onEvent({
            requestId,
            agentId,
            type: 'done',
            elapsedMs: Date.now() - startedAt,
            sessionId: state.sessionId,
          })
        }
      }
    }
  })

  child.on('close', (code) => {
    activeRuns.delete(requestId)
    if (!state.finished) {
      state.finished = true
      onEvent({
        requestId,
        agentId,
        type: state.cancelled ? 'done' : 'error',
        cancelled: state.cancelled || undefined,
        text: state.cancelled
          ? undefined
          : state.stderrBuffer.trim().slice(0, 300) || `ACP 进程提前退出（退出码 ${code}）`,
        elapsedMs: Date.now() - startedAt,
      })
    }
  })

  // 发起标准 ACP 握手
  sendRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
    },
  })

  return { ok: true }
}

/**
 * 测试自定义 ACP 智能体的 JSON-RPC initialize 握手连通性
 */
function testAcpAgent(customAgent, cwd) {
  return new Promise(async (resolve) => {
    const started = Date.now()
    const resolved = path.isAbsolute(customAgent.command)
      ? fs.existsSync(customAgent.command)
        ? customAgent.command
        : null
      : await findExecutableAsync(
          process.platform === 'win32'
            ? [`${customAgent.command}.exe`, `${customAgent.command}.cmd`, customAgent.command]
            : [customAgent.command],
        )

    if (!resolved) {
      return resolve({ ok: false, error: `未找到命令：${customAgent.command}` })
    }

    const bin = await unwrapWindowsCmdShim(resolved)
    const child = spawn(bin.command, [...bin.prefixArgs, ...(customAgent.args || [])], {
      cwd: cwd && fs.existsSync(cwd) ? cwd : process.cwd(),
      shell: false,
      windowsHide: true,
    })

    let done = false
    let buf = ''
    let errBuf = ''
    const finish = (payload) => {
      if (done) return
      done = true
      clearTimeout(timer)
      killProcessTree(child)
      resolve({ ...payload, elapsedMs: Date.now() - started })
    }

    const timer = setTimeout(() => {
      finish({ ok: false, error: 'ACP 握手超时（8s）' })
    }, 8000)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buf += chunk
      for (const line of buf.split(/\r?\n/)) {
        try {
          const obj = JSON.parse(line.trim())
          if (obj.id === 1 && obj.result) {
            return finish({
              ok: true,
              agentInfo: obj.result.agentInfo?.name || customAgent.name,
              protocolVersion: obj.result.protocolVersion || 1,
            })
          }
        } catch {
          // ignore
        }
      }
    })

    child.on('error', (err) => {
      finish({ ok: false, error: `启动 ACP 命令失败：${err.message}` })
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c) => {
      errBuf += stripAnsi(c)
    })

    child.on('close', (code) => {
      finish({
        ok: false,
        error: errBuf.trim().slice(0, 200) || `进程退出（码 ${code}）`,
      })
    })

    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: 1, clientCapabilities: {} },
      })}\n`,
      'utf8',
    )
  })
}

/**
 * 工作室内置快捷命令行（供用户在 Studio 终端标签运行 git log / npm test / claude auth status 等命令）
 */
function runWorkspaceShellCommand(cwd, commandLine) {
  return new Promise((resolve) => {
    const trimmed = (commandLine || '').trim()
    if (!trimmed) return resolve({ ok: false, stdout: '', stderr: '命令为空', exitCode: 1 })
    const workingDir = cloudDriveEngine.getEffectiveLocalCwd(cwd)
    const started = Date.now()

    const shellExe =
      process.platform === 'win32'
        ? 'powershell.exe'
        : process.env.SHELL || '/bin/sh'
    const shellArgs =
      process.platform === 'win32'
        ? ['-NoProfile', '-NonInteractive', '-Command', trimmed]
        : ['-c', trimmed]

    const child = spawn(shellExe, shellArgs, {
      cwd: workingDir,
      shell: false,
      windowsHide: true,
      env: systemProxy.buildCliEnv(),
    })

    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      killProcessTree(child)
      resolve({
        ok: false,
        stdout: stripAnsi(stdout).slice(0, 20000),
        stderr: '命令执行超时（30s）已自动终止',
        exitCode: -1,
        elapsedMs: Date.now() - started,
      })
    }, 30000)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c) => {
      if (stdout.length < 24000) stdout += c
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c) => {
      if (stderr.length < 12000) stderr += c
    })

    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        ok: code === 0,
        stdout: stripAnsi(stdout),
        stderr: stripAnsi(stderr),
        exitCode: code,
        elapsedMs: Date.now() - started,
      })
    })
  })
}

function pingAgent(agentId, cwd) {
  return new Promise(async (resolve) => {
    const reqId = `ping-${agentId}-${Date.now()}`
    let reply = ''
    let errorText = null
    let rateLimit = null
    const started = Date.now()

    const timer = setTimeout(() => {
      cancelRun(reqId)
      resolve({
        ok: false,
        agentId,
        elapsedMs: Date.now() - started,
        error: '测活超时（45s），请检查网络或本机 CLI 登录状态',
      })
    }, 45000)

    const res = await startRun(
      {
        requestId: reqId,
        agentId,
        prompt: 'Reply with only the single word: PONG',
        cwd,
        mode: 'safe',
      },
      (ev) => {
        if (ev.type === 'delta' && ev.text) reply += ev.text
        if (ev.type === 'rate_limit' && ev.rateLimit) rateLimit = ev.rateLimit
        if (ev.type === 'error') {
          errorText = ev.text || '执行失败'
          if (ev.rateLimit) rateLimit = ev.rateLimit
          clearTimeout(timer)
          resolve({
            ok: false,
            agentId,
            elapsedMs: ev.elapsedMs || Date.now() - started,
            error: errorText,
            rateLimit,
          })
        }
        if (ev.type === 'done') {
          clearTimeout(timer)
          resolve({
            ok: true,
            agentId,
            elapsedMs: ev.elapsedMs || Date.now() - started,
            reply: reply.trim().slice(0, 120),
          })
        }
      },
    )

    if (!res.ok) {
      clearTimeout(timer)
      resolve({ ok: false, agentId, elapsedMs: 0, error: res.error })
    }
  })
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

function cancelRun(requestId) {
  const agyCancelled = agyAcpEngine.cancelRun(requestId)
  const kiroCancelled = kiroAcpEngine.cancelRun(requestId)
  const entry = activeRuns.get(requestId)
  if (!entry) return agyCancelled || kiroCancelled
  entry.cancelled = true
  try {
    const toolApproval = require('./toolApproval.cjs')
    toolApproval.clearRequestApprovals(requestId)
  } catch {
    // ignore
  }
  if (entry.abortController) {
    try {
      entry.abortController.abort()
    } catch {
      // ignore
    }
  }
  if (entry.child) {
    killProcessTree(entry.child)
  }
  activeRuns.delete(requestId)
  return true
}

function cancelAll() {
  agyAcpEngine.cancelAll()
  kiroAcpEngine.cancelAll()
  for (const [id] of activeRuns) {
    cancelRun(id)
  }
}

function shutdown() {
  cancelAll()
  agyAcpEngine.shutdown()
  kiroAcpEngine.shutdown()
}

function clearBinCache() {
  binCache.clear()
  kiroAcpEngine.clearDiscoveryCache()
}

module.exports = {
  ALL_AGENTS: BUILTIN_AGENTS,
  checkAllAgents,
  diagnoseAgents,
  listAgentModels,
  pingAgent,
  startRun,
  testAcpAgent,
  runWorkspaceShellCommand,
  cancelRun,
  cancelAll,
  shutdown,
  clearBinCache,
}
