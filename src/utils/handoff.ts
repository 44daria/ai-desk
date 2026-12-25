import type { AgentId, ChatMessage, Thread } from '../types'
import { getAgentMeta } from '../types'

/**
 * 生成跨 AI 热交接（Mid-Thread Handoff）摘要包：
 * 当一个 CLI 撞额度墙、卡住或你想换另一个模型接着干时，自动把前文核心上下文压缩传给新 AI
 */
export function buildHandoffPrompt(params: {
  fromAgent: AgentId
  toAgent: AgentId
  messages: ChatMessage[]
  workspace: string
  changedFiles?: string[]
  userContinuation?: string
}): string {
  const fromMeta = getAgentMeta(params.fromAgent)
  const toMeta = getAgentMeta(params.toAgent)

  const recentTurns = params.messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-8)
    .map((m, idx) => {
      const speaker =
        m.role === 'user' ? '用户' : getAgentMeta(m.agentId || params.fromAgent).shortLabel
      const body =
        m.content.length > 900
          ? `${m.content.slice(0, 900)}\n...(已截断，原文共 ${m.content.length} 字)`
          : m.content
      return `### 片段 ${idx + 1} (${speaker})\n${body || '(无文本输出)'}`
    })
    .join('\n\n')

  const filesSection =
    params.changedFiles && params.changedFiles.length > 0
      ? `\n当前工作区发生变动的文件：\n${params.changedFiles.map((f) => `- ${f}`).join('\n')}\n`
      : ''

  return [
    `[AI Desk 跨智能体无缝交接包]`,
    `你（${toMeta.name}）正在接手 ${fromMeta.name} 在工作目录 \`${params.workspace}\` 中未完成的任务。`,
    filesSection,
    `以下是此前对话的核心上下文：`,
    recentTurns || '（暂无历史消息）',
    '',
    params.userContinuation?.trim()
      ? `用户最新的继续指令：\n${params.userContinuation.trim()}`
      : `请先用 2~3 句话确认你已承接上述上下文并明确当前状态，然后直接继续推进下一步。`,
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * 构造同行交叉审稿（Peer Audit）提示词：让第二位只读 AI 严格审阅回答或代码 Diff
 */
export function buildPeerAuditPrompt(params: {
  authorAgent: AgentId
  userQuestion: string
  assistantAnswer: string
  gitDiff?: string
}): string {
  const authorMeta = getAgentMeta(params.authorAgent)
  const diffBlock = params.gitDiff
    ? `\n### 当前工作区实际 Git Diff\n\`\`\`diff\n${params.gitDiff.slice(0, 8000)}\n\`\`\`\n`
    : ''

  return [
    `[Peer Audit · 只读同行交叉审稿]`,
    `请你扮演严苛的独立架构审稿人（只读分析，不要修改任何文件），审查 ${authorMeta.name} 对用户问题的回答。`,
    '',
    `### 用户原问题`,
    params.userQuestion || '（结合下方回答判断）',
    '',
    `### ${authorMeta.name} 的回答`,
    params.assistantAnswer.slice(0, 6000),
    diffBlock,
    `请用极简、高信息密度输出审查报告：`,
    `1. **总体裁决**：通过 / 有条件通过 / 存在严重缺陷`,
    `2. **核心漏洞与盲点**（按 P0/P1/P2 分级，若没有则明确说明）`,
    `3. **更优改进建议**（可直接执行的 1~3 条具体改法）`,
  ].join('\n')
}

/**
 * 构造多模型综合裁决（Arena Council Judge）提示词：
 * 让裁决 AI 阅读全部参赛 AI 的回答（及隔离编码 Diff），提炼共识、指出分歧并融合出最优最终版
 */
export function buildCouncilJudgePrompt(params: {
  question: string
  entries: Array<{ agentId: AgentId; answer: string; diff?: string }>
}): string {
  const blocks = params.entries
    .map((e, i) => {
      const meta = getAgentMeta(e.agentId)
      const diffPart = e.diff?.trim()
        ? `\n#### ${meta.shortLabel} 产生的代码 Diff\n\`\`\`diff\n${e.diff.slice(0, 4500)}\n\`\`\``
        : ''
      return `### 选手 ${i + 1}：${meta.name} (${meta.shortLabel})\n${e.answer.slice(0, 4500)}${diffPart}`
    })
    .join('\n\n---\n\n')

  return [
    `[AI Desk · 多模型综合裁决（Council Judge · 只读分析）]`,
    `请对比以下多位本地 AI 对同一问题的独立作答，输出高信息密度的裁决与融合方案：`,
    '',
    `### 原始问题`,
    params.question,
    '',
    blocks,
    '',
    `请严格按以下 4 部分输出：`,
    `1. **综合胜出与评分对比表**（准确性 / 完整性 / 可执行性 / 简洁度）`,
    `2. **核心共识与关键分歧**（谁漏掉了关键边界或存在事实/代码错误）`,
    `3. **融合最优终版方案**（直接吸收各家所长、剔除各自缺陷，给出可直接落地的最终答案）`,
  ].join('\n')
}

/**
 * 把整条会话导出成干净漂亮的 Markdown 笔记
 */
export function serializeThreadToMarkdown(thread: Thread): string {
  const agentMeta = getAgentMeta(thread.agentId)
  const lines = [
    `# ${thread.title}`,
    '',
    `- **主力 AI**：${agentMeta.name}`,
    `- **工作目录**：\`${thread.workspace}\``,
    `- **导出时间**：${new Date().toLocaleString()}`,
    '',
    '---',
    '',
  ]

  for (const msg of thread.messages) {
    if (msg.role === 'system_handoff') {
      lines.push(`> 🔄 ${msg.content}`, '')
      continue
    }
    const label =
      msg.role === 'user'
        ? '## 👤 用户'
        : `## ✨ ${getAgentMeta(msg.agentId || thread.agentId).name}`
    lines.push(label, '')
    if (msg.attachments && msg.attachments.length > 0) {
      lines.push(
        `> 附件：${msg.attachments.map((a) => `\`${a.name}\``).join('、')}`,
        '',
      )
    }
    lines.push(msg.content || '*(空)*', '')
    if (msg.audits && msg.audits.length > 0) {
      for (const audit of msg.audits) {
        lines.push(
          `### 🔍 ${getAgentMeta(audit.reviewerAgentId).shortLabel} 同行交叉审稿`,
          '',
          audit.content,
          '',
        )
      }
    }
  }

  return lines.join('\n')
}
