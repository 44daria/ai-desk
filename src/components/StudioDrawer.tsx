import { useEffect, useState } from 'react'
import {
  Maximize2,
  Minimize2,
  X,
  FileDiff,
  FileText,
  Terminal,
  Globe,
  Puzzle,
} from 'lucide-react'
import type {
  AgentId,
  ArtifactItem,
  AttachmentItem,
  CustomAcpAgent,
  DrawerTab,
  SkillItem,
} from '../types'
import { ReviewTab, type InlineDiffAuditState } from './studio/ReviewTab'
import { FilesTab } from './studio/FilesTab'
import { TerminalTab } from './studio/TerminalTab'
import { BrowserTab } from './studio/BrowserTab'
import { PluginsTab } from './studio/PluginsTab'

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
  activeSkills?: SkillItem[]
  onToggleActiveSkill?: (skill: SkillItem) => void
  onSkillsLoaded?: (skills: SkillItem[]) => void
  onNotifyToast: (msg: string) => void
  onWorkspaceMutated: () => void
}

const TABS: Array<{ id: DrawerTab; icon: typeof FileText; label: string; title: string }> = [
  { id: 'files', icon: FileText, label: '文件', title: '云端/本地文件与多模态阅读' },
  { id: 'plugins', icon: Puzzle, label: '技能', title: '技能 (Skills) / 插件 / MCP / 规则 / ACP' },
  { id: 'review', icon: FileDiff, label: '审查', title: 'Git Diff 与时光机回滚' },
  { id: 'browser', icon: Globe, label: '预览', title: 'HTML/SVG/Mermaid 产物沙箱与网页预览' },
  { id: 'terminal', icon: Terminal, label: '终端', title: '工作区命令与 CLI 事件流' },
]

/**
 * 右侧精简专业工作台：
 * 砍掉空壳概览、子智能体与后台任务页签，直达 5 个真实高频工具（文件 / 技能 / 审查 / 预览 / 终端）
 */
export function StudioDrawer(props: StudioDrawerProps) {
  const { open, activeTab, onChangeTab, onClose, workspace, refreshSignal } = props
  const [gitChangeCount, setGitChangeCount] = useState(0)

  useEffect(() => {
    if (!open || !workspace || !window.aiDesk) return
    let cancelled = false
    window.aiDesk
      .getGitStatus(workspace)
      .then((git) => {
        if (!cancelled) setGitChangeCount(git.isGitRepo ? git.files.length : 0)
      })
      .catch(() => {
        if (!cancelled) setGitChangeCount(0)
      })
    return () => {
      cancelled = true
    }
  }, [open, workspace, refreshSignal])

  if (!open) return null

  return (
    <aside
      data-studio-drawer="true"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden border-l border-stone-200/90 bg-[#FAF9F7] text-stone-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
    >
      {/* 单行精简标签栏 + 宽屏/关闭控制 */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-1 border-b border-stone-200/80 bg-white/90 px-2 backdrop-blur-xs dark:border-zinc-800 dark:bg-[#141417]/95">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {TABS.map((item) => {
            const Icon = item.icon
            const isActive = activeTab === item.id
            const badge =
              item.id === 'review' && gitChangeCount > 0
                ? gitChangeCount
                : item.id === 'browser' && props.artifacts.length > 0
                  ? props.artifacts.length
                  : item.id === 'plugins' && (props.activeSkills?.length || 0) > 0
                    ? props.activeSkills!.length
                    : null

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeTab(item.id)}
                title={item.title}
                className={`relative inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium transition ${
                  isActive
                    ? 'bg-stone-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-900'
                    : 'text-stone-600 hover:bg-stone-200/60 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
                {badge !== null && (
                  <span
                    className={`rounded-full px-1 text-[9.5px] font-semibold ${
                      isActive
                        ? 'bg-white/20 text-white dark:bg-zinc-900/20 dark:text-zinc-900'
                        : 'bg-indigo-500 text-white'
                    }`}
                  >
                    {badge > 99 ? '99' : badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 border-l border-stone-200/80 pl-1 dark:border-zinc-800">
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

      {/* 动态挂载当前视图 */}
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

      {activeTab === 'terminal' && (
        <TerminalTab
          workspace={workspace}
          rawLogs={props.rawLogs}
          onClearLogs={props.onClearLogs}
          onTrackBackgroundCommand={props.onTrackBackgroundCommand}
        />
      )}
    </aside>
  )
}
