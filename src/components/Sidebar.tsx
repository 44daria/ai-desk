import { useCallback, useEffect, useMemo, useState } from 'react'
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
  PanelLeftClose,
  ArrowLeft,
  ArrowRight,
  Puzzle,
  ChevronDown,
  ChevronRight,
  Gauge,
  Activity,
  FolderOpen,
  Folder,
  FolderPlus,
  Cloud,
  Archive,
  Tag,
  MoreHorizontal,
  Settings,
  Layers,
} from 'lucide-react'
import type { AgentId, ProjectFolder, Thread } from '../types'
import { getAgentMeta } from '../types'
import { InputDialogModal } from './InputDialogModal'

interface SidebarProps {
  threads: Thread[]
  projects: ProjectFolder[]
  defaultWorkspace: string
  activeThreadId: string | null
  activeView: 'chat' | 'arena'
  runningThreadIds: Set<string>
  canGoBack: boolean
  canGoForward: boolean
  onGoBack: () => void
  onGoForward: () => void
  onCollapseSidebar: () => void
  onSelectThread: (threadId: string) => void
  onNewThread: (agentId?: AgentId) => void
  onAddProject: () => void
  onNewThreadInProject: (projectPath: string) => void
  onTogglePinProject: (projectPath: string) => void
  onRenameProject: (projectPath: string, alias: string) => void
  onMoveProjectSection: (projectPath: string, section: string) => void
  onOpenProjectLocation: (projectPath: string) => void
  onOpenProjectSettings: (projectPath: string) => void
  onArchiveProjectThreads: (projectPath: string) => void
  onRemoveProject: (projectPath: string) => void
  onEnterArena: () => void
  onOpenPlugins: () => void
  onOpenQuota: () => void
  onOpenDoctor: () => void
  onOpenDraftsDir: () => void
  onOpenCommandPalette: () => void
  onTogglePin: (threadId: string) => void
  onToggleStar: (threadId: string) => void
  onToggleDone: (threadId: string) => void
  onToggleArchive?: (threadId: string) => void
  onUpdateTags?: (threadId: string, tags: string[]) => void
  onRenameThread: (threadId: string, nextTitle: string) => void
  onDeleteThread: (threadId: string) => void
  onExportThread: (threadId: string) => void
}

export function normalizeProjectKey(raw: string): string {
  const s = (raw || '').trim()
  if (!s) return 'gdrive://'
  if (/^gdrive:\/\//i.test(s)) {
    const rest = s.replace(/^gdrive:\/\//i, '').replace(/^\/+|\/+$/g, '')
    return rest ? `gdrive://${rest}` : 'gdrive://'
  }
  let cleaned = s.replace(/[\\/]+$/, '')
  if (/^[A-Za-z]:$/.test(cleaned)) cleaned += '\\'
  if (/^[A-Za-z]:/.test(cleaned)) {
    cleaned = cleaned[0].toUpperCase() + cleaned.slice(1)
  }
  return cleaned
}

export function getProjectDisplayName(projPath: string, alias?: string): string {
  if (alias && alias.trim()) return alias.trim()
  const key = normalizeProjectKey(projPath)
  if (key === 'gdrive://') return '我的云端硬盘'
  if (/^gdrive:\/\//i.test(key)) {
    const parts = key.replace(/^gdrive:\/\//i, '').split('/').filter(Boolean)
    return parts[parts.length - 1] || '我的云端硬盘'
  }
  const parts = key.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || key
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

interface DerivedProjectGroup {
  key: string
  path: string
  name: string
  isCloud: boolean
  pinned: boolean
  section: string
  threads: Thread[]
  latestUpdatedAt: number
  hasRunning: boolean
}

/**
 * 左侧导航与 Codex 风格「项目文件夹」侧边栏：
 * - 顶部控制条：品牌菜单 (✦ ⌄) + 收起侧栏 (◫) + 后退/前进 (← →) + 快速搜索 (🔍)
 * - 主导航区：新建对话 / 技能与插件 / 多 AI 竞技场
 * - 「项目 ⌄」分组视图（默认，可一键切「按时间」）：
 *   支持 ☁️ Google Drive 云端项目与 📁 本地项目混合分组折叠、悬停 + 直接在该项目建对话、
 *   右键 / ··· 弹出 Codex 同款菜单（置顶项目、重命名别名、本地/云端项目设置、移至分区、打开目录、归档项目聊天、移除项目）
 */
export function Sidebar({
  threads,
  projects,
  defaultWorkspace,
  activeThreadId,
  activeView,
  runningThreadIds,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onCollapseSidebar,
  onSelectThread,
  onNewThread,
  onAddProject,
  onNewThreadInProject,
  onTogglePinProject,
  onRenameProject,
  onMoveProjectSection,
  onOpenProjectLocation,
  onOpenProjectSettings,
  onArchiveProjectThreads,
  onRemoveProject,
  onEnterArena,
  onOpenPlugins,
  onOpenQuota,
  onOpenDoctor,
  onOpenDraftsDir,
  onOpenCommandPalette,
  onTogglePin,
  onToggleStar,
  onToggleDone,
  onToggleArchive,
  onUpdateTags,
  onRenameThread,
  onDeleteThread,
  onExportThread,
}: SidebarProps) {
  const [filter, setFilter] = useState<'all' | 'starred' | 'active' | 'done' | 'archived'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [groupMode, setGroupMode] = useState<'projects' | 'timeline'>(() =>
    localStorage.getItem('ai-desk-sidebar-group') === 'timeline' ? 'timeline' : 'projects',
  )
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('ai-desk-collapsed-projects')
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  })
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [brandMenuOpen, setBrandMenuOpen] = useState(false)
  const [projectMenu, setProjectMenu] = useState<{
    key: string
    x: number
    y: number
    showSectionPicker: boolean
  } | null>(null)
  const [inputDialog, setInputDialog] = useState<{
    title: string
    description?: string
    placeholder?: string
    initialValue: string
    confirmLabel: string
    allowEmpty: boolean
    onConfirm: (value: string) => void
  } | null>(null)

  const toggleGroupMode = () => {
    setGroupMode((prev) => {
      const next = prev === 'projects' ? 'timeline' : 'projects'
      localStorage.setItem('ai-desk-sidebar-group', next)
      return next
    })
  }

  const toggleCollapseProject = (key: string) => {
    setCollapsedMap((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      localStorage.setItem('ai-desk-collapsed-projects', JSON.stringify(next))
      return next
    })
  }

  const q = searchQuery.trim().toLowerCase()
  const visibleThreads = useMemo(
    () =>
      threads
        .filter((t) => {
          if (filter === 'archived') {
            if (!t.archived) return false
          } else {
            if (t.archived && !q) return false
            if (filter === 'starred' && !t.starred) return false
            if (filter === 'active' && t.status !== 'active') return false
            if (filter === 'done' && t.status !== 'done') return false
          }
          if (q) {
            const hitTitle = t.title.toLowerCase().includes(q)
            const hitWorkspace = t.workspace.toLowerCase().includes(q)
            const hitTags = (t.tags || []).some((tag) => tag.toLowerCase().includes(q))
            const hitMsg = t.messages.some((m) => m.content.toLowerCase().includes(q))
            return hitTitle || hitWorkspace || hitTags || hitMsg
          }
          return true
        })
        .sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
          return b.updatedAt - a.updatedAt
        }),
    [threads, filter, q],
  )

  // 合并用户显式收藏的 projects 与历史会话工作区，自动按「置顶 → 分区 → 最新活跃」排序
  const projectGroups = useMemo<DerivedProjectGroup[]>(() => {
    const metaByKey = new Map<string, ProjectFolder>()
    for (const p of projects) {
      if (!p?.path) continue
      const key = normalizeProjectKey(p.path)
      metaByKey.set(key, p)
    }

    const bucket = new Map<string, DerivedProjectGroup>()
    const ensureGroup = (rawPath: string) => {
      const key = normalizeProjectKey(rawPath)
      let g = bucket.get(key)
      if (!g) {
        const meta = metaByKey.get(key)
        g = {
          key,
          path: meta?.path || key,
          name: getProjectDisplayName(key, meta?.name),
          isCloud: /^gdrive:\/\//i.test(key),
          pinned: Boolean(meta?.pinned),
          section: (meta?.section || '').trim(),
          threads: [],
          latestUpdatedAt: meta?.addedAt || 0,
          hasRunning: false,
        }
        bucket.set(key, g)
      }
      return g
    }

    // 1. 先放所有未隐藏的收藏项目（即使 0 会话也保持在侧栏，与 Codex 截图一致）
    for (const p of projects) {
      if (!p?.path || p.hidden) continue
      ensureGroup(p.path)
    }

    // 2. 保证默认工作区可见（除非被用户显式移除且无活跃会话）
    if (defaultWorkspace) {
      const defKey = normalizeProjectKey(defaultWorkspace)
      if (!metaByKey.get(defKey)?.hidden) {
        ensureGroup(defaultWorkspace)
      }
    }

    // 3. 把当前筛选命中的会话归入对应项目文件夹
    for (const th of visibleThreads) {
      const g = ensureGroup(th.workspace || defaultWorkspace || 'gdrive://')
      g.threads.push(th)
      if (th.updatedAt > g.latestUpdatedAt) g.latestUpdatedAt = th.updatedAt
      if (runningThreadIds.has(th.id)) g.hasRunning = true
    }

    let list = Array.from(bucket.values())
    // 搜索或切换特定筛选（如归档/星标）时，只显示命中项目名或包含匹配会话的文件夹
    if (q) {
      list = list.filter(
        (g) =>
          g.threads.length > 0 ||
          g.name.toLowerCase().includes(q) ||
          g.path.toLowerCase().includes(q),
      )
    } else if (filter === 'archived' || filter === 'starred') {
      list = list.filter((g) => g.threads.length > 0)
    }

    return list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      if (Boolean(a.threads.length) !== Boolean(b.threads.length)) {
        return a.threads.length > 0 ? -1 : 1
      }
      return b.latestUpdatedAt - a.latestUpdatedAt
    })
  }, [projects, defaultWorkspace, visibleThreads, runningThreadIds, q, filter])

  const existingSections = useMemo(() => {
    const set = new Set<string>(['科研项目', '日常学习', '工程开发'])
    for (const p of projects) {
      if (p.section && p.section.trim()) set.add(p.section.trim())
    }
    return Array.from(set)
  }, [projects])

  // 按分区分组渲染（置顶 & 未分区在最上，其次各自定义分区）
  const sectionedGroups = useMemo(() => {
    const primary: DerivedProjectGroup[] = []
    const bySection = new Map<string, DerivedProjectGroup[]>()
    for (const g of projectGroups) {
      if (g.pinned || !g.section) {
        primary.push(g)
      } else {
        const arr = bySection.get(g.section) || []
        arr.push(g)
        bySection.set(g.section, arr)
      }
    }
    return {
      primary,
      sections: Array.from(bySection.entries()),
    }
  }, [projectGroups])

  const activeProjectKey = useMemo(() => {
    const active = threads.find((t) => t.id === activeThreadId)
    return active ? normalizeProjectKey(active.workspace || defaultWorkspace) : null
  }, [threads, activeThreadId, defaultWorkspace])

  const commitRename = () => {
    if (editingId && editDraft.trim()) {
      onRenameThread(editingId, editDraft.trim())
    }
    setEditingId(null)
  }

  const openProjectContextMenu = (
    e: React.MouseEvent,
    key: string,
  ) => {
    e.preventDefault()
    e.stopPropagation()
    const activeEl = document.activeElement as HTMLElement | null
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
    ) {
      activeEl.blur()
    }
    const menuW = 216
    const menuH = 290
    const x = Math.min(window.innerWidth - menuW - 12, Math.max(12, e.clientX))
    const y = Math.min(window.innerHeight - menuH - 12, Math.max(12, e.clientY))
    setProjectMenu({ key, x, y, showSectionPicker: false })
  }

  const activeMenuGroup = projectMenu
    ? projectGroups.find((g) => g.key === projectMenu.key) || null
    : null

  const openRenameProjectDialog = useCallback(
    (group: DerivedProjectGroup) => {
      setInputDialog({
        title: '重命名项目显示名',
        description:
          '仅修改侧栏显示别名，不影响真实目录或云端路径名；留空确认可恢复原名。',
        placeholder: getProjectDisplayName(group.path),
        initialValue: group.name,
        confirmLabel: '保存名称',
        allowEmpty: true,
        onConfirm: (next) => {
          onRenameProject(group.path, next.trim())
        },
      })
    },
    [onRenameProject],
  )

  const openNewSectionDialog = useCallback(
    (group: DerivedProjectGroup) => {
      setInputDialog({
        title: '新建项目分区',
        description: `输入新的分区名称，系统会自动将「${group.name}」移入该分区。`,
        placeholder: '例如：论文写作、仿真实验',
        initialValue: '',
        confirmLabel: '创建并移入',
        allowEmpty: false,
        onConfirm: (custom) => {
          const trimmed = custom.trim()
          if (trimmed) {
            onMoveProjectSection(group.path, trimmed)
          }
        },
      })
    },
    [onMoveProjectSection],
  )

  useEffect(() => {
    if (!projectMenu || !activeMenuGroup || inputDialog) return
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Escape') {
        e.preventDefault()
        setProjectMenu(null)
        return
      }
      const activeEl = document.activeElement as HTMLElement | null
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable)
      ) {
        return
      }
      const key = e.key.toLowerCase()
      if (key === 'p') {
        e.preventDefault()
        onTogglePinProject(activeMenuGroup.path)
        setProjectMenu(null)
      } else if (key === 'r') {
        e.preventDefault()
        setProjectMenu(null)
        openRenameProjectDialog(activeMenuGroup)
      } else if (key === 'e') {
        e.preventDefault()
        onOpenProjectSettings(activeMenuGroup.path)
        setProjectMenu(null)
      } else if (key === 'o') {
        e.preventDefault()
        onOpenProjectLocation(activeMenuGroup.path)
        setProjectMenu(null)
      } else if (key === 'a') {
        e.preventDefault()
        onArchiveProjectThreads(activeMenuGroup.path)
        setProjectMenu(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    projectMenu,
    activeMenuGroup,
    inputDialog,
    onTogglePinProject,
    openRenameProjectDialog,
    onOpenProjectSettings,
    onOpenProjectLocation,
    onArchiveProjectThreads,
  ])

  const renderThreadCard = (thread: Thread, compactInProject: boolean) => {
    const meta = getAgentMeta(thread.agentId)
    const isSelected = activeView === 'chat' && activeThreadId === thread.id
    const isRunning = runningThreadIds.has(thread.id)
    const folderShort = getProjectDisplayName(thread.workspace || defaultWorkspace)

    return (
      <div
        key={thread.id}
        onClick={() => {
          if (editingId !== thread.id) onSelectThread(thread.id)
        }}
        className={`group relative flex cursor-pointer flex-col gap-0.5 rounded-xl px-2.5 transition ${
          compactInProject ? 'py-1.5' : 'py-2'
        } ${
          isSelected
            ? 'bg-white text-stone-900 shadow-xs ring-1 ring-stone-200/90 dark:bg-zinc-800/90 dark:text-zinc-100 dark:ring-zinc-700'
            : 'text-stone-700 hover:bg-stone-200/55 dark:text-zinc-300 dark:hover:bg-zinc-800/50'
        }`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass} ${
                isRunning
                  ? 'animate-pulse ring-4 ring-stone-300/70 dark:ring-zinc-600/60'
                  : ''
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

        <div className="flex items-center justify-between pl-3 text-[10px] text-stone-400 dark:text-zinc-500">
          <span className="truncate">
            {compactInProject ? meta.shortLabel : `${meta.shortLabel} · ${folderShort}`}
          </span>
          <div className="flex items-center gap-0.5">
            {thread.pinned && <Pin className="h-2.5 w-2.5 text-indigo-500" />}
            {thread.starred && (
              <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
            )}
            {thread.archived && <Archive className="h-2.5 w-2.5 text-stone-400" />}
            {thread.status === 'done' && (
              <CheckCircle2 className="h-2.5 w-2.5 text-emerald-500" />
            )}
          </div>
        </div>

        {thread.tags && thread.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 pl-3">
            {thread.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="rounded bg-stone-200/75 px-1.5 py-0.2 text-[9.5px] font-medium text-stone-600 dark:bg-zinc-800 dark:text-zinc-300"
              >
                #{tag}
              </span>
            ))}
          </div>
        )}

        {editingId !== thread.id && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute right-1.5 bottom-1 hidden items-center gap-0.5 rounded-lg border border-stone-200/80 bg-white/95 px-1 py-0.5 shadow-xs group-hover:flex dark:border-zinc-700 dark:bg-zinc-900/95"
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
            {onUpdateTags && (
              <button
                type="button"
                title="编辑标签（逗号分隔）"
                onClick={() => {
                  setInputDialog({
                    title: '编辑会话标签',
                    description:
                      '设置会话标签（用逗号或空格分隔，最多 5 个），留空确认可清空全部标签。',
                    placeholder: '例如：仿真, 论文, 待复核',
                    initialValue: (thread.tags || []).join(', '),
                    confirmLabel: '保存标签',
                    allowEmpty: true,
                    onConfirm: (raw) => {
                      const tags = raw
                        .split(/[,，\s]+/)
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .slice(0, 5)
                      onUpdateTags(thread.id, tags)
                    },
                  })
                }}
                className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
              >
                <Tag className="h-3 w-3" />
              </button>
            )}
            {onToggleArchive && (
              <button
                type="button"
                title={thread.archived ? '取消归档' : '归档会话'}
                onClick={() => onToggleArchive(thread.id)}
                className={`rounded p-0.5 hover:bg-stone-100 dark:hover:bg-zinc-800 ${
                  thread.archived ? 'text-sky-500' : 'text-stone-400'
                }`}
              >
                <Archive className="h-3 w-3" />
              </button>
            )}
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
  }

  const renderProjectFolder = (group: DerivedProjectGroup) => {
    const isCollapsed = !q && Boolean(collapsedMap[group.key])
    const isMenuTarget = projectMenu?.key === group.key
    const isActiveProject = activeView === 'chat' && activeProjectKey === group.key
    const isEmpty = group.threads.length === 0

    return (
      <div key={group.key} className="space-y-0.5">
        {/* Codex 风格项目文件夹行 */}
        <div
          onClick={() => toggleCollapseProject(group.key)}
          onContextMenu={(e) => openProjectContextMenu(e, group.key)}
          title={`${group.path}\n单击折叠/展开，右键或点击「···」打开项目操作菜单`}
          className={`group/proj flex cursor-pointer items-center justify-between gap-1 rounded-xl px-2 py-1.5 transition ${
            isMenuTarget
              ? 'bg-sky-50/90 text-sky-900 ring-1.5 ring-sky-500/80 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/70'
              : isActiveProject
                ? 'bg-stone-200/70 text-stone-900 dark:bg-zinc-800/80 dark:text-zinc-100'
                : isEmpty
                  ? 'text-stone-400 hover:bg-stone-200/50 hover:text-stone-700 dark:text-zinc-500 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-300'
                  : 'text-stone-700 hover:bg-stone-200/60 dark:text-zinc-200 dark:hover:bg-zinc-800/60'
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {isCollapsed ? (
              <ChevronRight className="h-3 w-3 shrink-0 opacity-60" />
            ) : (
              <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
            )}
            {group.isCloud ? (
              <Cloud
                className={`h-3.5 w-3.5 shrink-0 ${
                  isEmpty ? 'text-sky-400/70' : 'text-sky-500'
                }`}
              />
            ) : isCollapsed ? (
              <Folder className="h-3.5 w-3.5 shrink-0 opacity-75" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-85" />
            )}
            <span className="truncate text-[12.5px] font-medium">
              {group.name}
            </span>
            {group.pinned && (
              <Pin className="h-2.5 w-2.5 shrink-0 text-indigo-500" />
            )}
            {group.hasRunning && (
              <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-indigo-500" />
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {group.threads.length > 0 && (
              <span className="px-1 font-mono text-[10px] text-stone-400 group-hover/proj:hidden dark:text-zinc-500">
                {group.threads.length}
              </span>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                if (collapsedMap[group.key]) {
                  toggleCollapseProject(group.key)
                }
                onNewThreadInProject(group.path)
              }}
              title={`在「${group.name}」中新建对话`}
              className="hidden rounded-md p-0.5 text-stone-500 hover:bg-white hover:text-stone-900 group-hover/proj:inline-flex dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => openProjectContextMenu(e, group.key)}
              title="项目操作（置顶 / 分区 / 打开目录 / 归档 / 移除）"
              className={`rounded-md p-0.5 text-stone-500 hover:bg-white hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100 ${
                isMenuTarget ? 'inline-flex' : 'hidden group-hover/proj:inline-flex'
              }`}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* 展开后的项目会话树 */}
        {!isCollapsed && (
          <div className="ml-3 space-y-0.5 border-l border-stone-200/80 pl-1.5 dark:border-zinc-800/90">
            {group.threads.length === 0 ? (
              <button
                type="button"
                onClick={() => onNewThreadInProject(group.path)}
                className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-stone-400 transition hover:bg-stone-200/50 hover:text-stone-700 dark:text-zinc-500 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-300"
              >
                <Plus className="h-3 w-3" />
                <span>在此项目开始新对话</span>
              </button>
            ) : (
              group.threads.map((th) => renderThreadCard(th, true))
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <aside className="flex h-full min-h-0 w-64 shrink-0 flex-col overflow-hidden border-r border-stone-200/90 bg-[#F7F7F5] select-none dark:border-zinc-800 dark:bg-[#141417]">
      {/* 顶部控制条（✦ ⌄  ◫  ←  →  🔍） */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-1 border-b border-stone-200/60 px-2.5 dark:border-zinc-800/80">
        <div className="relative">
          <button
            type="button"
            onClick={() => setBrandMenuOpen((v) => !v)}
            title="AI Desk 快捷菜单"
            className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-stone-800 transition hover:bg-stone-200/70 dark:text-zinc-100 dark:hover:bg-zinc-800"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-stone-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-900">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <ChevronDown className="h-3 w-3 text-stone-400" />
          </button>

          {brandMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setBrandMenuOpen(false)}
              />
              <div className="absolute left-0 top-9 z-40 w-48 rounded-xl border border-stone-200 bg-white p-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
                <div className="px-2.5 py-1 text-[10.5px] font-semibold text-stone-400">
                  AI Desk 多模态指挥台
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBrandMenuOpen(false)
                    onOpenQuota()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <Gauge className="h-3.5 w-3.5 text-indigo-500" />
                  订阅额度全景
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBrandMenuOpen(false)
                    onOpenDoctor()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <Activity className="h-3.5 w-3.5 text-emerald-500" />
                  本机 CLI 体检医生
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBrandMenuOpen(false)
                    onOpenDraftsDir()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-amber-500" />
                  打开本地草稿目录
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onCollapseSidebar}
            title="收起左侧栏 (Ctrl+\)"
            className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!canGoBack}
            onClick={onGoBack}
            title="后退到上一个会话/视图 (Alt+←)"
            className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={onGoForward}
            title="前进到下一个会话/视图 (Alt+→)"
            className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="全局快速搜索与命令面板 (Ctrl+K)"
            className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <Search className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 极简主操作区：+ 新建对话 / 技能与插件 / 多 AI 竞技场 */}
      <div className="shrink-0 space-y-1 px-2.5 pt-2.5 pb-2">
        <button
          type="button"
          onClick={() => onNewThread()}
          title="新建对话 (Ctrl+N)"
          className="flex w-full items-center gap-2 rounded-xl border border-stone-200/90 bg-white px-3 py-2 text-[13px] font-medium text-stone-800 shadow-2xs transition hover:border-stone-300 hover:bg-stone-50 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
        >
          <Plus className="h-4 w-4 text-stone-600 dark:text-zinc-300" />
          <span>新建对话</span>
          <span className="ml-auto font-mono text-[10px] text-stone-400">Ctrl+N</span>
        </button>

        <button
          type="button"
          onClick={onOpenPlugins}
          className="flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-[13px] font-medium text-stone-700 transition hover:bg-stone-200/65 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
        >
          <span className="inline-flex items-center gap-2.5">
            <Puzzle className="h-4 w-4 opacity-80" />
            技能 / 插件
          </span>
          <span className="text-[10px] text-stone-400">Skills · MCP</span>
        </button>

        <button
          type="button"
          onClick={onEnterArena}
          className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-[13px] font-medium transition ${
            activeView === 'arena'
              ? 'bg-stone-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900'
              : 'text-stone-700 hover:bg-stone-200/65 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
          }`}
        >
          <span className="inline-flex items-center gap-2.5">
            <Columns2 className="h-4 w-4 opacity-80" />
            多 AI 竞技场
          </span>
          <span
            className={`rounded-md px-1.5 py-0.5 text-[10px] ${
              activeView === 'arena'
                ? 'bg-white/20 text-white dark:bg-zinc-900/15 dark:text-zinc-900'
                : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300'
            }`}
          >
            Arena
          </span>
        </button>
      </div>

      {/* 项目标题栏 + 搜索与状态筛选 */}
      <div className="shrink-0 space-y-1.5 border-t border-stone-200/70 px-2.5 pt-2 pb-1 dark:border-zinc-800/80">
        <div className="flex items-center justify-between px-0.5">
          <button
            type="button"
            onClick={toggleGroupMode}
            title="点击切换「按项目文件夹分组」或「按时间平铺」"
            className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[11.5px] font-semibold text-stone-500 transition hover:bg-stone-200/60 hover:text-stone-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <span>{groupMode === 'projects' ? '项目' : '时间线'}</span>
            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>

          <button
            type="button"
            onClick={onAddProject}
            title="添加项目文件夹（支持 Google Drive 云端或本地目录）"
            className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-medium text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>添加项目</span>
          </button>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-stone-200/80 bg-white/90 px-2.5 py-1 text-xs focus-within:border-stone-400 dark:border-zinc-800 dark:bg-zinc-900/90 dark:focus-within:border-zinc-600">
          <Search className="h-3 w-3 shrink-0 text-stone-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="过滤项目与历史会话…"
            className="w-full min-w-0 bg-transparent text-[11.5px] text-stone-800 placeholder:text-stone-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-stone-400 hover:text-stone-700"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-0.5">
          {(
            [
              ['all', '全部'],
              ['active', '进行中'],
              ['starred', '星标'],
              ['done', '完成'],
              ['archived', '归档'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-lg px-1.5 py-0.5 text-[11px] font-medium transition ${
                filter === key
                  ? 'bg-stone-200/90 text-stone-900 dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-stone-500 hover:bg-stone-200/50 hover:text-stone-800 dark:text-zinc-400 dark:hover:bg-zinc-800/60'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 独立内滚动项目文件夹 / 会话列表 */}
      <div className="scroll-smooth-pane min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain px-2 py-1.5">
        {groupMode === 'timeline' ? (
          visibleThreads.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-stone-400 dark:text-zinc-500">
              {q ? `未找到包含「${q}」的会话` : '当前筛选下暂无会话'}
            </div>
          ) : (
            <div className="space-y-1">
              {visibleThreads.map((th) => renderThreadCard(th, false))}
            </div>
          )
        ) : projectGroups.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-stone-400 dark:text-zinc-500">
            {q ? `未找到包含「${q}」的项目或会话` : '点击上方「添加项目」即可收藏云端或本地项目文件夹'}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="space-y-1">
              {sectionedGroups.primary.map((group) => renderProjectFolder(group))}
            </div>

            {sectionedGroups.sections.map(([sectionName, groups]) => (
              <div key={sectionName} className="space-y-1 pt-1">
                <div className="flex items-center gap-1.5 px-2 text-[10.5px] font-semibold tracking-wide text-stone-400 dark:text-zinc-500">
                  <Layers className="h-3 w-3 opacity-70" />
                  <span className="truncate">{sectionName}</span>
                </div>
                {groups.map((group) => renderProjectFolder(group))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Codex 风格项目右键 / ··· 悬浮操作菜单 */}
      {projectMenu && activeMenuGroup && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setProjectMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              setProjectMenu(null)
            }}
          />
          <div
            style={{ left: projectMenu.x, top: projectMenu.y }}
            className="fixed z-50 w-52 rounded-2xl border border-stone-200/90 bg-white/98 p-1.5 text-xs shadow-2xl backdrop-blur-md dark:border-zinc-700/90 dark:bg-zinc-900/98"
          >
            <div className="mb-1 truncate border-b border-stone-100 px-2.5 py-1 text-[10.5px] font-medium text-stone-400 dark:border-zinc-800 dark:text-zinc-500">
              {activeMenuGroup.isCloud ? '☁️ ' : '📁 '}
              {activeMenuGroup.name}
            </div>

            <button
              type="button"
              onClick={() => {
                onTogglePinProject(activeMenuGroup.path)
                setProjectMenu(null)
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <span className="inline-flex items-center gap-2">
                <Pin className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                {activeMenuGroup.pinned ? '取消置顶项目' : '置顶项目'}
              </span>
              <span className="font-mono text-[10.5px] text-stone-400">P</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const target = activeMenuGroup
                setProjectMenu(null)
                openRenameProjectDialog(target)
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <span className="inline-flex items-center gap-2">
                <Pencil className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                重命名显示名
              </span>
              <span className="font-mono text-[10.5px] text-stone-400">R</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenProjectSettings(activeMenuGroup.path)
                setProjectMenu(null)
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <span className="inline-flex items-center gap-2">
                <Settings className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                {activeMenuGroup.isCloud ? '云端项目与规则' : '本地项目设置'}
              </span>
              <span className="font-mono text-[10.5px] text-stone-400">E</span>
            </button>

            {/* 移至分区子菜单 */}
            <button
              type="button"
              onClick={() =>
                setProjectMenu((prev) =>
                  prev ? { ...prev, showSectionPicker: !prev.showSectionPicker } : null,
                )
              }
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <span className="inline-flex items-center gap-2">
                <Layers className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                移至分区
              </span>
              <ChevronRight
                className={`h-3.5 w-3.5 text-stone-400 transition ${
                  projectMenu.showSectionPicker ? 'rotate-90' : ''
                }`}
              />
            </button>

            {projectMenu.showSectionPicker && (
              <div className="my-1 ml-3 space-y-0.5 rounded-xl border border-stone-200/80 bg-stone-50/90 p-1 dark:border-zinc-700/80 dark:bg-zinc-950/70">
                <button
                  type="button"
                  onClick={() => {
                    onMoveProjectSection(activeMenuGroup.path, '')
                    setProjectMenu(null)
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[11px] hover:bg-stone-200/70 dark:hover:bg-zinc-800 ${
                    !activeMenuGroup.section ? 'font-semibold text-sky-600 dark:text-sky-400' : 'text-stone-600 dark:text-zinc-300'
                  }`}
                >
                  <span>默认主列表（未分区）</span>
                  {!activeMenuGroup.section && <Check className="h-3 w-3" />}
                </button>
                {existingSections.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => {
                      onMoveProjectSection(activeMenuGroup.path, sec)
                      setProjectMenu(null)
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[11px] hover:bg-stone-200/70 dark:hover:bg-zinc-800 ${
                      activeMenuGroup.section === sec
                        ? 'font-semibold text-sky-600 dark:text-sky-400'
                        : 'text-stone-600 dark:text-zinc-300'
                    }`}
                  >
                    <span className="truncate">{sec}</span>
                    {activeMenuGroup.section === sec && <Check className="h-3 w-3" />}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const target = activeMenuGroup
                    setProjectMenu(null)
                    openNewSectionDialog(target)
                  }}
                  className="flex w-full items-center gap-1 rounded-lg px-2 py-1 text-left text-[11px] font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/15"
                >
                  <Plus className="h-3 w-3" />
                  新建分区…
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                onOpenProjectLocation(activeMenuGroup.path)
                setProjectMenu(null)
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <span className="inline-flex items-center gap-2">
                {activeMenuGroup.isCloud ? (
                  <Cloud className="h-3.5 w-3.5 text-sky-500" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                )}
                {activeMenuGroup.isCloud ? '在右侧文件栏打开' : '在资源管理器中打开'}
              </span>
              <span className="font-mono text-[10.5px] text-stone-400">O</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onArchiveProjectThreads(activeMenuGroup.path)
                setProjectMenu(null)
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <span className="inline-flex items-center gap-2">
                <Archive className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                归档该项目聊天
              </span>
              <span className="font-mono text-[10.5px] text-stone-400">A</span>
            </button>

            <div className="my-1 border-t border-stone-100 dark:border-zinc-800" />

            <button
              type="button"
              onClick={() => {
                onRemoveProject(activeMenuGroup.path)
                setProjectMenu(null)
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/15"
            >
              <X className="h-3.5 w-3.5" />
              移除项目
            </button>
          </div>
        </>
      )}

      <InputDialogModal
        open={Boolean(inputDialog)}
        title={inputDialog?.title || ''}
        description={inputDialog?.description}
        placeholder={inputDialog?.placeholder}
        initialValue={inputDialog?.initialValue || ''}
        confirmLabel={inputDialog?.confirmLabel || '确定'}
        allowEmpty={inputDialog?.allowEmpty ?? false}
        onConfirm={(val) => {
          const handler = inputDialog?.onConfirm
          setInputDialog(null)
          handler?.(val)
        }}
        onCancel={() => setInputDialog(null)}
      />
    </aside>
  )
}
