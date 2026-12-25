import { useState } from 'react'
import {
  Plus,
  Search,
  Columns2,
  Pin,
  Star,
  Trash2,
  CheckCircle2,
  CircleDot,
  Sparkles,
  Download,
  Pencil,
  Check,
  X,
} from 'lucide-react'
import type { AgentHealthInfo, AgentId, Thread } from '../types'
import { AGENTS, getAgentMeta } from '../types'

interface SidebarProps {
  threads: Thread[]
  activeThreadId: string | null
  arenaMode: boolean
  agentsHealth: Record<AgentId, AgentHealthInfo | undefined>
  runningThreadIds: Set<string>
  onSelectThread: (threadId: string) => void
  onNewThread: (agentId?: AgentId) => void
  onEnterArena: () => void
  onOpenCommandPalette: () => void
  onTogglePin: (threadId: string) => void
  onToggleStar: (threadId: string) => void
  onToggleDone: (threadId: string) => void
  onRenameThread: (threadId: string, nextTitle: string) => void
  onDeleteThread: (threadId: string) => void
  onExportThread: (threadId: string) => void
}

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d`
}

/**
 * 左侧极简收件箱侧边栏（支持内联全文检索、状态筛选、置顶星标与快速切换）
 */
export function Sidebar({
  threads,
  activeThreadId,
  arenaMode,
  agentsHealth,
  runningThreadIds,
  onSelectThread,
  onNewThread,
  onEnterArena,
  onOpenCommandPalette,
  onTogglePin,
  onToggleStar,
  onToggleDone,
  onRenameThread,
  onDeleteThread,
  onExportThread,
}: SidebarProps) {
  const [filter, setFilter] = useState<'all' | 'starred' | 'active' | 'done'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')

  const q = searchQuery.trim().toLowerCase()
  const visibleThreads = threads
    .filter((t) => {
      if (filter === 'starred' && !t.starred) return false
      if (filter === 'active' && t.status !== 'active') return false
      if (filter === 'done' && t.status !== 'done') return false
      if (q) {
        const hitTitle = t.title.toLowerCase().includes(q)
        const hitWorkspace = t.workspace.toLowerCase().includes(q)
        const hitMsg = t.messages.some((m) => m.content.toLowerCase().includes(q))
        return hitTitle || hitWorkspace || hitMsg
      }
      return true
    })
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return b.updatedAt - a.updatedAt
    })

  const commitRename = () => {
    if (editingId && editDraft.trim()) {
      onRenameThread(editingId, editDraft.trim())
    }
    setEditingId(null)
  }

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-stone-200/90 bg-[#F7F7F5] select-none dark:border-zinc-800 dark:bg-[#141417]">
      {/* 品牌头部 + 新建按钮 */}
      <div className="flex h-13 items-center justify-between px-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-stone-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div className="leading-tight">
            <div className="text-[13.5px] font-semibold tracking-tight text-stone-900 dark:text-zinc-100">
              AI Desk
            </div>
            <div className="text-[10.5px] text-stone-500 dark:text-zinc-400">
              多模态本地指挥台
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNewThread()}
          title="新建对话 (Ctrl+N)"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-200/90 bg-white text-stone-700 shadow-2xs transition hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* 内联全文搜索 + Ctrl+K 快捷入口 + Arena 竞技场 */}
      <div className="space-y-1.5 px-2.5 pb-2">
        <div className="flex items-center gap-1 rounded-xl border border-stone-200/80 bg-white/90 px-2.5 py-1.5 text-xs focus-within:border-stone-400 dark:border-zinc-800 dark:bg-zinc-900/90 dark:focus-within:border-zinc-600">
          <Search className="h-3.5 w-3.5 shrink-0 text-stone-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜会话与聊天内容…"
            className="w-full min-w-0 bg-transparent text-xs text-stone-800 placeholder:text-stone-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-stone-400 hover:text-stone-700"
            >
              <X className="h-3 w-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              title="打开全局命令面板 (Ctrl+K)"
              className="shrink-0 rounded bg-stone-100 px-1 py-0.5 font-mono text-[9.5px] text-stone-500 hover:bg-stone-200 dark:bg-zinc-800 dark:text-zinc-400"
            >
              ⌘K
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onEnterArena}
          className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition ${
            arenaMode
              ? 'bg-stone-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900'
              : 'border border-stone-200/70 bg-white/60 text-stone-700 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-300 dark:hover:bg-zinc-800/80'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <Columns2 className="h-3.5 w-3.5" />
            多 AI 竞技场（Arena）
          </span>
          <span
            className={`rounded-md px-1.5 py-0.5 text-[10px] ${
              arenaMode
                ? 'bg-white/20 text-white dark:bg-zinc-900/15 dark:text-zinc-900'
                : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300'
            }`}
          >
            裁决/编码
          </span>
        </button>
      </div>

      {/* 状态筛选胶囊 */}
      <div className="flex items-center gap-1 px-2.5 py-1">
        {(
          [
            ['all', '全部'],
            ['active', '进行中'],
            ['starred', '星标'],
            ['done', '已完成'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-lg px-2 py-0.5 text-[11px] font-medium transition ${
              filter === key
                ? 'bg-stone-200/90 text-stone-900 dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 hover:bg-stone-200/50 hover:text-stone-800 dark:text-zinc-400 dark:hover:bg-zinc-800/60'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 持久化会话列表 */}
      <div className="flex-1 overflow-y-auto px-2 py-1 space-y-1">
        {visibleThreads.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-stone-400 dark:text-zinc-500">
            {q ? `未找到包含「${q}」的会话` : '当前筛选下暂无会话'}
          </div>
        ) : (
          visibleThreads.map((thread) => {
            const meta = getAgentMeta(thread.agentId)
            const isSelected = !arenaMode && activeThreadId === thread.id
            const isRunning = runningThreadIds.has(thread.id)
            const folderShort =
              thread.workspace.split(/[\\/]/).filter(Boolean).pop() || '默认目录'

            return (
              <div
                key={thread.id}
                onClick={() => {
                  if (editingId !== thread.id) onSelectThread(thread.id)
                }}
                className={`group relative flex cursor-pointer flex-col gap-1 rounded-xl px-2.5 py-2 transition ${
                  isSelected
                    ? 'bg-white text-stone-900 shadow-xs ring-1 ring-stone-200/90 dark:bg-zinc-800/90 dark:text-zinc-100 dark:ring-zinc-700'
                    : 'text-stone-700 hover:bg-stone-200/55 dark:text-zinc-300 dark:hover:bg-zinc-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass} ${
                        isRunning ? 'animate-pulse ring-4 ring-stone-300/70 dark:ring-zinc-600/60' : ''
                      }`}
                    />
                    {editingId === thread.id ? (
                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          autoFocus
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename()
                            if (e.key === 'Escape') setEditingId(null)
                          }}
                          className="w-28 rounded border border-stone-300 bg-white px-1.5 py-0.5 text-xs text-stone-900 outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
                        />
                        <button
                          type="button"
                          onClick={commitRename}
                          className="text-emerald-600 hover:text-emerald-700"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="text-stone-400 hover:text-stone-600"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <span className="truncate text-[12.5px] font-medium">
                        {thread.title}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 text-[10px] text-stone-400 dark:text-zinc-500">
                    {formatRelativeTime(thread.updatedAt)}
                  </span>
                </div>

                <div className="flex items-center justify-between pl-3.5 text-[10.5px] text-stone-400 dark:text-zinc-500">
                  <span className="truncate">
                    {meta.shortLabel} · {folderShort}
                  </span>
                  <div className="flex items-center gap-0.5">
                    {thread.pinned && <Pin className="h-2.5 w-2.5 text-indigo-500" />}
                    {thread.starred && (
                      <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                    )}
                    {thread.status === 'done' && (
                      <CheckCircle2 className="h-2.5 w-2.5 text-emerald-500" />
                    )}
                  </div>
                </div>

                {editingId !== thread.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-1.5 bottom-1.5 hidden items-center gap-0.5 rounded-lg border border-stone-200/80 bg-white/95 px-1 py-0.5 shadow-xs group-hover:flex dark:border-zinc-700 dark:bg-zinc-900/95"
                  >
                    <button
                      type="button"
                      title={thread.pinned ? '取消置顶' : '置顶'}
                      onClick={() => onTogglePin(thread.id)}
                      className={`rounded p-0.5 hover:bg-stone-100 dark:hover:bg-zinc-800 ${
                        thread.pinned ? 'text-indigo-500' : 'text-stone-400'
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title={thread.starred ? '取消星标' : '星标'}
                      onClick={() => onToggleStar(thread.id)}
                      className={`rounded p-0.5 hover:bg-stone-100 dark:hover:bg-zinc-800 ${
                        thread.starred ? 'text-amber-500' : 'text-stone-400'
                      }`}
                    >
                      <Star className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title={thread.status === 'done' ? '标为进行中' : '标为已完成'}
                      onClick={() => onToggleDone(thread.id)}
                      className={`rounded p-0.5 hover:bg-stone-100 dark:hover:bg-zinc-800 ${
                        thread.status === 'done' ? 'text-emerald-500' : 'text-stone-400'
                      }`}
                    >
                      {thread.status === 'done' ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <CircleDot className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      title="重命名"
                      onClick={() => {
                        setEditingId(thread.id)
                        setEditDraft(thread.title)
                      }}
                      className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="导出 Markdown"
                      onClick={() => onExportThread(thread.id)}
                      className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
                    >
                      <Download className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="删除会话"
                      onClick={() => onDeleteThread(thread.id)}
                      className="rounded p-0.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* 底部快速指定 CLI 新建对话 */}
      <div className="border-t border-stone-200/80 p-2.5 dark:border-zinc-800">
        <div className="mb-1.5 px-1 text-[10.5px] font-medium text-stone-400 dark:text-zinc-500">
          指定本地 AI 新建对话
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {AGENTS.map((a) => {
            const h = agentsHealth[a.id]
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => onNewThread(a.id)}
                className="flex items-center gap-1.5 rounded-lg border border-stone-200/80 bg-white/80 px-2 py-1 text-[11.5px] font-medium text-stone-700 transition hover:bg-white hover:shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    !h?.available
                      ? 'bg-stone-300'
                      : h.rateLimited
                        ? 'bg-amber-500'
                        : a.dotClass
                  }`}
                />
                <span className="truncate">{a.shortLabel}</span>
              </button>
            )
          })}
        </div>
      </div>
    </aside>
  )
}
