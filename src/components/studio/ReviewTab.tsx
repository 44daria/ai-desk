import { useCallback, useEffect, useState } from 'react'
import {
  GitBranch,
  GitFork,
  History,
  RefreshCw,
  Check,
  Undo2,
  Sparkles,
  ShieldAlert,
  Loader2,
  Plus,
  Trash2,
  Square,
  AlertTriangle,
  Camera,
} from 'lucide-react'
import type {
  AgentId,
  CheckpointDiffChange,
  CheckpointSummary,
  GitStatusInfo,
} from '../../types'
import { AGENTS, getAgentMeta } from '../../types'
import { DiffViewer } from './DiffViewer'
import { MarkdownRenderer } from '../MarkdownRenderer'

export interface InlineDiffAuditState {
  status: 'idle' | 'streaming' | 'done' | 'error'
  reviewerAgentId: AgentId
  content: string
  errorText?: string
  elapsedMs?: number
}

interface ReviewTabProps {
  workspace: string
  darkMode: boolean
  refreshSignal: number
  focusCheckpointId: string | null
  onClearFocusCheckpoint: () => void
  onSwitchWorkspace: (nextPath: string) => void
  diffAuditState: InlineDiffAuditState
  onStartInlineDiffAudit: (diffText: string, reviewerAgentId: AgentId) => void
  onStopInlineDiffAudit: () => void
  onGenerateCommitMessage: (diffText: string) => Promise<string>
  onNotifyToast: (msg: string) => void
}

/**
 * 「审查」工作台：整合「Git 变更/提交/Worktree/内联只读 Diff 审计」+「非 Git 也支持的时光机检查点回滚」
 */
export function ReviewTab({
  workspace,
  darkMode,
  refreshSignal,
  focusCheckpointId,
  onClearFocusCheckpoint,
  onSwitchWorkspace,
  diffAuditState,
  onStartInlineDiffAudit,
  onStopInlineDiffAudit,
  onGenerateCommitMessage,
  onNotifyToast,
}: ReviewTabProps) {
  const [subTab, setSubTab] = useState<'git' | 'checkpoints'>('git')

  // Git 状态
  const [gitStatus, setGitStatus] = useState<GitStatusInfo | null>(null)
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [gitDiff, setGitDiff] = useState('')
  const [gitLoading, setGitLoading] = useState(false)
  const [commitMsg, setCommitMsg] = useState('')
  const [generatingCommit, setGeneratingCommit] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [confirmDiscardFile, setConfirmDiscardFile] = useState<string | null>(null)
  const [reviewerId, setReviewerId] = useState<AgentId>('agy')
  const [newBranchName, setNewBranchName] = useState('')
  const [creatingWt, setCreatingWt] = useState(false)
  const [confirmRemoveWt, setConfirmRemoveWt] = useState<string | null>(null)

  // 时光机检查点状态
  const [checkpoints, setCheckpoints] = useState<CheckpointSummary[]>([])
  const [cpLabel, setCpLabel] = useState('')
  const [creatingCp, setCreatingCp] = useState(false)
  const [activeCpId, setActiveCpId] = useState<string | null>(null)
  const [cpChanges, setCpChanges] = useState<CheckpointDiffChange[]>([])
  const [cpDiffTruncated, setCpDiffTruncated] = useState(false)
  const [cpDiffLoading, setCpDiffLoading] = useState(false)
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)

  const loadGit = useCallback(async () => {
    if (!workspace || !window.aiDesk) return
    setGitLoading(true)
    try {
      const st = await window.aiDesk.getGitStatus(workspace)
      setGitStatus(st)
      if (st.isGitRepo) {
        const target =
          selectedFile && st.files.some((f) => f.path === selectedFile)
            ? selectedFile
            : undefined
        const diffRes = await window.aiDesk.getGitDiff(workspace, target)
        setGitDiff(diffRes.diff || '')
      } else {
        setGitDiff('')
      }
    } finally {
      setGitLoading(false)
    }
  }, [workspace, selectedFile])

  const loadCheckpoints = useCallback(async () => {
    if (!workspace || !window.aiDesk) return
    const list = await window.aiDesk.listCheckpoints(workspace)
    setCheckpoints(list)
  }, [workspace])

  useEffect(() => {
    void loadGit()
    void loadCheckpoints()
  }, [loadGit, loadCheckpoints, refreshSignal])

  const inspectCheckpoint = useCallback(
    async (cpId: string) => {
      if (!workspace || !window.aiDesk) return
      setActiveCpId(cpId)
      setCpDiffLoading(true)
      setConfirmRestoreId(null)
      try {
        const res = await window.aiDesk.diffCheckpoint(workspace, cpId)
        setCpChanges(res.changes)
        setCpDiffTruncated(Boolean(res.checkpoint.truncated))
      } catch (err) {
        onNotifyToast(err instanceof Error ? err.message : '读取快照差异失败')
      } finally {
        setCpDiffLoading(false)
      }
    },
    [workspace, onNotifyToast],
  )

  // 从聊天轮后变动胶囊一键跳转过来时，自动切到时光机并展开该检查点差异
  useEffect(() => {
    if (focusCheckpointId) {
      setSubTab('checkpoints')
      void inspectCheckpoint(focusCheckpointId)
      onClearFocusCheckpoint()
    }
  }, [focusCheckpointId, inspectCheckpoint, onClearFocusCheckpoint])

  const handleSelectGitFile = async (relPath: string | null) => {
    setSelectedFile(relPath)
    if (!workspace || !window.aiDesk) return
    const diffRes = await window.aiDesk.getGitDiff(workspace, relPath || undefined)
    setGitDiff(diffRes.diff || '')
  }

  const handleToggleStage = async (filePath: string, isStaged: boolean) => {
    if (!workspace || !window.aiDesk) return
    try {
      const next = isStaged
        ? await window.aiDesk.unstageGitFiles(workspace, [filePath])
        : await window.aiDesk.stageGitFiles(workspace, [filePath])
      setGitStatus(next)
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '暂存操作失败')
    }
  }

  const handleDiscard = async (filePath: string) => {
    if (!workspace || !window.aiDesk) return
    try {
      const next = await window.aiDesk.discardGitFile(workspace, filePath)
      setGitStatus(next)
      setConfirmDiscardFile(null)
      onNotifyToast(`已还原文件：${filePath}`)
      void handleSelectGitFile(null)
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '还原失败')
    }
  }

  const handleGenerateCommit = async () => {
    if (!gitDiff.trim() || generatingCommit) return
    setGeneratingCommit(true)
    try {
      const msg = await onGenerateCommitMessage(gitDiff)
      if (msg.trim()) setCommitMsg(msg.trim())
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : 'AI 生成提交说明失败')
    } finally {
      setGeneratingCommit(false)
    }
  }

  const handleCommit = async () => {
    if (!workspace || !window.aiDesk || !commitMsg.trim() || committing) return
    setCommitting(true)
    try {
      const res = await window.aiDesk.commitGitChanges(workspace, commitMsg.trim())
      setGitStatus(res.status)
      setCommitMsg('')
      setGitDiff('')
      onNotifyToast('Git 提交成功！')
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : 'Git 提交失败')
    } finally {
      setCommitting(false)
    }
  }

  const handleCreateWorktree = async () => {
    if (!workspace || !window.aiDesk || !newBranchName.trim() || creatingWt) return
    setCreatingWt(true)
    try {
      const wt = await window.aiDesk.createGitWorktree(workspace, newBranchName.trim())
      setNewBranchName('')
      onNotifyToast(`已创建隔离分支工作树：${wt.branch}`)
      onSwitchWorkspace(wt.path)
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '创建 Worktree 失败')
    } finally {
      setCreatingWt(false)
    }
  }

  const handleRemoveWorktree = async (wtPath: string) => {
    if (!workspace || !window.aiDesk) return
    try {
      await window.aiDesk.removeGitWorktree(workspace, wtPath)
      setConfirmRemoveWt(null)
      onNotifyToast('已清理 Worktree')
      void loadGit()
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '删除 Worktree 失败')
    }
  }

  const handleCreateCheckpoint = async () => {
    if (!workspace || !window.aiDesk || creatingCp) return
    setCreatingCp(true)
    try {
      const cp = await window.aiDesk.createCheckpoint(
        workspace,
        cpLabel.trim() || `手动检查点 · ${new Date().toTimeString().slice(0, 8)}`,
        'manual',
      )
      setCpLabel('')
      await loadCheckpoints()
      onNotifyToast(`已保存快照（追踪 ${cp.fileCount} 个文件）`)
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '创建快照失败')
    } finally {
      setCreatingCp(false)
    }
  }

  const handleRestoreCheckpoint = async (cpId: string) => {
    if (!workspace || !window.aiDesk || restoring) return
    setRestoring(true)
    try {
      const res = await window.aiDesk.restoreCheckpoint(workspace, cpId)
      setConfirmRestoreId(null)
      await loadCheckpoints()
      await loadGit()
      void inspectCheckpoint(cpId)
      onNotifyToast(
        `回滚成功：恢复 ${res.restoredCount} 个文件，清理 ${res.removedCount} 个新增文件${res.skippedDeletionsForSafety ? '（为防误删已保留截断外文件）' : ''}`,
      )
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '回滚失败')
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 二级切换：Git 审查 vs 时光机检查点 */}
      <div className="flex shrink-0 items-center justify-between border-b border-stone-200/80 px-3 py-2 dark:border-zinc-800">
        <div className="inline-flex rounded-xl bg-stone-200/60 p-0.5 text-xs dark:bg-zinc-900">
          <button
            type="button"
            onClick={() => setSubTab('git')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
              subTab === 'git'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            Git 变更与提交
            {gitStatus?.isGitRepo && gitStatus.files.length > 0 && (
              <span className="rounded-full bg-indigo-50 px-1.5 text-[10px] text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
                {gitStatus.files.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('checkpoints')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
              subTab === 'checkpoints'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            时光机检查点
            {checkpoints.length > 0 && (
              <span className="rounded-full bg-stone-100 px-1.5 text-[10px] text-stone-600 dark:bg-zinc-700 dark:text-zinc-300">
                {checkpoints.length}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadGit()
            void loadCheckpoints()
          }}
          title="刷新审查状态"
          className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${gitLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* 子视图 1：完整 Git 审查、暂存、提交、内联只读审稿、Worktree */}
      {subTab === 'git' ? (
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          {!gitStatus?.isGitRepo ? (
            <div className="rounded-2xl border border-stone-200/80 bg-white p-5 text-center dark:border-zinc-800 dark:bg-zinc-900/60">
              <History className="mx-auto mb-2 h-7 w-7 text-indigo-500" />
              <div className="text-sm font-semibold text-stone-800 dark:text-zinc-100">
                当前目录为非 Git 文件夹
              </div>
              <p className="mt-1 text-xs leading-relaxed text-stone-500 dark:text-zinc-400">
                完全无需初始化 Git！你可以直接使用内置的「时光机检查点」查看所有文本/文档差异并一键安全回滚。
              </p>
              <button
                type="button"
                onClick={() => setSubTab('checkpoints')}
                className="mt-3 rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-900"
              >
                切到时光机检查点
              </button>
            </div>
          ) : (
            <>
              {/* 分支与变更文件清单 */}
              <div className="rounded-xl border border-stone-200/90 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900/60">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800 dark:text-zinc-100">
                    <GitBranch className="h-3.5 w-3.5 text-indigo-500" />
                    <span>{gitStatus.branch}</span>
                    <span className="font-normal text-stone-400">
                      ({gitStatus.files.length} 个改动)
                    </span>
                  </div>

                  {gitStatus.files.length > 0 && (
                    <div className="flex items-center gap-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => void handleSelectGitFile(null)}
                        className={`rounded-md px-1.5 py-0.5 ${
                          selectedFile === null
                            ? 'bg-stone-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                            : 'text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800'
                        }`}
                      >
                        全部 Diff
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.aiDesk) return
                          setGitStatus(await window.aiDesk.stageGitFiles(workspace))
                        }}
                        className="rounded-md px-1.5 py-0.5 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/15"
                      >
                        全暂存
                      </button>
                    </div>
                  )}
                </div>

                {gitStatus.files.length === 0 ? (
                  <div className="py-3 text-center text-xs text-stone-400">
                    工作区干净，暂无未提交改动
                  </div>
                ) : (
                  <div className="max-h-40 space-y-1 overflow-y-auto">
                    {gitStatus.files.map((f) => (
                      <div
                        key={f.path}
                        className={`flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-xs transition ${
                          selectedFile === f.path
                            ? 'bg-indigo-50/80 text-indigo-900 dark:bg-indigo-500/15 dark:text-indigo-200'
                            : 'hover:bg-stone-100/80 dark:hover:bg-zinc-800/70'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={Boolean(f.staged)}
                            onChange={() =>
                              void handleToggleStage(f.path, Boolean(f.staged))
                            }
                            title={f.staged ? '取消暂存' : '暂存此文件'}
                            className="h-3.5 w-3.5 rounded accent-stone-900 dark:accent-zinc-100"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSelectGitFile(f.path)}
                            className="min-w-0 flex-1 truncate text-left font-mono text-[11.5px]"
                          >
                            {f.path}
                          </button>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <span
                            className={`rounded px-1 text-[10px] font-semibold uppercase ${
                              f.status === 'deleted'
                                ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
                                : f.status === 'added' || f.status === 'untracked'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                  : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                            }`}
                          >
                            {f.code || f.status[0]}
                          </span>

                          {confirmDiscardFile === f.path ? (
                            <button
                              type="button"
                              onClick={() => void handleDiscard(f.path)}
                              className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] text-white"
                            >
                              确认丢弃
                            </button>
                          ) : (
                            <button
                              type="button"
                              title="丢弃此文件修改"
                              onClick={() => setConfirmDiscardFile(f.path)}
                              className="rounded p-0.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                            >
                              <Undo2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* AI 生成提交说明 + 一键 Commit 条 */}
                {gitStatus.files.length > 0 && (
                  <div className="mt-2.5 flex flex-col gap-1.5 border-t border-stone-100 pt-2.5 dark:border-zinc-800">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleCommit()
                        }}
                        placeholder="输入 Commit Message 或点右侧 AI 生成…"
                        className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1.5 text-xs outline-none focus:border-stone-400 focus:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                      <button
                        type="button"
                        disabled={!gitDiff.trim() || generatingCommit}
                        onClick={() => void handleGenerateCommit()}
                        title="用本地只读 AI 根据当前 Diff 自动起草规范 Commit Message"
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-medium text-indigo-600 hover:bg-indigo-50 disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-800 dark:text-indigo-300"
                      >
                        {generatingCommit ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                        AI 拟定
                      </button>
                      <button
                        type="button"
                        disabled={!commitMsg.trim() || committing}
                        onClick={() => void handleCommit()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-stone-700 disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900"
                      >
                        {committing ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Check className="h-3 w-3" />
                        )}
                        提交
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 内联只读 Diff 独立审稿条（绝不篡改主会话、严格只读！） */}
              {gitDiff.trim() && (
                <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-2.5 dark:border-indigo-500/30 dark:bg-indigo-950/20">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                      <ShieldAlert className="h-3.5 w-3.5 text-indigo-500" />
                      <span>独立只读 Diff 审稿</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={reviewerId}
                        onChange={(e) => setReviewerId(e.target.value as AgentId)}
                        className="rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] text-stone-700 outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                      >
                        {AGENTS.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.shortLabel}
                          </option>
                        ))}
                      </select>
                      {diffAuditState.status === 'streaming' ? (
                        <button
                          type="button"
                          onClick={onStopInlineDiffAudit}
                          className="inline-flex items-center gap-1 rounded-lg bg-stone-800 px-2.5 py-1 text-[11px] font-medium text-white"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          停止
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onStartInlineDiffAudit(gitDiff, reviewerId)}
                          className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700"
                        >
                          只读审计 Diff
                        </button>
                      )}
                    </div>
                  </div>

                  {diffAuditState.status !== 'idle' && (
                    <div className="mt-2.5 rounded-lg border border-indigo-200/70 bg-white p-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-stone-500">
                        <span className="font-medium text-indigo-600 dark:text-indigo-400">
                          审稿人：{getAgentMeta(diffAuditState.reviewerAgentId).name}（严格只读）
                        </span>
                        {diffAuditState.status === 'streaming' && (
                          <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />
                        )}
                      </div>
                      {diffAuditState.content ? (
                        <MarkdownRenderer
                          content={diffAuditState.content}
                          darkMode={darkMode}
                          isStreaming={diffAuditState.status === 'streaming'}
                        />
                      ) : diffAuditState.status === 'streaming' ? (
                        <div className="text-stone-400">正在逐行审查代码差异…</div>
                      ) : null}
                      {diffAuditState.errorText && (
                        <div className="mt-1 text-rose-600 dark:text-rose-400">
                          {diffAuditState.errorText}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 彩色 Diff 查看器（统一 / 左右分栏切换） */}
              <DiffViewer patch={gitDiff} />

              {/* Git Worktrees 隔离管理（创建 / 切换 / 删除） */}
              <div className="rounded-xl border border-stone-200/90 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900/60">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-stone-800 dark:text-zinc-100">
                  <GitFork className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Git Worktree 并行隔离区</span>
                </div>

                <div className="space-y-1">
                  {gitStatus.worktrees.map((wt, idx) => {
                    const isCurrent =
                      wt.path.replace(/\\/g, '/').toLowerCase() ===
                      workspace.replace(/\\/g, '/').toLowerCase()
                    return (
                      <div
                        key={wt.path}
                        className="flex items-center justify-between gap-2 rounded-lg bg-stone-50/80 px-2 py-1.5 text-xs dark:bg-zinc-900"
                      >
                        <button
                          type="button"
                          onClick={() => onSwitchWorkspace(wt.path)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate font-medium text-stone-800 dark:text-zinc-100">
                            {wt.branch || wt.head} {isCurrent && '（当前）'}
                          </div>
                          <div className="truncate font-mono text-[10px] text-stone-400">
                            {wt.path}
                          </div>
                        </button>
                        {idx > 0 && !isCurrent && (
                          confirmRemoveWt === wt.path ? (
                            <button
                              type="button"
                              onClick={() => void handleRemoveWorktree(wt.path)}
                              className="rounded bg-rose-600 px-2 py-0.5 text-[10px] text-white"
                            >
                              确认移除
                            </button>
                          ) : (
                            <button
                              type="button"
                              title="移除此隔离 Worktree"
                              onClick={() => setConfirmRemoveWt(wt.path)}
                              className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    )
                  })}
                </div>

                <div className="mt-2 flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="新分支名（如 feat/ui-v2）"
                    className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1 text-xs outline-none focus:border-stone-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    disabled={!newBranchName.trim() || creatingWt}
                    onClick={() => void handleCreateWorktree()}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建隔离
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        /* 子视图 2：非 Git 目录也能用的安全时光机检查点 */
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={cpLabel}
              onChange={(e) => setCpLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreateCheckpoint()
              }}
              placeholder="快照备注（如：重构前端之前）"
              className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-stone-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <button
              type="button"
              disabled={creatingCp}
              onClick={() => void handleCreateCheckpoint()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              <Camera className="h-3.5 w-3.5" />
              创建快照
            </button>
          </div>

          {checkpoints.length === 0 ? (
            <div className="rounded-xl border border-stone-200/80 bg-white p-6 text-center text-xs text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/50">
              暂无检查点。每次在「受控可写 / 自动执行」模式下运行 AI 前会自动创建保护快照，也可点击上方手动创建。
            </div>
          ) : (
            <div className="space-y-1.5">
              {checkpoints.map((cp) => {
                const isActive = activeCpId === cp.id
                return (
                  <div
                    key={cp.id}
                    className={`rounded-xl border p-2.5 transition ${
                      isActive
                        ? 'border-indigo-300 bg-white shadow-2xs dark:border-indigo-500/40 dark:bg-zinc-900'
                        : 'border-stone-200/80 bg-white/80 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void inspectCheckpoint(cp.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-xs font-semibold text-stone-800 dark:text-zinc-100">
                          {cp.label}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-stone-400">
                          <span>{new Date(cp.createdAt).toLocaleTimeString()}</span>
                          <span>· 追踪 {cp.fileCount} 个文件</span>
                          {cp.truncated && (
                            <span className="text-amber-600 dark:text-amber-400">
                              · 安全截断模式
                            </span>
                          )}
                        </div>
                      </button>

                      {confirmRestoreId === cp.id ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={restoring}
                            onClick={() => void handleRestoreCheckpoint(cp.id)}
                            className="rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
                          >
                            {restoring ? '回滚中…' : '确认回滚'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRestoreId(null)}
                            className="rounded-lg bg-stone-100 px-2 py-1 text-[11px] text-stone-600 dark:bg-zinc-800 dark:text-zinc-300"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRestoreId(cp.id)}
                          className="shrink-0 rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          回滚至此
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* 选中快照与当前磁盘的实时差异对比 */}
          {activeCpId && (
            <div className="space-y-2 border-t border-stone-200/80 pt-3 dark:border-zinc-800">
              <div className="flex items-center justify-between text-xs font-semibold text-stone-700 dark:text-zinc-200">
                <span>与当前磁盘的差异（{cpChanges.length} 个文件）</span>
                {cpDiffLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />}
              </div>

              {cpDiffTruncated && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 p-2.5 text-[11px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    工作区文件数超过快照上限，系统已启用数据保护：回滚时只恢复记录内的改动，绝不删除未扫描到的存量文件。
                  </span>
                </div>
              )}

              {cpChanges.length === 0 && !cpDiffLoading ? (
                <div className="rounded-xl border border-stone-200/80 bg-white p-4 text-center text-xs text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/50">
                  当前磁盘与该快照完全一致
                </div>
              ) : (
                cpChanges.map((ch) => (
                  <div key={ch.path} className="space-y-1">
                    <div className="flex items-center justify-between text-[11.5px] font-mono text-stone-700 dark:text-zinc-300">
                      <span className="truncate">{ch.path}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-sans ${
                          ch.status === 'deleted'
                            ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
                            : ch.status === 'added'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                        }`}
                      >
                        {ch.status === 'added' ? '新增' : ch.status === 'deleted' ? '删除' : '修改'}
                      </span>
                    </div>
                    <DiffViewer patch={ch.patch} maxHeightClass="max-h-60" />
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
