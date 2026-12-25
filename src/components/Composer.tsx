import { useEffect, useMemo, useRef, useState } from 'react'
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
  Slash,
  Plus,
  Sparkles,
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
 * 旗舰多模态悬浮输入框：
 * - 自动高度同步（模板插入即展开）
 * - `/` Notion 风格斜杠命令菜单 + `@file` 工作区文件联想
 * - `Ctrl+V` 贴图 + 可视化窗口截屏标注 + 语音听写 + 多模态（图/PDF/音视频）可点击附件条
 * - 可写模式醒目安全提示边框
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

  // 输入值变化（包括从模板库或子智能体引用插入）时自动调整高度
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 196)}px`
  }, [value])

  const slashCandidates = useMemo(() => {
    if (!value.startsWith('/') || value.includes('\n')) return []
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

    // P1-2：补齐 AGY 官方原生斜杠命令（/goal /plan /compact /schedule /boost /grill-me /learn /teamwork 等）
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

  useEffect(() => setMentionIdx(0), [mentionQuery])
  useEffect(() => setSlashIdx(0), [value])

  const handleTextChange = (next: string) => {
    onChange(next)
    const cursor = textareaRef.current?.selectionStart ?? next.length
    const beforeCursor = next.slice(0, cursor)
    const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/)
    setMentionQuery(match ? match[1] : null)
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
      onChange(`/${item.cmdName} `)
      textareaRef.current?.focus()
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

  const handlePickFiles = async () => {
    if (!window.aiDesk) return
    const picked = await window.aiDesk.pickAttachments()
    if (picked.length > 0) onAddAttachments(picked)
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
            placeholder={`向 ${targetLabel} 提问…（输入 / 调命令，@ 引文件，Ctrl+V 贴图，或拖拽任意文件到窗口）`}
            className="max-h-48 w-full resize-none bg-transparent text-[14px] leading-relaxed text-stone-900 placeholder:text-stone-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />

          {/* 底部多模态工具条（左侧 + 与 ✦ 模型·思考强度 胶囊，精准对齐 Antigravity 手感） */}
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => void handlePickFiles()}
                title="附加图片、PDF、音视频或代码文件"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <Plus className="h-4 w-4" />
              </button>

              {!arenaMode && onChangeModelEffort && (
                <ModelPickerPill
                  agentId={activeAgent}
                  selectedModel={selectedModel}
                  selectedEffort={selectedEffort}
                  catalog={modelsCatalog}
                  quotaInfo={quotaInfo}
                  loading={modelsLoading}
                  onRefresh={() => onRefreshModels?.()}
                  onOpenQuota={onOpenQuota}
                  onChange={onChangeModelEffort}
                />
              )}

              <span className="mx-0.5 h-3.5 w-px bg-stone-200 dark:bg-zinc-800" />

              <button
                type="button"
                onClick={onOpenSkillsPanel}
                title={`管理与装入本机全部 Skills（当前已扫描 ${availableSkills.length} 个，或直接输入 / 搜索）`}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] transition ${
                  activeSkills.length > 0
                    ? 'bg-violet-50 font-medium text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'
                    : 'text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-violet-500" />
                <span className="hidden sm:inline">
                  技能{activeSkills.length > 0 ? ` (${activeSkills.length})` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenCaptureModal}
                title="选择屏幕或应用窗口，支持框选裁切与红框圈注后提问"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <Camera className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">截屏/标注</span>
              </button>

              <button
                type="button"
                onClick={toggleVoice}
                title={listening ? '点击停止语音听写' : '语音听写输入（中文）'}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] transition ${
                  listening
                    ? 'bg-rose-50 font-medium text-rose-600 dark:bg-rose-500/20 dark:text-rose-300'
                    : 'text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                }`}
              >
                {listening ? (
                  <MicOff className="h-3.5 w-3.5 animate-pulse" />
                ) : (
                  <Mic className="h-3.5 w-3.5" />
                )}
                <span className="hidden md:inline">{listening ? '聆听中…' : '语音'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleTextChange(value ? `${value} @` : '@')
                  textareaRef.current?.focus()
                }}
                title="输入 @ 引用工作区文件"
                className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11.5px] text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <AtSign className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="hidden lg:inline text-[11px] text-stone-400 dark:text-zinc-500">
                目标：<strong className="font-medium text-stone-600 dark:text-zinc-300">{targetLabel}</strong>
              </span>

              {isRunning ? (
                <button
                  type="button"
                  onClick={onStop}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
                >
                  <Square className="h-3 w-3 fill-current" />
                  停止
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
                  className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-stone-900 text-white transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-400 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white dark:disabled:bg-zinc-800 dark:disabled:text-zinc-600"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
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
