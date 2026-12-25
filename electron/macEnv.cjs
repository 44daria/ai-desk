const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

let hydrated = false

const SYNC_ENV_KEYS = new Set([
  'PATH',
  'GEMINI_API_KEY',
  'AI_DESK_DRAFTS_DIR',
  'AI_DESK_PORT',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'LANG',
  'LC_ALL',
])

/**
 * macOS 桌面应用（.app）从 Finder / 应用程序双击启动时，默认只继承极简 PATH（缺少 Homebrew / npm / nvm），
 * 也读不到 ~/.zshrc 或 ~/.zprofile 里 export 的 GEMINI_API_KEY / AI_DESK_DRAFTS_DIR。
 * 本函数在 darwin 上启动时静默同步一次登录 Shell 环境变量，并补齐常见 macOS CLI 目录（绝不打印任何密钥）。
 */
function hydrateMacLoginEnv() {
  if (hydrated || process.platform !== 'darwin') return
  hydrated = true

  const shell = process.env.SHELL || '/bin/zsh'
  const tryArgs = [
    ['-ilc', 'env -0'],
    ['-lc', 'env -0'],
  ]

  for (const args of tryArgs) {
    try {
      const out = execFileSync(shell, args, {
        timeout: 3500,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      if (!out) continue
      const entries = out.split('\0')
      for (const item of entries) {
        const idx = item.indexOf('=')
        if (idx <= 0) continue
        const key = item.slice(0, idx)
        const val = item.slice(idx + 1)
        if (!SYNC_ENV_KEYS.has(key) || !val) continue
        if (key === 'PATH') {
          const curParts = (process.env.PATH || '').split(':').filter(Boolean)
          const merged = [...new Set([...val.split(':').filter(Boolean), ...curParts])]
          process.env.PATH = merged.join(':')
        } else if (!process.env[key]) {
          process.env[key] = val
        }
      }
      break
    } catch {
      // try next shell invocation mode
    }
  }

  // 兜底补齐 macOS 常见 Homebrew / 用户级 CLI 目录
  const home = os.homedir()
  const extraBins = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.agy', 'bin'),
    '/Applications/Antigravity.app/Contents/Resources/app/bin',
  ]

  const currentParts = (process.env.PATH || '').split(':').filter(Boolean)
  for (const dir of extraBins) {
    if (!currentParts.includes(dir) && fs.existsSync(dir)) {
      currentParts.push(dir)
    }
  }
  process.env.PATH = currentParts.join(':')
}

module.exports = {
  hydrateMacLoginEnv,
}
