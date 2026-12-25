import { useState } from 'react'
import {
  ListChecks,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Square,
  Trash2,
  ChevronDown,
  ChevronRight,
} from 'lucide-react'
import type { BackgroundTaskRecord } from '../../types'

interface TasksTabProps {
  tasks: BackgroundTaskRecord[]
  onStopTask: (requestId: string) => void
  onClearFinished: () => void
}

/**
 * 「后台任务」实时监控面板（对齐用户截图中的「后台任务 [N]」）：
 * 追踪全部后台 CLI 执行、终端命令、时光机快照与 Git 操作，支持实时查看日志与 1 键终止
 */
export function TasksTab({ tasks, onStopTask, onClearFinished }: TasksTabProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const runningCount = tasks.filter((t) => t.status === 'running').length

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
      <div className="flex items-center justify-between text-xs text-stone-500 dark:text-zinc-400">
        <span>
          共 {tasks.length} 项任务{runningCount > 0 ? `（${runningCount} 项进行中）` : ''}
        </span>
        {tasks.some((t) => t.status !== 'running') && (
          <button
            type="button"
            onClick={onClearFinished}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 dark:hover:bg-zinc-800"
          >
            <Trash2 className="h-3 w-3" />
            清理已完成
          </button>
        )}
      </div>

      {tasks.length === 0 ? (
        <div className="rounded-xl border border-stone-200/80 bg-white p-6 text-center text-xs text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/50">
          <ListChecks className="mx-auto mb-2 h-6 w-6 opacity-50" />
          暂无后台任务记录。所有的本地 CLI 进程、终端命令与快照操作都会自动记录于此。
        </div>
      ) : (
        <div className="space-y-1.5">
          {tasks.map((task) => {
            const expanded = Boolean(expandedIds[task.id])
            return (
              <div
                key={task.id}
                className="overflow-hidden rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-900/60"
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedIds((p) => ({ ...p, [task.id]: !p[task.id] }))
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {task.output || task.detail ? (
                      expanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      )
                    ) : (
                      <span className="w-3.5 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-stone-800 dark:text-zinc-100">
                        {task.title}
                      </div>
                      <div className="flex items-center gap-2 text-[10.5px] text-stone-400">
                        <span className="uppercase">{task.category}</span>
                        <span>· {new Date(task.createdAt).toLocaleTimeString()}</span>
                        {typeof task.elapsedMs === 'number' && (
                          <span>· {(task.elapsedMs / 1000).toFixed(1)}s</span>
                        )}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {task.status === 'running' ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />
                        {task.requestId && (
                          <button
                            type="button"
                            title="终止该后台进程"
                            onClick={() => onStopTask(task.requestId!)}
                            className="rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                          </button>
                        )}
                      </>
                    ) : task.status === 'done' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                    )}
                  </div>
                </div>

                {expanded && (task.detail || task.output) && (
                  <div className="border-t border-stone-100 bg-stone-50/70 p-2.5 font-mono text-[11px] text-stone-600 whitespace-pre-wrap dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
                    {task.detail && <div className="mb-1 text-stone-500">{task.detail}</div>}
                    {task.output && (
                      <div className="max-h-44 overflow-auto">{task.output}</div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
