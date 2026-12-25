const { contextBridge, ipcRenderer } = require('electron')

/**
 * 【安全传话筒（Preload 脚本）】
 * 在 sandbox: true + contextIsolation: true 下严格暴露白名单桌面能力
 */
contextBridge.exposeInMainWorld('aiDesk', {
  // --- 1. CLI 检测、体检、ACP 扩展与流式调度 ---
  checkAgents: () => ipcRenderer.invoke('agents:check'),
  diagnoseAgents: () => ipcRenderer.invoke('agents:diagnose'),
  listAgentModels: (agentId, forceRefresh = false) =>
    ipcRenderer.invoke('agents:listModels', { agentId, forceRefresh }),
  fetchAllQuotas: () => ipcRenderer.invoke('quota:fetchAll'),
  getServerInfo: () => ipcRenderer.invoke('server:getInfo'),
  getDraftsConfig: () => ipcRenderer.invoke('drafts:getConfig'),
  listLocalDrafts: (dirPath) => ipcRenderer.invoke('drafts:list', dirPath),
  saveLocalDraft: (payload) => ipcRenderer.invoke('drafts:save', payload),
  pickDraftsDir: (currentDir) => ipcRenderer.invoke('drafts:pickDir', currentDir),
  getCloudStatus: () => ipcRenderer.invoke('cloud:status'),
  updateCloudConfig: (patch) => ipcRenderer.invoke('cloud:updateConfig', patch),
  updateCloudCredentials: (clientId, clientSecret) =>
    ipcRenderer.invoke('cloud:updateCredentials', { clientId, clientSecret }),
  getLogInfo: () => ipcRenderer.invoke('logs:getInfo'),
  openLogFile: () => ipcRenderer.invoke('logs:openFile'),
  startCloudAuth: (remoteName) => ipcRenderer.invoke('cloud:startAuth', remoteName),
  cancelCloudAuth: () => ipcRenderer.invoke('cloud:cancelAuth'),
  listCloudFolders: (uri, refresh = false) =>
    ipcRenderer.invoke('cloud:listFolders', { uri, refresh }),
  createCloudFolder: (uri, name) =>
    ipcRenderer.invoke('cloud:mkdir', { uri, name }),
  attachCloudFile: (cwd, relPath) =>
    ipcRenderer.invoke('cloud:attach', { cwd, relPath }),
  pingAgent: (agentId, cwd) => ipcRenderer.invoke('agents:ping', { agentId, cwd }),
  loadCustomAcpAgents: () => ipcRenderer.invoke('acp:load'),
  saveCustomAcpAgents: (list) => ipcRenderer.invoke('acp:save', list),
  testAcpAgent: (agent, cwd) => ipcRenderer.invoke('acp:test', { agent, cwd }),
  runPrompt: (params) => ipcRenderer.invoke('agent:run', params),
  cancelRun: (requestId) => ipcRenderer.invoke('agent:cancel', requestId),
  respondToolApproval: (approvalId, decision) =>
    ipcRenderer.invoke('agent:respondApproval', { approvalId, decision }),
  listSkills: (cwd) => ipcRenderer.invoke('skills:list', cwd),
  readSkill: (skillPath, cwd) => ipcRenderer.invoke('skills:read', { skillPath, cwd }),
  saveSkill: (skillPath, content, cwd) =>
    ipcRenderer.invoke('skills:save', { skillPath, content, cwd }),
  listAgyPlugins: () => ipcRenderer.invoke('plugins:listAgy'),
  toggleAgyPlugin: (name, enabled) =>
    ipcRenderer.invoke('plugins:toggleAgy', { name, enabled }),
  listAgyMcpServers: () => ipcRenderer.invoke('mcp:listAgy'),
  toggleAgyMcpServer: (name, enabled) =>
    ipcRenderer.invoke('mcp:toggleAgy', { name, enabled }),
  runWorkspaceCommand: (cwd, commandLine) =>
    ipcRenderer.invoke('terminal:run', { cwd, commandLine }),
  onStreamEvent: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('agent:stream', listener)
    return () => ipcRenderer.removeListener('agent:stream', listener)
  },

  // --- 2. 持久化存储（原子写入、零 Base64 膨胀、零遥测） ---
  loadThreads: () => ipcRenderer.invoke('store:loadThreads'),
  saveThreads: (threads, deletedIds = []) =>
    ipcRenderer.invoke('store:saveThreads', { threads, deletedIds }),
  loadProjects: () => ipcRenderer.invoke('store:loadProjects'),
  saveProjects: (list) => ipcRenderer.invoke('store:saveProjects', list),
  loadPrompts: () => ipcRenderer.invoke('store:loadPrompts'),
  savePrompts: (prompts) => ipcRenderer.invoke('store:savePrompts', prompts),

  // --- 3. 多模态附件 & 屏幕/窗口可视化截屏 ---
  saveAttachmentDataUrl: (payload) =>
    ipcRenderer.invoke('attachments:saveDataUrl', payload),
  pickAttachments: () => ipcRenderer.invoke('attachments:pick'),
  attachLocalFile: (absPath) => ipcRenderer.invoke('attachments:fromPath', absPath),
  listCaptureSources: () => ipcRenderer.invoke('attachments:listCaptureSources'),
  captureScreen: () => ipcRenderer.invoke('attachments:captureScreen'),

  // --- 4. 工作区多模态阅读、Artifact 落盘、完整 Git / Worktree / Arena 隔离沙箱 ---
  getDefaultWorkspace: () => ipcRenderer.invoke('workspace:default'),
  pickWorkspace: () => ipcRenderer.invoke('workspace:pick'),
  registerWorkspace: (cwd) => ipcRenderer.invoke('workspace:register', cwd),
  listWorkspaceFiles: (cwd, options) =>
    ipcRenderer.invoke('workspace:listFiles', options ? { cwd, ...options } : cwd),
  readWorkspaceFile: (cwd, relPath) =>
    ipcRenderer.invoke('workspace:readFile', { cwd, relPath }),
  saveWorkspaceFile: (cwd, relPath, content) =>
    ipcRenderer.invoke('workspace:saveFile', { cwd, relPath, content }),
  getGitStatus: (cwd) => ipcRenderer.invoke('git:status', cwd),
  getGitDiff: (cwd, relPath) => ipcRenderer.invoke('git:diff', { cwd, relPath }),
  stageGitFiles: (cwd, relPaths) => ipcRenderer.invoke('git:stage', { cwd, relPaths }),
  unstageGitFiles: (cwd, relPaths) =>
    ipcRenderer.invoke('git:unstage', { cwd, relPaths }),
  discardGitFile: (cwd, relPath) =>
    ipcRenderer.invoke('git:discard', { cwd, relPath }),
  commitGitChanges: (cwd, message) =>
    ipcRenderer.invoke('git:commit', { cwd, message }),
  createGitWorktree: (cwd, branchName) =>
    ipcRenderer.invoke('git:createWorktree', { cwd, branchName }),
  removeGitWorktree: (cwd, worktreePath) =>
    ipcRenderer.invoke('git:removeWorktree', { cwd, worktreePath }),
  prepareArenaIsolatedWorkspace: (baseCwd, agentId) =>
    ipcRenderer.invoke('arena:prepareIsolated', { baseCwd, agentId }),
  diffArenaIsolatedWorkspace: (baseCwd, isolatedCwd, isWorktree) =>
    ipcRenderer.invoke('arena:diffIsolated', { baseCwd, isolatedCwd, isWorktree }),
  applyArenaWinnerToWorkspace: (baseCwd, isolatedCwd, isWorktree) =>
    ipcRenderer.invoke('arena:applyWinner', { baseCwd, isolatedCwd, isWorktree }),
  cleanupArenaIsolatedWorkspace: (baseCwd, isolatedCwd, isWorktree) =>
    ipcRenderer.invoke('arena:cleanupIsolated', { baseCwd, isolatedCwd, isWorktree }),
  inspectGovernance: (cwd) => ipcRenderer.invoke('governance:inspect', cwd),
  saveRuleFile: (cwd, fileName, content) =>
    ipcRenderer.invoke('governance:saveRule', { cwd, fileName, content }),

  // --- 5. 防误删时光机检查点（Git 与非 Git 目录均支持） ---
  createCheckpoint: (cwd, label, agentId) =>
    ipcRenderer.invoke('checkpoints:create', { cwd, label, agentId }),
  listCheckpoints: (cwd) => ipcRenderer.invoke('checkpoints:list', cwd),
  diffCheckpoint: (cwd, checkpointId) =>
    ipcRenderer.invoke('checkpoints:diff', { cwd, checkpointId }),
  restoreCheckpoint: (cwd, checkpointId) =>
    ipcRenderer.invoke('checkpoints:restore', { cwd, checkpointId }),

  // --- 6. 安全桌面原生交互 ---
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('window:alwaysOnTop', flag),
  notifyDesktop: (title, body) =>
    ipcRenderer.invoke('notify:desktop', { title, body }),
  exportMarkdown: (suggestedName, content) =>
    ipcRenderer.invoke('export:markdown', { suggestedName, content }),
  revealInExplorer: (targetPath) => ipcRenderer.invoke('shell:revealPath', targetPath),
  openInExplorer: (targetPath) => ipcRenderer.invoke('shell:revealPath', targetPath),
  openExternalUrl: (url) => ipcRenderer.invoke('shell:openExternal', url),
})
