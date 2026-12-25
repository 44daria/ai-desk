import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  Square,
  Camera,
  X,
  FileText,
  FileAudio,
  FileVideo,
  AtSign,
  Mic,
  MicOff,
  ShieldAlert,
  ShieldCheck,
  Zap,
  Slash,
  Plus,
  Sparkles,
  Paperclip,
  Target,
  Lightbulb,
  PenTool,
  Check,
  ChevronRight,
  SlidersHorizontal,
} from 'lucide-react'
import type {
  AgentId,
  AgentModelsCatalog,
  AgentQuotaInfo,
  AgySlashCommand,
  AttachmentItem,
  ExecutionMode,
  SkillItem,
  WorkspaceFileEntry,
} from '../types'
import { ModelPickerPill } from './ModelPickerPill'
import { SketchPadModal } from './SketchPadModal'

export type SlashCmdId =
  | 'arena'
  | 'audit'
  | 'handoff'
  | 'checkpoint'
  | 'clear'

const SLASH_COMMANDS: Array<{
  id: SlashCmdId
  cmd: string
  label: string
  hint: string
}> = [
  { id: 'arena', cmd: '/arena', label: '开启多 AI 竞技场', hint: '2~3 个 CLI 并行竞速与综合裁决' },
  { id: 'audit', cmd: '/audit', label: '呼叫同行交叉审稿', hint: '用第二位只读 AI 审阅最新回答' },
  { id: 'handoff', cmd: '/handoff', label: '跨 AI 热交接', hint: '带上下文摘要切给另一个本地 CLI' },
  { id: 'checkpoint', cmd: '/checkpoint', label: '创建时光机快照', hint: '立即保存当前目录可回滚检查点' },
  { id: 'clear', cmd: '/clear', label: '清空输入框', hint: '清空当前草稿与附件' },
]

const APPROVAL_POLICIES: Array<{
  mode: ExecutionMode
  title: string
  desc: string
  shortLabel: string
}> = [
  {
    mode: 'safe',
    shortLabel: '只读规划',
    title: '只读规划（最安全）',
    desc: '仅阅读与分析，禁止修改文件或执行写入命令',
  },
  {
    mode: 'edit',
    shortLabel: '按需批准',
    title: '按需批准（推荐 · 受控可写）',
    desc: '写入文件或运行命令前弹批准卡片由你确认（支持「允许本次 / 本轮全放 / 拒绝」）',
  },
  {
    mode: 'auto',
    shortLabel: '完全自动',
    title: '完全自动（高速执行）',
    desc: '自动放行读写与命令（本地自动建快照 / 云端自动校验回传）',
  },
]

export interface ComposerProps {
  value: string
  attachments: AttachmentItem[]
  workspaceFiles: WorkspaceFileEntry[]
  availableSkills?: SkillItem[]
  activeSkills?: SkillItem[]
  agyCommands?: AgySlashCommand[]
  isCloudWorkspace?: boolean
  onToggleSkill?: (skill: SkillItem) => void
  onOpenSkillsPanel?: () => void
  isRunning: boolean
  execMode: ExecutionMode
  onChangeExecMode?: (mode: ExecutionMode) => void
  targetLabel: string
  activeAgent: AgentId
  arenaMode?: boolean
  selectedModel?: string | null
  selectedEffort?: string | null
  modelsCatalog?: AgentModelsCatalog
  quotaInfo?: AgentQuotaInfo
  modelsLoading?: boolean
  onRefreshModels?: () => void
  onOpenQuota?: () => void
  onChangeModelEffort?: (model: string | null, effort: string | null) => void
  onChange: (value: string) => void
  onAddAttachments: (items: AttachmentItem[]) => void
  onRemoveAttachment: (id: string) => void
  onAttachWorkspaceFile: (relPath: string) => void
  onOpenCaptureModal: () => void
  onSlashCommand: (cmd: SlashCmdId) => void
  onOpenLightbox: (img: { src: string; title: string; localPath?: string }) => void
  onPreviewAttachment: (att: AttachmentItem) => void
  onSend: () => void
  onStop: () => void
}

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: { results: ArrayLike<{ 0?: { transcript?: string }; isFinal?: boolean }> }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

/**
 * 极简旗舰多模态悬浮输入框（融合 Codex 统一 `+` 浮层 / `🛡️` 审批护盾 与 AGY 原生命令 / Skills）
 * - 左下角仅保留 `+`（文件/截屏/目标/计划/绘图/@引用/快捷 Skills）与 `🛡️`（三档执行与审批策略）
 * - 右下角仅保留无边框 `ModelPickerPill` + 语音听写 + 圆形发送/停止按钮
 * - 支持 `/` 命令与本机 Skills、`@file` 文件联想、`Ctrl+V` 贴图、`Ctrl+U` 传文件、手绘白板草图
 */
export function Composer({
  value,
  attachments,
  workspaceFiles,
  availableSkills = [],
  activeSkills = [],
  agyCommands = [],
  isCloudWorkspace = false,
  onToggleSkill,
  onOpenSkillsPanel,
  isRunning,
  execMode,
  onChangeExecMode,
  targetLabel,
  activeAgent,
  arenaMode = false,
  selectedModel,
  selectedEffort,
  modelsCatalog,
  quotaInfo,
  modelsLoading = false,
  onRefreshModels,
  onOpenQuota,
  onChangeModelEffort,
  onChange,
  onAddAttachments,
  onRemoveAttachment,
  onAttachWorkspaceFile,
  onOpenCaptureModal,
  onSlashCommand,
  onOpenLightbox,
  onPreviewAttachment,
  onSend,
  onStop,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)
  const [slashIdx, setSlashIdx] = useState(0)
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [plusOpen, setPlusOpen] = useState(false)
  const [shieldOpen, setShieldOpen] = useState(false)
  const [sketchOpen, setSketchOpen] = useState(false)

  // 输入值变化时自动调整高度
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 196)}px`
  }, [value])

  const handlePickFiles = useCallback(async () => {
    if (!window.aiDesk) return
    const picked = await window.aiDesk.pickAttachments()
    if (picked.length > 0) onAddAttachments(picked)
  }, [onAddAttachments])

  // 全局绑定 Ctrl+U 上传文件 + Escape 关闭浮层
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (plusOpen || shieldOpen)) {
        setPlusOpen(false)
        setShieldOpen(false)
        return
      }
      if (
        !sketchOpen &&
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'u'
      ) {
        e.preventDefault()
        setPlusOpen(false)
        setShieldOpen(false)
        void handlePickFiles()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [plusOpen, shieldOpen, sketchOpen, handlePickFiles])

  const slashCandidates = useMemo(() => {
    if (!value.startsWith('/') || /\s/.test(value)) return []
    const q = value.slice(1).trim().toLowerCase()
    const builtin = SLASH_COMMANDS.filter(
      (c) => c.cmd.slice(1).includes(q) || c.label.toLowerCase().includes(q),
    ).map((c) => ({
      kind: 'cmd' as const,
      key: `cmd-${c.id}`,
      cmdId: c.id,
      title: c.cmd,
      subtitle: c.label,
      hint: c.hint,
    }))

    const matchedAgyCmds =
      activeAgent === 'agy'
        ? agyCommands
            .filter(
              (c) =>
                !q ||
                c.name.toLowerCase().includes(q) ||
                (c.description || '').toLowerCase().includes(q),
            )
            .slice(0, 10)
            .map((c) => ({
              kind: 'agy_cmd' as const,
              key: `agy-cmd-${c.name}`,
              cmdName: c.name,
              title: `/${c.name}`,
              subtitle: 'AGY 官方命令',
              hint: (c.description || '发送给 AGY 原生执行').slice(0, 44),
            }))
        : []

    const matchedSkills = availableSkills
      .filter(
        (s) =>
          !q ||
          s.slug.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q),
      )
      .slice(0, 10)
      .map((s) => ({
        kind: 'skill' as const,
        key: `skill-${s.id}`,
        skill: s,
        title: `/${s.slug}`,
        subtitle: s.source,
        hint: s.description.slice(0, 44),
      }))

    return [...builtin, ...matchedAgyCmds, ...matchedSkills]
  }, [value, availableSkills, agyCommands, activeAgent])

  const fileCandidates = useMemo(() => {
    if (mentionQuery === null) return []
    const q = mentionQuery.toLowerCase()
    return workspaceFiles
      .filter((f) => !f.isDir && f.relPath.toLowerCase().includes(q))
      .slice(0, 8)
  }, [mentionQuery, workspaceFiles])

  const activeSkillIds = useMemo(
    () => new Set(activeSkills.map((s) => s.id)),
    [activeSkills],
  )
  const quickSkills = useMemo(() => availableSkills.slice(0, 5), [availableSkills])

  useEffect(() => setMentionIdx(0), [mentionQuery])
  useEffect(() => setSlashIdx(0), [value])

  const focusEnd = (nextLen: number) => {
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(nextLen, nextLen)
      }
    })
  }

  const handleTextChange = (next: string) => {
    onChange(next)
    const cursor = textareaRef.current?.selectionStart ?? next.length
    const beforeCursor = next.slice(0, cursor)
    const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/)
    setMentionQuery(match ? match[1] : null)
  }

  const insertPrefixCommand = (prefix: '/goal ' | '/plan ') => {
    setPlusOpen(false)
    const trimmed = value.trimStart()
    const next = trimmed.startsWith(prefix.trim())
      ? value
      : trimmed.length > 0
        ? `${prefix}${trimmed}`
        : prefix
    onChange(next)
    setMentionQuery(null)
    focusEnd(next.length)
  }

  const triggerMentionInsert = () => {
    setPlusOpen(false)
    const next = value && !/\s$/.test(value) ? `${value} @` : `${value}@`
    onChange(next)
    setMentionQuery('')
    focusEnd(next.length)
  }

  const selectMention = (relPath: string) => {
    const cursor = textareaRef.current?.selectionStart ?? value.length
    const beforeCursor = value.slice(0, cursor)
    const afterCursor = value.slice(cursor)
    const replacedBefore = beforeCursor.replace(/@([^\s@]*)$/, `@${relPath} `)
    onChange(replacedBefore + afterCursor)
    setMentionQuery(null)
    onAttachWorkspaceFile(relPath)
    textareaRef.current?.focus()
  }

  const runSlashItem = (item: (typeof slashCandidates)[number]) => {
    if (item.kind === 'agy_cmd') {
      const next = `/${item.cmdName} `
      onChange(next)
      focusEnd(next.length)
      return
    }
    onChange('')
    if (item.kind === 'cmd') {
      onSlashCommand(item.cmdId)
    } else if (item.kind === 'skill') {
      onToggleSkill?.(item.skill)
    }
    textareaRef.current?.focus()
  }

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || [])
    const imageItems = items.filter((it) => it.type.startsWith('image/'))
    if (imageItems.length === 0 || !window.aiDesk) return

    e.preventDefault()
    const saved: AttachmentItem[] = []
    for (const imgItem of imageItems) {
      const file = imgItem.getAsFile()
      if (!file) continue
      const dataUrl = await readFileAsDataUrl(file)
      const att = await window.aiDesk.saveAttachmentDataUrl({
        dataUrl,
        name: file.name || `粘贴截图-${Date.now()}.png`,
        mimeType: file.type,
      })
      saved.push(att)
    }
    if (saved.length > 0) onAddAttachments(saved)
  }

  const toggleVoice = () => {
    setVoiceError(null)
    if (listening) {
      recognitionRef.current?.stop()
      setListening(false)
      return
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike
      webkitSpeechRecognition?: new () => SpeechRecognitionLike
    }
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition
    if (!Ctor) {
      setVoiceError('当前离线 Chromium 内核未提供在线语音识别，也可直接拖拽音频文件让 AI 分析')
      setTimeout(() => setVoiceError(null), 3500)
      return
    }
    try {
      const rec = new Ctor()
      rec.lang = 'zh-CN'
      rec.continuous = true
      rec.interimResults = false
      rec.onresult = (ev) => {
        let added = ''
        for (let i = 0; i < ev.results.length; i++) {
          const item = ev.results[i]
          if (item.isFinal && item[0]?.transcript) {
            added += item[0].transcript
          }
        }
        if (added) onChange(value ? `${value}${added}` : added)
      }
      rec.onerror = () => {
        setListening(false)
        setVoiceError('语音听写不可用（离线环境或麦克风未授权）')
        setTimeout(() => setVoiceError(null), 3200)
      }
      rec.onend = () => setListening(false)
      recognitionRef.current = rec
      rec.start()
      setListening(true)
    } catch {
      setListening(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return

    if (slashCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSlashIdx((i) => (i + 1) % slashCandidates.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSlashIdx((i) => (i - 1 + slashCandidates.length) % slashCandidates.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        runSlashItem(slashCandidates[slashIdx])
        return
      }
      if (e.key === 'Escape') {
        onChange('')
        return
      }
    }

    if (mentionQuery !== null && fileCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setMentionIdx((i) => (i + 1) % fileCandidates.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setMentionIdx((i) => (i - 1 + fileCandidates.length) % fileCandidates.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        selectMention(fileCandidates[mentionIdx].relPath)
        return
      }
      if (e.key === 'Escape') {
        setMentionQuery(null)
        return
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if ((value.trim() || attachments.length > 0) && !isRunning) {
        onSend()
      }
    }
  }

  const canSend = (value.trim().length > 0 || attachments.length > 0) && !isRunning
  const isWritable = execMode !== 'safe'
  const activePolicy =
    APPROVAL_POLICIES.find((p) => p.mode === execMode) || APPROVAL_POLICIES[0]

  return (
    <div className="relative shrink-0 border-t border-stone-100 bg-white/95 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-[#0D0D10]/95">
      <div className="relative mx-auto max-w-4xl">
        {/* `/` 斜杠快捷命令 & 本机全部 Skill 触发浮层 */}
        {slashCandidates.length > 0 && (
          <div className="absolute bottom-full left-0 z-30 mb-2 w-96 max-w-[92vw] overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-stone-100 px-3 py-1.5 text-[10.5px] font-medium text-stone-400 dark:border-zinc-800">
              <span className="inline-flex items-center gap-1.5">
                <Slash className="h-3 w-3" />
                快捷命令 & 本机 Skills（Enter 装入/执行）
              </span>
              <span className="font-mono text-[10px]">{slashCandidates.length} 项</span>
            </div>
            <div className="max-h-64 overflow-y-auto p-1">
              {slashCandidates.map((item, idx) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => runSlashItem(item)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                    idx === slashIdx
                      ? 'bg-stone-100 text-stone-900 dark:bg-zinc-800 dark:text-zinc-100'
                      : 'text-stone-600 hover:bg-stone-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {item.kind === 'skill' && (
                      <Sparkles className="h-3 w-3 shrink-0 text-violet-500" />
                    )}
                    <span
                      className={`shrink-0 font-mono font-semibold ${
                        item.kind === 'skill'
                          ? 'text-violet-600 dark:text-violet-400'
                          : item.kind === 'agy_cmd'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-indigo-600 dark:text-indigo-400'
                      }`}
                    >
                      {item.title}
                    </span>
                    <span className="truncate text-[11px] font-medium opacity-80">
                      {item.subtitle}
                    </span>
                  </div>
                  <span className="max-w-36 truncate text-[10px] text-stone-400">
                    {item.hint}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* `@file` 文件联想浮层 */}
        {mentionQuery !== null && fileCandidates.length > 0 && (
          <div className="absolute bottom-full left-0 z-30 mb-2 w-80 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
            <div className="border-b border-stone-100 px-3 py-1.5 text-[10.5px] font-medium text-stone-400 dark:border-zinc-800">
              引用当前工作区文件（↑↓ 选择，Enter 插入）
            </div>
            <div className="max-h-52 overflow-y-auto p-1">
              {fileCandidates.map((file, i) => (
                <button
                  key={file.relPath}
                  type="button"
                  onClick={() => selectMention(file.relPath)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                    i === mentionIdx
                      ? 'bg-stone-100 text-stone-900 dark:bg-zinc-800 dark:text-zinc-100'
                      : 'text-stone-600 hover:bg-stone-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                  <span className="truncate font-mono text-[11.5px]">
                    {file.relPath}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 可写模式醒目安全提示带 */}
        {isWritable && (
          <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>
              {isCloudWorkspace
                ? `当前处于「${execMode === 'edit' ? '受控可写' : '自动执行'}」云端模式 · 本轮轻量改动将自动校验回传 Google Drive（大二进制已拦截）`
                : `当前处于「${execMode === 'edit' ? '受控可写' : '自动执行'}」模式 · 发送前将自动创建时光机保护快照，支持一键回滚`}
            </span>
          </div>
        )}

        {voiceError && (
          <div className="mb-1.5 px-2 text-[11px] text-amber-600 dark:text-amber-400">
            {voiceError}
          </div>
        )}

        {/* 已装入的跨引擎 Skills 胶囊条 */}
        {activeSkills.length > 0 && (
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 px-1">
            <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-violet-600 dark:text-violet-400">
              <Sparkles className="h-3 w-3" />
              已挂载 Skill：
            </span>
            {activeSkills.map((sk) => (
              <span
                key={sk.id}
                title={`${sk.source} · ${sk.path}`}
                className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 font-mono text-[11px] font-medium text-violet-700 dark:border-violet-500/35 dark:bg-violet-500/15 dark:text-violet-300"
              >
                /{sk.slug}
                <button
                  type="button"
                  onClick={() => onToggleSkill?.(sk)}
                  className="rounded-full p-0.5 hover:bg-violet-200/70 dark:hover:bg-violet-500/30"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div
          className={`flex flex-col rounded-2xl border px-3.5 py-2.5 shadow-xs transition ${
            isWritable
              ? 'border-amber-300/90 bg-amber-50/20 focus-within:border-amber-400 focus-within:bg-white dark:border-amber-500/45 dark:bg-zinc-900/90 dark:focus-within:border-amber-400/75 dark:focus-within:bg-zinc-900'
              : 'border-stone-200/90 bg-[#FAF9F7] focus-within:border-stone-400 focus-within:bg-white dark:border-zinc-700/80 dark:bg-zinc-900/90 dark:focus-within:border-zinc-500 dark:focus-within:bg-zinc-900'
          }`}
        >
          {/* 多模态附件预览条 */}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((att) => {
                const imgSrc = att.assetUrl || att.previewDataUrl
                return (
                  <div
                    key={att.id}
                    className="group relative flex items-center gap-2 rounded-xl border border-stone-200/90 bg-white px-2 py-1.5 text-xs shadow-2xs dark:border-zinc-700 dark:bg-zinc-800"
                  >
                    {att.kind === 'image' && imgSrc ? (
                      <img
                        src={imgSrc}
                        alt={att.name}
                        onClick={() =>
                          onOpenLightbox({
                            src: imgSrc,
                            title: att.name,
                            localPath: att.path,
                          })
                        }
                        className="h-10 w-10 cursor-zoom-in rounded-lg object-cover"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onPreviewAttachment(att)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100 text-stone-500 hover:bg-indigo-50 hover:text-indigo-600 dark:bg-zinc-700 dark:text-zinc-300"
                      >
                        {att.kind === 'audio' ? (
                          <FileAudio className="h-4 w-4 text-emerald-500" />
                        ) : att.kind === 'video' ? (
                          <FileVideo className="h-4 w-4 text-sky-500" />
                        ) : (
                          <FileText className="h-4 w-4" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        att.kind === 'image' && imgSrc
                          ? onOpenLightbox({
                              src: imgSrc,
                              title: att.name,
                              localPath: att.path,
                            })
                          : onPreviewAttachment(att)
                      }
                      className="max-w-36 min-w-0 pr-4 text-left"
                    >
                      <div className="truncate font-medium text-stone-800 dark:text-zinc-100">
                        {att.name}
                      </div>
                      <div className="text-[10px] uppercase text-stone-400">
                        {att.kind === 'image'
                          ? '图像'
                          : att.kind === 'pdf'
                            ? 'PDF 文档'
                            : att.kind === 'audio'
                              ? '音频'
                              : att.kind === 'video'
                                ? '视频'
                                : '本地文件'}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.id)}
                      className="absolute right-1 top-1 rounded-full bg-stone-200/80 p-0.5 text-stone-500 transition hover:bg-stone-300 hover:text-stone-900 dark:bg-zinc-700 dark:text-zinc-300"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          {/* 主文本输入区 */}
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => handleTextChange(e.target.value)}
            onPaste={(e) => void handlePaste(e)}
            onKeyDown={handleKeyDown}
            placeholder={`向 ${targetLabel} 提问…（/ 命令，@ 引用文件，Ctrl+V 贴图，Ctrl+U 上传）`}
            className="max-h-48 w-full resize-none bg-transparent text-[14px] leading-relaxed text-stone-900 placeholder:text-stone-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />

          {/* 极简 Codex 风格底部操作行：左（+ 统一浮层 + 🛡️ 审批护盾）| 右（模型胶囊 + 语音 + 发送圆钮） */}
          <div className="mt-2 flex items-center justify-between gap-2">
            {/* 左侧操作组 */}
            <div className="flex items-center gap-1">
              {/* 1. `+` Codex 统一添加/技能浮层 */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShieldOpen(false)
                    setPlusOpen((v) => !v)
                  }}
                  title="添加文件、截屏、目标、计划、手绘草图或快捷启用技能 (Ctrl+U 传文件)"
                  className={`relative inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                    plusOpen
                      ? 'bg-stone-200/90 text-stone-950 dark:bg-zinc-800 dark:text-zinc-100'
                      : 'text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                  }`}
                >
                  <Plus
                    className={`h-4 w-4 transition-transform duration-150 ${
                      plusOpen ? 'rotate-45' : ''
                    }`}
                  />
                  {activeSkills.length > 0 && !plusOpen && (
                    <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-violet-500" />
                  )}
                </button>

                {plusOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-30"
                      onClick={() => setPlusOpen(false)}
                    />
                    <div className="absolute bottom-full left-0 z-40 mb-2.5 w-72 max-w-[90vw] overflow-hidden rounded-2xl border border-stone-200/90 bg-white/98 p-1.5 shadow-2xl backdrop-blur-md dark:border-zinc-700/85 dark:bg-[#16161A]/98">
                      {/* 分组一：添加 */}
                      <div className="px-2.5 pb-1 pt-1 text-[10.5px] font-semibold tracking-wide text-stone-400 dark:text-zinc-500">
                        添加
                      </div>
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPlusOpen(false)
                            void handlePickFiles()
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800/80"
                        >
                          <span className="flex items-center gap-2.5 font-medium">
                            <Paperclip className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                            文件和文件夹
                          </span>
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-400 dark:bg-zinc-800 dark:text-zinc-500">
                            Ctrl+U
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPlusOpen(false)
                            onOpenCaptureModal()
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800/80"
                        >
                          <Camera className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                          <span>截屏与红框标注</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => insertPrefixCommand('/goal ')}
                          className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-stone-100 dark:hover:bg-zinc-800/80"
                        >
                          <Target className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-stone-800 dark:text-zinc-100">
                              目标
                            </div>
                            <div className="text-[10.5px] text-stone-400 dark:text-zinc-500">
                              设置要持续追求的目标
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => insertPrefixCommand('/plan ')}
                          className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-stone-100 dark:hover:bg-zinc-800/80"
                        >
                          <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-stone-800 dark:text-zinc-100">
                              计划
                            </div>
                            <div className="text-[10.5px] text-stone-400 dark:text-zinc-500">
                              使用「计划」分步规划
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPlusOpen(false)
                            setSketchOpen(true)
                          }}
                          className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-stone-100 dark:hover:bg-zinc-800/80"
                        >
                          <PenTool className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-stone-800 dark:text-zinc-100">
                              绘图
                            </div>
                            <div className="text-[10.5px] text-stone-400 dark:text-zinc-500">
                              绘制手绘草图附给 AI
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={triggerMentionInsert}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-stone-700 transition hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800/80"
                        >
                          <span className="flex items-center gap-2.5">
                            <AtSign className="h-3.5 w-3.5 text-stone-500 dark:text-zinc-400" />
                            引用工作区文件
                          </span>
                          <span className="font-mono text-[10px] text-stone-400 dark:text-zinc-500">
                            @
                          </span>
                        </button>
                      </div>

                      {/* 分组二：技能与插件 */}
                      <div className="my-1.5 border-t border-stone-100 dark:border-zinc-800/90" />
                      <div className="flex items-center justify-between px-2.5 pb-1 text-[10.5px] font-semibold tracking-wide text-stone-400 dark:text-zinc-500">
                        <span>技能与插件</span>
                        {activeSkills.length > 0 && (
                          <span className="font-mono text-[10px] text-violet-500 dark:text-violet-400">
                            已启用 {activeSkills.length}
                          </span>
                        )}
                      </div>

                      {quickSkills.length > 0 ? (
                        <div className="space-y-0.5">
                          {quickSkills.map((sk) => {
                            const isActive = activeSkillIds.has(sk.id)
                            return (
                              <button
                                key={sk.id}
                                type="button"
                                onClick={() => onToggleSkill?.(sk)}
                                title={sk.description || sk.path}
                                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                                  isActive
                                    ? 'bg-violet-50/90 text-violet-800 dark:bg-violet-500/15 dark:text-violet-200'
                                    : 'text-stone-700 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800/80'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <Sparkles
                                    className={`h-3.5 w-3.5 shrink-0 ${
                                      isActive
                                        ? 'text-violet-600 dark:text-violet-400'
                                        : 'text-stone-400 dark:text-zinc-500'
                                    }`}
                                  />
                                  <span className="truncate font-medium">
                                    {sk.name || sk.slug}
                                  </span>
                                </div>
                                {isActive && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
                                )}
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <div className="px-2.5 py-1.5 text-[11px] text-stone-400 dark:text-zinc-500">
                          暂未扫描到本机 Skill
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setPlusOpen(false)
                          onOpenSkillsPanel?.()
                        }}
                        className="mt-1 flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-300 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                      >
                        <span className="flex items-center gap-2">
                          <SlidersHorizontal className="h-3.5 w-3.5 text-stone-400" />
                          管理全部技能 / MCP 插件…
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* 2. `🛡️` Codex 风格执行与审批护盾按钮 */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false)
                    setShieldOpen((v) => !v)
                  }}
                  title={`当前执行策略：${activePolicy.title}\n${activePolicy.desc}\n点击切换权限模式`}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                    execMode === 'safe'
                      ? shieldOpen
                        ? 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'text-emerald-600 hover:bg-stone-200/70 dark:text-emerald-400 dark:hover:bg-zinc-800'
                      : execMode === 'edit'
                        ? shieldOpen
                          ? 'bg-amber-500/20 text-amber-700 dark:bg-amber-400/25 dark:text-amber-300'
                          : 'bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:bg-amber-400/15 dark:text-amber-400 dark:hover:bg-amber-400/25'
                        : shieldOpen
                          ? 'bg-indigo-500/20 text-indigo-700 dark:bg-indigo-400/25 dark:text-indigo-300'
                          : 'bg-indigo-500/10 text-indigo-600 hover:bg-indigo-500/20 dark:bg-indigo-400/15 dark:text-indigo-400 dark:hover:bg-indigo-400/25'
                  }`}
                >
                  {execMode === 'safe' ? (
                    <ShieldCheck className="h-4 w-4" />
                  ) : execMode === 'edit' ? (
                    <ShieldAlert className="h-4 w-4" />
                  ) : (
                    <Zap className="h-4 w-4" />
                  )}
                </button>

                {shieldOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-30"
                      onClick={() => setShieldOpen(false)}
                    />
                    <div className="absolute bottom-full left-0 z-40 mb-2.5 w-80 max-w-[92vw] overflow-hidden rounded-2xl border border-stone-200/90 bg-white/98 p-1.5 shadow-2xl backdrop-blur-md dark:border-zinc-700/85 dark:bg-[#16161A]/98">
                      <div className="px-2.5 pb-1.5 pt-1 text-[10.5px] font-semibold tracking-wide text-stone-400 dark:text-zinc-500">
                        执行与审批策略
                      </div>
                      <div className="space-y-1">
                        {APPROVAL_POLICIES.map((pol) => {
                          const selected = execMode === pol.mode
                          const disabled = !onChangeExecMode
                          return (
                            <button
                              key={pol.mode}
                              type="button"
                              disabled={disabled}
                              onClick={() => {
                                onChangeExecMode?.(pol.mode)
                                setShieldOpen(false)
                              }}
                              className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                                selected
                                  ? pol.mode === 'edit'
                                    ? 'bg-amber-50/90 dark:bg-amber-500/12'
                                    : pol.mode === 'auto'
                                      ? 'bg-indigo-50/90 dark:bg-indigo-500/12'
                                      : 'bg-stone-100/95 dark:bg-zinc-800/90'
                                  : 'hover:bg-stone-50 dark:hover:bg-zinc-800/60'
                              } ${disabled ? 'cursor-default opacity-80' : ''}`}
                            >
                              <span
                                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-lg ${
                                  pol.mode === 'safe'
                                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                    : pol.mode === 'edit'
                                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                      : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                                }`}
                              >
                                {pol.mode === 'safe' ? (
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                ) : pol.mode === 'edit' ? (
                                  <ShieldAlert className="h-3.5 w-3.5" />
                                ) : (
                                  <Zap className="h-3.5 w-3.5" />
                                )}
                              </span>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-stone-800 dark:text-zinc-100">
                                    {pol.title}
                                  </span>
                                  {selected && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-stone-900 dark:text-zinc-100" />
                                  )}
                                </div>
                                <p className="mt-0.5 text-[11px] leading-snug text-stone-500 dark:text-zinc-400">
                                  {pol.desc}
                                </p>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                      {arenaMode && !onChangeExecMode && (
                        <div className="mt-1 border-t border-stone-100 px-2.5 pt-1.5 text-[10.5px] text-stone-400 dark:border-zinc-800 dark:text-zinc-500">
                          Arena 竞技场权限由上方「隔离并行编码」开关控制
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* 右侧极简组：无边框模型胶囊 + 语音听写 + 圆形发送/停止 */}
            <div className="flex items-center gap-1.5">
              {!arenaMode && onChangeModelEffort && (
                <ModelPickerPill
                  agentId={activeAgent}
                  selectedModel={selectedModel}
                  selectedEffort={selectedEffort}
                  catalog={modelsCatalog}
                  quotaInfo={quotaInfo}
                  loading={modelsLoading}
                  align="right"
                  onRefresh={() => onRefreshModels?.()}
                  onOpenQuota={onOpenQuota}
                  onChange={onChangeModelEffort}
                />
              )}

              <button
                type="button"
                onClick={toggleVoice}
                title={listening ? '点击停止语音听写' : '语音听写输入（中文）'}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                  listening
                    ? 'bg-rose-500/15 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300'
                    : 'text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                }`}
              >
                {listening ? (
                  <MicOff className="h-4 w-4 animate-pulse" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              {isRunning ? (
                <button
                  type="button"
                  onClick={onStop}
                  title="停止生成"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-stone-900 text-white shadow-xs transition hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (!canSend) return
                    onSend()
                  }}
                  disabled={!canSend}
                  title="发送（Enter）"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-stone-900 text-white shadow-xs transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-400 disabled:shadow-none dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white dark:disabled:bg-zinc-800 dark:disabled:text-zinc-600"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 手绘草图弹窗（通过 + -> 绘图 唤起） */}
      <SketchPadModal
        open={sketchOpen}
        onClose={() => setSketchOpen(false)}
        onSaved={(att) => onAddAttachments([att])}
      />
    </div>
  )
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
