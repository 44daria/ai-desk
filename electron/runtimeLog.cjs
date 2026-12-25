const fs = require('fs')
const path = require('path')
const store = require('./store.cjs')

const MAX_LOG_BYTES = 2 * 1024 * 1024

function redactSecrets(text) {
  return String(text || '')
    .replace(/AIzaSy[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/GOCSPX-[0-9A-Za-z_-]{16,}/g, '[REDACTED_OAUTH_SECRET]')
    .replace(/ya29\.[0-9A-Za-z._-]{20,}/g, '[REDACTED_OAUTH_TOKEN]')
    .replace(/gh[pousr]_[0-9A-Za-z_]{20,}/g, '[REDACTED_GH_TOKEN]')
    .replace(/sk-[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(
      /(access_token|refresh_token|client_secret|x-aidesk-token|ai_desk_sid)["']?\s*[:=]\s*["']?[^\s"',;}]+/gi,
      '$1=[REDACTED]',
    )
}

let customLogRoot = null

function setLogRoot(rootDir) {
  if (rootDir && typeof rootDir === 'string') {
    customLogRoot = rootDir
  }
}

function getLogsDir() {
  const base = customLogRoot || store.getDataRoot()
  const dir = path.join(base, 'logs')
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return dir
}

function getLogPath() {
  return path.join(getLogsDir(), 'runtime.log')
}

function formatMessage(message, extra) {
  const base = String(message || '')
  if (!extra) return base
  const detail =
    extra instanceof Error
      ? extra.stack || extra.message
      : typeof extra === 'string'
        ? extra
        : JSON.stringify(extra)
  return `${base}: ${detail}`
}

function appendLog(level, tag, message, extra) {
  try {
    const file = getLogPath()
    if (fs.existsSync(file)) {
      const st = fs.statSync(file)
      if (st.size > MAX_LOG_BYTES) {
        const prev = path.join(getLogsDir(), 'runtime.prev.log')
        try {
          if (fs.existsSync(prev)) fs.unlinkSync(prev)
          fs.renameSync(file, prev)
        } catch {
          // ignore rotate failure
        }
      }
    }
    const ts = new Date().toISOString()
    const line = `[${ts}] [${level}] [${tag}] ${redactSecrets(formatMessage(message, extra)).replace(/\r?\n/g, ' \\n ')}\n`
    fs.appendFileSync(file, line, 'utf8')
  } catch {
    // never crash caller on log error
  }
}

function getLogInfo() {
  const file = getLogPath()
  let exists = false
  let size = 0
  let recentLines = []
  try {
    if (fs.existsSync(file)) {
      exists = true
      const st = fs.statSync(file)
      size = st.size
      const raw = fs.readFileSync(file, 'utf8')
      recentLines = raw.split(/\r?\n/).filter(Boolean).slice(-60)
    }
  } catch {
    // ignore
  }
  return {
    path: file,
    exists,
    size,
    sizeBytes: size,
    tail: recentLines.join('\n'),
    recentLines,
  }
}

module.exports = {
  setLogRoot,
  getLogPath,
  getLogFilePath: getLogPath,
  getLogInfo,
  info: (tag, msg, extra) => appendLog('INFO', tag, msg, extra),
  warn: (tag, msg, extra) => appendLog('WARN', tag, msg, extra),
  error: (tag, msg, extra) => appendLog('ERROR', tag, msg, extra),
}
