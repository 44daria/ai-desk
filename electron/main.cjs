const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  desktopCapturer,
  dialog,
  ipcMain,
  net,
  protocol,
  screen,
  shell,
} = require('electron')
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const { hydrateMacLoginEnv } = require('./macEnv.cjs')
hydrateMacLoginEnv()
const store = require('./store.cjs')
const cliRunner = require('./cliRunner.cjs')
const quotaEngine = require('./quotaEngine.cjs')
const draftsEngine = require('./draftsEngine.cjs')
const skillsEngine = require('./skillsEngine.cjs')
const toolApproval = require('./toolApproval.cjs')
const screenCapture = require('./screenCapture.cjs')
const localServer = require('./localServer.cjs')
const workspaceEngine = require('./workspaceEngine.cjs')
const checkpointEngine = require('./checkpointEngine.cjs')
const cloudDriveEngine = require('./cloudDriveEngine.cjs')
const runtimeLog = require('./runtimeLog.cjs')
const {
  isPathSameOrInside,
  isSafeExistingLocalPath,
} = require('./pathSafety.cjs')

function normalizeRevealTarget(rawTarget) {
  if (typeof rawTarget !== 'string') return ''
  let target = rawTarget.trim().replace(/#L\d+(?:-L?\d+)?$/i, '')
  if (/^file:\/\//i.test(target)) {
    try {
      const parsed = new URL(target)
      target = decodeURIComponent(parsed.pathname || '')
      if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(target)) {
        target = target.slice(1)
      }
      if (process.platform === 'win32') {
        target = target.replace(/\//g, '\\')
      }
    } catch {
      return ''
    }
  }
  return target
}

const isDev = process.argv.includes('--dev')
let mainWindow = null

// 单实例锁：杜绝 Windows 双开多个 AI Desk 窗口互相抢占 3845 端口与覆写 threads.json
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
}

// 维护用户明确授权过的工作区目录白名单，供 aidesk-asset:// 协议安全校验
const allowedAssetRoots = new Set()

function allowWorkspaceRoot(dirPath) {
  if (dirPath && fs.existsSync(dirPath)) {
    allowedAssetRoots.add(path.resolve(dirPath))
  }
}

function isAllowedAssetPath(targetPath) {
  if (!isSafeExistingLocalPath(targetPath)) return false
  const resolved = path.resolve(targetPath)
  if (isPathSameOrInside(store.getAttachmentsDir(), resolved)) return true
  if (isPathSameOrInside(store.getCloudCacheDir(), resolved)) return true
  for (const root of allowedAssetRoots) {
    if (isPathSameOrInside(root, resolved)) return true
  }
  return false
}

// 必须在 app.whenReady 前注册特权协议，使 <img> / <audio> / <video> / <iframe>(PDF) 可安全加载本地多模态资源
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'aidesk-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
])

function createWindow() {
  const iconFile =
    process.platform === 'win32'
      ? path.join(__dirname, '..', 'build', 'icon.ico')
      : path.join(__dirname, '..', 'build', 'icon.png')

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    title: 'AI Desk — 多模态本地 AI 统一指挥台',
    icon: iconFile,
    backgroundColor: '#FFFFFF',
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  })

  // 安全守卫 0：严格限制内置浏览器 <webview> 只能加载 http/https 页面，剥离 preload 且强制沙箱
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
    webPreferences.sandbox = true
    try {
      const parsed = new URL(params.src || 'about:blank')
      if (
        parsed.protocol !== 'http:' &&
        parsed.protocol !== 'https:' &&
        parsed.href !== 'about:blank'
      ) {
        event.preventDefault()
      }
    } catch {
      event.preventDefault()
    }
  })

  // 安全守卫 1：禁止任意新弹窗，仅允许通过系统浏览器安全打开 http/https 链接
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        void shell.openExternal(url)
      }
    } catch {
      // ignore invalid url
    }
    return { action: 'deny' }
  })

  // 安全守卫 2：禁止页面跳转至非应用来源；并在页面刷新/重加载时自动清理遗留子进程
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedDev = isDev && targetUrl.startsWith('http://localhost:5173')
    const allowedProd = !isDev && targetUrl.startsWith('file://')
    if (!allowedDev && !allowedProd) {
      event.preventDefault()
      try {
        const parsed = new URL(targetUrl)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          void shell.openExternal(targetUrl)
        }
      } catch {
        // ignore
      }
    }
  })

  mainWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      cliRunner.cancelAll()
    }
  })

  mainWindow.webContents.on('render-process-gone', () => {
    cliRunner.cancelAll()
  })

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }

  mainWindow.on('closed', () => {
    cliRunner.cancelAll()
    mainWindow = null
  })
}

// --- 1. CLI 调度、ACP 扩展与快捷控制台 IPC ---
ipcMain.handle('agents:check', async () => cliRunner.checkAllAgents())
ipcMain.handle('agents:diagnose', async () => cliRunner.diagnoseAgents())
ipcMain.handle('agents:listModels', async (_e, { agentId, forceRefresh }) =>
  cliRunner.listAgentModels(agentId, Boolean(forceRefresh)),
)
ipcMain.handle('quota:fetchAll', async () => quotaEngine.fetchAllQuotas())
ipcMain.handle('server:getInfo', async () => localServer.getServerInfo())
ipcMain.handle('drafts:getConfig', async () => {
  const localCfg = draftsEngine.getDraftsConfig()
  const cloudSt = await cloudDriveEngine.getCloudStatus()
  return {
    ...localCfg,
    cloudConnected: cloudSt.connected,
    defaultMode: cloudSt.defaultMode,
    defaultCloudDir: cloudDriveEngine.buildCloudUri(cloudSt.defaultDraftsCloudDir),
    mirrorDraftsToLocal: cloudSt.mirrorDraftsToLocal,
  }
})
ipcMain.handle('drafts:list', async (_e, dirPath) => {
  if (cloudDriveEngine.isCloudPath(dirPath)) {
    return cloudDriveEngine.listCloudDrafts(dirPath)
  }
  return draftsEngine.listLocalDrafts(dirPath)
})
ipcMain.handle('drafts:save', async (_e, payload) => {
  const body = payload || {}
  if (body.saveToCloud || cloudDriveEngine.isCloudPath(body.dirPath)) {
    return cloudDriveEngine.saveCloudDraft({
      title: body.title || '',
      filename: body.filename || '',
      content: body.content ?? '',
      cloudDir: cloudDriveEngine.isCloudPath(body.dirPath) ? body.dirPath : body.cloudDir || '',
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      copyAttachments: body.copyAttachments !== false,
      mirrorToLocal: body.mirrorToLocal !== false,
      localMirrorDir: body.localMirrorDir || '',
    })
  }
  return draftsEngine.saveLocalDraft(body)
})
ipcMain.handle('cloud:status', async () => cloudDriveEngine.getCloudStatus())
ipcMain.handle('cloud:updateConfig', async (_e, patch) => {
  cloudDriveEngine.updateCloudConfig(patch || {})
  return cloudDriveEngine.getCloudStatus()
})
ipcMain.handle('cloud:updateCredentials', async (_e, { clientId, clientSecret }) =>
  cloudDriveEngine.updateRcloneClientCredentials(clientId || '', clientSecret || ''),
)
ipcMain.handle('logs:getInfo', async () => runtimeLog.getLogInfo())
ipcMain.handle('logs:openFile', async () => {
  const logPath = runtimeLog.getLogFilePath()
  if (!fs.existsSync(logPath)) {
    runtimeLog.info('main', 'Initialized runtime log file')
  }
  if (fs.existsSync(logPath)) {
    shell.showItemInFolder(logPath)
    return { ok: true, path: logPath }
  }
  return { ok: false, path: logPath }
})
ipcMain.handle('cloud:startAuth', async (_e, remoteName) =>
  cloudDriveEngine.startCloudAuth(remoteName || ''),
)
ipcMain.handle('cloud:cancelAuth', async () => cloudDriveEngine.cancelCloudAuth())
ipcMain.handle('cloud:listFolders', async (_e, { uri, refresh }) => {
  const target = uri || cloudDriveEngine.getDefaultCloudUri()
  const folders = await cloudDriveEngine.listCloudFiles(target, {
    recursive: false,
    dirsOnly: true,
    forceRefresh: Boolean(refresh),
  })
  return { uri: target, folders }
})
ipcMain.handle('cloud:mkdir', async (_e, { uri, name }) =>
  cloudDriveEngine.createCloudFolder(uri || cloudDriveEngine.getDefaultCloudUri(), name || ''),
)
ipcMain.handle('cloud:attach', async (_e, { cwd, relPath }) =>
  cloudDriveEngine.attachCloudFile(cwd, relPath || ''),
)
ipcMain.handle('drafts:pickDir', async (_e, currentDir) => {
  if (!mainWindow) return null
  const defaultDrafts = draftsEngine.getDefaultDraftsDir()
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择本地草稿保存目录',
    defaultPath:
      currentDir && fs.existsSync(currentDir)
        ? currentDir
        : fs.existsSync(defaultDrafts)
          ? defaultDrafts
          : app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory'],
  })
  if (result.canceled || !result.filePaths.length) return null
  allowWorkspaceRoot(result.filePaths[0])
  return result.filePaths[0]
})
ipcMain.handle('agents:ping', async (_e, { agentId, cwd }) =>
  cliRunner.pingAgent(agentId, cwd),
)
ipcMain.handle('acp:load', async () => store.loadCustomAcpAgents())
ipcMain.handle('acp:save', async (_e, list) => {
  const ok = store.saveCustomAcpAgents(list)
  cliRunner.clearBinCache()
  return ok
})
ipcMain.handle('acp:test', async (_e, { agent, cwd }) =>
  cliRunner.testAcpAgent(agent, cwd),
)
ipcMain.handle('agent:run', async (_e, params) => {
  if (params?.cwd) allowWorkspaceRoot(params.cwd)
  return cliRunner.startRun(params, (streamEvent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('agent:stream', streamEvent)
    }
  })
})
ipcMain.handle('agent:cancel', async (_e, requestId) =>
  cliRunner.cancelRun(requestId),
)
ipcMain.handle('agent:respondApproval', async (_e, { approvalId, decision }) =>
  toolApproval.respondToolApproval(approvalId, decision),
)
ipcMain.handle('skills:list', async (_e, cwd) => skillsEngine.listAllSkills(cwd || ''))
ipcMain.handle('skills:read', async (_e, { skillPath, cwd }) =>
  skillsEngine.readSkillContent(skillPath, cwd || ''),
)
ipcMain.handle('skills:save', async (_e, { skillPath, content, cwd }) =>
  skillsEngine.saveSkillContent(skillPath, content, cwd || ''),
)
ipcMain.handle('plugins:listAgy', async () => skillsEngine.listAgyPlugins())
ipcMain.handle('plugins:toggleAgy', async (_e, { name, enabled }) =>
  skillsEngine.toggleAgyPlugin(name, Boolean(enabled)),
)
ipcMain.handle('mcp:listAgy', async () => skillsEngine.listAgyMcpServers())
ipcMain.handle('mcp:toggleAgy', async (_e, { name, enabled }) =>
  skillsEngine.toggleAgyMcpServer(name, Boolean(enabled)),
)
ipcMain.handle('terminal:run', async (_e, { cwd, commandLine }) =>
  cliRunner.runWorkspaceShellCommand(cwd, commandLine),
)

// --- 2. 持久化存储 IPC ---
ipcMain.handle('store:loadThreads', async () => {
  const threads = store.loadThreads()
  for (const th of threads) {
    if (th.workspace) allowWorkspaceRoot(th.workspace)
  }
  return threads
})
ipcMain.handle('store:saveThreads', async (_e, payload) => {
  if (Array.isArray(payload)) {
    return store.saveThreads(payload, [])
  }
  return store.saveThreads(
    Array.isArray(payload?.threads) ? payload.threads : [],
    Array.isArray(payload?.deletedIds) ? payload.deletedIds : [],
  )
})
ipcMain.handle('store:loadPrompts', async () => store.loadPrompts())
ipcMain.handle('store:savePrompts', async (_e, prompts) =>
  store.savePrompts(prompts),
)
ipcMain.handle('store:loadProjects', async () => {
  const list = store.loadProjects()
  for (const p of list) {
    if (p?.path && !cloudDriveEngine.isCloudPath(p.path)) {
      allowWorkspaceRoot(p.path)
    }
  }
  return list
})
ipcMain.handle('store:saveProjects', async (_e, list) => {
  if (Array.isArray(list)) {
    for (const p of list) {
      if (p?.path && !cloudDriveEngine.isCloudPath(p.path)) {
        allowWorkspaceRoot(p.path)
      }
    }
  }
  return store.saveProjects(list)
})

// --- 3. 多模态附件 & 屏幕/应用窗口可视化截屏 IPC ---
ipcMain.handle('attachments:saveDataUrl', async (_e, payload) =>
  store.saveAttachmentFromDataUrl(payload),
)
ipcMain.handle('attachments:fromPath', async (_e, absPath) => {
  if (absPath && fs.existsSync(absPath)) {
    allowWorkspaceRoot(path.dirname(absPath))
  }
  return store.inspectLocalFileAsAttachment(absPath)
})
ipcMain.handle('attachments:pick', async () => {
  if (!mainWindow) return []
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择图片、PDF、音视频或代码/文档附件',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: '多模态文件（图片 / PDF / 音视频 / 文档）',
        extensions: [
          'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg',
          'pdf', 'mp3', 'wav', 'm4a', 'ogg', 'mp4', 'webm',
          'md', 'txt', 'csv', 'tsv', 'json', 'ts', 'tsx', 'js', 'py', 'html', 'css',
        ],
      },
      { name: '全部文件', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePaths.length) return []
  return result.filePaths.map((p) => {
    allowWorkspaceRoot(path.dirname(p))
    return store.inspectLocalFileAsAttachment(p)
  })
})

ipcMain.handle('attachments:listCaptureSources', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 1280, height: 720 },
      fetchWindowIcons: false,
    })
    const mapped = sources
      .filter((s) => !s.name.includes('AI Desk'))
      .slice(0, 16)
      .map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnailDataUrl: s.thumbnail.toDataURL(),
      }))
    if (mapped.length > 0) return mapped
  } catch {
    // fallback below
  }
  return screenCapture.listNativeCaptureSources()
})

ipcMain.handle('attachments:captureScreen', async () => {
  if (!mainWindow) return null
  const wasVisible = mainWindow.isVisible()
  if (wasVisible) mainWindow.hide()
  await new Promise((r) => setTimeout(r, 200))

  try {
    const primary = screen.getPrimaryDisplay()
    const width = Math.min(primary.size.width * primary.scaleFactor, 1920)
    const height = Math.min(primary.size.height * primary.scaleFactor, 1080)
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: Math.round(width), height: Math.round(height) },
    })
    if (!sources.length) return null
    const dataUrl = sources[0].thumbnail.toDataURL()
    return store.saveAttachmentFromDataUrl({
      dataUrl,
      name: `屏幕截图-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.png`,
      mimeType: 'image/png',
    })
  } finally {
    if (wasVisible && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
      mainWindow.focus()
    }
  }
})

// --- 4. 工作区、完整 Git / Worktree / Arena 隔离沙箱与统一配置矩阵 IPC ---
ipcMain.handle('workspace:default', async () => {
  const def = cloudDriveEngine.getDefaultWorkspaceUriOrPath()
  if (!cloudDriveEngine.isCloudPath(def)) {
    allowWorkspaceRoot(def)
  }
  return def
})
ipcMain.handle('workspace:register', async (_e, cwd) => {
  if (!cloudDriveEngine.isCloudPath(cwd)) allowWorkspaceRoot(cwd)
  return true
})
ipcMain.handle('workspace:pick', async () => {
  if (!mainWindow) return null
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择工作目录（支持代码仓库或任意普通文档文件夹）',
    properties: ['openDirectory'],
  })
  if (result.canceled || !result.filePaths.length) return null
  allowWorkspaceRoot(result.filePaths[0])
  return result.filePaths[0]
})
ipcMain.handle('workspace:listFiles', async (_e, payload) => {
  const cwd = typeof payload === 'string' ? payload : payload?.cwd || ''
  const depth = typeof payload === 'object' && payload?.depth ? Number(payload.depth) : 2
  const refresh = typeof payload === 'object' && Boolean(payload?.refresh)
  if (cloudDriveEngine.isCloudPath(cwd)) {
    return cloudDriveEngine.listCloudFiles(cwd, {
      recursive: depth > 1,
      maxDepth: depth > 1 ? Math.min(depth, 3) : 1,
      forceRefresh: refresh,
    })
  }
  allowWorkspaceRoot(cwd)
  return workspaceEngine.listWorkspaceFiles(cwd)
})
ipcMain.handle('workspace:readFile', async (_e, { cwd, relPath }) => {
  if (cloudDriveEngine.isCloudPath(cwd)) {
    return cloudDriveEngine.readCloudFile(cwd, relPath)
  }
  allowWorkspaceRoot(cwd)
  return workspaceEngine.readWorkspaceFile(cwd, relPath)
})
ipcMain.handle('workspace:saveFile', async (_e, { cwd, relPath, content }) => {
  if (cloudDriveEngine.isCloudPath(cwd)) {
    return cloudDriveEngine.writeCloudFile(cwd, relPath, content)
  }
  return workspaceEngine.saveWorkspaceFile(cwd, relPath, content)
})
ipcMain.handle('git:status', async (_e, cwd) => {
  if (cloudDriveEngine.isCloudPath(cwd)) {
    return { isGitRepo: false, branch: null, files: [], worktrees: [] }
  }
  return workspaceEngine.getGitStatus(cwd)
})
ipcMain.handle('git:diff', async (_e, { cwd, relPath }) =>
  workspaceEngine.getGitDiff(cwd, relPath),
)
ipcMain.handle('git:stage', async (_e, { cwd, relPaths }) =>
  workspaceEngine.stageGitFiles(cwd, relPaths),
)
ipcMain.handle('git:unstage', async (_e, { cwd, relPaths }) =>
  workspaceEngine.unstageGitFiles(cwd, relPaths),
)
ipcMain.handle('git:discard', async (_e, { cwd, relPath }) =>
  workspaceEngine.discardGitFile(cwd, relPath),
)
ipcMain.handle('git:commit', async (_e, { cwd, message }) =>
  workspaceEngine.commitGitChanges(cwd, message),
)
ipcMain.handle('git:createWorktree', async (_e, { cwd, branchName }) => {
  const wt = await workspaceEngine.createGitWorktree(cwd, branchName)
  allowWorkspaceRoot(wt.path)
  return wt
})
ipcMain.handle('git:removeWorktree', async (_e, { cwd, worktreePath }) =>
  workspaceEngine.removeGitWorktree(cwd, worktreePath),
)
ipcMain.handle('arena:prepareIsolated', async (_e, { baseCwd, agentId }) => {
  const iso = await workspaceEngine.prepareArenaIsolatedWorkspace(baseCwd, agentId)
  allowWorkspaceRoot(iso.cwd)
  return iso
})
ipcMain.handle('arena:diffIsolated', async (_e, { baseCwd, isolatedCwd, isWorktree }) =>
  workspaceEngine.diffArenaIsolatedWorkspace(baseCwd, isolatedCwd, isWorktree),
)
ipcMain.handle('arena:applyWinner', async (_e, { baseCwd, isolatedCwd, isWorktree }) =>
  workspaceEngine.applyArenaWinnerToWorkspace(baseCwd, isolatedCwd, isWorktree),
)
ipcMain.handle('arena:cleanupIsolated', async (_e, { baseCwd, isolatedCwd, isWorktree }) =>
  workspaceEngine.cleanupArenaIsolatedWorkspace(baseCwd, isolatedCwd, isWorktree),
)
ipcMain.handle('governance:inspect', async (_e, cwd) =>
  workspaceEngine.inspectGovernance(cwd),
)
ipcMain.handle('governance:saveRule', async (_e, { cwd, fileName, content }) =>
  workspaceEngine.saveRuleFile(cwd, fileName, content),
)

// --- 5. 防误删时光机检查点 IPC ---
ipcMain.handle('checkpoints:create', async (_e, { cwd, label, agentId }) =>
  checkpointEngine.createCheckpoint(cwd, label, agentId),
)
ipcMain.handle('checkpoints:list', async (_e, cwd) =>
  checkpointEngine.listCheckpoints(cwd),
)
ipcMain.handle('checkpoints:diff', async (_e, { cwd, checkpointId }) =>
  checkpointEngine.diffCheckpoint(cwd, checkpointId),
)
ipcMain.handle('checkpoints:restore', async (_e, { cwd, checkpointId }) =>
  checkpointEngine.restoreCheckpoint(cwd, checkpointId),
)

// --- 6. 安全桌面原生交互 IPC ---
ipcMain.handle('window:alwaysOnTop', async (_e, flag) => {
  if (!mainWindow) return false
  mainWindow.setAlwaysOnTop(Boolean(flag))
  return mainWindow.isAlwaysOnTop()
})

ipcMain.handle('notify:desktop', async (_e, { title, body }) => {
  // 仅当窗口未聚焦或最小化时弹系统桌面通知，避免打扰前台专注
  if (mainWindow && mainWindow.isFocused() && !mainWindow.isMinimized()) {
    return false
  }
  if (Notification.isSupported()) {
    const n = new Notification({
      title: String(title || 'AI Desk'),
      body: String(body || ''),
    })
    n.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.focus()
      }
    })
    n.show()
    return true
  }
  return false
})

ipcMain.handle('export:markdown', async (_e, { suggestedName, content }) => {
  if (!mainWindow) return { ok: false }
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '导出对话为 Markdown',
    defaultPath: suggestedName || 'ai-desk-conversation.md',
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  })
  if (result.canceled || !result.filePath) return { ok: false }
  fs.writeFileSync(result.filePath, content ?? '', 'utf8')
  return { ok: true, path: result.filePath }
})

// 安全加固：目录用资源管理器打开，文件严格用 showItemInFolder 定位选中，绝不执行 .exe / .cmd！支持 file:/// URI + #L 行号锚点
ipcMain.handle('shell:revealPath', async (_e, targetPath) => {
  const normalized = normalizeRevealTarget(targetPath)
  if (!isSafeExistingLocalPath(normalized)) return false
  const resolved = path.resolve(normalized)
  const stat = fs.statSync(resolved)
  if (stat.isDirectory()) {
    await shell.openPath(resolved)
  } else {
    shell.showItemInFolder(resolved)
  }
  return true
})

ipcMain.handle('shell:openExternal', async (_e, url) => {
  if (typeof url !== 'string') return false
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    await shell.openExternal(parsed.toString())
    return true
  } catch {
    return false
  }
})

// 安全守卫 3 (R2-1)：锁定所有 <webview> 访客 webContents 的弹窗与加载后重定向，防止越权跳至 file:// 或 aidesk-asset://
app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return

  contents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        void shell.openExternal(parsed.toString())
      }
    } catch {
      // ignore invalid url
    }
    return { action: 'deny' }
  })

  contents.on('will-navigate', (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl)
      if (
        parsed.protocol !== 'http:' &&
        parsed.protocol !== 'https:' &&
        parsed.href !== 'about:blank'
      ) {
        event.preventDefault()
      }
    } catch {
      event.preventDefault()
    }
  })
})

app.whenReady().then(async () => {
  const dataRoot = path.join(app.getPath('userData'), 'ai-desk-data')
  store.setDataRoot(dataRoot)
  runtimeLog.setLogRoot(dataRoot)
  runtimeLog.info('main', `Electron app ready (dataRoot=${dataRoot})`)
  process.on('uncaughtException', (err) => {
    runtimeLog.error('main', 'uncaughtException', err)
  })
  process.on('unhandledRejection', (reason) => {
    runtimeLog.error('main', 'unhandledRejection', reason)
  })
  allowWorkspaceRoot(path.resolve(__dirname, '..'))
  const defaultDrafts = draftsEngine.getDefaultDraftsDir()
  if (fs.existsSync(defaultDrafts)) {
    allowWorkspaceRoot(defaultDrafts)
  }

  // 启动内嵌本地轻量 HTTP/SSE 后端（http://127.0.0.1:3845），支持浏览器直访与 Gemini API 图文直连
  await localServer.startLocalServer({
    dataRoot,
    distDir: path.join(__dirname, '..', 'dist'),
  })

  // 注册安全的 aidesk-asset:// 本地多模态资源流协议（严格校验白名单目录，零越权读取）
  protocol.handle('aidesk-asset', (request) => {
    try {
      const parsed = new URL(request.url)
      const rawPath = parsed.searchParams.get('path')
      if (!rawPath || !isAllowedAssetPath(rawPath)) {
        return new Response('Forbidden', { status: 403 })
      }
      return net.fetch(pathToFileURL(path.resolve(rawPath)).toString())
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
  })

  // macOS 必须注册标准应用菜单，否则输入框内 Cmd+C / Cmd+V / Cmd+A / Cmd+Z 快捷键无法生效
  if (process.platform === 'darwin') {
    const template = [
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  }

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', () => {
  cliRunner.shutdown()
  localServer.stopLocalServer()
})

app.on('window-all-closed', () => {
  cliRunner.shutdown()
  localServer.stopLocalServer()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
