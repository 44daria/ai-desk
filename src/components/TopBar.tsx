import { useState } from 'react'
import {
  FolderOpen,
  Moon,
  Sun,
  ShieldCheck,
  PencilLine,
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
  BookOpen,
  ChevronDown,
  MoreHorizontal,
  Save,
  Maximize2,
  Minimize2,
  Clock,
} from 'lucide-react'
import type { AgentHealthInfo, AgentId, ExecutionMode } from '../types'
import { AGENTS, getAgentMeta } from '../types'

interface TopBarProps {
  activeView: 'chat' | 'arena' | 'automations'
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
  onOpenPrompts: () => void
  onTogglePinWindow: () => void
  onToggleDarkMode: () => void
}

const MODE_CONFIG: Record<
  ExecutionMode,
  { label: string; tip: string; style: string }
> = {
  safe: {
    label: '只读规划',
    tip: '安全只读模式：AI 只分析回答，不会改文件。点击切换为「受控可写」',
    style:
      'border-stone-200/90 bg-stone-50/80 text-stone-700 hover:bg-stone-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800',
  },
  edit: {
    label: '受控可写',
    tip: '允许 AI 修改工作区文件（每轮运行前会自动创建时光机回滚快照）。点击切换为「自动执行」',
    style:
      'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300',
  },
  auto: {
    label: '自动执行',
    tip: '工作区自动模式（仍会在每轮前自动创建时光机回滚快照）。点击切回「只读规划」',
    style:
      'border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300',
  },
}

/**
 * 顶部常驻极简指挥栏（严格 shrink-0 永不滚出视口；侧栏收起时自动无缝接管 ◫ / ← → / 🔍 / + 新建）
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
  onOpenPrompts,
  onTogglePinWindow,
  onToggleDarkMode,
}: TopBarProps) {
  const [handoffOpen, setHandoffOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const activeMeta = getAgentMeta(activeAgent)
  const modeInfo = MODE_CONFIG[execMode]
  const folderName =
    workspace.split(/[\\/]/).filter(Boolean).pop() || workspace || '未选择目录'

  return (
    <header
      data-topbar="true"
      className="@container relative z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-stone-200/90 bg-white/95 px-3 backdrop-blur-md dark:border-zinc-800 dark:bg-[#0D0D10]/95"
    >
      {/* 左侧：侧栏收起时的快捷导航 + 会话标题 + 引擎切换/热交接（flex-1 min-w-0 杜绝窄列重叠） */}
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
              onClick={onOpenCommandPalette}
              title="快速搜索 (Ctrl+K)"
              className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <Search className="h-3.5 w-3.5" />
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
        ) : activeView === 'automations' ? (
          <div className="flex min-w-0 items-center gap-2">
            <Clock className="h-4 w-4 shrink-0 text-indigo-500" />
            <span className="truncate text-sm font-semibold text-stone-900 dark:text-zinc-100">
              自动化工作流与定时任务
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
                onClick={() => setHandoffOpen((v) => !v)}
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
                  <div className="absolute left-0 top-9 z-40 w-64 rounded-xl border border-stone-200 bg-white p-1.5 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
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
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-stone-100 disabled:opacity-45 dark:hover:bg-zinc-800"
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

      {/* 右侧核心操作区（基于 @container 自适应折叠文字，任何三栏宽度下 0 重叠 0 裁切） */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onPickWorkspace}
          title={`当前工作目录：${workspace}\n点击切换目录`}
          className="flex items-center gap-1.5 rounded-lg border border-stone-200/90 bg-stone-50/80 px-2 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-stone-500 dark:text-zinc-400" />
          <span className="hidden max-w-24 truncate @[540px]:inline">{folderName}</span>
        </button>

        {activeView === 'chat' && (
          <button
            type="button"
            onClick={onCycleExecMode}
            title={modeInfo.tip}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${modeInfo.style}`}
          >
            {execMode === 'safe' ? (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : execMode === 'edit' ? (
              <PencilLine className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Zap className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="hidden @[660px]:inline">{modeInfo.label}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onSaveDraft}
          title="保存到本地草稿 (Ctrl+S)"
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200/90 bg-emerald-50/80 px-2 py-1.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
        >
          <Save className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden @[620px]:inline">存草稿</span>
        </button>

        {activeView === 'chat' && (
          <button
            type="button"
            onClick={onToggleWideMode}
            title={wideMode ? '切换标准阅读宽度' : '切换全宽铺满模式（适合长代码/长文）'}
            className={`rounded-lg border p-1.5 transition ${
              wideMode
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                : 'border-stone-200/90 bg-white text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
            }`}
          >
            {wideMode ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        )}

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
          <span className="hidden @[720px]:inline">工作台</span>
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

        {/* 更多操作菜单 */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            title="更多工具（模板库、快速快照、窗口置顶）"
            className={`rounded-lg p-1.5 transition ${
              alwaysOnTop
                ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300'
                : 'text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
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
              <div className="absolute right-0 top-9 z-40 w-48 rounded-xl border border-stone-200 bg-white p-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false)
                    onOpenPrompts()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <BookOpen className="h-3.5 w-3.5 text-stone-500" />
                  Prompt 模板库
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false)
                    onQuickCheckpoint()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <History className="h-3.5 w-3.5 text-stone-500" />
                  创建时光机快照
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false)
                    onTogglePinWindow()
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="inline-flex items-center gap-2">
                    <Pin className="h-3.5 w-3.5 text-stone-500" />
                    窗口置顶
                  </span>
                  <span className="text-[10px] text-indigo-600 dark:text-indigo-400">
                    {alwaysOnTop ? '已开启' : '关闭'}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  )
}
