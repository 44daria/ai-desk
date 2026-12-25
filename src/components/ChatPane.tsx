import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Square,
  AlertTriangle,
  Clock,
  ChevronDown,
  ChevronRight,
  Cpu,
  ShieldAlert,
  ArrowRightLeft,
  FileText,
  FileAudio,
  FileVideo,
  Wrench,
  Brain,
  CheckCircle2,
  Loader2,
  Send,
  Sparkles,
  RotateCw,
  Pencil,
  GitFork,
  History,
  Undo2,
  ArrowDown,
  Save,
} from 'lucide-react'
import type {
  ActivityStep,
  AgentId,
  ArtifactItem,
  AttachmentItem,
  ChatMessage,
} from '../types'
import { AGENTS, getAgentMeta } from '../types'
import { MarkdownRenderer } from './MarkdownRenderer'

interface ChatPaneProps {
  agentId: AgentId
  messages: ChatMessage[]
  isRunning: boolean
  darkMode: boolean
  onStop: () => void
  onPickQuickPrompt: (prompt: string) => void
  onOpenArtifact: (artifact: ArtifactItem) => void
  onOpenLightbox: (img: { src: string; title: string; localPath?: string }) => void
  onPreviewAttachment: (att: AttachmentItem) => void
  onPeerAuditMessage: (messageId: string, reviewerAgentId: AgentId) => void
  onApplyAuditFeedback: (feedbackText: string) => void
  onHandoffToAgent: (targetAgentId: AgentId) => void
  onRegenerateMessage: (assistantMsgId: string) => void
  onEditAndResend: (userMsgId: string, newContent: string) => void
  onForkFromMessage: (messageId: string) => void
  onSaveMessageToDraft: (messageId: string) => void
  onInspectTurnCheckpoint: (checkpointId: string) => void
  onRewindTurnCheckpoint: (checkpointId: string) => void
}

const STARTER_PROMPTS = [
  '请先阅读当前工作目录，用一张 Mermaid 架构图 + 3 句话讲清核心模块',
  '帮我设计一个清爽 Apple 风格的交互式 HTML 番茄钟小组件（直接给我完整 HTML）',
  '把下面概念用大白话 + LaTeX 公式讲明白：注意力机制 $Attention(Q,K,V)$',
]

function StepsAccordion({ steps }: { steps: ActivityStep[] }) {
  const [expanded, setExpanded] = useState(false)
  if (!steps.length) return null
  const runningCount = steps.filter((s) => s.status === 'running').length

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-stone-200/80 bg-[#FAF9F7] dark:border-zinc-800 dark:bg-zinc-900/60">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[11.5px] text-stone-600 transition hover:bg-stone-100/80 dark:text-zinc-400 dark:hover:bg-zinc-800/70"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          {runningCount > 0 ? (
            <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />
          ) : (
            <CheckCircle2 className="h-3 w-3 text-emerald-500" />
          )}
          <span>
            执行轨迹：{steps.length} 个步骤
            {runningCount > 0 ? `（${runningCount} 个进行中）` : ''}
          </span>
        </span>
        <span className="text-[10.5px] text-stone-400">
          {expanded ? '收起' : '展开详情'}
        </span>
      </button>

      {expanded && (
        <div className="divide-y divide-stone-200/60 border-t border-stone-200/70 dark:divide-zinc-800 dark:border-zinc-800">
          {steps.map((step) => (
            <div key={step.id} className="px-3 py-2 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-stone-700 dark:text-zinc-200">
                {step.kind === 'thinking' ? (
                  <Brain className="h-3.5 w-3.5 text-indigo-500" />
                ) : (
                  <Wrench className="h-3.5 w-3.5 text-stone-500" />
                )}
                <span className="truncate">{step.title}</span>
                {step.status === 'running' && (
                  <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />
                )}
                {step.status === 'error' && (
                  <span className="text-[10px] text-rose-500">失败</span>
                )}
              </div>
              {step.detail && (
                <pre className="mt-1.5 max-h-36 overflow-auto rounded-lg bg-white p-2 font-mono text-[11px] text-stone-600 ring-1 ring-stone-200/70 dark:bg-zinc-950 dark:text-zinc-400 dark:ring-zinc-800">
                  {step.detail}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * 旗舰单线程多模态对话画布：
 * - 智能滚动锁（向上回看历史时绝不抢滚动，底部出现「↓ 回到最新」浮钮）
 * - 消息级高阶操作（编辑重发 / 重新生成 / 从此分叉 / 常显最新条交叉审稿）
 * - 轮后文件变动安全胶囊（本轮变更 N 个文件 · 查看差异 · 一键回滚此轮）
 */
export function ChatPane({
  agentId,
  messages,
  isRunning,
  darkMode,
  onStop,
  onPickQuickPrompt,
  onOpenArtifact,
  onOpenLightbox,
  onPreviewAttachment,
  onPeerAuditMessage,
  onApplyAuditFeedback,
  onHandoffToAgent,
  onRegenerateMessage,
  onEditAndResend,
  onForkFromMessage,
  onSaveMessageToDraft,
  onInspectTurnCheckpoint,
  onRewindTurnCheckpoint,
}: ChatPaneProps) {
  const activeMeta = getAgentMeta(agentId)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const nearBottomRef = useRef(true)

  const [showJumpBottom, setShowJumpBottom] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [auditMenuMsgId, setAuditMenuMsgId] = useState<string | null>(null)
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [confirmRewindCpId, setConfirmRewindCpId] = useState<string | null>(null)

  const handleScroll = () => {
    const el = scrollContainerRef.current
    if (!el) return
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    const isNear = dist < 88
    nearBottomRef.current = isNear
    setShowJumpBottom(!isNear && messages.length > 0)
  }

  // 智能防抢滚动：仅当用户停留在底部附近时跟随流式输出
  useEffect(() => {
    if (nearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [messages])

  const scrollToBottom = () => {
    nearBottomRef.current = true
    setShowJumpBottom(false)
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500)
    } catch {
      // ignore
    }
  }

  const lastCompletedAssistantId = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.status !== 'streaming' && m.content)?.id

  return (
    <section className="relative flex min-w-0 flex-1 flex-col bg-white dark:bg-[#0D0D10]">
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-5 py-6"
      >
        <div className="mx-auto max-w-3xl">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div
                className={`mb-3 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${activeMeta.badgeClass}`}
              >
                <span className={`h-2 w-2 rounded-full ${activeMeta.dotClass}`} />
                {activeMeta.name} 已就绪
              </div>
              <h2 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-zinc-100">
                想让 {activeMeta.shortLabel} 帮你推进什么？
              </h2>
              <p className="mt-2 max-w-lg text-xs leading-relaxed text-stone-500 dark:text-zinc-400">
                支持全窗口拖拽图片/PDF/音视频/CSV、窗口级截屏红框标注、语音听写、输入{' '}
                <code className="rounded bg-stone-100 px-1 py-0.5 font-mono dark:bg-zinc-800">/</code> 调指令、
                <code className="rounded bg-stone-100 px-1 py-0.5 font-mono dark:bg-zinc-800">@</code> 引文件；
                右侧辅助工作台内置「概览 / 审查 / 文件 / 终端 / 浏览器 / 插件 / 子智能体 / 后台任务」。
              </p>

              <div className="mt-6 grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-3">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => onPickQuickPrompt(item)}
                    className="flex flex-col justify-between rounded-xl border border-stone-200/90 bg-[#FAF9F7] p-3 text-left text-xs leading-relaxed text-stone-600 transition hover:border-stone-300 hover:bg-stone-100/80 hover:text-stone-900 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    <span>{item}</span>
                    <span className="mt-2 inline-flex items-center gap-1 text-[10.5px] font-medium text-indigo-600 dark:text-indigo-400">
                      <Sparkles className="h-3 w-3" />
                      点击立即体验
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {messages.map((msg) => {
                if (msg.role === 'system_handoff') {
                  return (
                    <div
                      key={msg.id}
                      className="flex items-center gap-3 py-1 text-[11.5px] text-indigo-600 dark:text-indigo-400"
                    >
                      <div className="h-px flex-1 bg-indigo-200/80 dark:bg-indigo-500/25" />
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-indigo-50/80 px-3 py-0.5 font-medium dark:border-indigo-500/30 dark:bg-indigo-500/10">
                        <ArrowRightLeft className="h-3 w-3" />
                        {msg.content}
                      </span>
                      <div className="h-px flex-1 bg-indigo-200/80 dark:bg-indigo-500/25" />
                    </div>
                  )
                }

                // 用户消息（含多模态附件 + 编辑重发 + 从此分叉）
                if (msg.role === 'user') {
                  const isEditing = editingMsgId === msg.id
                  return (
                    <div key={msg.id} className="group flex flex-col items-end gap-1.5">
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
                          {msg.attachments.map((att) => {
                            const imgSrc = att.assetUrl || att.previewDataUrl
                            if (att.kind === 'image' && imgSrc) {
                              return (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() =>
                                    onOpenLightbox({
                                      src: imgSrc,
                                      title: att.name,
                                      localPath: att.path,
                                    })
                                  }
                                  className="overflow-hidden rounded-xl border border-stone-200/90 bg-white shadow-2xs transition hover:opacity-90 dark:border-zinc-700"
                                >
                                  <img
                                    src={imgSrc}
                                    alt={att.name}
                                    className="max-h-36 max-w-52 object-cover"
                                  />
                                </button>
                              )
                            }
                            return (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => onPreviewAttachment(att)}
                                title={`点击在右侧预览：${att.path}`}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200/90 bg-stone-50 px-2.5 py-1 text-xs text-stone-700 transition hover:border-indigo-300 hover:bg-indigo-50/60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                              >
                                {att.kind === 'audio' ? (
                                  <FileAudio className="h-3.5 w-3.5 text-emerald-500" />
                                ) : att.kind === 'video' ? (
                                  <FileVideo className="h-3.5 w-3.5 text-sky-500" />
                                ) : (
                                  <FileText className="h-3.5 w-3.5 text-stone-400" />
                                )}
                                <span>{att.name}</span>
                              </button>
                            )
                          })}
                        </div>
                      )}

                      {isEditing ? (
                        <div className="w-full max-w-[85%] rounded-2xl border border-indigo-300 bg-white p-2.5 shadow-xs dark:border-indigo-500/40 dark:bg-zinc-900">
                          <textarea
                            rows={3}
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            className="w-full resize-none bg-transparent text-sm outline-none dark:text-zinc-100"
                          />
                          <div className="mt-2 flex justify-end gap-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => setEditingMsgId(null)}
                              className="rounded-lg px-2.5 py-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const trimmed = editDraft.trim()
                                setEditingMsgId(null)
                                if (trimmed) onEditAndResend(msg.id, trimmed)
                              }}
                              className="rounded-lg bg-stone-900 px-3 py-1 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                            >
                              保存并重发
                            </button>
                          </div>
                        </div>
                      ) : (
                        msg.content && (
                          <div className="max-w-[84%] whitespace-pre-wrap rounded-2xl rounded-tr-md bg-stone-100 px-4 py-2.5 text-[14px] leading-relaxed text-stone-900 dark:bg-zinc-800 dark:text-zinc-100">
                            {msg.content}
                          </div>
                        )
                      )}

                      {!isEditing && !isRunning && (
                        <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsgId(msg.id)
                              setEditDraft(msg.content)
                            }}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
                          >
                            <Pencil className="h-3 w-3" />
                            编辑重发
                          </button>
                          <button
                            type="button"
                            onClick={() => onForkFromMessage(msg.id)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
                          >
                            <GitFork className="h-3 w-3" />
                            从此分叉
                          </button>
                        </div>
                      )}
                    </div>
                  )
                }

                // AI 回复消息
                const msgAgent = getAgentMeta(msg.agentId || agentId)
                const otherAgents = AGENTS.filter((a) => a.id !== msgAgent.id)
                const msgTokens =
                  (msg.usage?.inputTokens || 0) + (msg.usage?.outputTokens || 0)
                const isLatestCompleted = msg.id === lastCompletedAssistantId

                return (
                  <div key={msg.id} className="group flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${msgAgent.dotClass}`} />
                        <span className="text-xs font-semibold text-stone-800 dark:text-zinc-200">
                          {msgAgent.name}
                        </span>
                        {msg.status === 'streaming' && (
                          <span className="text-[11px] text-indigo-500">流式生成中…</span>
                        )}
                        {msg.status === 'stopped' && (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400">
                            已手动停止
                          </span>
                        )}
                        {typeof msg.elapsedMs === 'number' && msg.status !== 'streaming' && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] text-stone-400">
                            <Clock className="h-3 w-3" />
                            {(msg.elapsedMs / 1000).toFixed(1)}s
                          </span>
                        )}
                        {msgTokens > 0 && (
                          <span className="inline-flex items-center gap-0.5 font-mono text-[10.5px] text-stone-400">
                            <Cpu className="h-3 w-3" />
                            {msgTokens >= 1000
                              ? `${(msgTokens / 1000).toFixed(1)}k`
                              : msgTokens}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        {msg.status === 'streaming' && isRunning && (
                          <button
                            type="button"
                            onClick={onStop}
                            className="inline-flex items-center gap-1 rounded-md border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600 transition hover:bg-stone-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                            停止
                          </button>
                        )}

                        {msg.status !== 'streaming' && !isRunning && (
                          <button
                            type="button"
                            onClick={() => onRegenerateMessage(msg.id)}
                            title="重新生成这条回复"
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 opacity-0 transition group-hover:opacity-100 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
                          >
                            <RotateCw className="h-3 w-3" />
                            重试
                          </button>
                        )}

                        {/* 最新完成的回复常显「交叉审稿」胶囊，不再藏在 hover 里 */}
                        {msg.content && msg.status !== 'streaming' && (
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() =>
                                setAuditMenuMsgId((cur) => (cur === msg.id ? null : msg.id))
                              }
                              className={`inline-flex items-center gap-1 rounded-md border border-stone-200/80 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-600 transition hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300 ${
                                isLatestCompleted ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              <ShieldAlert className="h-3 w-3 text-indigo-500" />
                              交叉审稿
                            </button>

                            {auditMenuMsgId === msg.id && (
                              <>
                                <div
                                  className="fixed inset-0 z-20"
                                  onClick={() => setAuditMenuMsgId(null)}
                                />
                                <div className="absolute right-0 top-7 z-30 w-48 rounded-xl border border-stone-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                                  <div className="px-2 py-1 text-[10px] font-medium text-stone-400">
                                    选择第二位只读审稿 AI
                                  </div>
                                  {otherAgents.map((reviewer) => (
                                    <button
                                      key={reviewer.id}
                                      type="button"
                                      onClick={() => {
                                        setAuditMenuMsgId(null)
                                        onPeerAuditMessage(msg.id, reviewer.id)
                                      }}
                                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                                    >
                                      <span
                                        className={`h-2 w-2 rounded-full ${reviewer.dotClass}`}
                                      />
                                      让 {reviewer.shortLabel} 严格挑刺
                                    </button>
                                  ))}
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        {msg.content && msg.status !== 'streaming' && (
                          <button
                            type="button"
                            onClick={() => onSaveMessageToDraft(msg.id)}
                            title="保存到本地草稿（Markdown + 附图）"
                            className={`inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-700 transition hover:border-emerald-300 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25 ${
                              isLatestCompleted ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            }`}
                          >
                            <Save className="h-3 w-3" />
                            保存到本地草稿
                          </button>
                        )}

                        {msg.content && (
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 opacity-0 transition group-hover:opacity-100 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-500" />
                                已复制
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                复制
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="pl-4">
                      {msg.steps && msg.steps.length > 0 && (
                        <StepsAccordion steps={msg.steps} />
                      )}

                      {msg.content ? (
                        <div>
                          <MarkdownRenderer
                            content={msg.content}
                            darkMode={darkMode}
                            isStreaming={msg.status === 'streaming'}
                            onOpenArtifact={onOpenArtifact}
                          />
                          {msg.status === 'streaming' && (
                            <span className="ml-1 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-stone-400 align-middle" />
                          )}
                        </div>
                      ) : msg.status === 'streaming' ? (
                        <div className="flex items-center gap-1.5 py-1 text-xs text-stone-400">
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-stone-400" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-stone-400 [animation-delay:120ms]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-stone-400 [animation-delay:240ms]" />
                          <span className="ml-1">
                            正在连接本机 {msgAgent.commandName}…
                          </span>
                        </div>
                      ) : null}

                      {/* 轮后文件改动时光机胶囊（无需自己去翻标签，一键查看 Diff 或回滚本轮！） */}
                      {msg.checkpointRef && msg.checkpointRef.changedFilesCount > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <History className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            <span className="font-medium">
                              本轮改动 {msg.checkpointRef.changedFilesCount} 个文件：
                            </span>
                            <span className="truncate font-mono text-[11px] opacity-80">
                              {msg.checkpointRef.changedPaths.slice(0, 3).join(', ')}
                              {msg.checkpointRef.changedPaths.length > 3 ? '…' : ''}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onInspectTurnCheckpoint(msg.checkpointRef!.checkpointId)
                              }
                              className="rounded-lg border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 dark:border-emerald-500/40 dark:bg-zinc-900 dark:text-emerald-300"
                            >
                              查看 Diff
                            </button>
                            {confirmRewindCpId === msg.checkpointRef.checkpointId ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const cpId = msg.checkpointRef!.checkpointId
                                  setConfirmRewindCpId(null)
                                  onRewindTurnCheckpoint(cpId)
                                }}
                                className="rounded-lg bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white"
                              >
                                确认撤回此轮
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmRewindCpId(msg.checkpointRef!.checkpointId)
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:bg-zinc-900 dark:text-rose-300"
                              >
                                <Undo2 className="h-3 w-3" />
                                一键回滚
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {msg.errorText && (
                        <div className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold">
                                {msg.rateLimit?.limited
                                  ? `${msgAgent.shortLabel} 当前额度暂时受限${msg.rateLimit.resetLabel ? `（预计 ${msg.rateLimit.resetLabel} 恢复）` : ''}`
                                  : `${msgAgent.shortLabel} 返回异常`}
                              </div>
                              <p className="mt-1 whitespace-pre-wrap text-[11.5px] opacity-90">
                                {msg.errorText}
                              </p>

                              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-rose-200/70 pt-2 dark:border-rose-500/20">
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                                  <ArrowRightLeft className="h-3 w-3" />
                                  不断档！立即热交接给：
                                </span>
                                {otherAgents.map((alt) => (
                                  <button
                                    key={alt.id}
                                    type="button"
                                    onClick={() => onHandoffToAgent(alt.id)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-800 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                                  >
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${alt.dotClass}`}
                                    />
                                    {alt.shortLabel} 接着干
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {msg.audits && msg.audits.length > 0 && (
                        <div className="mt-3 space-y-2.5">
                          {msg.audits.map((audit) => {
                            const reviewer = getAgentMeta(audit.reviewerAgentId)
                            return (
                              <div
                                key={audit.id}
                                className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 dark:border-indigo-500/30 dark:bg-indigo-950/20"
                              >
                                <div className="mb-2 flex items-center justify-between">
                                  <div className="flex items-center gap-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                                    <ShieldAlert className="h-3.5 w-3.5 text-indigo-500" />
                                    <span>{reviewer.name} 同行交叉审稿（只读）</span>
                                    {audit.status === 'streaming' && (
                                      <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />
                                    )}
                                    {audit.elapsedMs && audit.status !== 'streaming' && (
                                      <span className="font-normal text-[11px] text-indigo-600/70 dark:text-indigo-400">
                                        {(audit.elapsedMs / 1000).toFixed(1)}s
                                      </span>
                                    )}
                                  </div>

                                  {audit.status === 'done' && audit.content && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onApplyAuditFeedback(
                                          `请结合 ${reviewer.name} 的如下独立审稿意见，修正你刚才回答/方案中的漏洞并给出最终版：\n\n${audit.content}`,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white shadow-2xs transition hover:bg-indigo-700"
                                    >
                                      <Send className="h-3 w-3" />
                                      发回原 AI 修正
                                    </button>
                                  )}
                                </div>

                                {audit.content ? (
                                  <MarkdownRenderer
                                    content={audit.content}
                                    darkMode={darkMode}
                                    isStreaming={audit.status === 'streaming'}
                                    onOpenArtifact={onOpenArtifact}
                                  />
                                ) : audit.status === 'streaming' ? (
                                  <div className="text-xs text-indigo-600/80 dark:text-indigo-300">
                                    正在由 {reviewer.shortLabel} 独立审阅漏洞与边界条件…
                                  </div>
                                ) : null}

                                {audit.errorText && (
                                  <div className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                                    审稿失败：{audit.errorText}
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* 向上回看历史时的优雅悬浮「回到最新」按钮 */}
      {showJumpBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute right-6 bottom-4 z-10 inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-stone-700 shadow-md backdrop-blur-xs transition hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-200"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          回到最新
        </button>
      )}
    </section>
  )
}
