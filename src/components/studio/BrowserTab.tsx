import { useEffect, useId, useMemo, useRef, useState } from 'react'
import mermaid from 'mermaid'
import {
  Globe,
  Sparkles,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  ExternalLink,
  Camera,
  Eye,
  Code2,
  Copy,
  Check,
  Save,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
} from 'lucide-react'
import type { ArtifactItem, AttachmentItem } from '../../types'
import { MarkdownRenderer } from '../MarkdownRenderer'

interface BrowserTabProps {
  workspace: string
  darkMode: boolean
  artifacts: ArtifactItem[]
  selectedArtifactId: string | null
  onSelectArtifact: (id: string) => void
  onAttachCaptured: (att: AttachmentItem) => void
  onNotifyToast: (msg: string) => void
  onWorkspaceMutated: () => void
}

const OFFLINE_ARTIFACT_CSP =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;">`

/**
 * 为 AI 生成的 HTML 强制注入离线 CSP（禁止任何外连 fetch/img/WS 数据泄露，同时允许本地交互 JS 流畅运行）
 */
function buildHardenedHtmlSrcDoc(rawHtml: string): string {
  const trimmed = rawHtml.trim()
  if (/<head[^>]*>/i.test(trimmed)) {
    return trimmed.replace(/<head([^>]*)>/i, `<head$1>\n${OFFLINE_ARTIFACT_CSP}`)
  }
  if (/<html[^>]*>/i.test(trimmed)) {
    return trimmed.replace(
      /<html([^>]*)>/i,
      `<html$1><head>${OFFLINE_ARTIFACT_CSP}</head>`,
    )
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${OFFLINE_ARTIFACT_CSP}<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:16px;}</style></head><body>${trimmed}</body></html>`
}

/**
 * 严格提取 <svg>...</svg> 并在零脚本沙箱 (sandbox="") 中居中展示，拒绝任意非 SVG HTML 负载
 */
function buildHardenedSvgSrcDoc(rawCode: string): string | null {
  const match = rawCode.match(/<svg[\s\S]*?<\/svg>/i)
  if (!match) return null
  return `<!doctype html><html><head><meta charset="utf-8" />${OFFLINE_ARTIFACT_CSP}<style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#fff;overflow:auto;}svg{max-width:100%;height:auto;}</style></head><body>${match[0]}</body></html>`
}

function suggestFilename(art: ArtifactItem): string {
  const extMap: Record<ArtifactItem['kind'], string> = {
    html: 'preview.html',
    svg: 'diagram.svg',
    mermaid: 'diagram.mmd',
    markdown: 'note.md',
    code: art.language ? `snippet.${art.language}` : 'snippet.txt',
  }
  return `artifacts/${extMap[art.kind]}`
}

/**
 * 「浏览器」工作台：
 * 1. Artifact 离线安全沙箱（HTML 强 CSP 隔离、SVG 零脚本隔离、Mermaid 缩放与 SVG 导出、一键保存到工作区）
 * 2. 内置实时预览浏览器（支持 http://localhost:xxxx 与网页安全预览、前进后退刷新、1 键截屏发给 AI）
 */
export function BrowserTab({
  workspace,
  darkMode,
  artifacts,
  selectedArtifactId,
  onSelectArtifact,
  onAttachCaptured,
  onNotifyToast,
  onWorkspaceMutated,
}: BrowserTabProps) {
  const [subTab, setSubTab] = useState<'artifact' | 'web'>(
    artifacts.length > 0 ? 'artifact' : 'web',
  )

  // Artifact 预览状态
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview')
  const [zoom, setZoom] = useState(100)
  const [copied, setCopied] = useState(false)
  const [savePath, setSavePath] = useState('')
  const [showSaveBar, setShowSaveBar] = useState(false)
  const [mermaidSvg, setMermaidSvg] = useState('')
  const mmdId = useId().replace(/:/g, '_')

  // 内置浏览器状态
  const [urlInput, setUrlInput] = useState('http://localhost:5173')
  const [activeUrl, setActiveUrl] = useState('http://localhost:5173')
  const webviewRef = useRef<HTMLElement | null>(null)

  const activeArtifact = useMemo(() => {
    if (!artifacts.length) return null
    return artifacts.find((a) => a.id === selectedArtifactId) || artifacts[0]
  }, [artifacts, selectedArtifactId])

  useEffect(() => {
    if (selectedArtifactId && artifacts.some((a) => a.id === selectedArtifactId)) {
      setSubTab('artifact')
    }
  }, [selectedArtifactId, artifacts])

  // 为 Mermaid Artifact 渲染独立可缩放/可导出 SVG
  useEffect(() => {
    if (!activeArtifact || activeArtifact.kind !== 'mermaid') {
      setMermaidSvg('')
      return
    }
    let cancelled = false
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: darkMode ? 'dark' : 'neutral',
    })
    mermaid
      .render(`studio_mmd_${mmdId}_${Date.now()}`, activeArtifact.code)
      .then((res) => {
        if (!cancelled) setMermaidSvg(res.svg)
      })
      .catch(() => {
        if (!cancelled) setMermaidSvg('')
      })
    return () => {
      cancelled = true
    }
  }, [activeArtifact, darkMode, mmdId])

  const navigateTo = (raw: string) => {
    let next = raw.trim()
    if (!next) return
    if (!/^https?:\/\//i.test(next)) {
      next = next.startsWith('localhost') || /^\d+\.\d+/.test(next)
        ? `http://${next}`
        : `https://${next}`
    }
    setUrlInput(next)
    setActiveUrl(next)
  }

  const handleWebviewAction = (action: 'back' | 'forward' | 'reload') => {
    const wv = webviewRef.current as
      | (HTMLElement & {
          goBack?: () => void
          goForward?: () => void
          reload?: () => void
        })
      | null
    if (!wv) return
    if (action === 'back') wv.goBack?.()
    else if (action === 'forward') wv.goForward?.()
    else wv.reload?.()
  }

  const handleCaptureBrowser = async () => {
    const wv = webviewRef.current as
      | (HTMLElement & {
          capturePage?: () => Promise<{ toDataURL: () => string }>
        })
      | null
    if (!window.aiDesk) return
    try {
      if (wv?.capturePage) {
        const img = await wv.capturePage()
        const att = await window.aiDesk.saveAttachmentDataUrl({
          dataUrl: img.toDataURL(),
          name: `网页预览-${Date.now()}.png`,
          mimeType: 'image/png',
        })
        onAttachCaptured(att)
        onNotifyToast('已将当前预览网页截图附加到提问框！')
        return
      }
      const fallback = await window.aiDesk.captureScreen()
      if (fallback) {
        onAttachCaptured(fallback)
        onNotifyToast('已截取屏幕附加到提问框')
      }
    } catch {
      onNotifyToast('网页截屏失败，请改用输入框的「截屏/窗口」按钮')
    }
  }

  const handleSaveArtifact = async () => {
    if (!activeArtifact || !workspace || !window.aiDesk) return
    const targetRel = (savePath || suggestFilename(activeArtifact)).trim()
    try {
      await window.aiDesk.saveWorkspaceFile(workspace, targetRel, activeArtifact.code)
      setShowSaveBar(false)
      onWorkspaceMutated()
      onNotifyToast(`已保存到工作区：${targetRel}`)
    } catch (err) {
      onNotifyToast(err instanceof Error ? err.message : '保存失败')
    }
  }

  const handleDownloadSvg = () => {
    const svgContent =
      activeArtifact?.kind === 'mermaid'
        ? mermaidSvg
        : activeArtifact?.code.match(/<svg[\s\S]*?<\/svg>/i)?.[0] || ''
    if (!svgContent) return
    const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${activeArtifact?.kind === 'mermaid' ? 'mermaid-diagram' : 'vector'}.svg`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 二级切换：Artifact 沙箱 vs 实时预览浏览器 */}
      <div className="flex shrink-0 items-center justify-between border-b border-stone-200/80 px-3 py-2 dark:border-zinc-800">
        <div className="inline-flex rounded-xl bg-stone-200/60 p-0.5 text-xs dark:bg-zinc-900">
          <button
            type="button"
            onClick={() => setSubTab('artifact')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
              subTab === 'artifact'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
            Artifact 沙箱
            {artifacts.length > 0 && (
              <span className="rounded-full bg-indigo-50 px-1.5 text-[10px] text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
                {artifacts.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('web')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
              subTab === 'web'
                ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400'
            }`}
          >
            <Globe className="h-3.5 w-3.5 text-sky-500" />
            实时预览浏览器
          </button>
        </div>
      </div>

      {subTab === 'artifact' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
          {!activeArtifact ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-stone-200/80 bg-white p-6 text-center dark:border-zinc-800 dark:bg-zinc-900/50">
              <Sparkles className="mb-2 h-7 w-7 text-indigo-500/80" />
              <div className="text-sm font-semibold text-stone-800 dark:text-zinc-100">
                Artifact 离线安全预览沙箱
              </div>
              <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-stone-500 dark:text-zinc-400">
                AI 回复中的 HTML 交互页面、SVG 矢量图、Mermaid 架构图与代码块会自动出现在这里，支持离线安全渲染、缩放导出与一键保存到工作区。
              </p>
            </div>
          ) : (
            <>
              {/* 多 Artifact 切换 + 操作栏 */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                {artifacts.length > 1 ? (
                  <select
                    value={activeArtifact.id}
                    onChange={(e) => onSelectArtifact(e.target.value)}
                    className="max-w-44 truncate rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-medium text-stone-700 outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    {artifacts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="truncate text-xs font-semibold text-stone-800 dark:text-zinc-100">
                    {activeArtifact.title}
                  </span>
                )}

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setViewMode((m) => (m === 'preview' ? 'code' : 'preview'))}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    {viewMode === 'preview' ? (
                      <>
                        <Code2 className="h-3 w-3" />
                        源码
                      </>
                    ) : (
                      <>
                        <Eye className="h-3 w-3" />
                        预览
                      </>
                    )}
                  </button>

                  {(activeArtifact.kind === 'svg' || activeArtifact.kind === 'mermaid') &&
                    viewMode === 'preview' && (
                      <button
                        type="button"
                        onClick={handleDownloadSvg}
                        title="导出 SVG 文件"
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                      >
                        <Download className="h-3 w-3" />
                        SVG
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={() => {
                      setSavePath(suggestFilename(activeArtifact))
                      setShowSaveBar((v) => !v)
                    }}
                    title="直接保存到当前工作区"
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium text-indigo-600 hover:bg-indigo-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-indigo-400"
                  >
                    <Save className="h-3 w-3" />
                    保存
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(activeArtifact.code)
                      setCopied(true)
                      setTimeout(() => setCopied(false), 1400)
                    }}
                    className="rounded-lg border border-stone-200 bg-white p-1 text-stone-500 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              {/* 保存到工作区条 */}
              {showSaveBar && (
                <div className="flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/50 p-2 dark:border-indigo-500/30 dark:bg-indigo-950/20">
                  <input
                    type="text"
                    value={savePath}
                    onChange={(e) => setSavePath(e.target.value)}
                    placeholder="相对路径（如 artifacts/demo.html）"
                    className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-xs outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveArtifact()}
                    className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    写入目录
                  </button>
                </div>
              )}

              {/* SVG / Mermaid 缩放控制条 */}
              {viewMode === 'preview' &&
                (activeArtifact.kind === 'svg' || activeArtifact.kind === 'mermaid') && (
                  <div className="flex items-center justify-end gap-1 text-[11px] text-stone-500">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(50, z - 20))}
                      className="rounded p-1 hover:bg-stone-200/70 dark:hover:bg-zinc-800"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-10 text-center font-mono">{zoom}%</span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(240, z + 20))}
                      className="rounded p-1 hover:bg-stone-200/70 dark:hover:bg-zinc-800"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(100)}
                      className="rounded p-1 hover:bg-stone-200/70 dark:hover:bg-zinc-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  </div>
                )}

              {/* 预览或源码主体 */}
              <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800 dark:bg-[#0D0D10]">
                {viewMode === 'code' ? (
                  <pre className="p-3.5 font-mono text-[12px] leading-relaxed text-stone-800 whitespace-pre-wrap dark:text-zinc-200">
                    {activeArtifact.code}
                  </pre>
                ) : activeArtifact.kind === 'html' ? (
                  <iframe
                    title={activeArtifact.title}
                    sandbox="allow-scripts"
                    srcDoc={buildHardenedHtmlSrcDoc(activeArtifact.code)}
                    className="h-full min-h-[420px] w-full bg-white"
                  />
                ) : activeArtifact.kind === 'svg' ? (
                  (() => {
                    const svgDoc = buildHardenedSvgSrcDoc(activeArtifact.code)
                    if (!svgDoc) {
                      return (
                        <div className="p-4 text-xs text-rose-600">
                          安全拦截：未检测到有效的 &lt;svg&gt; 标签负载。
                        </div>
                      )
                    }
                    return (
                      <div className="h-full min-h-[380px] overflow-auto p-2">
                        <div
                          style={{
                            transform: `scale(${zoom / 100})`,
                            transformOrigin: 'top center',
                          }}
                          className="h-full w-full"
                        >
                          <iframe
                            title={activeArtifact.title}
                            sandbox=""
                            srcDoc={svgDoc}
                            className="h-[400px] w-full border-0 bg-white"
                          />
                        </div>
                      </div>
                    )
                  })()
                ) : activeArtifact.kind === 'mermaid' ? (
                  <div className="h-full overflow-auto p-4">
                    <div
                      style={{
                        transform: `scale(${zoom / 100})`,
                        transformOrigin: 'top center',
                      }}
                      className="flex justify-center"
                      dangerouslySetInnerHTML={{
                        __html:
                          mermaidSvg ||
                          '<div style="color:#888;font-size:12px;">正在渲染图表…</div>',
                      }}
                    />
                  </div>
                ) : (
                  <div className="p-4">
                    <MarkdownRenderer
                      content={
                        activeArtifact.kind === 'markdown'
                          ? activeArtifact.code
                          : `\`\`\`${activeArtifact.language}\n${activeArtifact.code}\n\`\`\``
                      }
                      darkMode={darkMode}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        /* 内置实时预览浏览器（支持 Localhost 热重载开发预览 & 1 键截屏发给 AI） */
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleWebviewAction('back')}
              className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleWebviewAction('forward')}
              className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleWebviewAction('reload')}
              className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>

            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') navigateTo(urlInput)
              }}
              placeholder="输入 http://localhost:5173 或任意网址…"
              className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1 font-mono text-[11.5px] outline-none focus:border-stone-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />

            <button
              type="button"
              onClick={() => void handleCaptureBrowser()}
              title="1 键截取当前预览页面，直接附加到提问框让 AI 看图改 UI"
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-900"
            >
              <Camera className="h-3 w-3" />
              截屏给 AI
            </button>

            <button
              type="button"
              onClick={() => void window.aiDesk?.openExternalUrl(activeUrl)}
              title="在系统默认浏览器中打开"
              className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 快捷 Localhost 端口跳转 */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            {[
              'http://localhost:5173',
              'http://localhost:3000',
              'http://localhost:8080',
              'https://antigravity.google/docs',
            ].map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => navigateTo(u)}
                className="rounded-md border border-stone-200/80 bg-white px-2 py-0.5 font-mono text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
              >
                {u.replace(/^https?:\/\//, '')}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800">
            {/* Electron 安全受控 <webview>（main.cjs will-attach-webview 强制零 preload + 沙箱 + 仅 http/https） */}
            <webview
              ref={(el) => {
                webviewRef.current = el as HTMLElement | null
              }}
              src={activeUrl}
              className="h-full w-full"
            />
          </div>
        </div>
      )}
    </div>
  )
}
