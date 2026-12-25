const { execFileSync } = require('child_process')

const CACHE_TTL_MS = 20000
let cachedProxy = null
let cachedAt = 0

function normalizeProxyUrl(raw, defaultScheme = 'http') {
  const val = String(raw || '').trim()
  if (!val) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(val)) return val
  return `${defaultScheme}://${val}`
}

function parseWindowsProxyServer(raw) {
  const text = String(raw || '').trim()
  if (!text) return null

  if (!text.includes('=')) {
    const url = normalizeProxyUrl(text, 'http')
    return url ? { http: url, https: url, all: url } : null
  }

  let http = null
  let https = null
  let socks = null
  for (const seg of text.split(';')) {
    const idx = seg.indexOf('=')
    if (idx <= 0) continue
    const k = seg.slice(0, idx).trim().toLowerCase()
    const v = seg.slice(idx + 1).trim()
    if (!v) continue
    if (k === 'http') http = normalizeProxyUrl(v, 'http')
    else if (k === 'https') https = normalizeProxyUrl(v, 'http')
    else if (k === 'socks' || k === 'socks5') socks = normalizeProxyUrl(v, 'socks5')
  }

  const effectiveHttp = http || https || socks
  const effectiveHttps = https || http || socks
  if (!effectiveHttp && !effectiveHttps) return null
  return {
    http: effectiveHttp,
    https: effectiveHttps,
    all: socks || effectiveHttps || effectiveHttp,
  }
}

function detectWindowsSystemProxy() {
  try {
    const out = execFileSync(
      'reg.exe',
      [
        'query',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
      ],
      { timeout: 1500, windowsHide: true, encoding: 'utf8' },
    )
    const enableMatch = out.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i)
    if (!enableMatch || parseInt(enableMatch[1], 16) !== 1) {
      return null
    }
    const serverMatch = out.match(/ProxyServer\s+REG_SZ\s+(.+)/i)
    if (!serverMatch) return null
    const parsed = parseWindowsProxyServer(serverMatch[1])
    if (!parsed) return null

    const overrideMatch = out.match(/ProxyOverride\s+REG_SZ\s+(.+)/i)
    const extraNoProxy = overrideMatch
      ? overrideMatch[1]
          .trim()
          .split(';')
          .map((s) => s.trim())
          .filter((s) => s && s !== '<local>')
      : []

    return {
      ...parsed,
      source: 'windows-wininet',
      noProxy: Array.from(
        new Set(['localhost', '127.0.0.1', '::1', ...extraNoProxy]),
      ).join(','),
    }
  } catch {
    return null
  }
}

function detectMacSystemProxy() {
  try {
    const out = execFileSync('scutil', ['--proxy'], {
      timeout: 1500,
      encoding: 'utf8',
    })
    const get = (key) => {
      const m = out.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'm'))
      return m ? m[1].trim() : ''
    }
    let http = null
    let https = null
    let socks = null
    if (get('HTTPEnable') === '1' && get('HTTPProxy') && get('HTTPPort')) {
      http = `http://${get('HTTPProxy')}:${get('HTTPPort')}`
    }
    if (get('HTTPSEnable') === '1' && get('HTTPSProxy') && get('HTTPSPort')) {
      https = `http://${get('HTTPSProxy')}:${get('HTTPSPort')}`
    }
    if (get('SOCKSEnable') === '1' && get('SOCKSProxy') && get('SOCKSPort')) {
      socks = `socks5://${get('SOCKSProxy')}:${get('SOCKSPort')}`
    }
    const effectiveHttp = http || https || socks
    const effectiveHttps = https || http || socks
    if (!effectiveHttp && !effectiveHttps) return null
    return {
      http: effectiveHttp,
      https: effectiveHttps,
      all: socks || effectiveHttps || effectiveHttp,
      source: 'macos-scutil',
      noProxy: 'localhost,127.0.0.1,::1',
    }
  } catch {
    return null
  }
}

/**
 * 探测操作系统代理（Windows WinINET / macOS scutil），用于自动桥接给不读系统代理注册表的 Go/Node CLI（如 agy.exe）。
 * 绝不覆盖用户手动设置的 HTTP_PROXY / HTTPS_PROXY。
 */
function detectSystemProxy(forceRefresh = false) {
  const now = Date.now()
  if (!forceRefresh && cachedAt > 0 && now - cachedAt < CACHE_TTL_MS) {
    return cachedProxy
  }

  let detected = null
  if (process.platform === 'win32') {
    detected = detectWindowsSystemProxy()
  } else if (process.platform === 'darwin') {
    detected = detectMacSystemProxy()
  }

  cachedProxy = detected
  cachedAt = now
  return detected
}

function mergeNoProxy(existing, detectedNoProxy) {
  const parts = new Set(['localhost', '127.0.0.1', '::1'])
  for (const src of [existing, detectedNoProxy]) {
    if (!src) continue
    for (const item of String(src).split(/[;,]/)) {
      const t = item.trim()
      if (t) parts.add(t)
    }
  }
  return Array.from(parts).join(',')
}

/**
 * 构建子进程环境变量：保留 process.env，并在未显式配置代理环境变量时自动注入本机系统代理。
 */
function buildCliEnv(extraEnv = {}, { refresh = false } = {}) {
  const env = { ...process.env, NO_COLOR: '1', ...extraEnv }
  const hasExplicitProxy = Boolean(
    env.HTTPS_PROXY ||
      env.https_proxy ||
      env.HTTP_PROXY ||
      env.http_proxy ||
      env.ALL_PROXY ||
      env.all_proxy,
  )

  if (!hasExplicitProxy) {
    const sys = detectSystemProxy(refresh)
    if (sys) {
      if (sys.http) {
        env.HTTP_PROXY = sys.http
        env.http_proxy = sys.http
      }
      if (sys.https) {
        env.HTTPS_PROXY = sys.https
        env.https_proxy = sys.https
      }
      if (sys.all && /^socks/i.test(sys.all)) {
        env.ALL_PROXY = sys.all
        env.all_proxy = sys.all
      }
      const noProxy = mergeNoProxy(env.NO_PROXY || env.no_proxy, sys.noProxy)
      env.NO_PROXY = noProxy
      env.no_proxy = noProxy
    }
  } else {
    const noProxy = mergeNoProxy(env.NO_PROXY || env.no_proxy, '')
    env.NO_PROXY = noProxy
    env.no_proxy = noProxy
  }

  return env
}

function describeProxyStatus(refresh = false) {
  const explicit =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy
  if (explicit) return `环境变量代理 ${explicit}`
  const sys = detectSystemProxy(refresh)
  if (sys?.https) return `系统代理 ${sys.https}`
  return '直连（未检测到系统代理）'
}

module.exports = {
  detectSystemProxy,
  buildCliEnv,
  describeProxyStatus,
}
