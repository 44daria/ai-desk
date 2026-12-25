import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import mermaid from 'mermaid'
import { Check, Copy, Eye, Sparkles, Loader2 } from 'lucide-react'
import type { ArtifactItem } from '../types'

// 模块级常量插件数组：避免每次流式 delta 渲染都重建 react-markdown 的 unified 解析管线
const REMARK_PLUGINS = [remarkGfm, remarkMath]
const REHYPE_PLUGINS_FULL = [
  rehypeKatex,
  [rehypeHighlight, { detect: true, ignoreMissing: true }] as [
    typeof rehypeHighlight,
    { detect: boolean; ignoreMissing: boolean },
  ],
]
const REHYPE_PLUGINS_STREAM_FAST = [rehypeKatex]

let lastMermaidDark: boolean | null = null

function ensureMermaid(darkMode: boolean) {
  if (lastMermaidDark === darkMode) return
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: darkMode ? 'dark' : 'neutral',
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif',
  })
  lastMermaidDark = darkMode
}

function MermaidDiagram({
  code,
  darkMode,
  isStreaming,
  onOpenArtifact,
}: {
  code: string
  darkMode: boolean
  isStreaming?: boolean
  onOpenArtifact?: (artifact: ArtifactItem) => void
}) {
  const reactId = useId().replace(/:/g, '_')
  const [svg, setSvg] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const lastValidSvgRef = useRef<string>('')

  // 防闪烁机制：流式生成期间使用防抖，并在语法尚未闭合时保持上一次有效图形或优雅占位，绝不闪红报错
  useEffect(() => {
    let cancelled = false
    const delay = isStreaming ? 380 : 30

    const timer = setTimeout(() => {
      ensureMermaid(darkMode)
      const id = `mmd_${reactId}_${Date.now()}`
      mermaid
        .render(id, code)
        .then((res) => {
          if (!cancelled) {
            lastValidSvgRef.current = res.svg
            setSvg(res.svg)
            setError(null)
          }
        })
        .catch((err) => {
          if (!cancelled) {
            if (isStreaming) {
              // 流式未闭合时不显示红色错误
              setError(null)
            } else {
              setError(err instanceof Error ? err.message : 'Mermaid 语法未能渲染')
            }
          }
        })
    }, delay)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [code, darkMode, isStreaming, reactId])

  const displaySvg = svg || lastValidSvgRef.current

  return (
    <div className="my-3 min-w-0 max-w-full overflow-hidden rounded-xl border border-stone-200/90 bg-stone-50/70 dark:border-zinc-800 dark:bg-zinc-900/70">
      <div className="flex items-center justify-between border-b border-stone-200/70 px-3 py-1.5 text-[11px] text-stone-500 dark:border-zinc-800 dark:text-zinc-400">
        <span className="inline-flex items-center gap-1.5 font-medium">
          {isStreaming ? (
            <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />
          ) : (
            <Sparkles className="h-3 w-3 text-indigo-500" />
          )}
          Mermaid 交互图表
        </span>
        {onOpenArtifact && !isStreaming && (
          <button
            type="button"
            onClick={() =>
              onOpenArtifact({
                id: `mmd-${reactId}`,
                title: 'Mermaid 图表',
                kind: 'mermaid',
                language: 'mermaid',
                code,
              })
            }
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-indigo-600 transition hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/15"
          >
            <Eye className="h-3 w-3" />
            放大预览 / 导出 SVG
          </button>
        )}
      </div>
      {error && !displaySvg ? (
        <pre className="m-0 max-w-full overflow-x-auto p-3 font-mono text-xs text-stone-600 dark:text-zinc-400">
          {code}
        </pre>
      ) : displaySvg ? (
        <div
          className="flex max-w-full justify-center overflow-x-auto bg-white p-4 dark:bg-zinc-950"
          dangerouslySetInnerHTML={{ __html: displaySvg }}
        />
      ) : (
        <div className="flex items-center gap-2 p-4 text-xs text-stone-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>{isStreaming ? '正在接收图表结构…' : '正在渲染图表…'}</span>
        </div>
      )}
    </div>
  )
}

function CodeBlockCard({
  language,
  code,
  children,
  onOpenArtifact,
}: {
  language: string
  code: string
  children: React.ReactNode
  onOpenArtifact?: (artifact: ArtifactItem) => void
}) {
  const [copied, setCopied] = useState(false)
  const canPreviewLive =
    language === 'html' ||
    language === 'svg' ||
    (language === 'xml' && code.trim().startsWith('<svg'))

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      // ignore
    }
  }

  return (
    <div className="my-2.5 min-w-0 max-w-full overflow-hidden rounded-xl border border-stone-200/90 bg-stone-50/80 dark:border-zinc-800 dark:bg-zinc-900/80">
      <div className="flex items-center justify-between border-b border-stone-200/70 px-3 py-1.5 text-[11px] text-stone-500 dark:border-zinc-800 dark:text-zinc-400">
        <span className="font-mono uppercase tracking-wide">
          {language || 'code'}
        </span>
        <div className="flex items-center gap-1.5">
          {onOpenArtifact && (canPreviewLive || code.split('\n').length >= 6) && (
            <button
              type="button"
              onClick={() =>
                onOpenArtifact({
                  id: `art-${Date.now()}`,
                  title: canPreviewLive
                    ? `${language.toUpperCase()} 实时预览`
                    : `代码 (${language || 'text'})`,
                  kind:
                    language === 'html'
                      ? 'html'
                      : language === 'svg' || code.trim().startsWith('<svg')
                        ? 'svg'
                        : 'code',
                  language: language || 'text',
                  code,
                })
              }
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-indigo-600 transition hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/15"
            >
              <Eye className="h-3 w-3" />
              {canPreviewLive ? '沙箱实时预览' : '在右侧打开'}
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition hover:bg-stone-200/70 hover:text-stone-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            {copied ? (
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
        </div>
      </div>
      <pre className="m-0 max-w-full overflow-x-auto p-3.5 font-mono text-[12.5px] leading-relaxed">
        {children}
      </pre>
    </div>
  )
}

interface MarkdownRendererProps {
  content: string
  darkMode: boolean
  isStreaming?: boolean
  onOpenArtifact?: (artifact: ArtifactItem) => void
}

/**
 * 多模态富文本渲染器：
 * - 安全拦截外部链接，仅通过白名单 shell:openExternal 用系统浏览器打开
 * - 流式 Mermaid 防闪烁渲染
 * - KaTeX 数学公式 + 语法高亮 + HTML/SVG Artifact 一键预览
 */
export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  darkMode,
  isStreaming = false,
  onOpenArtifact,
}: MarkdownRendererProps) {
  // 长文流式生成期间跳过全量语法自动嗅探，结束瞬间自动补全全量语法高亮，杜绝长代码卡顿
  const rehypePlugins =
    isStreaming && content.length > 3500
      ? REHYPE_PLUGINS_STREAM_FAST
      : REHYPE_PLUGINS_FULL

  const components = useMemo<Components>(
    () => ({
      a({ href, children }) {
        const isFileLink = Boolean(href && /^file:\/\//i.test(href))
        const decodedFileTitle = isFileLink && href
          ? `点击在系统资源管理器定位：${decodeURIComponent(href.replace(/^file:\/\/\/?/i, ''))}`
          : href
        return (
          <a
            href={href}
            onClick={(e) => {
              e.preventDefault()
              if (!href) return
              if (/^https?:\/\//i.test(href)) {
                void window.aiDesk?.openExternalUrl(href)
              } else if (/^file:\/\//i.test(href)) {
                void window.aiDesk?.revealInExplorer(href)
              }
            }}
            title={decodedFileTitle}
            className={
              isFileLink
                ? 'cursor-pointer font-mono text-[12.5px] text-sky-700 underline decoration-sky-400/60 underline-offset-2 hover:text-sky-600 dark:text-sky-300 dark:hover:text-sky-200'
                : undefined
            }
          >
            {children}
          </a>
        )
      },
      table({ children, ...props }) {
        return (
          <div className="my-3 max-w-full overflow-x-auto rounded-lg border border-stone-200/80 dark:border-zinc-800">
            <table className="!my-0 min-w-full border-collapse" {...props}>
              {children}
            </table>
          </div>
        )
      },
      th({ children, ...props }) {
        return (
          <th className="whitespace-nowrap px-3 py-2 text-left font-semibold" {...props}>
            {children}
          </th>
        )
      },
      td({ children, ...props }) {
        return (
          <td className="min-w-[6rem] px-3 py-2 align-top" {...props}>
            {children}
          </td>
        )
      },
      pre({ children }) {
        return <>{children}</>
      },
      code({ className, children, ...props }) {
        const match = /language-([a-zA-Z0-9_-]+)/.exec(className || '')
        const rawText = extractText(children).replace(/\n$/, '')
        const isBlock = Boolean(match) || rawText.includes('\n')

        if (!isBlock) {
          return (
            <code
              className="break-words rounded-md bg-stone-100 px-1.5 py-0.5 font-mono text-[12.5px] text-stone-800 dark:bg-zinc-800 dark:text-zinc-200"
              {...props}
            >
              {children}
            </code>
          )
        }

        const lang = match?.[1]?.toLowerCase() || ''
        if (lang === 'mermaid') {
          return (
            <MermaidDiagram
              code={rawText}
              darkMode={darkMode}
              isStreaming={isStreaming}
              onOpenArtifact={onOpenArtifact}
            />
          )
        }

        return (
          <CodeBlockCard
            language={lang}
            code={rawText}
            onOpenArtifact={onOpenArtifact}
          >
            <code className={className} {...props}>
              {children}
            </code>
          </CodeBlockCard>
        )
      },
    }),
    [darkMode, isStreaming, onOpenArtifact],
  )

  return (
    <div className="ai-prose min-w-0 max-w-full overflow-x-hidden break-words text-stone-800 dark:text-zinc-200">
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={rehypePlugins}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (node && typeof node === 'object' && 'props' in node) {
    return extractText(
      (node as { props?: { children?: React.ReactNode } }).props?.children,
    )
  }
  return ''
}
