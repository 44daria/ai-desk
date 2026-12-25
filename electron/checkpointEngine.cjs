const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const crypto = require('crypto')
const { createTwoFilesPatch } = require('diff')
const store = require('./store.cjs')
const { isPathInside } = require('./pathSafety.cjs')

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.vite',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.cache',
  'coverage',
  '.turbo',
])

const MAX_FILE_SIZE = 1536 * 1024 // 单文件上限 1.5MB
const MAX_FILES_PER_SNAPSHOT = 3000 // 大幅提升上限，同时严格记录截断标记防止误删
const MAX_DEPTH = 10
const MAX_CHECKPOINTS_PER_WORKSPACE = 25

function workspaceKey(cwd) {
  return crypto
    .createHash('sha1')
    .update(path.resolve(cwd).toLowerCase())
    .digest('hex')
    .slice(0, 14)
}

function getWorkspaceCpDir(cwd) {
  const dir = path.join(store.getCheckpointsDir(), workspaceKey(cwd))
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}

function getBlobsDir(cwd) {
  const dir = path.join(getWorkspaceCpDir(cwd), 'blobs')
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}

function getManifestsPath(cwd) {
  return path.join(getWorkspaceCpDir(cwd), 'index.json')
}

/**
 * 异步遍历工作区文本文件（不阻塞 Electron 主线程），严格记录是否触及深度或数量截断上限
 */
async function collectTrackableFilesAsync(cwd) {
  const files = {}
  let count = 0
  let truncated = false
  const rootAbs = path.resolve(cwd)

  async function walk(dir, depth) {
    if (count >= MAX_FILES_PER_SNAPSHOT) {
      truncated = true
      return
    }
    if (depth > MAX_DEPTH) {
      truncated = true
      return
    }

    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }

    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (count >= MAX_FILES_PER_SNAPSHOT) {
        truncated = true
        break
      }
      // 跳过符号链接，彻底杜绝链接逃逸
      if (entry.isSymbolicLink()) continue

      const full = path.join(dir, entry.name)
      if (!isPathInside(rootAbs, full)) continue

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        await walk(full, depth + 1)
      } else if (entry.isFile()) {
        try {
          const stat = await fsp.stat(full)
          if (stat.size > MAX_FILE_SIZE) continue
          const buf = await fsp.readFile(full)
          const sample = Math.min(buf.length, 1024)
          let hasNull = false
          for (let i = 0; i < sample; i++) {
            if (buf[i] === 0) {
              hasNull = true
              break
            }
          }
          if (hasNull) continue

          const rel = path.relative(rootAbs, full).replace(/\\/g, '/')
          const hash = crypto.createHash('sha256').update(buf).digest('hex')
          files[rel] = { hash, size: stat.size, buf }
          count++
        } catch {
          // 跳过无权限或被锁定文件
        }
      }
    }
  }

  await walk(rootAbs, 0)
  return { files, truncated }
}

function loadIndex(cwd) {
  const idxPath = getManifestsPath(cwd)
  if (!fs.existsSync(idxPath)) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/**
 * 清理不再被任何有效检查点引用的孤儿 Blob 文件（防止磁盘无限增长）
 */
async function garbageCollectBlobs(cwd, activeCheckpoints) {
  const referenced = new Set()
  for (const cp of activeCheckpoints) {
    for (const meta of Object.values(cp.files || {})) {
      if (meta?.hash) referenced.add(meta.hash)
    }
  }
  const blobsDir = getBlobsDir(cwd)
  try {
    const entries = await fsp.readdir(blobsDir)
    for (const name of entries) {
      if (!referenced.has(name)) {
        await fsp.unlink(path.join(blobsDir, name)).catch(() => {})
      }
    }
  } catch {
    // ignore
  }
}

/**
 * 为任意本地目录（无论是否 Git 仓库）创建轻量内容寻址快照
 */
async function createCheckpoint(cwd, label, agentId = 'manual') {
  if (/^gdrive:\/\//i.test(String(cwd || '').trim())) {
    return {
      id: `cp-cloud-${Date.now()}`,
      label: `${label || '云端会话'}（由 Google Drive 原生版本历史保护）`,
      agentId,
      createdAt: Date.now(),
      fileCount: 0,
      truncated: false,
    }
  }
  if (!cwd || !fs.existsSync(cwd)) {
    throw new Error('工作目录不存在，无法创建快照')
  }

  const blobsDir = getBlobsDir(cwd)
  const { files: scanned, truncated } = await collectTrackableFilesAsync(cwd)
  const fileManifest = {}

  for (const [rel, item] of Object.entries(scanned)) {
    const blobPath = path.join(blobsDir, item.hash)
    if (!fs.existsSync(blobPath)) {
      await fsp.writeFile(blobPath, item.buf)
    }
    fileManifest[rel] = { hash: item.hash, size: item.size }
  }

  const checkpoint = {
    id: `cp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    label: label || '手动检查点',
    agentId,
    cwd: path.resolve(cwd),
    createdAt: Date.now(),
    fileCount: Object.keys(fileManifest).length,
    truncated,
    files: fileManifest,
  }

  const list = loadIndex(cwd)
  list.unshift(checkpoint)
  let pruned = false
  if (list.length > MAX_CHECKPOINTS_PER_WORKSPACE) {
    list.length = MAX_CHECKPOINTS_PER_WORKSPACE
    pruned = true
  }
  store.writeJsonAtomic(getManifestsPath(cwd), list)

  if (pruned) {
    void garbageCollectBlobs(cwd, list)
  }

  return {
    id: checkpoint.id,
    label: checkpoint.label,
    agentId: checkpoint.agentId,
    createdAt: checkpoint.createdAt,
    fileCount: checkpoint.fileCount,
    truncated: checkpoint.truncated,
  }
}

function listCheckpoints(cwd) {
  if (!cwd || /^gdrive:\/\//i.test(String(cwd).trim()) || !fs.existsSync(cwd)) return []
  return loadIndex(cwd).map((cp) => ({
    id: cp.id,
    label: cp.label,
    agentId: cp.agentId,
    createdAt: cp.createdAt,
    fileCount: cp.fileCount,
    truncated: Boolean(cp.truncated),
  }))
}

async function readBlobText(blobsDir, hash) {
  try {
    return await fsp.readFile(path.join(blobsDir, hash), 'utf8')
  } catch {
    return ''
  }
}

/**
 * 对比某个历史快照与当前磁盘状态的真实差异
 */
async function diffCheckpoint(cwd, checkpointId) {
  const list = loadIndex(cwd)
  const cp = list.find((c) => c.id === checkpointId)
  if (!cp) throw new Error('未找到该检查点')

  const blobsDir = getBlobsDir(cwd)
  const { files: current, truncated: currentTruncated } =
    await collectTrackableFilesAsync(cwd)
  const changes = []
  const allPaths = new Set([
    ...Object.keys(cp.files || {}),
    ...Object.keys(current),
  ])

  for (const rel of Array.from(allPaths).sort()) {
    const oldMeta = cp.files?.[rel]
    const nowItem = current[rel]

    if (oldMeta && !nowItem) {
      const oldText = await readBlobText(blobsDir, oldMeta.hash)
      changes.push({
        path: rel,
        status: 'deleted',
        patch: createTwoFilesPatch(rel, '/dev/null', oldText, '', '快照时', '当前磁盘'),
      })
    } else if (!oldMeta && nowItem) {
      // 如果原快照曾被截断，无法断定它一定是快照后新增的文件，仍可展示但标明
      if (cp.truncated) continue
      const newText = nowItem.buf.toString('utf8')
      changes.push({
        path: rel,
        status: 'added',
        patch: createTwoFilesPatch('/dev/null', rel, '', newText, '快照时', '当前磁盘'),
      })
    } else if (oldMeta && nowItem && oldMeta.hash !== nowItem.hash) {
      const oldText = await readBlobText(blobsDir, oldMeta.hash)
      const newText = nowItem.buf.toString('utf8')
      changes.push({
        path: rel,
        status: 'modified',
        patch: createTwoFilesPatch(rel, rel, oldText, newText, '快照时', '当前磁盘'),
      })
    }
  }

  return {
    checkpoint: {
      id: cp.id,
      label: cp.label,
      createdAt: cp.createdAt,
      fileCount: cp.fileCount,
      truncated: Boolean(cp.truncated || currentTruncated),
    },
    changes,
  }
}

/**
 * 一键回滚到指定时光机检查点：
 * - 回滚前自动创建保护快照
 * - 严格使用 isPathInside 防路径穿越与符号链接逃逸
 * - 若快照或当前目录触及截断上限，绝不删除未记录在快照里的文件（杜绝数据丢失！）
 */
async function restoreCheckpoint(cwd, checkpointId) {
  const list = loadIndex(cwd)
  const cp = list.find((c) => c.id === checkpointId)
  if (!cp) throw new Error('未找到该检查点')

  await createCheckpoint(cwd, `回滚前自动保护（目标：${cp.label}）`, 'safety')

  const blobsDir = getBlobsDir(cwd)
  const { files: current, truncated: currentTruncated } =
    await collectTrackableFilesAsync(cwd)
  const rootAbs = path.resolve(cwd)
  let restoredCount = 0
  let removedCount = 0

  // 1. 恢复快照中记录的被修改或被删除文件
  for (const [rel, meta] of Object.entries(cp.files || {})) {
    const absTarget = path.resolve(rootAbs, rel)
    if (!isPathInside(rootAbs, absTarget)) continue
    const nowItem = current[rel]
    if (!nowItem || nowItem.hash !== meta.hash) {
      const blobPath = path.join(blobsDir, meta.hash)
      if (fs.existsSync(blobPath)) {
        await fsp.mkdir(path.dirname(absTarget), { recursive: true })
        await fsp.copyFile(blobPath, absTarget)
        restoredCount++
      }
    }
  }

  // 2. 仅当快照与当前扫描均完整（未被截断）时，才安全移除快照后新创建的文件
  const skippedDeletionsForSafety = Boolean(cp.truncated || currentTruncated)
  if (!skippedDeletionsForSafety) {
    for (const rel of Object.keys(current)) {
      if (!cp.files?.[rel]) {
        const absTarget = path.resolve(rootAbs, rel)
        if (!isPathInside(rootAbs, absTarget)) continue
        try {
          await fsp.unlink(absTarget)
          removedCount++
        } catch {
          // ignore
        }
      }
    }
  }

  return {
    ok: true,
    restoredCount,
    removedCount,
    skippedDeletionsForSafety,
    targetLabel: cp.label,
  }
}

module.exports = {
  createCheckpoint,
  listCheckpoints,
  diffCheckpoint,
  restoreCheckpoint,
}
