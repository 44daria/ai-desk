import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  Maximize2,
  Minimize2,
  X,
  LayoutGrid,
  FileDiff,
  FileText,
  Terminal,
  Globe,
  Puzzle,
  Bot,
  ListChecks,
} from 'lucide-react'
import type {
  AgentId,
  ArtifactItem,
  AttachmentItem,
  BackgroundTaskRecord,
  ChatMessage,
  CustomAcpAgent,
  DrawerTab,
  SkillItem,
  SubagentRunRecord,
} from '../types'
import { OverviewTab } from './studio/OverviewTab'
import { ReviewTab, type InlineDiffAuditState } from './studio/ReviewTab'
import { FilesTab } from './studio/FilesTab'
import { TerminalTab } from './studio/TerminalTab'
import { BrowserTab } from './studio/BrowserTab'
import { PluginsTab } from './studio/PluginsTab'
import { SubagentsTab } from './studio/SubagentsTab'
import { TasksTab } from './studio/TasksTab'

export type { InlineDiffAuditState }

export interface StudioDrawerProps {
  open: boolean
  activeTab: DrawerTab
  onChangeTab: (tab: DrawerTab) => void
  onClose: () => void
  workspace: string
  darkMode: boolean
  artifacts: ArtifactItem[]
  selectedArtifactId: string | null
  onSelectArtifact: (id: string) => void
  rawLogs: string[]
  onClearLogs: () => void
  workspaceFileCount: number
  subagents: SubagentRunRecord[]
  tasks: BackgroundTaskRecord[]
  onDispatchHelperSubagent: (params: {
    agentId: AgentId
    role: string
    prompt: string
  }) => void
  onStopRequest: (requestId: string) => void
  onClearFinishedTasks: () => void
  onQuoteToComposer: (text: string) => void
  onTrackBackgroundCommand: (
    commandLine: string,
    cwd: string,
  ) => Promise<{
    ok: boolean
    stdout: string
    stderr: string
    exitCode: number | null
    elapsedMs?: number
  }>
  onAttachWorkspaceFile: (absPath: string) => void
  onAttachCaptured: (att: AttachmentItem) => void
  onSwitchWorkspace: (nextPath: string) => void
  diffAuditState: InlineDiffAuditState
  onStartInlineDiffAudit: (diffText: string, reviewerAgentId: AgentId) => void
  onStopInlineDiffAudit: () => void
  onGenerateCommitMessage: (diffText: string) => Promise<string>
  onOpenImageLightbox: (img: { src: string; title: string; localPath?: string }) => void
  focusCheckpointId: string | null
  onClearFocusCheckpoint: () => void
  previewAttachment: AttachmentItem | null
  onClearPreviewAttachment: () => void
  onStartAcpChat: (agent: CustomAcpAgent) => void
  onAcpAgentsChanged: (list: CustomAcpAgent[]) => void
  refreshSignal: number
  isWide?: boolean
  onToggleWide?: () => void
  messages?: ChatMessage[]
  activeSkills?: SkillItem[]
  onToggleActiveSkill?: (skill: SkillItem) => void
  onSkillsLoaded?: (skills: SkillItem[]) => void
  onJumpToMessage?: (msgId: string) => void
  onSaveDraft?: () => void
  onOpenQuota?: () => void
  onNotifyToast: (msg: string) => void
  onWorkspaceMutated: () => void
}

const TAB_LABELS: Record<DrawerTab, string> = {
  overview: '概览',
  review: '审查',
  files: '文件',
  terminal: '终端',
  browser: '浏览器',
  plugins: '插件',
  subagents: '子智能体',
  tasks: '后台任务',
}

const QUICK_ICONS: Array<{ id: DrawerTab; icon: typeof LayoutGrid; title: string }> = [
  { id: 'overview', icon: LayoutGrid, title: '概览' },
  { id: 'review', icon: FileDiff, title: '审查 (Git & 时光机)' },
  { id: 'files', icon: FileText, title: '文件 (多模态阅读)' },
  { id: 'terminal', icon: Terminal, title: '终端与事件流' },
  { id: 'browser', icon: Globe, title: '浏览器与 Artifact 沙箱' },
  { id: 'plugins', icon: Puzzle, title: '插件 (MCP / 规则 / ACP)' },
  { id: 'subagents', icon: Bot, title: '子智能体' },
  { id: 'tasks', icon: ListChecks, title: '后台任务' },
]

/**
 * 右侧模块化「概览与多模态辅助工作台」
 * 完整对标 Antigravity 2.0 概览侧栏，并集成 8 个模块化专业视图
 */
export function StudioDrawer(props: StudioDrawerProps) {
  const { open, activeTab, onChangeTab, onClose, workspace, refreshSignal } = props
  const [gitChangeCount, setGitChangeCount] = useState(0)
  const [checkpointCount, setCheckpointCount] = useState(0)
  const [pluginCount, setPluginCount] = useState(0)

  // 为「概览」卡片拉取实时计数角标
  useEffect(() => {
    if (!open || !workspace || !window.aiDesk) return
    let cancelled = false
    Promise.all([
      window.aiDesk.getGitStatus(workspace),
      window.aiDesk.listCheckpoints(workspace),
      window.aiDesk.inspectGovernance(workspace),
    ])
      .then(([git, cps, gov]) => {
        if (cancelled) return
        setGitChangeCount(git.isGitRepo ? git.files.length : 0)
        setCheckpointCount(cps.length)
        setPluginCount(gov.mcpServers.length)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [open, workspace, refreshSignal])

  if (!open) return null

  const runningSubagents = props.subagents.filter((s) => s.status === 'running').length
  const runningTasks = props.tasks.filter((t) => t.status === 'running').length

  return (
    <aside
      data-studio-drawer="true"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden border-l border-stone-200/90 bg-[#FAF9F7] text-stone-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
    >
      {/* 顶部标题栏（非概览页时显示 ← 概览 一键返回） */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-stone-200/80 bg-white/85 px-3 backdrop-blur-xs dark:border-zinc-800 dark:bg-[#141417]/90">
        <div className="flex min-w-0 items-center gap-1.5">
          {activeTab !== 'overview' && (
            <button
              type="button"
              onClick={() => onChangeTab('overview')}
              title="返回概览"
              className="rounded-lg p-1 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <span className="truncate text-[13.5px] font-semibold tracking-tight text-stone-800 dark:text-zinc-100">
            {TAB_LABELS[activeTab]}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {props.onToggleWide && (
            <button
              type="button"
              onClick={props.onToggleWide}
              title={props.isWide ? '恢复标准宽度' : '加宽右侧工作台'}
              className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200/60 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              {props.isWide ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="收起工作台 (Ctrl+B)"
            className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200/60 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 极简图标快切条（1 次点击直达任意功能，无需反复退回概览） */}
      <div className="flex shrink-0 items-center justify-between border-b border-stone-200/70 bg-[#F4F3EF]/85 px-2 py-1.5 dark:border-zinc-800 dark:bg-zinc-950/60">
        {QUICK_ICONS.map((item) => {
          const Icon = item.icon
          const isActive = activeTab === item.id
          const badge =
            item.id === 'subagents' && props.subagents.length > 0
              ? props.subagents.length
              : item.id === 'tasks' && props.tasks.length > 0
                ? props.tasks.length
                : item.id === 'review' && gitChangeCount > 0
                  ? gitChangeCount
                  : null

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeTab(item.id)}
              title={item.title}
              className={`relative flex items-center justify-center rounded-lg p-1.5 transition ${
                isActive
                  ? 'bg-white text-stone-900 shadow-2xs ring-1 ring-stone-200/90 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700'
                  : 'text-stone-500 hover:bg-stone-200/60 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {badge !== null && (
                <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-indigo-500 px-0.5 text-[9px] font-semibold text-white">
                  {badge > 99 ? '99' : badge}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* 动态挂载当前模块化视图 */}
      {activeTab === 'overview' && (
        <OverviewTab
          workspace={workspace}
          reviewCount={gitChangeCount}
          checkpointCount={checkpointCount}
          fileCount={props.workspaceFileCount}
          artifactCount={props.artifacts.length}
          pluginCount={pluginCount}
          subagentCount={props.subagents.length}
          runningSubagentCount={runningSubagents}
          taskCount={props.tasks.length}
          runningTaskCount={runningTasks}
          messages={props.messages}
          onSelectTab={onChangeTab}
          onJumpToMessage={props.onJumpToMessage}
          onSaveDraft={props.onSaveDraft}
          onOpenQuota={props.onOpenQuota}
        />
      )}

      {activeTab === 'review' && (
        <ReviewTab
          workspace={workspace}
          darkMode={props.darkMode}
          refreshSignal={refreshSignal}
          focusCheckpointId={props.focusCheckpointId}
          onClearFocusCheckpoint={props.onClearFocusCheckpoint}
          onSwitchWorkspace={props.onSwitchWorkspace}
          diffAuditState={props.diffAuditState}
          onStartInlineDiffAudit={props.onStartInlineDiffAudit}
          onStopInlineDiffAudit={props.onStopInlineDiffAudit}
          onGenerateCommitMessage={props.onGenerateCommitMessage}
          onNotifyToast={props.onNotifyToast}
        />
      )}

      {activeTab === 'files' && (
        <FilesTab
          workspace={workspace}
          darkMode={props.darkMode}
          refreshSignal={refreshSignal}
          previewAttachment={props.previewAttachment}
          onClearPreviewAttachment={props.onClearPreviewAttachment}
          onAttachWorkspaceFile={props.onAttachWorkspaceFile}
          onOpenImageLightbox={props.onOpenImageLightbox}
        />
      )}

      {activeTab === 'terminal' && (
        <TerminalTab
          workspace={workspace}
          rawLogs={props.rawLogs}
          onClearLogs={props.onClearLogs}
          onTrackBackgroundCommand={props.onTrackBackgroundCommand}
        />
      )}

      {activeTab === 'browser' && (
        <BrowserTab
          workspace={workspace}
          darkMode={props.darkMode}
          artifacts={props.artifacts}
          selectedArtifactId={props.selectedArtifactId}
          onSelectArtifact={props.onSelectArtifact}
          onAttachCaptured={props.onAttachCaptured}
          onNotifyToast={props.onNotifyToast}
          onWorkspaceMutated={props.onWorkspaceMutated}
        />
      )}

      {activeTab === 'plugins' && (
        <PluginsTab
          workspace={workspace}
          activeSkills={props.activeSkills || []}
          onToggleActiveSkill={(sk) => props.onToggleActiveSkill?.(sk)}
          onSkillsLoaded={props.onSkillsLoaded}
          onNotifyToast={props.onNotifyToast}
          onStartAcpChat={props.onStartAcpChat}
          onAcpAgentsChanged={props.onAcpAgentsChanged}
        />
      )}

      {activeTab === 'subagents' && (
        <SubagentsTab
          subagents={props.subagents}
          darkMode={props.darkMode}
          onDispatchHelper={props.onDispatchHelperSubagent}
          onStopSubagent={props.onStopRequest}
          onQuoteToComposer={props.onQuoteToComposer}
        />
      )}

      {activeTab === 'tasks' && (
        <TasksTab
          tasks={props.tasks}
          onStopTask={props.onStopRequest}
          onClearFinished={props.onClearFinishedTasks}
        />
      )}
    </aside>
  )
}
