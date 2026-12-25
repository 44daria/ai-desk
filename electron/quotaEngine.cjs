const { execFile } = require('child_process')
const fs = require('fs')
const fsp = fs.promises
const os = require('os')
const path = require('path')
const cliRunner = require('./cliRunner.cjs')
const store = require('./store.cjs')
const geminiApi = require('./geminiApi.cjs')
const kiroAcpEngine = require('./kiroAcpEngine.cjs')
const systemProxy = require('./systemProxy.cjs')

/**
 * 格式化时间间隔为简明中文倒计时
 */
function computeRemainingSeconds(resetAtMs) {
  if (!resetAtMs || Number.isNaN(resetAtMs)) return null
  return Math.max(0, Math.floor((resetAtMs - Date.now()) / 1000))
}

/**
 * 1. 读取 Antigravity (agy) 官方实时额度 (`agy usage --json`)
 */
async function fetchAgyQuota() {
  const health = (await cliRunner.checkAllAgents()).find((a) => a.id === 'agy')
  if (!health?.available || !health.path) {
    return {
      agentId: 'agy',
      status: 'missing',
      planLabel: null,
      groups: [],
      summaryText: '未检测到 agy CLI',
      fetchedAt: Date.now(),
    }
  }

  const runUsage = (refreshProxy = false) =>
    new Promise((resolve) => {
      execFile(
        health.path,
        ['usage', '--json'],
        {
          timeout: 18000,
          windowsHide: true,
          encoding: 'utf8',
          env: systemProxy.buildCliEnv({}, { refresh: refreshProxy }),
        },
        (err, stdout, stderr) => {
          resolve({ err, stdout: stdout || '', stderr: stderr || '' })
        },
      )
    })

  // 偶发短暂 EOF 时自动刷新系统代理并轻重试 1 次
  let res = await runUsage(false)
  if (!res.stdout.trim() && res.stderr.includes('EOF')) {
    await new Promise((r) => setTimeout(r, 400))
    res = await runUsage(true)
  }

  const rawOut = res.stdout.trim()
  if (!rawOut) {
    return {
      agentId: 'agy',
      status: 'error',
      planLabel: 'Antigravity 订阅',
      groups: [],
      error: (res.stderr || res.err?.message || '拉取 AGY 额度失败').trim().slice(0, 220),
      fetchedAt: Date.now(),
    }
  }

  try {
    const parsed = JSON.parse(rawOut)
    const rawGroups = parsed?.command?.data?.groups || []
    const groups = rawGroups.map((g) => ({
      name: g.name || '默认模型组',
      description: g.description || '',
      buckets: (g.buckets || []).map((b) => {
        const remPct =
          typeof b.remaining_fraction === 'number'
            ? Math.round(b.remaining_fraction * 1000) / 10
            : null
        const resetAtMs = b.reset_time ? Date.parse(b.reset_time) : null
        return {
          id: b.id || `${g.name}-${b.window}`,
          label:
            b.window === '5h'
              ? '5 小时额度剩余'
              : b.window === 'weekly'
                ? '7 天周额度剩余'
                : b.name || b.window,
          window: b.window || 'other',
          remainingPercent: remPct,
          resetAt: resetAtMs && !Number.isNaN(resetAtMs) ? resetAtMs : null,
          description: b.description || null,
        }
      }),
    }))

    // 计算主显示摘要（优先 Gemini 组的 5h 剩余）
    const geminiGroup = groups[0]
    const fiveH = geminiGroup?.buckets.find((b) => b.window === '5h')
    const weekly = geminiGroup?.buckets.find((b) => b.window === 'weekly')
    const lowest = [fiveH, weekly]
      .filter((b) => b && typeof b.remainingPercent === 'number')
      .sort((a, b) => (a.remainingPercent ?? 100) - (b.remainingPercent ?? 100))[0]

    return {
      agentId: 'agy',
      status:
        lowest && (lowest.remainingPercent ?? 100) <= 0
          ? 'limited'
          : 'ok',
      planLabel: 'Antigravity 订阅',
      note: parsed?.command?.data?.description || null,
      headlinePercent:
        typeof fiveH?.remainingPercent === 'number'
          ? Math.round(fiveH.remainingPercent)
          : typeof weekly?.remainingPercent === 'number'
            ? Math.round(weekly.remainingPercent)
            : null,
      headlineWindow: fiveH ? '5h' : weekly ? 'weekly' : null,
      headlineResetAt: lowest?.resetAt || fiveH?.resetAt || weekly?.resetAt || null,
      groups,
      fetchedAt: Date.now(),
    }
  } catch {
    return {
      agentId: 'agy',
      status: 'error',
      planLabel: 'Antigravity 订阅',
      groups: [],
      error: rawOut.slice(0, 200),
      fetchedAt: Date.now(),
    }
  }
}

/**
 * 递归寻找 ~/.codex/sessions 下按修改时间最新的若干 rollout-*.jsonl 文件
 * 注意：历史日期目录里的会话可能被 `codex exec resume` 续聊，因此必须遍历近几个月/全目录后按 mtimeMs 排序，
 * 不能只扫当天目录就提前截断，否则会漏掉刚被续聊并触发 100% 限流的会话文件。
 */
async function findRecentCodexRollouts(sessionsRoot, maxFiles = 20) {
  if (!fs.existsSync(sessionsRoot)) return []
  const found = []
  const MAX_SCAN_FILES = 1200

  async function walk(dir, depth) {
    if (depth > 4 || found.length >= MAX_SCAN_FILES) return
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    // 倒序遍历年/月/日目录，优先覆盖近期月份（即便总量超大也先扫近几个月的续聊文件）
    entries.sort((a, b) => b.name.localeCompare(a.name))
    for (const entry of entries) {
      if (found.length >= MAX_SCAN_FILES) break
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          const st = await fsp.stat(full)
          found.push({ path: full, mtimeMs: st.mtimeMs })
        } catch {
          // ignore
        }
      }
    }
  }

  await walk(sessionsRoot, 0)
  found.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return found.slice(0, maxFiles)
}

/**
 * 2. 读取 Codex 本地真实订阅额度快照（~/.codex/sessions/rollout-*.jsonl 中的 rate_limits + 本地实时限流记录）
 */
async function fetchCodexQuota() {
  const health = (await cliRunner.checkAllAgents()).find((a) => a.id === 'codex')
  if (!health?.available) {
    return {
      agentId: 'codex',
      status: 'missing',
      planLabel: null,
      groups: [],
      summaryText: '未检测到 codex CLI',
      fetchedAt: Date.now(),
    }
  }

  const sessionsDir = path.join(os.homedir(), '.codex', 'sessions')
  const rollouts = await findRecentCodexRollouts(sessionsDir, 20)

  let latestSnapshot = null
  let snapshotTimestamp = 0
  let matchedFiles = 0

  for (const file of rollouts) {
    try {
      const content = await fsp.readFile(file.path, 'utf8')
      const lines = content.split(/\r?\n/)
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]
        if (!line || !line.includes('"rate_limits"')) continue
        let obj
        try {
          obj = JSON.parse(line)
        } catch {
          continue
        }
        const rl = obj?.payload?.rate_limits
        if (rl && (rl.primary || rl.secondary)) {
          const ts = obj.timestamp ? Date.parse(obj.timestamp) : file.mtimeMs
          const validTs = Number.isNaN(ts) ? file.mtimeMs : ts
          if (!latestSnapshot || validTs > snapshotTimestamp) {
            latestSnapshot = rl
            snapshotTimestamp = validTs
          }
          matchedFiles++
          break
        }
      }
      // 最多比对最新修改的 5 个含 rate_limits 的会话，确保取到严格最新时间戳
      if (matchedFiles >= 5) break
    } catch {
      // ignore unreadable file
    }
  }
  if (!snapshotTimestamp) snapshotTimestamp = null

  const healthMap = store.loadHealthMap()
  const codexHealth = healthMap.codex || {}
  const now = Date.now()

  const buckets = []
  if (latestSnapshot?.primary) {
    const p = latestSnapshot.primary
    const resetAtMs = typeof p.resets_at === 'number' ? p.resets_at * 1000 : null
    const expired = Boolean(resetAtMs && resetAtMs <= now)
    const remPct = expired
      ? 100
      : Math.max(0, Math.round((100 - Number(p.used_percent || 0)) * 10) / 10)
    const hours = Math.round((p.window_minutes || 300) / 60)
    buckets.push({
      id: 'codex-primary',
      label: `${hours} 小时窗口剩余`,
      window: '5h',
      remainingPercent: remPct,
      resetAt: expired ? null : resetAtMs,
      description: expired
        ? '上一轮 5 小时窗口已自动刷新'
        : `已用 ${p.used_percent}%`,
    })
  }

  if (latestSnapshot?.secondary) {
    const s = latestSnapshot.secondary
    const resetAtMs = typeof s.resets_at === 'number' ? s.resets_at * 1000 : null
    const expired = Boolean(resetAtMs && resetAtMs <= now)
    const remPct = expired
      ? 100
      : Math.max(0, Math.round((100 - Number(s.used_percent || 0)) * 10) / 10)
    const days = Math.round((s.window_minutes || 10080) / 1440)
    buckets.push({
      id: 'codex-secondary',
      label: `${days} 天周额度剩余`,
      window: 'weekly',
      remainingPercent: remPct,
      resetAt: expired ? null : resetAtMs,
      description: expired
        ? '上一轮周窗口已自动刷新'
        : `已用 ${s.used_percent}%`,
    })
  }

  // 如果最近一次真实调用刚触发了限流且尚在冷却期内，合并最新精确重置时间
  if (
    codexHealth.rateLimited &&
    codexHealth.resetAt &&
    codexHealth.resetAt > now
  ) {
    const weeklyBucket = buckets.find((b) => b.window === 'weekly')
    if (weeklyBucket) {
      weeklyBucket.remainingPercent = 0
      weeklyBucket.resetAt = codexHealth.resetAt
    } else {
      buckets.push({
        id: 'codex-limit',
        label: '当前订阅限流冷却',
        window: 'weekly',
        remainingPercent: 0,
        resetAt: codexHealth.resetAt,
        description: codexHealth.lastMessage || '额度暂满',
      })
    }
  }

  const lowest = buckets
    .filter((b) => typeof b.remainingPercent === 'number')
    .sort((a, b) => (a.remainingPercent ?? 100) - (b.remainingPercent ?? 100))[0]

  const planStr = latestSnapshot?.plan_type
    ? `ChatGPT ${String(latestSnapshot.plan_type).toUpperCase()}`
    : 'Codex 订阅'

  const creditsBalance = latestSnapshot?.credits?.balance
  return {
    agentId: 'codex',
    status:
      lowest && (lowest.remainingPercent ?? 100) <= 0
        ? 'limited'
        : buckets.length > 0
          ? 'ok'
          : 'info',
    planLabel: planStr,
    note:
      snapshotTimestamp
        ? `同步自本机最近一次 Codex 会话快照（${new Date(snapshotTimestamp).toLocaleString()}）${creditsBalance && creditsBalance !== '0' ? ` · 额外额度余额 $${creditsBalance}` : ''}`
        : '本机尚无 Codex 会话额度快照，发送一次消息后将自动同步。',
    headlinePercent:
      typeof lowest?.remainingPercent === 'number'
        ? Math.round(lowest.remainingPercent)
        : null,
    headlineWindow: lowest?.window || null,
    headlineResetAt: lowest?.resetAt || null,
    groups:
      buckets.length > 0
        ? [{ name: 'Codex 订阅额度窗口', description: planStr, buckets }]
        : [],
    fetchedAt: Date.now(),
  }
}

/**
 * 3. 读取 Claude Code 登录与订阅状态 (`claude auth status`)
 */
async function fetchClaudeQuota() {
  const health = (await cliRunner.checkAllAgents()).find((a) => a.id === 'claude')
  if (!health?.available || !health.path) {
    return {
      agentId: 'claude',
      status: 'missing',
      planLabel: null,
      groups: [],
      summaryText: '未检测到 claude CLI',
      fetchedAt: Date.now(),
    }
  }

  const out = await new Promise((resolve) => {
    const cmd = health.path.endsWith('.cmd')
      ? path.join(path.dirname(health.path), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
      : health.path
    const exe = fs.existsSync(cmd) ? cmd : health.path
    execFile(
      exe,
      ['auth', 'status'],
      { timeout: 6000, windowsHide: true, encoding: 'utf8' },
      (_err, stdout) => resolve(stdout || ''),
    )
  })

  try {
    const parsed = JSON.parse(out.trim())
    if (!parsed.loggedIn) {
      return {
        agentId: 'claude',
        status: 'unauthenticated',
        planLabel: 'Claude Code',
        groups: [],
        note: '本机 Claude Code 尚未登录。请在终端运行 `claude login` 登录后即可复用订阅额度。',
        fetchedAt: Date.now(),
      }
    }
    return {
      agentId: 'claude',
      status: 'ok',
      planLabel: `Claude Code (${parsed.authMethod || '已登录'})`,
      note: `登录状态正常（提供方：${parsed.apiProvider || 'Anthropic'}）。Claude CLI 不公开静态余量百分比，实时 Token 与费用将在每次对话及底栏自动统计。`,
      groups: [],
      fetchedAt: Date.now(),
    }
  } catch {
    return {
      agentId: 'claude',
      status: 'info',
      planLabel: 'Claude Code',
      groups: [],
      note: '已安装 Claude Code CLI（暂未获取到 auth status JSON）。',
      fetchedAt: Date.now(),
    }
  }
}

/**
 * 4. Gemini API 直连 / CLI 状态摘要
 */
async function fetchGeminiQuota() {
  const health = (await cliRunner.checkAllAgents()).find((a) => a.id === 'gemini')

  if (geminiApi.hasGeminiApiKey()) {
    return {
      agentId: 'gemini',
      status: health?.rateLimited ? 'limited' : 'ok',
      planLabel: 'Gemini API 直连 (GEMINI_API_KEY)',
      note:
        '已直连系统环境变量 GEMINI_API_KEY（支持多模态图文 / PDF / 音视频流式对话，替代个人 Gemini CLI）。按 Google AI Studio API 计费/免费额度限额实时结算，Token 统计在每次对话底栏实时显示。',
      headlineResetAt: health?.resetAt || null,
      groups: [],
      fetchedAt: Date.now(),
    }
  }

  if (!health?.available) {
    return {
      agentId: 'gemini',
      status: 'missing',
      planLabel: null,
      groups: [],
      summaryText: '未检测到 GEMINI_API_KEY 或 gemini CLI',
      fetchedAt: Date.now(),
    }
  }

  return {
    agentId: 'gemini',
    status: health.rateLimited
      ? 'limited'
      : health.lastStatus === 'error'
        ? 'error'
        : 'info',
    planLabel: 'Gemini CLI',
    note:
      health.lastMessage ||
      '未检测到系统环境变量 GEMINI_API_KEY；配置 GEMINI_API_KEY 后可直接通过官方多模态 API 对话。',
    headlineResetAt: health.resetAt || null,
    groups: [],
    fetchedAt: Date.now(),
  }
}

/**
 * 5. KiroCrew 账户与本地实耗统计（经官方非敏感命令读取，绝不触碰凭据文件）
 */
async function fetchKiroQuota() {
  const health = (await cliRunner.checkAllAgents()).find((a) => a.id === 'kiro')
  const info = await kiroAcpEngine.getKiroQuotaInfo()

  if (!info.installed) {
    return {
      agentId: 'kiro',
      status: 'missing',
      planLabel: null,
      groups: [],
      summaryText: '未检测到 KiroCrew 安装',
      fetchedAt: Date.now(),
    }
  }

  if (!info.signedIn && info.kasRoute === 'kas-bundle') {
    return {
      agentId: 'kiro',
      status: 'unauthenticated',
      planLabel: 'KiroCrew',
      groups: [],
      note: '已检测到本机 KiroCrew，但尚未登录 Kiro 账户。请打开 KiroCrew 桌面端登录或运行 `kirocrew kas login`。',
      fetchedAt: Date.now(),
    }
  }

  const usageParts = []
  if (info.usage7d) {
    usageParts.push(
      `近 7 天本地实耗 ${info.usage7d.credits.toFixed(2)} credits（${info.usage7d.turns} 轮）`,
    )
  }
  if (typeof info.todayCredits === 'number') {
    usageParts.push(`今日 ${info.todayCredits.toFixed(2)} credits`)
  }
  const usageTail = usageParts.length > 0 ? `；${usageParts.join('，')}。` : '。'

  return {
    agentId: 'kiro',
    status: health?.rateLimited ? 'limited' : info.signedIn ? 'ok' : 'info',
    planLabel: info.accountType ? `KiroCrew (${info.accountType})` : 'KiroCrew 账户配额',
    note: `使用本机 KiroCrew 账户额度（路由：${info.kasRoute || 'kas-bundle'}）。KiroCrew 本地不公开剩余百分比配额接口${usageTail}`,
    headlineResetAt: health?.resetAt || null,
    groups: [],
    fetchedAt: Date.now(),
  }
}

/**
 * 并发拉取全部 5 个本地订阅 CLI / 引擎的真实额度与账户状态
 */
async function fetchAllQuotas() {
  const [agy, codex, claude, gemini, kiro] = await Promise.all([
    fetchAgyQuota(),
    fetchCodexQuota(),
    fetchClaudeQuota(),
    fetchGeminiQuota(),
    fetchKiroQuota(),
  ])
  return {
    fetchedAt: Date.now(),
    items: [agy, codex, claude, gemini, kiro],
  }
}

module.exports = {
  fetchAllQuotas,
  computeRemainingSeconds,
}
