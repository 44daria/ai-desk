import { useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import type { PromptTemplate } from '../types'

export interface PromptLibraryModalProps {
  open: boolean
  onClose: () => void
  prompts: PromptTemplate[]
  onSavePrompts: (next: PromptTemplate[]) => void
  onUsePrompt: (filledText: string) => void
}

interface ContentSegment {
  kind: 'text' | 'slot'
  raw: string
  slotName?: string
}

const SLOT_REGEX = /\{\{([^{}]+)\}\}/g

function extractSlots(content: string): string[] {
  const seen = new Set<string>()
  const slots: string[] = []
  let match: RegExpExecArray | null
  const regex = new RegExp(SLOT_REGEX.source, 'g')
  while ((match = regex.exec(content)) !== null) {
    const name = match[1].trim()
    if (name && !seen.has(name)) {
      seen.add(name)
      slots.push(name)
    }
  }
  return slots
}

function splitContentSegments(content: string): ContentSegment[] {
  const segments: ContentSegment[] = []
  const regex = new RegExp(SLOT_REGEX.source, 'g')
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        kind: 'text',
        raw: content.slice(lastIndex, match.index),
      })
    }
    segments.push({
      kind: 'slot',
      raw: match[0],
      slotName: match[1].trim(),
    })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < content.length) {
    segments.push({
      kind: 'text',
      raw: content.slice(lastIndex),
    })
  }
  return segments
}

function applySlotValues(
  content: string,
  values: Record<string, string>,
): string {
  return content.replace(SLOT_REGEX, (fullMatch, rawName: string) => {
    const key = rawName.trim()
    const val = values[key]
    return val && val.trim().length > 0 ? val : fullMatch
  })
}

function isMultilineSlot(slotName: string): boolean {
  return /报错|日志|现象|代码|粘贴|正文|内容|列表|需求/.test(slotName)
}

export function PromptLibraryModal({
  open,
  onClose,
  prompts,
  onSavePrompts,
  onUsePrompt,
}: PromptLibraryModalProps) {
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('全部')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [slotValues, setSlotValues] = useState<Record<string, string>>({})

  const [editingMode, setEditingMode] = useState<'none' | 'create' | 'edit'>('none')
  const [draftTitle, setDraftTitle] = useState('')
  const [draftCategory, setDraftCategory] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setEditingMode('none')
    setConfirmDeleteId(null)
    setSlotValues({})
  }, [open])

  useEffect(() => {
    if (!open) return
    setSelectedId((prev) =>
      prev && prompts.some((p) => p.id === prev) ? prev : (prompts[0]?.id ?? null),
    )
  }, [open, prompts])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (editingMode !== 'none') {
          setEditingMode('none')
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [editingMode, onClose, open])

  const categories = useMemo(() => {
    const seen = new Set<string>()
    for (const p of prompts) {
      const cat = p.category.trim()
      if (cat) seen.add(cat)
    }
    return ['全部', ...Array.from(seen)]
  }, [prompts])

  const filteredPrompts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return prompts.filter((p) => {
      if (activeCategory !== '全部' && p.category !== activeCategory) {
        return false
      }
      if (!q) return true
      return (
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.content.toLowerCase().includes(q)
      )
    })
  }, [activeCategory, prompts, search])

  const selectedPrompt = useMemo(
    () => prompts.find((p) => p.id === selectedId) || null,
    [prompts, selectedId],
  )

  const detectedSlots = useMemo(
    () => (selectedPrompt ? extractSlots(selectedPrompt.content) : []),
    [selectedPrompt],
  )

  const draftDetectedSlots = useMemo(
    () => extractSlots(draftContent),
    [draftContent],
  )

  const previewSegments = useMemo(
    () => (selectedPrompt ? splitContentSegments(selectedPrompt.content) : []),
    [selectedPrompt],
  )

  const hasAnyFilledSlot = detectedSlots.some(
    (s) => (slotValues[s] ?? '').trim().length > 0,
  )

  const handleSelectTemplate = (tpl: PromptTemplate) => {
    setSelectedId(tpl.id)
    setSlotValues({})
    setEditingMode('none')
    setConfirmDeleteId(null)
  }

  const handleStartCreate = () => {
    setEditingMode('create')
    setDraftTitle('')
    setDraftCategory(activeCategory !== '全部' ? activeCategory : '常用工作流')
    setDraftContent('')
    setConfirmDeleteId(null)
  }

  const handleStartEdit = (tpl: PromptTemplate) => {
    setEditingMode('edit')
    setDraftTitle(tpl.title)
    setDraftCategory(tpl.category)
    setDraftContent(tpl.content)
    setConfirmDeleteId(null)
  }

  const handleSaveTemplate = () => {
    const cleanTitle = draftTitle.trim()
    const cleanCategory = draftCategory.trim() || '未分类'
    const cleanContent = draftContent.trim()
    if (!cleanTitle || !cleanContent) return

    if (editingMode === 'create') {
      const created: PromptTemplate = {
        id: `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        category: cleanCategory,
        content: cleanContent,
      }
      onSavePrompts([created, ...prompts])
      setSelectedId(created.id)
      setSlotValues({})
      setEditingMode('none')
    } else if (editingMode === 'edit' && selectedPrompt) {
      const next = prompts.map((p) =>
        p.id === selectedPrompt.id
          ? {
              ...p,
              title: cleanTitle,
              category: cleanCategory,
              content: cleanContent,
            }
          : p,
      )
      onSavePrompts(next)
      setSlotValues({})
      setEditingMode('none')
    }
  }

  const handleDeleteTemplate = (tpl: PromptTemplate) => {
    const next = prompts.filter((p) => p.id !== tpl.id)
    onSavePrompts(next)
    setConfirmDeleteId(null)
    setEditingMode('none')
    if (selectedId === tpl.id) {
      setSelectedId(next[0]?.id ?? null)
      setSlotValues({})
    }
  }

  const handleUseCurrent = () => {
    if (!selectedPrompt) return
    const finalText = applySlotValues(selectedPrompt.content, slotValues)
    onUsePrompt(finalText)
    onClose()
  }

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/35 p-4 backdrop-blur-[3px] dark:bg-black/60"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="prompt-library-modal-title"
    >
      <div
        className="flex h-[84vh] max-h-[760px] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-2xl shadow-stone-900/15 dark:border-zinc-800 dark:bg-[#131316] dark:shadow-black/60"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-200/80 bg-stone-50/75 px-5 py-3.5 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200/90 bg-white text-indigo-600 shadow-2xs dark:border-zinc-700 dark:bg-zinc-800 dark:text-indigo-400">
              <BookOpen className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2
                  id="prompt-library-modal-title"
                  className="text-[15px] font-semibold tracking-tight text-stone-900 dark:text-zinc-100"
                >
                  个人 Prompt 模板库
                </h2>
                <span className="rounded-full border border-stone-200/90 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  {prompts.length} 个模板
                </span>
              </div>
              <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
                自动识别 <code className="font-mono text-[11px]">{'{{变量名}}'}</code> 占位槽位，填完即可一键送入输入框
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-200/70 hover:text-stone-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* 左右双栏主体 */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* 左栏：搜索、分类筛选、模板列表、新建按钮 */}
          <aside className="flex w-full shrink-0 flex-col border-b border-stone-200/80 bg-stone-50/45 md:w-80 md:border-b-0 md:border-r dark:border-zinc-800 dark:bg-zinc-900/35">
            <div className="space-y-2.5 p-3.5 pb-2.5">
              {/* 搜索框 */}
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-stone-400 dark:text-zinc-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索模板标题、分类或正文..."
                  className="w-full rounded-lg border border-stone-200/90 bg-white py-1.5 pl-8 pr-7 text-xs text-stone-800 outline-none transition placeholder:text-stone-400 focus:border-indigo-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:placeholder:text-zinc-500 dark:focus:border-indigo-500"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2 rounded p-0.5 text-stone-400 hover:text-stone-600 dark:text-zinc-500 dark:hover:text-zinc-300"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* 分类过滤胶囊 */}
              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => {
                  const active = activeCategory === cat
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setActiveCategory(cat)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? 'border-stone-900 bg-stone-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                          : 'border-stone-200/90 bg-white text-stone-600 hover:bg-stone-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {cat}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 模板列表 */}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 pb-3">
              {filteredPrompts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-200 px-4 py-8 text-center text-xs text-stone-400 dark:border-zinc-800 dark:text-zinc-500">
                  未找到匹配的 Prompt 模板
                </div>
              ) : (
                filteredPrompts.map((tpl) => {
                  const isSelected =
                    editingMode !== 'create' && tpl.id === selectedId
                  const slotCount = extractSlots(tpl.content).length
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSelectTemplate(tpl)}
                      className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${
                        isSelected
                          ? 'border-indigo-300 bg-white shadow-xs ring-1 ring-indigo-200/60 dark:border-indigo-500/50 dark:bg-zinc-900 dark:ring-indigo-500/20'
                          : 'border-transparent bg-transparent hover:border-stone-200/80 hover:bg-white/80 dark:hover:border-zinc-800 dark:hover:bg-zinc-900/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-1 text-[13px] font-medium text-stone-800 dark:text-zinc-100">
                          {tpl.title}
                        </span>
                        {slotCount > 0 && (
                          <span className="shrink-0 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                            {slotCount} 槽位
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5">
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-500 dark:bg-zinc-800 dark:text-zinc-400">
                          {tpl.category}
                        </span>
                        <span className="truncate text-[11px] text-stone-400 dark:text-zinc-500">
                          {tpl.content.replace(/\s+/g, ' ').slice(0, 42)}
                        </span>
                      </div>
                    </button>
                  )
                })
              )}
            </div>

            {/* 底部新建按钮 */}
            <div className="border-t border-stone-200/80 p-3 dark:border-zinc-800">
              <button
                type="button"
                onClick={handleStartCreate}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-200/90 bg-white px-3 py-2 text-xs font-medium text-stone-800 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建模板</span>
              </button>
            </div>
          </aside>

          {/* 右栏：模板详情 + 填槽 / 编辑 / 新建 */}
          <section className="flex min-h-0 flex-1 flex-col bg-white dark:bg-[#131316]">
            {editingMode !== 'none' ? (
              <div className="flex min-h-0 flex-1 flex-col p-5">
                <div className="flex items-center justify-between gap-2 pb-3">
                  <h3 className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
                    {editingMode === 'create' ? '新建 Prompt 模板' : '编辑 Prompt 模板'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingMode('none')}
                    className="rounded-lg px-2.5 py-1 text-xs text-stone-500 transition hover:bg-stone-100 hover:text-stone-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    取消
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-stone-600 dark:text-zinc-400">
                      模板标题
                    </label>
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      placeholder="例如：深度剖析项目架构"
                      className="w-full rounded-lg border border-stone-200/90 bg-stone-50/50 px-3 py-2 text-xs text-stone-900 outline-none transition focus:border-indigo-400 focus:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-stone-600 dark:text-zinc-400">
                      分类标签
                    </label>
                    <input
                      type="text"
                      value={draftCategory}
                      onChange={(e) => setDraftCategory(e.target.value)}
                      placeholder="例如：代码理解 / 调试排错"
                      className="w-full rounded-lg border border-stone-200/90 bg-stone-50/50 px-3 py-2 text-xs text-stone-900 outline-none transition focus:border-indigo-400 focus:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div className="mt-3 flex min-h-0 flex-1 flex-col">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="text-[11.5px] font-medium text-stone-600 dark:text-zinc-400">
                      模板正文
                    </label>
                    <span className="text-[11px] text-stone-400 dark:text-zinc-500">
                      输入 <code className="font-mono">{'{{变量名}}'}</code> 即可自动生成填槽框
                    </span>
                  </div>
                  <textarea
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    placeholder={'请帮我分析 {{目标模块}} 的潜在风险，并给出最小修复方案...'}
                    className="min-h-[180px] flex-1 resize-none rounded-xl border border-stone-200/90 bg-stone-50/50 p-3.5 text-[13px] leading-relaxed text-stone-800 outline-none transition focus:border-indigo-400 focus:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:focus:border-indigo-500"
                  />
                </div>

                {/* 实时检测到的变量提示 */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-stone-200/80 pt-3.5 dark:border-zinc-800">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 dark:text-zinc-400">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                    {draftDetectedSlots.length > 0 ? (
                      <>
                        <span>已识别变量：</span>
                        {draftDetectedSlots.map((slot) => (
                          <span
                            key={slot}
                            className="rounded-md border border-indigo-200/80 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10.5px] text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                          >
                            {`{{${slot}}}`}
                          </span>
                        ))}
                      </>
                    ) : (
                      <span>当前未包含动态槽位（将作为纯文本模板直接填入）</span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!draftTitle.trim() || !draftContent.trim()}
                    onClick={handleSaveTemplate}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-medium text-white shadow-2xs transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>保存模板</span>
                  </button>
                </div>
              </div>
            ) : selectedPrompt ? (
              <div className="flex min-h-0 flex-1 flex-col">
                {/* 详情头部 */}
                <div className="flex items-start justify-between gap-3 border-b border-stone-200/75 px-5 py-4 dark:border-zinc-800">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-stone-900 dark:text-zinc-100">
                        {selectedPrompt.title}
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded-full border border-stone-200/90 bg-stone-50 px-2 py-0.5 text-[11px] font-medium text-stone-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        <Tag className="h-3 w-3" />
                        {selectedPrompt.category}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleStartEdit(selectedPrompt)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200/90 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>编辑</span>
                    </button>

                    {confirmDeleteId === selectedPrompt.id ? (
                      <div className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 dark:border-rose-500/35 dark:bg-rose-500/15">
                        <button
                          type="button"
                          onClick={() => handleDeleteTemplate(selectedPrompt)}
                          className="text-xs font-medium text-rose-700 hover:underline dark:text-rose-300"
                        >
                          确认删除
                        </button>
                        <span className="text-rose-300 dark:text-rose-700">|</span>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-xs text-stone-500 hover:text-stone-800 dark:text-zinc-400"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedPrompt.id)}
                        title="删除此模板"
                        className="rounded-lg border border-stone-200/90 bg-white p-1.5 text-stone-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-rose-500/35 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 详情滚动体：动态槽位表单 + 实时预览 */}
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
                  {detectedSlots.length > 0 && (
                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-4 dark:border-indigo-500/25 dark:bg-indigo-500/[0.07]">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-800 dark:text-indigo-200">
                          <Wand2 className="h-3.5 w-3.5" />
                          <span>自动识别到 {detectedSlots.length} 个动态变量槽位</span>
                        </div>
                        {hasAnyFilledSlot && (
                          <button
                            type="button"
                            onClick={() => setSlotValues({})}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-300"
                          >
                            <RotateCcw className="h-3 w-3" />
                            清空重填
                          </button>
                        )}
                      </div>

                      <div className="space-y-3">
                        {detectedSlots.map((slot) => {
                          const val = slotValues[slot] ?? ''
                          const multiline = isMultilineSlot(slot)
                          return (
                            <div key={slot}>
                              <label className="mb-1 flex items-center justify-between text-xs font-medium text-stone-700 dark:text-zinc-300">
                                <span>{slot}</span>
                                <span className="font-mono text-[10.5px] text-stone-400 dark:text-zinc-500">
                                  {`{{${slot}}}`}
                                </span>
                              </label>
                              {multiline ? (
                                <textarea
                                  rows={3}
                                  value={val}
                                  onChange={(e) =>
                                    setSlotValues((prev) => ({
                                      ...prev,
                                      [slot]: e.target.value,
                                    }))
                                  }
                                  placeholder={`请输入「${slot}」（留空则保留原占位符）`}
                                  className="w-full resize-y rounded-lg border border-stone-200/90 bg-white px-3 py-2 text-xs leading-relaxed text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-indigo-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-500"
                                />
                              ) : (
                                <input
                                  type="text"
                                  value={val}
                                  onChange={(e) =>
                                    setSlotValues((prev) => ({
                                      ...prev,
                                      [slot]: e.target.value,
                                    }))
                                  }
                                  placeholder={`请输入「${slot}」（留空则保留原占位符）`}
                                  className="w-full rounded-lg border border-stone-200/90 bg-white px-3 py-2 text-xs text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-indigo-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-500"
                                />
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {/* 正文实时渲染预览 */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11.5px] font-medium text-stone-500 dark:text-zinc-400">
                      <span>{hasAnyFilledSlot ? '填槽后实时预览' : '模板正文预览'}</span>
                      <span className="text-[11px] font-normal text-stone-400 dark:text-zinc-500">
                        {selectedPrompt.content.length} 字符
                      </span>
                    </div>
                    <div className="whitespace-pre-wrap rounded-xl border border-stone-200/85 bg-stone-50/70 p-4 text-[13px] leading-relaxed text-stone-700 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200">
                      {previewSegments.map((seg, idx) => {
                        if (seg.kind === 'text') {
                          return <span key={idx}>{seg.raw}</span>
                        }
                        const slotKey = seg.slotName || ''
                        const filled = (slotValues[slotKey] ?? '').trim()
                        if (filled) {
                          return (
                            <span
                              key={idx}
                              className="rounded bg-emerald-100/90 px-1 py-0.5 font-medium text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                            >
                              {slotValues[slotKey]}
                            </span>
                          )
                        }
                        return (
                          <span
                            key={idx}
                            className="rounded border border-indigo-200/80 bg-indigo-50 px-1 py-0.5 font-mono text-[12px] text-indigo-700 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                          >
                            {seg.raw}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                </div>

                {/* 底部一键填入 CTA */}
                <div className="flex items-center justify-between gap-3 border-t border-stone-200/80 bg-stone-50/75 px-5 py-3.5 dark:border-zinc-800 dark:bg-zinc-900/70">
                  <span className="text-xs text-stone-500 dark:text-zinc-400">
                    {detectedSlots.length > 0
                      ? '未填写的变量会保留原占位符，可继续在输入框里补充'
                      : '将直接填入当前会话输入框，发送前仍可自由修改'}
                  </span>

                  <button
                    type="button"
                    onClick={handleUseCurrent}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-600 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-indigo-400 dark:hover:text-zinc-950"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>一键填入输入框</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-stone-200/90 bg-stone-50 text-stone-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                  <BookOpen className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-medium text-stone-800 dark:text-zinc-200">
                  还没有选中任何模板
                </p>
                <p className="mt-1 text-xs text-stone-500 dark:text-zinc-400">
                  从左侧挑选一个常用 Prompt，或点击下方创建你的专属模板
                </p>
                <button
                  type="button"
                  onClick={handleStartCreate}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-medium text-white transition hover:bg-stone-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建模板</span>
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
