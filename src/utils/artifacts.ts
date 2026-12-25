import type { ArtifactItem, ChatMessage } from '../types'

/**
 * 从 AI 的 Markdown 回复中自动提取可交互/可预览的 Artifact
 * 支持：HTML 交互页、SVG 矢量图、Mermaid 流程图、以及较长的代码块
 */
export function extractArtifactsFromMarkdown(
  markdown: string,
  sourceMessageId?: string,
): ArtifactItem[] {
  if (!markdown) return []
  const items: ArtifactItem[] = []
  const fenceRegex = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g
  let match: RegExpExecArray | null
  let index = 0

  while ((match = fenceRegex.exec(markdown)) !== null) {
    const rawLang = (match[1] || '').toLowerCase().trim()
    const code = match[2].trim()
    if (!code) continue
    index++

    let kind: ArtifactItem['kind'] = 'code'
    let title = `代码片段 #${index} (${rawLang || 'text'})`

    if (rawLang === 'mermaid') {
      kind = 'mermaid'
      title = `Mermaid 图表 #${index}`
    } else if (rawLang === 'svg' || (rawLang === 'xml' && code.startsWith('<svg'))) {
      kind = 'svg'
      title = `SVG 矢量图 #${index}`
    } else if (
      rawLang === 'html' ||
      (rawLang === '' && /<!doctype html|<html|<body|<div/i.test(code))
    ) {
      kind = 'html'
      const titleMatch = code.match(/<title>([^<]+)<\/title>/i)
      title = titleMatch ? titleMatch[1].trim() : `交互网页预览 #${index}`
    } else if (rawLang === 'markdown' || rawLang === 'md') {
      kind = 'markdown'
      title = `Markdown 文档 #${index}`
    } else if (code.split('\n').length < 4) {
      // 过短的单行命令片段不占 Artifact 列表
      continue
    }

    items.push({
      id: `${sourceMessageId || 'msg'}-art-${index}`,
      title,
      kind,
      language: rawLang || 'text',
      code,
      sourceMessageId,
    })
  }

  return items
}

export function extractThreadArtifacts(messages: ChatMessage[]): ArtifactItem[] {
  const all: ArtifactItem[] = []
  for (const msg of messages) {
    if (msg.role !== 'assistant' || !msg.content) continue
    all.push(...extractArtifactsFromMarkdown(msg.content, msg.id))
  }
  return all.reverse()
}
