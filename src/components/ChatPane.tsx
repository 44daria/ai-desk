import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Square,
  AlertTriangle,
  Clock,
  ChevronDown,
  ChevronRight,
  ChevronUp,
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
  ArrowUp,
  Save,
} from 'lucide-react'
import type {
  ActivityStep,
  AgentId,
  ArtifactItem,
  AttachmentItem,
  ChatMessage,
  PlanEntry,
} from '../types'
import { AGENTS, getAgentMeta } from '../types'
import { MarkdownRenderer } from './MarkdownRenderer'

interface ChatPaneProps {
  agentId: AgentId
  messages: ChatMessage[]
  isRunning: boolean
  darkMode: boolean
  wideMode: boolean
  jumpToMessageId?: string | null
  onJumpHandled?: () => void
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
  onRespondApproval?: (
    approvalId: string,
    decision: 'approve' | 'approve_session' | 'deny',
  ) => void
  onInspectTurnCheckpoint: (checkpointId: string) => void
  onRewindTurnCheckpoint: (checkpointId: string) => void
}

const STARTER_PROMPTS = [
  '请先阅读当前工作目录，用一张 Mermaid 架构图 + 3 句话讲清核心模块',
  '帮我设计一个清爽 Apple 风格的交互式 HTML 番茄钟小组件（直接给我完整 HTML）',
  '把下面概念用大白话 + LaTeX 公式讲明白：注意力机制 $Attention(Q,K,V)$',
]

function PlanChecklistCard({ plan }: { plan: PlanEntry[] }) {
  if (!plan.length) return null
  const doneCount = plan.filter((p) => p.status === 'completed').length
  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-indigo-200/80 bg-indigo-50/45 px-3 py-2 dark:border-indigo-500/30 dark:bg-indigo-950/20">
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-indigo-800 dark:text-indigo-200">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-indigo-500" />
          实时执行计划清单
        </span>
        <span className="font-mono text-[10.5px] opacity-80">
          {doneCount} / {plan.length}
        </span>
      </div>
      <ul className="space-y-1 text-xs">
        {plan.map((item, idx) => {
          const isDone = item.status === 'completed'
          const isRunning = item.status === 'in_progress'
          return (
            <li
              key={`${idx}-${item.content.slice(0, 20)}`}
              className="flex items-start gap-2 text-stone-700 dark:text-zinc-200"
            >
              {isDone ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
              ) : isRunning ? (
                <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-indigo-500" />
              ) : (
                <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full border border-stone-400/80 dark:border-zinc-500" />
              )}
              <span className={isDone ? 'line-through opacity-65' : ''}>
                {item.content}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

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
 * 旗舰单线程多模态对话画布（严格锁定视口滚动，彻底根治长文本撑爆/无法滚动问题）：
 * - min-h-0 overflow-hidden 强制独立内滚动，绝不使用会拖垮外层布局的 scrollIntoView()
 * - 超长用户输入 / 热交接上下文自动折叠为预览卡，一键「展开全文 / 收起」
 * - 悬浮轮次导航胶囊（↑ 上一轮 / ↓ 下一轮 / 回到顶部 / 回到最新），长对话跳转效率超越 AGY
 * - 支持「标准 / 宽屏」阅读宽度切换，充分利用大屏空间
 */
export function ChatPane({
  agentId,
  messages,
  isRunning,
  darkMode,
  wideMode,
  jumpToMessageId,
  onJumpHandled,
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
  onRespondApproval,
  onInspectTurnCheckpoint,
  onRewindTurnCheckpoint,
}: ChatPaneProps) {
  const activeMeta = getAgentMeta(agentId)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const nearBottomRef = useRef(true)

  const [showJumpBottom, setShowJumpBottom] = useState(false)
  const [showJumpTop, setShowJumpTop] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [auditMenuMsgId, setAuditMenuMsgId] = useState<string | null>(null)
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [confirmRewindCpId, setConfirmRewindCpId] = useState<string | null>(null)
  const [expandedUserMsgs, setExpandedUserMsgs] = useState<Record<string, boolean>>({})

  // 用户提问轮次索引，供悬浮「↑ 上一轮 / ↓ 下一轮」快速跳转
  const turnIds = useMemo(
    () => messages.filter((m) => m.role === 'user').map((m) => m.id),
    [messages],
  )

  const updateScrollIndicators = useCallback(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const distBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const isNearBottom = distBottom < 96
    nearBottomRef.current = isNearBottom
    setShowJumpBottom(!isNearBottom && el.scrollHeight > el.clientHeight + 80)
    setShowJumpTop(el.scrollTop > 320)
  }, [])

  // 用户主动向上滚轮时立即解除自动跟底，绝不和用户抢滚动条
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0) {
      nearBottomRef.current = false
    }
  }

  // 安全直控 scrollTop（绝不调用会意外滚动外层 overflow-hidden 的 scrollIntoView！）
  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollContainerRef.current
    if (!el) return
    nearBottomRef.current = true
    setShowJumpBottom(false)
    const dist = Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop)
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth && dist < 1200 ? 'smooth' : 'auto',
    })
  }, [])

  const scrollToTop = useCallback(() => {
    const el = scrollContainerRef.current
    if (!el) return
    nearBottomRef.current = false
    el.scrollTo({
      top: 0,
      behavior: el.scrollTop < 1200 ? 'smooth' : 'auto',
    })
  }, [])

  const scrollToMessageById = useCallback((msgId: string) => {
    const container = scrollContainerRef.current
    const target = msgRefs.current[msgId]
    if (!container || !target) return
    nearBottomRef.current = false
    const containerRect = container.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - 18
    container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' })
  }, [])

  // 响应来自右侧概览大纲的指定消息跳转
  useEffect(() => {
    if (!jumpToMessageId) return
    scrollToMessageById(jumpToMessageId)
    onJumpHandled?.()
  }, [jumpToMessageId, scrollToMessageById, onJumpHandled])

  // 仅当用户停留在底部附近时平滑跟随新流式输出
  useEffect(() => {
    if (!nearBottomRef.current) {
      updateScrollIndicators()
      return
    }
    const el = scrollContainerRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    updateScrollIndicators()
  }, [messages, updateScrollIndicators])

  const jumpTurn = (dir: -1 | 1) => {
    const container = scrollContainerRef.current
    if (!container || turnIds.length === 0) return
    const containerTop = container.getBoundingClientRect().top
    const positions = turnIds.map((id) => {
      const node = msgRefs.current[id]
      if (!node) return { id, delta: 0 }
      return { id, delta: node.getBoundingClientRect().top - containerTop }
    })
    if (dir === -1) {
      const prev = [...positions].reverse().find((p) => p.delta < -24)
      if (prev) scrollToMessageById(prev.id)
      else scrollToTop()
    } else {
      const next = positions.find((p) => p.delta > 40)
      if (next) scrollToMessageById(next.id)
      else scrollToBottom(true)
    }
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
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-[#0D0D10]">
      <div
        ref={scrollContainerRef}
        onScroll={updateScrollIndicators}
        onWheel={handleWheel}
        data-chat-scroll="true"
        className="scroll-smooth-pane min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6"
      >
        <div
          className={`mx-auto w-full transition-all ${
            wideMode ? 'max-w-none px-2' : 'max-w-4xl'
          }`}
        >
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
              <p className="mt-2 max-w-xl text-xs leading-relaxed text-stone-500 dark:text-zinc-400">
                支持全窗口拖拽图片/PDF/音视频/CSV、窗口级截屏红框标注、语音听写、输入{' '}
                <code className="rounded bg-stone-100 px-1 py-0.5 font-mono dark:bg-zinc-800">/</code> 调指令、
                <code className="rounded bg-stone-100 px-1 py-0.5 font-mono dark:bg-zinc-800">@</code> 引文件；
                支持左侧「自动化 / 插件 / 竞技场」与右侧「概览 / 审查 / 文件 / 终端 / 浏览器 / 子智能体 / 后台任务」。
              </p>

              <div className="mt-6 grid w-full max-w-3xl grid-cols-1 gap-2.5 sm:grid-cols-3">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => onPickQuickPrompt(item)}
                    className="flex flex-col justify-between rounded-xl border border-stone-200/90 bg-[#FAF9F7] p-3.5 text-left text-xs leading-relaxed text-stone-600 transition hover:border-stone-300 hover:bg-stone-100/80 hover:text-stone-900 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    <span>{item}</span>
                    <span className="mt-2.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-indigo-600 dark:text-indigo-400">
                      <Sparkles className="h-3 w-3" />
                      点击立即体验
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-6 pb-16">
              {messages.map((msg) => {
                if (msg.role === 'system_handoff') {
                  return (
                    <div
                      key={msg.id}
                      ref={(el) => {
                        msgRefs.current[msg.id] = el
                      }}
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

                // 用户消息（超长内容自动优雅折叠，绝不把 AI 回复顶出视野！）
                if (msg.role === 'user') {
                  const isEditing = editingMsgId === msg.id
                  const lineCount = msg.content.split(/\r?\n/).length
                  const isLongUserMsg = msg.content.length > 420 || lineCount > 9
                  const isExpanded = Boolean(expandedUserMsgs[msg.id])

                  return (
                    <div
                      key={msg.id}
                      ref={(el) => {
                        msgRefs.current[msg.id] = el
                      }}
                      className="group flex flex-col items-end gap-1.5"
                    >
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex max-w-[90%] flex-wrap justify-end gap-2">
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
                        <div className="w-full max-w-[90%] rounded-2xl border border-indigo-300 bg-white p-2.5 shadow-xs dark:border-indigo-500/40 dark:bg-zinc-900">
                          <textarea
                            rows={4}
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            className="w-full resize-y bg-transparent text-sm outline-none dark:text-zinc-100"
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
                          <div
                            className={`relative rounded-2xl rounded-tr-md bg-stone-100 px-4 py-2.5 text-[14px] leading-relaxed text-stone-900 dark:bg-zinc-800 dark:text-zinc-100 ${
                              wideMode ? 'max-w-[92%]' : 'max-w-[86%]'
                            }`}
                          >
                            <div
                              className={`whitespace-pre-wrap break-words ${
                                isLongUserMsg && !isExpanded
                                  ? 'max-h-44 overflow-hidden'
                                  : ''
                              }`}
                            >
                              {msg.content}
                            </div>

                            {isLongUserMsg && !isExpanded && (
                              <div className="pointer-events-none absolute inset-x-0 bottom-8 h-12 bg-gradient-to-t from-stone-100 to-transparent dark:from-zinc-800" />
                            )}

                            {isLongUserMsg && (
                              <div className="mt-2 flex items-center justify-between border-t border-stone-200/80 pt-1.5 text-[11px] dark:border-zinc-700">
                                <span className="text-stone-400">
                                  长文本（{msg.content.length} 字 · {lineCount} 行）
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedUserMsgs((prev) => ({
                                      ...prev,
                                      [msg.id]: !isExpanded,
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-indigo-600 hover:bg-stone-200/70 dark:text-indigo-400 dark:hover:bg-zinc-700"
                                >
                                  {isExpanded ? (
                                    <>
                                      <ChevronUp className="h-3 w-3" />
                                      收起
                                    </>
                                  ) : (
                                    <>
                                      <ChevronDown className="h-3 w-3" />
                                      展开全文
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      )}

                      {!isEditing && !isRunning && (
                        <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
                          >
                            {copiedId === msg.id ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            复制
                          </button>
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
                  <div
                    key={msg.id}
                    ref={(el) => {
                      msgRefs.current[msg.id] = el
                    }}
                    className="group flex flex-col gap-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${msgAgent.dotClass}`} />
                        <span className="text-xs font-semibold text-stone-800 dark:text-zinc-200">
                          {msgAgent.name}
                        </span>
                        {msg.model && (
                          <span
                            title={`本轮实际调用模型：${msg.model}`}
                            className="rounded-md border border-stone-200/80 bg-stone-50 px-1.5 py-0.2 font-mono text-[10px] font-medium text-stone-500 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-400"
                          >
                            {msg.model}
                          </span>
                        )}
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

                    <div className="min-w-0 pl-4">
                      {msg.plan && msg.plan.length > 0 && (
                        <PlanChecklistCard plan={msg.plan} />
                      )}

                      {msg.steps && msg.steps.length > 0 && (
                        <StepsAccordion steps={msg.steps} />
                      )}

                      {/* 交互式工具审批卡片（受控可写模式下写文件/跑命令前由用户确认 允许 / 本轮全部允许 / 拒绝） */}
                      {msg.approvals && msg.approvals.length > 0 && (
                        <div className="mb-3 space-y-2">
                          {msg.approvals.map((appr) => {
                            const isPending = appr.status === 'pending'
                            return (
                              <div
                                key={appr.id}
                                className={`rounded-xl border p-3 text-xs ${
                                  isPending
                                    ? 'border-amber-300 bg-amber-50/75 dark:border-amber-500/40 dark:bg-amber-950/25'
                                    : appr.status === 'deny'
                                      ? 'border-rose-200 bg-rose-50/50 dark:border-rose-500/30 dark:bg-rose-950/20'
                                      : 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-500/30 dark:bg-emerald-950/20'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 font-semibold text-stone-900 dark:text-zinc-100">
                                    <ShieldAlert
                                      className={`h-4 w-4 ${
                                        isPending
                                          ? 'text-amber-600'
                                          : appr.status === 'deny'
                                            ? 'text-rose-500'
                                            : 'text-emerald-600'
                                      }`}
                                    />
                                    <span>请求工具授权：{appr.toolName}</span>
                                    <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-normal text-stone-500 dark:bg-zinc-900 dark:text-zinc-400">
                                      {appr.risk === 'exec' ? '终端命令' : '文件写入'}
                                    </span>
                                  </div>
                                  {!isPending && (
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                        appr.status === 'deny'
                                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                                      }`}
                                    >
                                      {appr.status === 'deny'
                                        ? '✕ 已拒绝'
                                        : appr.status === 'approve_session'
                                          ? '✓ 已允许（本轮自动放行）'
                                          : '✓ 已允许'}
                                    </span>
                                  )}
                                </div>

                                <div className="mt-1.5 text-stone-700 dark:text-zinc-200">
                                  {appr.summary}
                                </div>

                                {appr.argsPreview && (
                                  <pre className="mt-2 max-h-36 overflow-auto rounded-lg bg-white/90 p-2 font-mono text-[11px] text-stone-700 ring-1 ring-stone-200/80 dark:bg-zinc-950 dark:text-zinc-300 dark:ring-zinc-800">
                                    {appr.argsPreview}
                                  </pre>
                                )}

                                {isPending && onRespondApproval && (
                                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => onRespondApproval(appr.id, 'approve')}
                                      className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-white transition hover:bg-emerald-700"
                                    >
                                      允许本次
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onRespondApproval(appr.id, 'approve_session')
                                      }
                                      className="rounded-lg border border-emerald-300 bg-white px-3 py-1 font-medium text-emerald-700 transition hover:bg-emerald-50 dark:border-emerald-500/40 dark:bg-zinc-900 dark:text-emerald-300"
                                    >
                                      本轮全部允许
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onRespondApproval(appr.id, 'deny')}
                                      className="rounded-lg border border-rose-200 bg-white px-3 py-1 font-medium text-rose-600 transition hover:bg-rose-50 dark:border-rose-500/30 dark:bg-zinc-900 dark:text-rose-300"
                                    >
                                      拒绝
                                    </button>
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {msg.content ? (
                        <div className="min-w-0">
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

                      {/* 轮后文件改动时光机胶囊 */}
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
        </div>
      </div>

      {/* 超越 AGY 的长对话悬浮快速跳转条（配合底部 pb-16 留白，绝不遮挡最后一行正文） */}
      {(showJumpBottom || showJumpTop || turnIds.length >= 2) && messages.length > 0 && (
        <div className="pointer-events-none absolute right-5 bottom-2.5 z-10 flex items-center gap-1.5">
          {turnIds.length >= 2 && (
            <div className="pointer-events-auto inline-flex items-center rounded-full border border-stone-200/90 bg-white/95 p-0.5 text-[11px] text-stone-600 shadow-md backdrop-blur-xs dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-300">
              <button
                type="button"
                onClick={() => jumpTurn(-1)}
                title="跳到上一轮提问"
                className="inline-flex items-center gap-0.5 rounded-full px-2 py-1 hover:bg-stone-100 dark:hover:bg-zinc-800"
              >
                <ChevronUp className="h-3.5 w-3.5" />
                上一轮
              </button>
              <span className="h-3 w-px bg-stone-200 dark:bg-zinc-700" />
              <button
                type="button"
                onClick={() => jumpTurn(1)}
                title="跳到下一轮提问"
                className="inline-flex items-center gap-0.5 rounded-full px-2 py-1 hover:bg-stone-100 dark:hover:bg-zinc-800"
              >
                下一轮
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {showJumpTop && (
            <button
              type="button"
              onClick={scrollToTop}
              title="快速回到对话顶部"
              className="pointer-events-auto inline-flex h-7 w-7 items-center justify-center rounded-full border border-stone-200/90 bg-white/95 text-stone-600 shadow-md backdrop-blur-xs transition hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-300"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
          )}

          {showJumpBottom && (
            <button
              type="button"
              onClick={() => scrollToBottom(true)}
              className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white/95 px-3 py-1 text-xs font-medium text-indigo-700 shadow-md backdrop-blur-xs transition hover:bg-indigo-50 dark:border-indigo-500/40 dark:bg-zinc-900/95 dark:text-indigo-300"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              回到最新
            </button>
          )}
        </div>
      )}
    </section>
  )
}
