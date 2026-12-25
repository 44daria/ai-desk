export type BuiltinAgentId = 'agy' | 'codex' | 'claude' | 'gemini' | 'kiro'
export type AgentId = BuiltinAgentId | (string & {})

export type ExecutionMode = 'safe' | 'edit' | 'auto'

export type ThreadStatus = 'active' | 'done'

export type DrawerTab =
  | 'files'
  | 'plugins'
  | 'review'
  | 'browser'
  | 'terminal'

export interface SubagentRunRecord {
  id: string
  requestId: string | null
  role: string
  kind: 'arena' | 'peer_audit' | 'diff_audit' | 'council_judge' | 'helper'
  agentId: AgentId
  promptPreview: string
  status: 'running' | 'done' | 'error' | 'stopped'
  output: string
  errorText?: string
  elapsedMs?: number
  createdAt: number
}

export interface BackgroundTaskRecord {
  id: string
  requestId?: string | null
  title: string
  category: 'cli' | 'shell' | 'checkpoint' | 'git' | 'worktree'
  status: 'running' | 'done' | 'error' | 'stopped'
  detail?: string
  output?: string
  elapsedMs?: number
  createdAt: number
}

export interface AgentMeta {
  id: AgentId
  name: string
  shortLabel: string
  subtitle: string
  commandName: string
  contextWindow: number
  dotClass: string
  badgeClass: string
  accentHex: string
}

export interface AgentHealthInfo {
  id: AgentId
  available: boolean
  path: string | null
  runtimeKind: 'native-exe' | 'node-script' | 'cmd-shim' | 'api-direct' | null
  version: string | null
  lastLatencyMs: number | null
  lastStatus: 'ready' | 'healthy' | 'rate_limited' | 'error' | 'missing'
  lastMessage: string | null
  rateLimited: boolean
  resetAt: number | null
  resetLabel: string | null
}

export interface CustomAcpAgent {
  id: string
  name: string
  command: string
  args: string[]
  description?: string
}

export interface CaptureSourceItem {
  id: string
  name: string
  kind: 'screen' | 'window'
  thumbnailDataUrl: string
}

export interface AttachmentItem {
  id: string
  name: string
  path: string
  mimeType: string
  size: number
  kind: 'image' | 'pdf' | 'audio' | 'video' | 'file'
  assetUrl?: string
  previewDataUrl?: string
}

export interface ActivityStep {
  id: string
  kind: 'thinking' | 'tool'
  title: string
  detail?: string
  status: 'running' | 'done' | 'error'
}

export interface AgySlashCommand {
  name: string
  description?: string
}

export interface PlanEntry {
  content: string
  status: 'pending' | 'in_progress' | 'completed' | string
  priority?: string
}

export interface RuntimeLogInfo {
  path: string
  exists: boolean
  sizeBytes: number
  recentLines: string[]
}

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  thinkingTokens: number
  costUsd?: number
}

export interface PeerAuditResult {
  id: string
  reviewerAgentId: AgentId
  status: 'streaming' | 'done' | 'error'
  content: string
  errorText?: string
  elapsedMs?: number
  createdAt: number
}

export interface RateLimitInfo {
  limited: boolean
  reason: string
  resetAt: number | null
  resetLabel: string | null
}

export interface TurnCheckpointRef {
  checkpointId: string
  changedFilesCount: number
  changedPaths: string[]
}

export interface ToolApprovalRequest {
  id: string
  requestId: string
  toolName: string
  summary: string
  argsPreview: string
  risk: 'write' | 'exec'
  status: 'pending' | 'approve' | 'approve_session' | 'deny'
  createdAt: number
}

export interface SkillItem {
  id: string
  slug: string
  name: string
  description: string
  source: string
  scope: 'workspace' | 'agy' | 'shared' | 'codex' | 'claude' | 'plugin' | string
  pluginName: string | null
  path: string
  dir: string
  size: number
}

export interface AgyPluginItem {
  name: string
  enabled: boolean
  version: string | null
  source: string
  components: string
}

export interface AgyMcpServerItem {
  name: string
  type: string
  enabled: boolean
  status: string
  command: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system_handoff'
  agentId?: AgentId
  model?: string | null
  content: string
  attachments?: AttachmentItem[]
  steps?: ActivityStep[]
  plan?: PlanEntry[]
  approvals?: ToolApprovalRequest[]
  status?: 'streaming' | 'done' | 'error' | 'stopped'
  errorText?: string
  rateLimit?: RateLimitInfo | null
  usage?: TokenUsage
  elapsedMs?: number
  audits?: PeerAuditResult[]
  checkpointRef?: TurnCheckpointRef
  createdAt: number
}

export interface ModelOption {
  id: string
  label: string
  efforts: string[]
  effortModelIds?: Record<string, string>
}

export interface AgentModelsCatalog {
  agentId: AgentId
  defaultModel: string | null
  defaultEffort: string | null
  models: ModelOption[]
}

export interface QuotaBucket {
  id: string
  label: string
  window: '5h' | 'weekly' | 'other' | string
  remainingPercent: number | null
  resetAt: number | null
  description?: string | null
}

export interface QuotaGroup {
  name: string
  description?: string
  buckets: QuotaBucket[]
}

export interface AgentQuotaInfo {
  agentId: AgentId
  status: 'ok' | 'limited' | 'unauthenticated' | 'error' | 'info' | 'missing'
  planLabel: string | null
  note?: string | null
  error?: string | null
  headlinePercent?: number | null
  headlineWindow?: string | null
  headlineResetAt?: number | null
  groups: QuotaGroup[]
  fetchedAt: number
}

export interface QuotaSnapshot {
  fetchedAt: number
  items: AgentQuotaInfo[]
}

export interface Thread {
  id: string
  title: string
  agentId: AgentId
  model?: string | null
  effort?: string | null
  workspace: string
  mode: ExecutionMode
  status: ThreadStatus
  pinned: boolean
  starred: boolean
  archived?: boolean
  tags?: string[]
  sessionIds: Partial<Record<AgentId, string>>
  messages: ChatMessage[]
  totalUsage: TokenUsage
  createdAt: number
  updatedAt: number
}

export interface ProjectFolder {
  path: string
  name?: string
  pinned?: boolean
  section?: string
  hidden?: boolean
  addedAt: number
}

export interface PromptTemplate {
  id: string
  title: string
  category: string
  content: string
}

export interface ArtifactItem {
  id: string
  title: string
  kind: 'html' | 'svg' | 'mermaid' | 'code' | 'markdown'
  language: string
  code: string
  sourceMessageId?: string
}

export interface WorkspaceFileEntry {
  name: string
  relPath: string
  isDir: boolean
  size: number
  ext?: string
  modTime?: string | null
  mimeType?: string | null
  cloudUri?: string
}

export interface WorkspaceFileContent {
  relPath: string
  absPath: string
  cloudUri?: string
  kind: 'text' | 'csv' | 'image' | 'pdf' | 'audio' | 'video' | 'binary'
  ext?: string
  size: number
  truncated?: boolean
  content?: string
  assetUrl?: string
  dataUrl?: string
  note?: string
}

export interface GitFileStatus {
  path: string
  code: string
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'
  staged?: boolean
  unstaged?: boolean
}

export interface GitWorktreeInfo {
  path: string
  head: string
  branch: string
}

export interface GitStatusInfo {
  isGitRepo: boolean
  branch: string | null
  files: GitFileStatus[]
  worktrees: GitWorktreeInfo[]
}

export interface CheckpointSummary {
  id: string
  label: string
  agentId: string
  createdAt: number
  fileCount: number
  truncated?: boolean
}

export interface CheckpointDiffChange {
  path: string
  status: 'added' | 'modified' | 'deleted'
  patch: string
}

export interface GovernanceRuleFile {
  name: string
  scope: string
  path: string
  exists: boolean
  content: string
}

export interface GovernanceMcpServer {
  name: string
  source: string
  configPath?: string
  cli: string
  command?: string
  transport?: string
  disabled?: boolean
}

export interface GovernanceConfigFile {
  cli: string
  label: string
  path: string
  exists: boolean
}

export interface GovernanceInfo {
  rules: GovernanceRuleFile[]
  mcpServers: GovernanceMcpServer[]
  configFiles?: GovernanceConfigFile[]
}

export interface StreamEvent {
  requestId: string
  agentId: AgentId
  type:
    | 'delta'
    | 'step'
    | 'session'
    | 'usage'
    | 'raw'
    | 'rate_limit'
    | 'approval_request'
    | 'approval_resolved'
    | 'commands'
    | 'plan'
    | 'model_used'
    | 'done'
    | 'error'
  text?: string
  step?: ActivityStep
  commands?: AgySlashCommand[]
  plan?: PlanEntry[]
  model?: string | null
  approval?: ToolApprovalRequest
  approvalId?: string
  decision?: 'approve' | 'approve_session' | 'deny'
  sessionId?: string
  usage?: TokenUsage
  rateLimit?: RateLimitInfo | null
  cancelled?: boolean
  elapsedMs?: number
  exitCode?: number | null
}

export interface PingResult {
  ok: boolean
  agentId: AgentId
  elapsedMs: number
  reply?: string
  error?: string
  rateLimit?: RateLimitInfo | null
}

export interface ShellCommandResult {
  ok: boolean
  stdout: string
  stderr: string
  exitCode: number | null
  elapsedMs?: number
}

export interface DraftsConfig {
  defaultDir: string
  resolvedDir: string
  exists: boolean
  cloudConnected?: boolean
  defaultMode?: 'cloud' | 'local'
  defaultCloudDir?: string
  mirrorDraftsToLocal?: boolean
}

export interface CloudRemoteInfo {
  name: string
  type: string
}

export interface CloudDriveStatus {
  provider: 'google-drive'
  rcloneInstalled: boolean
  rclonePath: string | null
  rcloneVersion: string | null
  connected: boolean
  remoteName: string
  remotes: CloudRemoteInfo[]
  defaultMode: 'cloud' | 'local'
  defaultCloudRoot: string
  defaultCloudUri: string
  defaultDraftsCloudDir: string
  mirrorDraftsToLocal: boolean
  localMirrorDir: string
  hasCustomClientId?: boolean
  proxyStatus: string
  authState: 'idle' | 'authorizing' | 'connected' | 'error'
  authUrl: string | null
  authMessage: string
}

export interface LocalDraftFile {
  name: string
  path: string
  size: number
  updatedAt: number
}

export interface SaveLocalDraftPayload {
  title?: string
  filename?: string
  content: string
  dirPath?: string
  cloudDir?: string
  saveToCloud?: boolean
  mirrorToLocal?: boolean
  localMirrorDir?: string
  attachments?: AttachmentItem[]
  copyAttachments?: boolean
  overwrite?: boolean
}

export interface SaveLocalDraftResult {
  ok: boolean
  isCloud?: boolean
  path: string
  cloudUri?: string
  fileName: string
  dir?: string
  dirPath?: string
  localMirrorPath?: string | null
  sha256?: string
  mirrorSha256Match?: boolean | null
  bytes: number
  copiedImagesCount?: number
  copiedImages?: number
}

export interface LocalServerInfo {
  running: boolean
  url: string
  port: number
  geminiApiConfigured: boolean
  defaultDraftsDir: string
}

export interface AiDeskBridge {
  checkAgents: () => Promise<AgentHealthInfo[]>
  diagnoseAgents: () => Promise<AgentHealthInfo[]>
  listAgentModels: (
    agentId: AgentId,
    forceRefresh?: boolean,
  ) => Promise<AgentModelsCatalog>
  fetchAllQuotas: () => Promise<QuotaSnapshot>
  getServerInfo?: () => Promise<LocalServerInfo>
  getDraftsConfig?: () => Promise<DraftsConfig>
  listLocalDrafts?: (
    dirPath?: string,
  ) => Promise<{ dir: string; exists: boolean; files: LocalDraftFile[] }>
  saveLocalDraft?: (payload: SaveLocalDraftPayload) => Promise<SaveLocalDraftResult>
  pickDraftsDir?: (currentDir?: string) => Promise<string | null>
  getCloudStatus?: () => Promise<CloudDriveStatus>
  updateCloudConfig?: (patch: {
    defaultMode?: 'cloud' | 'local'
    remoteName?: string
    defaultCloudRoot?: string
    defaultDraftsCloudDir?: string
    mirrorDraftsToLocal?: boolean
  }) => Promise<CloudDriveStatus>
  updateCloudCredentials?: (
    clientId: string,
    clientSecret: string,
  ) => Promise<{ ok: boolean; hasCustomClientId?: boolean; error?: string }>
  getLogInfo?: () => Promise<RuntimeLogInfo>
  openLogFile?: () => Promise<{ ok: boolean; path?: string }>
  startCloudAuth?: (remoteName?: string) => Promise<{
    ok: boolean
    state?: string
    remoteName?: string
    authUrl?: string | null
    message?: string
    error?: string
  }>
  cancelCloudAuth?: () => Promise<{ ok: boolean }>
  listCloudFolders?: (
    uri?: string,
    refresh?: boolean,
  ) => Promise<{ uri: string; folders: WorkspaceFileEntry[] }>
  createCloudFolder?: (
    uri: string,
    name: string,
  ) => Promise<{ ok: boolean; cloudUri: string; rcloneSpec: string }>
  attachCloudFile?: (cwd: string, relPath: string) => Promise<AttachmentItem>
  pingAgent: (agentId: AgentId, cwd: string) => Promise<PingResult>
  loadCustomAcpAgents: () => Promise<CustomAcpAgent[]>
  saveCustomAcpAgents: (list: CustomAcpAgent[]) => Promise<boolean>
  testAcpAgent: (
    agent: CustomAcpAgent,
    cwd: string,
  ) => Promise<{
    ok: boolean
    agentInfo?: string
    protocolVersion?: number
    elapsedMs?: number
    error?: string
  }>
  runPrompt: (params: {
    requestId: string
    agentId: AgentId
    prompt: string
    cwd: string
    mode: ExecutionMode
    sessionId?: string | null
    fallbackContext?: string | null
    attachments?: AttachmentItem[]
    model?: string | null
    effort?: string | null
    skills?: string[]
    extraDirs?: string[]
  }) => Promise<{ ok: boolean; error?: string }>
  cancelRun: (requestId: string) => Promise<boolean>
  respondToolApproval?: (
    approvalId: string,
    decision: 'approve' | 'approve_session' | 'deny',
  ) => Promise<{ ok: boolean; decision?: string; error?: string }>
  listSkills?: (cwd?: string) => Promise<SkillItem[]>
  readSkill?: (
    skillPath: string,
    cwd?: string,
  ) => Promise<{ path: string; content: string; size: number }>
  saveSkill?: (
    skillPath: string,
    content: string,
    cwd?: string,
  ) => Promise<{ ok: boolean; path: string }>
  listAgyPlugins?: () => Promise<{
    available: boolean
    error?: string
    plugins: AgyPluginItem[]
  }>
  toggleAgyPlugin?: (
    name: string,
    enabled: boolean,
  ) => Promise<{
    ok: boolean
    message: string
    list: { available: boolean; plugins: AgyPluginItem[] }
  }>
  listAgyMcpServers?: () => Promise<{
    available: boolean
    error?: string
    servers: AgyMcpServerItem[]
  }>
  toggleAgyMcpServer?: (
    name: string,
    enabled: boolean,
  ) => Promise<{
    ok: boolean
    message: string
    list: { available: boolean; servers: AgyMcpServerItem[] }
  }>
  runWorkspaceCommand: (cwd: string, commandLine: string) => Promise<ShellCommandResult>
  onStreamEvent: (callback: (event: StreamEvent) => void) => () => void

  loadThreads: () => Promise<Thread[]>
  saveThreads: (threads: Thread[], deletedIds?: string[]) => Promise<boolean>
  loadProjects?: () => Promise<ProjectFolder[]>
  saveProjects?: (projects: ProjectFolder[]) => Promise<boolean>
  loadPrompts: () => Promise<PromptTemplate[]>
  savePrompts: (prompts: PromptTemplate[]) => Promise<boolean>

  saveAttachmentDataUrl: (payload: {
    dataUrl: string
    name: string
    mimeType?: string
  }) => Promise<AttachmentItem>
  pickAttachments: () => Promise<AttachmentItem[]>
  attachLocalFile: (absPath: string) => Promise<AttachmentItem>
  listCaptureSources: () => Promise<CaptureSourceItem[]>
  captureScreen: () => Promise<AttachmentItem | null>

  getDefaultWorkspace: () => Promise<string>
  pickWorkspace: () => Promise<string | null>
  registerWorkspace: (cwd: string) => Promise<boolean>
  listWorkspaceFiles: (
    cwd: string,
    options?: { depth?: number; refresh?: boolean },
  ) => Promise<WorkspaceFileEntry[]>
  readWorkspaceFile: (cwd: string, relPath: string) => Promise<WorkspaceFileContent>
  saveWorkspaceFile: (
    cwd: string,
    relPath: string,
    content: string,
  ) => Promise<{ ok: boolean; absPath: string; relPath: string }>
  getGitStatus: (cwd: string) => Promise<GitStatusInfo>
  getGitDiff: (
    cwd: string,
    relPath?: string,
  ) => Promise<{ isGitRepo: boolean; branch?: string; diff: string; error?: string }>
  stageGitFiles: (cwd: string, relPaths?: string[]) => Promise<GitStatusInfo>
  unstageGitFiles: (cwd: string, relPaths?: string[]) => Promise<GitStatusInfo>
  discardGitFile: (cwd: string, relPath: string) => Promise<GitStatusInfo>
  commitGitChanges: (
    cwd: string,
    message: string,
  ) => Promise<{ ok: boolean; output: string; status: GitStatusInfo }>
  createGitWorktree: (
    cwd: string,
    branchName: string,
  ) => Promise<{ path: string; branch: string }>
  removeGitWorktree: (cwd: string, worktreePath: string) => Promise<GitWorktreeInfo[]>
  prepareArenaIsolatedWorkspace: (
    baseCwd: string,
    agentId: AgentId,
  ) => Promise<{ cwd: string; isWorktree: boolean; branch: string | null }>
  diffArenaIsolatedWorkspace: (
    baseCwd: string,
    isolatedCwd: string,
    isWorktree: boolean,
  ) => Promise<{ diff: string; changedFiles: string[] }>
  applyArenaWinnerToWorkspace: (
    baseCwd: string,
    isolatedCwd: string,
    isWorktree: boolean,
  ) => Promise<{ ok: boolean; appliedFiles: number; note?: string }>
  cleanupArenaIsolatedWorkspace: (
    baseCwd: string,
    isolatedCwd: string,
    isWorktree: boolean,
  ) => Promise<{ ok: boolean }>
  inspectGovernance: (cwd: string) => Promise<GovernanceInfo>
  saveRuleFile: (
    cwd: string,
    fileName: string,
    content: string,
  ) => Promise<{ ok: boolean; path: string }>

  createCheckpoint: (
    cwd: string,
    label: string,
    agentId?: string,
  ) => Promise<CheckpointSummary>
  listCheckpoints: (cwd: string) => Promise<CheckpointSummary[]>
  diffCheckpoint: (
    cwd: string,
    checkpointId: string,
  ) => Promise<{ checkpoint: CheckpointSummary; changes: CheckpointDiffChange[] }>
  restoreCheckpoint: (
    cwd: string,
    checkpointId: string,
  ) => Promise<{
    ok: boolean
    restoredCount: number
    removedCount: number
    skippedDeletionsForSafety?: boolean
    targetLabel: string
  }>

  setAlwaysOnTop: (flag: boolean) => Promise<boolean>
  notifyDesktop: (title: string, body: string) => Promise<boolean>
  exportMarkdown: (
    suggestedName: string,
    content: string,
  ) => Promise<{ ok: boolean; path?: string }>
  revealInExplorer: (targetPath: string) => Promise<boolean>
  openInExplorer: (targetPath: string) => Promise<boolean>
  openExternalUrl: (url: string) => Promise<boolean>
}

declare global {
  interface Window {
    aiDesk?: AiDeskBridge
  }
}

export const AGENTS: AgentMeta[] = [
  {
    id: 'agy',
    name: 'Antigravity',
    shortLabel: 'AGY',
    subtitle: '本机 agy 订阅 CLI',
    commandName: 'agy',
    contextWindow: 1_000_000,
    dotClass: 'bg-indigo-500',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30',
    accentHex: '#4F46E5',
  },
  {
    id: 'codex',
    name: 'Codex',
    shortLabel: 'Codex',
    subtitle: '本机 codex 订阅 CLI',
    commandName: 'codex',
    contextWindow: 200_000,
    dotClass: 'bg-emerald-500',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    accentHex: '#059669',
  },
  {
    id: 'claude',
    name: 'Claude Code',
    shortLabel: 'Claude',
    subtitle: '本机 claude 订阅 CLI',
    commandName: 'claude',
    contextWindow: 200_000,
    dotClass: 'bg-amber-500',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    accentHex: '#D97706',
  },
  {
    id: 'gemini',
    name: 'Gemini API',
    shortLabel: 'Gemini',
    subtitle: 'GEMINI_API_KEY 图文多模态直连',
    commandName: 'Gemini API',
    contextWindow: 1_000_000,
    dotClass: 'bg-sky-500',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
    accentHex: '#0284C7',
  },
  {
    id: 'kiro',
    name: 'KiroCrew',
    shortLabel: 'Kiro',
    subtitle: '本机 KiroCrew（Claude Sonnet/Haiku · DeepSeek · Qwen）',
    commandName: 'kirocrew',
    contextWindow: 200_000,
    dotClass: 'bg-violet-500',
    badgeClass:
      'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
    accentHex: '#7C3AED',
  },
]

const customAcpMetaMap = new Map<string, AgentMeta>()

export function syncCustomAcpMetas(list: CustomAcpAgent[]) {
  customAcpMetaMap.clear()
  for (const item of list) {
    customAcpMetaMap.set(item.id, {
      id: item.id,
      name: item.name,
      shortLabel: item.name.slice(0, 12),
      subtitle: `ACP · ${item.command}`,
      commandName: item.command,
      contextWindow: 200_000,
      dotClass: 'bg-violet-500',
      badgeClass:
        'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
      accentHex: '#7C3AED',
    })
  }
}

export function getAgentMeta(id: AgentId): AgentMeta {
  const builtin = AGENTS.find((a) => a.id === id)
  if (builtin) return builtin
  const custom = customAcpMetaMap.get(id)
  if (custom) return custom
  return {
    id,
    name: id,
    shortLabel: id.slice(0, 12),
    subtitle: 'ACP 扩展智能体',
    commandName: id,
    contextWindow: 200_000,
    dotClass: 'bg-violet-500',
    badgeClass:
      'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
    accentHex: '#7C3AED',
  }
}
