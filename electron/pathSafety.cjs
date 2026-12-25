const fs = require('fs')
const path = require('path')

/**
 * 严格判定 targetPath 是否位于 rootDir 内部（防止 C:\proj 匹配 C:\proj-secret 同级前缀绕过，以及符号链接逃逸）
 */
function isPathInside(rootDir, targetPath) {
  if (!rootDir || !targetPath) return false
  try {
    const resolvedRoot = path.resolve(rootDir)
    const resolvedTarget = path.resolve(targetPath)

    const realRoot = fs.existsSync(resolvedRoot)
      ? fs.realpathSync(resolvedRoot)
      : resolvedRoot

    // 如果目标存在则校验真实路径；如果尚未创建则校验最近存在的父目录真实路径
    let realTarget = resolvedTarget
    if (fs.existsSync(resolvedTarget)) {
      realTarget = fs.realpathSync(resolvedTarget)
    } else {
      let cur = path.dirname(resolvedTarget)
      const tailParts = [path.basename(resolvedTarget)]
      while (cur && !fs.existsSync(cur)) {
        const parent = path.dirname(cur)
        if (parent === cur) break
        tailParts.unshift(path.basename(cur))
        cur = parent
      }
      if (cur && fs.existsSync(cur)) {
        realTarget = path.join(fs.realpathSync(cur), ...tailParts)
      }
    }

    const normRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot
    const normTarget =
      process.platform === 'win32' ? realTarget.toLowerCase() : realTarget

    const rel = path.relative(normRoot, normTarget)
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
  } catch {
    return false
  }
}

/**
 * 允许精确等于 rootDir 或位于 rootDir 内部
 */
function isPathSameOrInside(rootDir, targetPath) {
  if (!rootDir || !targetPath) return false
  try {
    const r = path.resolve(rootDir)
    const t = path.resolve(targetPath)
    const normR = process.platform === 'win32' ? r.toLowerCase() : r
    const normT = process.platform === 'win32' ? t.toLowerCase() : t
    if (normR === normT) return true
    return isPathInside(rootDir, targetPath)
  } catch {
    return false
  }
}

/**
 * 验证本地绝对路径合法且非 UNC 网络共享路径（防止 \\evil\share 或 URL scheme 滥用）
 */
function isSafeExistingLocalPath(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return false
  const trimmed = targetPath.trim()
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return false
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return false
  if (!path.isAbsolute(trimmed)) return false
  return fs.existsSync(trimmed)
}

/**
 * 生成安全的 aidesk-asset:// URL，彻底取代将多 MB Base64 塞入 threads.json
 */
function toAssetUrl(absPath) {
  if (!absPath) return ''
  return `aidesk-asset://local?path=${encodeURIComponent(path.resolve(absPath))}`
}

module.exports = {
  isPathInside,
  isPathSameOrInside,
  isSafeExistingLocalPath,
  toAssetUrl,
}
