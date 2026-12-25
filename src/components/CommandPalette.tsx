import { useEffect, useMemo, useRef, useState } from 'react'
import { Command, CornerDownLeft, Search, X } from 'lucide-react'

export interface CommandAction {
  id: string
  group: string
  title: string
  subtitle?: string
  shortcut?: string
  onSelect: () => void
}

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  actions: CommandAction[]
}

interface GroupedActions {
  group: string
  items: Array<{ action: CommandAction; flatIndex: number }>
}

export function CommandPalette({
  open,
  onClose,
  actions,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const inputRef = useRef<HTMLInputElement | null>(null)
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  const filteredActions = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    if (!trimmed) return actions
    const tokens = trimmed.split(/\s+/).filter(Boolean)
    return actions.filter((action) => {
      const haystack = `${action.title} ${action.subtitle || ''} ${action.group}`.toLowerCase()
      return tokens.every((token) => haystack.includes(token))
    })
  }, [actions, query])

  const grouped = useMemo<GroupedActions[]>(() => {
    const map = new Map<string, CommandAction[]>()
    for (const action of filteredActions) {
      let bucket = map.get(action.group)
      if (!bucket) {
        bucket = []
        map.set(action.group, bucket)
      }
      bucket.push(action)
    }
    let flatIndex = 0
    return Array.from(map.entries()).map(([group, list]) => ({
      group,
      items: list.map((action) => ({ action, flatIndex: flatIndex++ })),
    }))
  }, [filteredActions])

  const flatOrderedActions = useMemo(
    () => grouped.flatMap((g) => g.items.map((item) => item.action)),
    [grouped],
  )

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (flatOrderedActions.length === 0) {
      setActiveIndex(0)
      return
    }
    if (activeIndex >= flatOrderedActions.length) {
      setActiveIndex(flatOrderedActions.length - 1)
    }
  }, [activeIndex, flatOrderedActions.length])

  useEffect(() => {
    if (!open) return
    const activeAction = flatOrderedActions[activeIndex]
    if (!activeAction) return
    const el = itemRefs.current[activeAction.id]
    el?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, flatOrderedActions, open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (flatOrderedActions.length === 0) return
        setActiveIndex((prev) => (prev + 1) % flatOrderedActions.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (flatOrderedActions.length === 0) return
        setActiveIndex(
          (prev) =>
            (prev - 1 + flatOrderedActions.length) % flatOrderedActions.length,
        )
        return
      }
      if (e.key === 'Enter') {
        const target = flatOrderedActions[activeIndex]
        if (!target) return
        e.preventDefault()
        onClose()
        target.onSelect()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [activeIndex, flatOrderedActions, onClose, open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-stone-950/30 px-4 pt-[13vh] backdrop-blur-[3px] dark:bg-black/55"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
    >
      <div
        className="flex w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-stone-200/90 bg-white/95 shadow-2xl shadow-stone-900/20 backdrop-blur-xl dark:border-zinc-800 dark:bg-[#141418]/95 dark:shadow-black/70"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部搜索输入 */}
        <div className="flex items-center gap-2.5 border-b border-stone-200/85 px-4 py-3 dark:border-zinc-800">
          <Search className="h-4.5 w-4.5 shrink-0 text-stone-400 dark:text-zinc-500" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入命令、切换本地 AI、打开工具或工作台..."
            className="w-full bg-transparent text-sm text-stone-900 outline-none placeholder:text-stone-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                inputRef.current?.focus()
              }}
              aria-label="清空搜索"
              className="rounded-md p-1 text-stone-400 transition hover:bg-stone-100 hover:text-stone-600 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-flex shrink-0 items-center rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-stone-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-500">
            ESC
          </kbd>
        </div>

        {/* 分组动作列表 */}
        <div className="max-h-[54vh] overflow-y-auto p-2">
          {grouped.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Command className="h-5 w-5 text-stone-300 dark:text-zinc-600" />
              <p className="mt-2 text-xs font-medium text-stone-600 dark:text-zinc-300">
                未找到匹配的命令
              </p>
              <p className="mt-0.5 text-[11px] text-stone-400 dark:text-zinc-500">
                试试搜索模型名、模板库、体检、规则或深色模式
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {grouped.map((section) => (
                <div key={section.group}>
                  <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium tracking-wide text-stone-400 dark:text-zinc-500">
                    {section.group}
                  </div>
                  <div className="space-y-0.5">
                    {section.items.map(({ action, flatIndex }) => {
                      const isActive = flatIndex === activeIndex
                      return (
                        <button
                          key={action.id}
                          ref={(node) => {
                            itemRefs.current[action.id] = node
                          }}
                          type="button"
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={() => {
                            onClose()
                            action.onSelect()
                          }}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition ${
                            isActive
                              ? 'bg-indigo-50/90 text-stone-900 dark:bg-indigo-500/18 dark:text-zinc-50'
                              : 'text-stone-700 hover:bg-stone-100/70 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-medium">
                              {action.title}
                            </div>
                            {action.subtitle && (
                              <div
                                className={`truncate text-[11.5px] ${
                                  isActive
                                    ? 'text-indigo-700/80 dark:text-indigo-200/80'
                                    : 'text-stone-400 dark:text-zinc-500'
                                }`}
                              >
                                {action.subtitle}
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {action.shortcut && (
                              <kbd
                                className={`rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${
                                  isActive
                                    ? 'border-indigo-200 bg-white/90 text-indigo-700 dark:border-indigo-400/35 dark:bg-zinc-900/80 dark:text-indigo-200'
                                    : 'border-stone-200/90 bg-stone-50 text-stone-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400'
                                }`}
                              >
                                {action.shortcut}
                              </kbd>
                            )}
                            {isActive && (
                              <CornerDownLeft className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-300" />
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 底部快捷键提示栏 */}
        <div className="flex items-center justify-between border-t border-stone-200/80 bg-stone-50/80 px-4 py-2 text-[11px] text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-500">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-stone-200 bg-white px-1 font-mono text-[10px] text-stone-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                ↑↓
              </kbd>
              移动
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-stone-200 bg-white px-1 font-mono text-[10px] text-stone-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                Enter
              </kbd>
              执行
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-stone-200 bg-white px-1 font-mono text-[10px] text-stone-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                Esc
              </kbd>
              关闭
            </span>
          </div>
          <span className="font-mono">{flatOrderedActions.length} 项</span>
        </div>
      </div>
    </div>
  )
}
