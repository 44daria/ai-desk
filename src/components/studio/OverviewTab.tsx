import {
  FileDiff,
  FileText,
  Terminal,
  Globe,
  Puzzle,
  ChevronRight,
  Bot,
  ListChecks,
  Sparkles,
  Loader2,
} from 'lucide-react'
import type { DrawerTab } from '../../types'

interface OverviewTabProps {
  workspace: string
  reviewCount: number
  checkpointCount: number
  fileCount: number
  artifactCount: number
  pluginCount: number
  subagentCount: number
  runningSubagentCount: number
  taskCount: number
  runningTaskCount: number
  onSelectTab: (tab: DrawerTab) => void
}

/**
 * 极简「概览」辅助面板卡片（精准呼应 Antigravity 2.0 右侧辅助栏结构：
 * 审查 / 文件 / 终端 / 浏览器 / 插件 > / 子智能体 [N] / 后台任务 [N]）
 * 兼顾浅色暖白 Craft 美学与深色高级质感
 */
export function OverviewTab({
  workspace,
  reviewCount,
  checkpointCount,
  fileCount,
  artifactCount,
  pluginCount,
  subagentCount,
  runningSubagentCount,
  taskCount,
  runningTaskCount,
  onSelectTab,
}: OverviewTabProps) {
  const folderShort =
    workspace.split(/[\\/]/).filter(Boolean).pop() || workspace || '未选择目录'

  const mainRows: Array<{
    tab: DrawerTab
    icon: typeof FileDiff
    label: string
    hint: string
    badge?: string | number
    hasArrow?: boolean
  }> = [
    {
      tab: 'review',
      icon: FileDiff,
      label: '审查',
      hint:
        reviewCount > 0
          ? `${reviewCount} 个待审改动 · ${checkpointCount} 个检查点`
          : checkpointCount > 0
            ? `${checkpointCount} 个时光机检查点`
            : 'Git Diff · 独立审稿 · 时光机',
      badge: reviewCount > 0 ? reviewCount : undefined,
    },
    {
      tab: 'files',
      icon: FileText,
      label: '文件',
      hint: `${folderShort} · 支持 PDF / 音视频 / CSV / 代码`,
      badge: fileCount > 0 ? fileCount : undefined,
    },
    {
      tab: 'terminal',
      icon: Terminal,
      label: '终端',
      hint: '工作区控制台 & CLI 实时事件流',
    },
    {
      tab: 'browser',
      icon: Globe,
      label: '浏览器',
      hint:
        artifactCount > 0
          ? `实时网页预览 & ${artifactCount} 个 Artifact 沙箱`
          : '内置 Localhost 预览浏览器 & Artifact 沙箱',
      badge: artifactCount > 0 ? artifactCount : undefined,
    },
    {
      tab: 'plugins',
      icon: Puzzle,
      label: '插件',
      hint: 'MCP 交叉矩阵 · 项目规则 · ACP 协议扩展',
      badge: pluginCount > 0 ? pluginCount : undefined,
      hasArrow: true,
    },
  ]

  return (
    <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-3.5">
      {/* 核心「概览」浮层卡片（对齐用户截图交互结构） */}
      <div className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-xs dark:border-zinc-800 dark:bg-[#18181B]">
        <div className="flex items-center justify-between border-b border-stone-100 px-4 py-2.5 dark:border-zinc-800/90">
          <span className="text-xs font-semibold text-stone-500 dark:text-zinc-400">
            概览
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-500 dark:bg-zinc-800 dark:text-zinc-400">
            <Sparkles className="h-2.5 w-2.5 text-indigo-500" />
            {folderShort}
          </span>
        </div>

        {/* 上半区：审查 / 文件 / 终端 / 浏览器 / 插件 */}
        <div className="p-1.5">
          {mainRows.map((row) => {
            const Icon = row.icon
            return (
              <button
                key={row.tab}
                type="button"
                onClick={() => onSelectTab(row.tab)}
                className="group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition hover:bg-stone-100/90 dark:hover:bg-zinc-800/80"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0 text-stone-500 transition group-hover:text-stone-900 dark:text-zinc-400 dark:group-hover:text-zinc-100" />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium text-stone-800 dark:text-zinc-100">
                      {row.label}
                    </div>
                    <div className="truncate text-[11px] text-stone-400 dark:text-zinc-500">
                      {row.hint}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {row.badge !== undefined && (
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-medium text-stone-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {row.badge}
                    </span>
                  )}
                  {row.hasArrow && (
                    <ChevronRight className="h-4 w-4 text-stone-400 transition group-hover:translate-x-0.5 dark:text-zinc-500" />
                  )}
                </div>
              </button>
            )
          })}
        </div>

        {/* 下半区 1：子智能体 [数量胶囊] */}
        <div className="border-t border-stone-200/80 p-1.5 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => onSelectTab('subagents')}
            className="group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition hover:bg-stone-100/90 dark:hover:bg-zinc-800/80"
          >
            <div className="flex items-center gap-2.5">
              <Bot className="h-4 w-4 text-indigo-500" />
              <span className="text-[13.5px] font-medium text-stone-800 dark:text-zinc-100">
                子智能体
              </span>
              <span className="inline-flex items-center justify-center rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-stone-700 dark:bg-zinc-800 dark:text-zinc-200">
                {subagentCount}
              </span>
              {runningSubagentCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10.5px] font-medium text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  {runningSubagentCount} 运行中
                </span>
              )}
            </div>
            <ChevronRight className="h-4 w-4 text-stone-400 transition group-hover:translate-x-0.5 dark:text-zinc-500" />
          </button>
        </div>

        {/* 下半区 2：后台任务 [数量胶囊] */}
        <div className="border-t border-stone-200/80 p-1.5 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => onSelectTab('tasks')}
            className="group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition hover:bg-stone-100/90 dark:hover:bg-zinc-800/80"
          >
            <div className="flex items-center gap-2.5">
              <ListChecks className="h-4 w-4 text-emerald-500" />
              <span className="text-[13.5px] font-medium text-stone-800 dark:text-zinc-100">
                后台任务
              </span>
              <span className="inline-flex items-center justify-center rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-stone-700 dark:bg-zinc-800 dark:text-zinc-200">
                {taskCount}
              </span>
              {runningTaskCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  {runningTaskCount} 进行中
                </span>
              )}
            </div>
            <ChevronRight className="h-4 w-4 text-stone-400 transition group-hover:translate-x-0.5 dark:text-zinc-500" />
          </button>
        </div>
      </div>

      {/* 极简说明卡 */}
      <div className="rounded-xl border border-stone-200/70 bg-white/70 p-3 text-[11.5px] leading-relaxed text-stone-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
        任意时间点右上角图标或 <kbd className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[10px] dark:bg-zinc-800">Ctrl+B</kbd> 收起/展开辅助工作台。
        点击「子智能体」可随时在后台并行派遣只读帮手，点击「浏览器」可直连本地开发服并一键截屏给 AI。
      </div>
    </div>
  )
}
