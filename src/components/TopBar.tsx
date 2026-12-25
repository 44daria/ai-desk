import { useEffect, useState } from 'react'
import {
  FolderOpen,
  Cloud,
  Moon,
  Sun,
  ShieldCheck,
  ShieldAlert,
  Zap,
  PanelRight,
  PanelLeftOpen,
  ArrowLeft,
  ArrowRight,
  Search,
  Plus,
  Pin,
  ArrowRightLeft,
  History,
  ChevronDown,
  MoreHorizontal,
  Save,
  Maximize2,
  Minimize2,
} from 'lucide-react'
import type { AgentHealthInfo, AgentId, ExecutionMode } from '../types'
import { AGENTS, getAgentMeta } from '../types'

interface TopBarProps {
  activeView: 'chat' | 'arena'
  sidebarOpen: boolean
  canGoBack: boolean
  canGoForward: boolean
  wideMode: boolean
  title: string
  activeAgent: AgentId
  agentsHealth: Record<AgentId, AgentHealthInfo | undefined>
  workspace: string
  execMode: ExecutionMode
  darkMode: boolean
  studioOpen: boolean
  alwaysOnTop: boolean
  hasMessages: boolean
  artifactBadgeCount: number
  onToggleSidebar: () => void
  onGoBack: () => void
  onGoForward: () => void
  onOpenCommandPalette: () => void
  onNewThread: () => void
  onToggleWideMode: () => void
  onSwitchAgent: (id: AgentId) => void
  onHandoffToAgent: (target: AgentId) => void
  onPickWorkspace: () => void
  onCycleExecMode: () => void
  onToggleStudio: () => void
  onSaveDraft: () => void
  onQuickCheckpoint: () => void
  onTogglePinWindow: () => void
  onToggleDarkMode: () => void
}

const MODE_LABELS: Record<ExecutionMode, { label: string; badgeClass: string }> = {
  safe: {
    label: '只读规划',
    badgeClass: 'text-emerald-600 dark:text-emerald-400',
  },
  edit: {
    label: '按需批准',
    badgeClass: 'text-amber-600 dark:text-amber-400',
  },
  auto: {
    label: '完全自动',
    badgeClass: 'text-indigo-600 dark:text-indigo-400',
  },
}

/**
 * 顶部常驻极简指挥栏（严格 shrink-0，主排克制平衡，次级工具统一收纳进 `···`）
 */
export function TopBar({
  activeView,
  sidebarOpen,
  canGoBack,
  canGoForward,
  wideMode,
  title,
  activeAgent,
  agentsHealth,
  workspace,
  execMode,
  darkMode,
  studioOpen,
  alwaysOnTop,
  hasMessages,
  artifactBadgeCount,
  onToggleSidebar,
  onGoBack,
  onGoForward,
  onOpenCommandPalette,
  onNewThread,
  onToggleWideMode,
  onSwitchAgent,
  onHandoffToAgent,
  onPickWorkspace,
  onCycleExecMode,
  onToggleStudio,
  onSaveDraft,
  onQuickCheckpoint,
  onTogglePinWindow,
  onToggleDarkMode,
}: TopBarProps) {
  const [handoffOpen, setHandoffOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    if (!handoffOpen && !moreOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHandoffOpen(false)
        setMoreOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handoffOpen, moreOpen])

  const activeMeta = getAgentMeta(activeAgent)
  const modeMeta = MODE_LABELS[execMode]
  const isCloudWorkspace = /^gdrive:\/\//i.test(workspace || '')
  const cloudSubPath = isCloudWorkspace
    ? workspace.replace(/^gdrive:\/\//i, '').replace(/^\/+|\/+$/g, '')
    : ''
  const folderName = isCloudWorkspace
    ? cloudSubPath
      ? `云端 · ${cloudSubPath.split('/').pop()}`
      : '云端 · Google Drive'
    : workspace.split(/[\\/]/).filter(Boolean).pop() || workspace || '未选择目录'

  return (
    <header
      data-topbar="true"
      className="@container relative z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-stone-200/80 bg-white/95 px-3 backdrop-blur-md dark:border-zinc-800/90 dark:bg-[#0D0D10]/95"
    >
      {/* 左侧：侧栏收起时的快捷导航 + 会话标题 + 引擎切换/热交接 */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {!sidebarOpen && (
          <div className="mr-1 flex shrink-0 items-center gap-0.5 border-r border-stone-200/80 pr-1.5 dark:border-zinc-800">
            <button
              type="button"
              onClick={onToggleSidebar}
              title="展开左侧栏 (Ctrl+\)"
              className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!canGoBack}
              onClick={onGoBack}
              title="后退 (Alt+←)"
              className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canGoForward}
              onClick={onGoForward}
              title="前进 (Alt+→)"
              className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onNewThread}
              title="新建对话 (Ctrl+N)"
              className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        )}

        {activeView === 'arena' ? (
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-indigo-500" />
            <span className="truncate text-sm font-semibold text-stone-900 dark:text-zinc-100">
              多 AI 竞技场（Arena）
            </span>
          </div>
        ) : (
          <>
            <span className="min-w-0 truncate text-[13.5px] font-semibold text-stone-800 dark:text-zinc-100">
              {title}
            </span>

            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false)
                  setHandoffOpen((v) => !v)
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition ${activeMeta.badgeClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${activeMeta.dotClass}`} />
                <span>{activeMeta.shortLabel}</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>

              {handoffOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setHandoffOpen(false)}
                  />
                  <div className="absolute left-0 top-9 z-40 w-64 rounded-2xl border border-stone-200/90 bg-white/98 p-1.5 shadow-xl backdrop-blur-md dark:border-zinc-700/85 dark:bg-[#16161A]/98">
                    <div className="px-2 py-1 text-[10.5px] font-medium text-stone-400 dark:text-zinc-500">
                      {hasMessages
                        ? '一键热交接（带前文摘要切换 AI）'
                        : '选择本会话主力本地 AI'}
                    </div>
                    {AGENTS.map((a) => {
                      const h = agentsHealth[a.id]
                      const isCurrent = a.id === activeAgent
                      return (
                        <button
                          key={a.id}
                          type="button"
                          disabled={isCurrent}
                          onClick={() => {
                            setHandoffOpen(false)
                            if (hasMessages) {
                              onHandoffToAgent(a.id)
                            } else {
                              onSwitchAgent(a.id)
                            }
                          }}
                          className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-stone-100 disabled:opacity-45 dark:hover:bg-zinc-800"
                        >
                          <div className="flex items-center gap-2">
                            <span className={`h-2 w-2 rounded-full ${a.dotClass}`} />
                            <div>
                              <div className="font-medium text-stone-800 dark:text-zinc-100">
                                {a.name}
                              </div>
                              <div className="text-[10.5px] text-stone-400">
                                {!h?.available
                                  ? '未安装'
                                  : h.rateLimited
                                    ? '额度冷却中'
                                    : h.version || a.commandName}
                              </div>
                            </div>
                          </div>
                          {!isCurrent && hasMessages && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                              <ArrowRightLeft className="h-2.5 w-2.5" />
                              热交接
                            </span>
                          )}
                          {isCurrent && (
                            <span className="text-[10px] text-stone-400">当前</span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>

      {/* 右侧极简操作区：工作区 + 存草稿 + 右侧工作台 + 深浅色 + ··· 收纳次级工具 */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onPickWorkspace}
          title={
            isCloudWorkspace
              ? `当前云端工作区：${workspace}\n点击浏览 Google Drive 或切换本地目录`
              : `当前本地工作目录：${workspace}\n点击切换至 Google Drive 云端或更换本地目录`
          }
          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
            isCloudWorkspace
              ? 'border-sky-300/90 bg-sky-50/90 text-sky-700 hover:bg-sky-100 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300 dark:hover:bg-sky-500/25'
              : 'border-stone-200/90 bg-stone-50/80 text-stone-700 hover:bg-stone-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
          }`}
        >
          {isCloudWorkspace ? (
            <Cloud className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
          ) : (
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-stone-500 dark:text-zinc-400" />
          )}
          <span className="hidden max-w-36 truncate @[480px]:inline">{folderName}</span>
        </button>

        <button
          type="button"
          onClick={onSaveDraft}
          title="保存到本地草稿 (Ctrl+S)"
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200/90 bg-emerald-50/80 px-2 py-1.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
        >
          <Save className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden @[560px]:inline">存草稿</span>
        </button>

        <button
          type="button"
          onClick={onToggleStudio}
          title={studioOpen ? '收起右侧工作台 (Ctrl+B)' : '打开右侧概览与工作台 (Ctrl+B)'}
          className={`relative inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
            studioOpen
              ? 'border-stone-900 bg-stone-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
              : 'border-stone-200/90 bg-white text-stone-700 hover:bg-stone-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
          }`}
        >
          <PanelRight className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden @[640px]:inline">工作台</span>
          {!studioOpen && artifactBadgeCount > 0 && (
            <span className="ml-0.5 rounded-full bg-indigo-500 px-1.5 text-[10px] text-white">
              {artifactBadgeCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleDarkMode}
          title={darkMode ? '切换清爽浅色模式' : '切换深色模式'}
          className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {/* 更多操作菜单（收纳全宽阅读、窗口置顶、时光机快照、命令面板与权限切换） */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setHandoffOpen(false)
              setMoreOpen((v) => !v)
            }}
            title="更多工具（全宽阅读、窗口置顶、时光机快照、快捷命令面板）"
            className={`relative rounded-lg p-1.5 transition ${
              moreOpen
                ? 'bg-stone-100 text-stone-900 dark:bg-zinc-800 dark:text-zinc-100'
                : alwaysOnTop || wideMode
                  ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300'
                  : 'text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
            }`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {moreOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setMoreOpen(false)}
              />
              <div className="absolute right-0 top-9 z-40 w-56 rounded-2xl border border-stone-200/90 bg-white/98 p-1.5 shadow-2xl backdrop-blur-md dark:border-zinc-700/85 dark:bg-[#16161A]/98">
                {activeView === 'chat' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false)
                      onToggleWideMode()
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <span className="inline-flex items-center gap-2">
                      {wideMode ? (
                        <Minimize2 className="h-3.5 w-3.5 text-indigo-500" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                      )}
                      全宽阅读
                    </span>
                    <span className="text-[10.5px] font-medium text-indigo-600 dark:text-indigo-400">
                      {wideMode ? '已开启' : '标准'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false)
                    onTogglePinWindow()
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="inline-flex items-center gap-2">
                    <Pin className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                    窗口置顶
                  </span>
                  <span className="text-[10.5px] font-medium text-indigo-600 dark:text-indigo-400">
                    {alwaysOnTop ? '已开启' : '关闭'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false)
                    onQuickCheckpoint()
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <History className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                  立即建时光机快照
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false)
                    onOpenCommandPalette()
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="inline-flex items-center gap-2">
                    <Search className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                    快捷命令面板
                  </span>
                  <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-400 dark:bg-zinc-800 dark:text-zinc-500">
                    Ctrl+K
                  </span>
                </button>

                {activeView === 'chat' && (
                  <>
                    <div className="my-1 border-t border-stone-100 dark:border-zinc-800/90" />
                    <button
                      type="button"
                      onClick={() => {
                        onCycleExecMode()
                      }}
                      title="也可以直接在底部输入框左下角的护盾图标里精确切换"
                      className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <span className="inline-flex items-center gap-2">
                        {execMode === 'safe' ? (
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : execMode === 'edit' ? (
                          <ShieldAlert className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                        ) : (
                          <Zap className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
                        )}
                        执行权限
                      </span>
                      <span className={`text-[10.5px] font-medium ${modeMeta.badgeClass}`}>
                        {modeMeta.label}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  )
}
