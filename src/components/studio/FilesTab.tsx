import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  FileText,
  FileImage,
  FileAudio,
  FileVideo,
  FileSpreadsheet,
  Folder,
  FolderOpen,
  Paperclip,
  RefreshCw,
  Search,
  ZoomIn,
  ArrowUpDown,
  Table2,
  Code2,
  X,
  ArrowLeft,
  ChevronRight,
} from 'lucide-react'
import type {
  AttachmentItem,
  WorkspaceFileContent,
  WorkspaceFileEntry,
} from '../../types'
import { MarkdownRenderer } from '../MarkdownRenderer'

interface FilesTabProps {
  workspace: string
  darkMode: boolean
  refreshSignal: number
  previewAttachment: AttachmentItem | null
  onClearPreviewAttachment: () => void
  onAttachWorkspaceFile: (absPath: string) => void
  onOpenImageLightbox: (img: { src: string; title: string; localPath?: string }) => void
}

function parseCsvRows(raw: string, delimiter: string): string[][] {
  const rows: string[][] = []
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 200)
  for (const line of lines) {
    const cells: string[] = []
    let cur = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = !inQuotes
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(cur.trim())
        cur = ''
      } else {
        cur += ch
      }
    }
    cells.push(cur.trim())
    rows.push(cells)
  }
  return rows
}

function formatSize(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/**
 * 多模态工作区文件浏览器与原生阅读器：
 * 原生支持 PDF 嵌入式阅读、图像放大灯箱、音频/视频播放、CSV/TSV 可排序表格、Markdown 渲染与代码预览
 */
export function FilesTab({
  workspace,
  darkMode,
  refreshSignal,
  previewAttachment,
  onClearPreviewAttachment,
  onAttachWorkspaceFile,
  onOpenImageLightbox,
}: FilesTabProps) {
  const [entries, setEntries] = useState<WorkspaceFileEntry[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [selectedFile, setSelectedFile] = useState<WorkspaceFileContent | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [csvRawMode, setCsvRawMode] = useState(false)
  const [csvSort, setCsvSort] = useState<{ col: number; asc: boolean } | null>(null)
  const [mdRawMode, setMdRawMode] = useState(false)
  const isCloudWorkspace = /^gdrive:\/\//i.test(workspace || '')
  const [browseUri, setBrowseUri] = useState(workspace)
  const loadSeqRef = useRef(0)

  useEffect(() => {
    setBrowseUri(workspace)
    setSelectedFile(null)
  }, [workspace])

  const effectiveCwd = isCloudWorkspace ? browseUri || workspace : workspace

  const loadFiles = useCallback(
    async (forceRefresh = false) => {
      if (!effectiveCwd || !window.aiDesk) return
      const seq = ++loadSeqRef.current
      setLoading(true)
      setListError(null)
      try {
        const list = isCloudWorkspace
          ? await window.aiDesk.listWorkspaceFiles(effectiveCwd, {
              depth: 1,
              refresh: forceRefresh,
            })
          : await window.aiDesk.listWorkspaceFiles(effectiveCwd)
        if (seq === loadSeqRef.current) {
          setEntries(list)
        }
      } catch (err) {
        if (seq === loadSeqRef.current) {
          setEntries([])
          setListError(err instanceof Error ? err.message : '加载目录失败')
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false)
        }
      }
    },
    [effectiveCwd, isCloudWorkspace],
  )

  useEffect(() => {
    void loadFiles(false)
  }, [loadFiles, refreshSignal])

  const openFile = useCallback(
    async (relPath: string) => {
      if (!effectiveCwd || !window.aiDesk) return
      setReadError(null)
      setCsvSort(null)
      try {
        const data = await window.aiDesk.readWorkspaceFile(effectiveCwd, relPath)
        setSelectedFile(data)
      } catch (err) {
        setReadError(err instanceof Error ? err.message : '读取文件失败')
      }
    },
    [effectiveCwd],
  )

  const cloudCrumbs = useMemo(() => {
    if (!isCloudWorkspace) return []
    return (effectiveCwd || '')
      .replace(/^gdrive:\/\//i, '')
      .split('/')
      .filter(Boolean)
  }, [isCloudWorkspace, effectiveCwd])

  const parentCloudUri = useMemo(() => {
    if (!isCloudWorkspace || cloudCrumbs.length === 0) return null
    const parentParts = cloudCrumbs.slice(0, -1)
    return parentParts.length ? `gdrive://${parentParts.join('/')}` : 'gdrive://'
  }, [isCloudWorkspace, cloudCrumbs])

  // 从聊天区点击 PDF/音频/视频/文件附件时自动打开预览（工作区内外文件均无缝支持！）
  useEffect(() => {
    if (!previewAttachment) return
    const normWs = workspace.replace(/\\/g, '/').replace(/\/+$/, '')
    const normTarget = previewAttachment.path.replace(/\\/g, '/')
    if (normWs && normTarget.toLowerCase().startsWith(`${normWs.toLowerCase()}/`)) {
      const rel = normTarget.slice(normWs.length + 1)
      void openFile(rel)
    } else if (
      previewAttachment.assetUrl &&
      (previewAttachment.kind === 'pdf' ||
        previewAttachment.kind === 'audio' ||
        previewAttachment.kind === 'video' ||
        previewAttachment.kind === 'image')
    ) {
      setReadError(null)
      setSelectedFile({
        relPath: previewAttachment.name,
        absPath: previewAttachment.path,
        kind: previewAttachment.kind,
        size: previewAttachment.size,
        assetUrl: previewAttachment.assetUrl,
      })
    } else {
      setReadError(null)
      setSelectedFile({
        relPath: previewAttachment.name,
        absPath: previewAttachment.path,
        kind: 'binary',
        size: previewAttachment.size,
        note: '外部目录文件（可点击「定位文件」查看，或已直接随提问交给 AI 处理）',
      })
    }
    onClearPreviewAttachment()
  }, [previewAttachment, workspace, openFile, onClearPreviewAttachment])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filesOnly = entries.filter((e) => !e.isDir)
    if (!q) return entries.slice(0, 260)
    return filesOnly.filter((e) => e.relPath.toLowerCase().includes(q)).slice(0, 150)
  }, [entries, query])

  const csvData = useMemo(() => {
    if (!selectedFile || selectedFile.kind !== 'csv' || !selectedFile.content) return null
    const delim = selectedFile.ext === '.tsv' ? '\t' : ','
    const all = parseCsvRows(selectedFile.content, delim)
    if (all.length === 0) return null
    const header = all[0]
    const body = [...all.slice(1)]
    if (csvSort) {
      body.sort((a, b) => {
        const av = a[csvSort.col] || ''
        const bv = b[csvSort.col] || ''
        const na = Number(av)
        const nb = Number(bv)
        const cmp =
          !Number.isNaN(na) && !Number.isNaN(nb) && av !== '' && bv !== ''
            ? na - nb
            : av.localeCompare(bv)
        return csvSort.asc ? cmp : -cmp
      })
    }
    return { header, body }
  }, [selectedFile, csvSort])

  const renderIcon = (entry: WorkspaceFileEntry) => {
    if (entry.isDir) return <Folder className="h-3.5 w-3.5 text-amber-500/90" />
    const ext = entry.ext || ''
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext))
      return <FileImage className="h-3.5 w-3.5 text-indigo-500" />
    if (['.mp3', '.wav', '.m4a', '.ogg', '.flac'].includes(ext))
      return <FileAudio className="h-3.5 w-3.5 text-emerald-500" />
    if (['.mp4', '.webm'].includes(ext))
      return <FileVideo className="h-3.5 w-3.5 text-sky-500" />
    if (['.csv', '.tsv'].includes(ext))
      return <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
    return <FileText className="h-3.5 w-3.5 text-stone-400" />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 搜索 + 刷新工具条 */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-stone-200/80 px-3 py-2 dark:border-zinc-800">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-stone-200/90 bg-white px-2.5 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900">
          <Search className="h-3.5 w-3.5 text-stone-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="过滤工作区文件（支持 PDF/图/音视频/CSV）…"
            className="w-full min-w-0 bg-transparent text-xs outline-none dark:text-zinc-100"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')}>
              <X className="h-3 w-3 text-stone-400" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => void loadFiles(true)}
          title="强制刷新文件列表"
          className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* 上半：文件列表；下半：选中文件的多模态阅读器 */}
      <div className="flex min-h-0 flex-1 flex-col divide-y divide-stone-200/80 overflow-hidden dark:divide-zinc-800">
        {isCloudWorkspace && (
          <div className="flex shrink-0 flex-wrap items-center gap-1 bg-sky-50/80 px-2.5 py-1.5 text-[11px] text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
            {parentCloudUri && (
              <button
                type="button"
                onClick={() => setBrowseUri(parentCloudUri)}
                title="返回上一级云端目录"
                className="rounded p-0.5 hover:bg-sky-100 dark:hover:bg-sky-500/20"
              >
                <ArrowLeft className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setBrowseUri('gdrive://')}
              className="rounded px-1 font-medium hover:bg-sky-100 dark:hover:bg-sky-500/20"
            >
              ☁️ 我的云端硬盘
            </button>
            {cloudCrumbs.map((seg, idx) => {
              const target = `gdrive://${cloudCrumbs.slice(0, idx + 1).join('/')}`
              return (
                <span key={target} className="inline-flex items-center gap-0.5">
                  <ChevronRight className="h-3 w-3 opacity-60" />
                  <button
                    type="button"
                    onClick={() => setBrowseUri(target)}
                    className="max-w-28 truncate rounded px-1 font-medium hover:bg-sky-100 dark:hover:bg-sky-500/20"
                  >
                    {seg}
                  </button>
                </span>
              )
            })}
          </div>
        )}
        <div className={`${selectedFile ? 'h-48' : 'flex-1'} shrink-0 overflow-y-auto p-2`}>
          {listError ? (
            <div className="px-4 py-8 text-center text-xs leading-relaxed text-amber-700 dark:text-amber-300">
              {isCloudWorkspace
                ? '尚未完成 Google Drive 授权或云端连接失败。请点击顶部蓝色「☁️ 云端」按钮一键浏览器授权。'
                : listError}
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs leading-relaxed text-stone-400">
              {entries.length === 0 ? (
                <>
                  当前目录（<code className="font-mono">{workspace.split(/[\\/]/).filter(Boolean).pop() || workspace}</code>）为空。
                  <br />
                  可点击顶部工作区按钮切换云端/本地目录，或使用「存草稿」写入此目录。
                </>
              ) : (
                '暂无匹配文件'
              )}
            </div>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((entry) => {
                const depth = isCloudWorkspace ? 0 : entry.relPath.split('/').length - 1
                const isSelected = selectedFile?.relPath === entry.relPath
                const canClickDir = isCloudWorkspace && entry.isDir
                return (
                  <button
                    key={entry.cloudUri || entry.relPath}
                    type="button"
                    disabled={entry.isDir && !canClickDir}
                    onClick={() => {
                      if (canClickDir) {
                        const nextUri =
                          entry.cloudUri ||
                          `${effectiveCwd.replace(/\/+$/, '')}/${entry.name}`
                        setBrowseUri(nextUri)
                      } else if (!entry.isDir) {
                        void openFile(entry.relPath)
                      }
                    }}
                    style={{ paddingLeft: `${8 + (query ? 0 : depth * 12)}px` }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg py-1 pr-2 text-left text-xs transition ${
                      isSelected
                        ? 'bg-indigo-50/90 font-medium text-indigo-900 dark:bg-indigo-500/15 dark:text-indigo-200'
                        : entry.isDir && !canClickDir
                          ? 'cursor-default text-stone-500 dark:text-zinc-400'
                          : 'text-stone-700 hover:bg-stone-200/55 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {renderIcon(entry)}
                      <span className="truncate font-mono text-[11.5px]">
                        {query ? entry.relPath : entry.name}
                      </span>
                    </span>
                    {canClickDir ? (
                      <ChevronRight className="h-3 w-3 shrink-0 text-stone-400" />
                    ) : !entry.isDir ? (
                      <span className="shrink-0 text-[10px] text-stone-400">
                        {formatSize(entry.size)}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* 多模态阅读器区域 */}
        {(selectedFile || readError) && (
          <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-[#0D0D10]">
            {readError ? (
              <div className="p-4 text-xs text-rose-600">{readError}</div>
            ) : selectedFile ? (
              <>
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-200/70 bg-stone-50/80 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900/70">
                  <span className="truncate font-mono text-[11.5px] font-medium text-stone-700 dark:text-zinc-200">
                    {selectedFile.relPath}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onAttachWorkspaceFile(selectedFile.absPath)}
                      className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-stone-700 dark:bg-zinc-100 dark:text-zinc-900"
                    >
                      <Paperclip className="h-3 w-3" />
                      附加到提问
                    </button>
                    <button
                      type="button"
                      onClick={() => void window.aiDesk?.revealInExplorer(selectedFile.absPath)}
                      title="在资源管理器中安全定位此文件"
                      className="rounded-lg border border-stone-200 p-1 text-stone-500 hover:bg-stone-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-auto p-3">
                  {/* 1. 图像预览 */}
                  {selectedFile.kind === 'image' && (selectedFile.assetUrl || selectedFile.dataUrl) && (
                    <div className="flex flex-col items-center gap-2">
                      <div className="group relative overflow-hidden rounded-xl border border-stone-200 dark:border-zinc-800">
                        <img
                          src={selectedFile.assetUrl || selectedFile.dataUrl}
                          alt={selectedFile.relPath}
                          onClick={() =>
                            onOpenImageLightbox({
                              src: selectedFile.assetUrl || selectedFile.dataUrl!,
                              title: selectedFile.relPath,
                              localPath: selectedFile.absPath,
                            })
                          }
                          className="max-h-80 cursor-zoom-in object-contain"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            onOpenImageLightbox({
                              src: selectedFile.assetUrl || selectedFile.dataUrl!,
                              title: selectedFile.relPath,
                              localPath: selectedFile.absPath,
                            })
                          }
                          className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-lg bg-black/65 px-2 py-1 text-[11px] text-white backdrop-blur-xs"
                        >
                          <ZoomIn className="h-3 w-3" />
                          灯箱放大
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 2. 原生嵌入式 PDF 阅读器 */}
                  {selectedFile.kind === 'pdf' && selectedFile.assetUrl && (
                    <iframe
                      src={selectedFile.assetUrl}
                      title={selectedFile.relPath}
                      className="h-[460px] w-full rounded-xl border border-stone-200 bg-white dark:border-zinc-800"
                    />
                  )}

                  {/* 3. 原生音频播放器 */}
                  {selectedFile.kind === 'audio' && selectedFile.assetUrl && (
                    <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-900">
                      <div className="mb-2 flex items-center gap-2 text-xs font-medium text-stone-700 dark:text-zinc-200">
                        <FileAudio className="h-4 w-4 text-emerald-500" />
                        <span>{selectedFile.relPath}</span>
                      </div>
                      <audio controls src={selectedFile.assetUrl} className="w-full" />
                    </div>
                  )}

                  {/* 4. 原生视频播放器 */}
                  {selectedFile.kind === 'video' && selectedFile.assetUrl && (
                    <video
                      controls
                      src={selectedFile.assetUrl}
                      className="max-h-72 w-full rounded-xl border border-stone-200 bg-black dark:border-zinc-800"
                    />
                  )}

                  {/* 5. CSV / TSV 可排序 Craft 表格 */}
                  {selectedFile.kind === 'csv' && csvData && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-stone-500">
                        <span>共预览 {csvData.body.length} 行（点击列头排序）</span>
                        <button
                          type="button"
                          onClick={() => setCsvRawMode((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-200 px-2 py-0.5 text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:text-zinc-300"
                        >
                          {csvRawMode ? (
                            <>
                              <Table2 className="h-3 w-3" />
                              表格视图
                            </>
                          ) : (
                            <>
                              <Code2 className="h-3 w-3" />
                              查看原文
                            </>
                          )}
                        </button>
                      </div>
                      {csvRawMode ? (
                        <pre className="overflow-x-auto rounded-xl border border-stone-200 bg-stone-50 p-3 font-mono text-[11.5px] dark:border-zinc-800 dark:bg-zinc-900">
                          {selectedFile.content}
                        </pre>
                      ) : (
                        <div className="overflow-auto rounded-xl border border-stone-200 dark:border-zinc-800">
                          <table className="w-full border-collapse text-left text-[11.5px]">
                            <thead className="bg-stone-50 dark:bg-zinc-900">
                              <tr>
                                {csvData.header.map((col, idx) => (
                                  <th
                                    key={idx}
                                    onClick={() =>
                                      setCsvSort((prev) =>
                                        prev && prev.col === idx
                                          ? { col: idx, asc: !prev.asc }
                                          : { col: idx, asc: true },
                                      )
                                    }
                                    className="cursor-pointer border-b border-stone-200 px-2.5 py-1.5 font-semibold text-stone-700 select-none hover:bg-stone-100 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-800"
                                  >
                                    <span className="inline-flex items-center gap-1">
                                      {col}
                                      <ArrowUpDown className="h-2.5 w-2.5 opacity-50" />
                                    </span>
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
                              {csvData.body.map((row, rIdx) => (
                                <tr key={rIdx} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/50">
                                  {csvData.header.map((_c, cIdx) => (
                                    <td key={cIdx} className="px-2.5 py-1 text-stone-700 dark:text-zinc-300">
                                      {row[cIdx] ?? ''}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 6. Markdown & 代码文本阅读 */}
                  {selectedFile.kind === 'text' && (
                    <div className="space-y-2">
                      {selectedFile.ext === '.md' && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => setMdRawMode((v) => !v)}
                            className="rounded-md border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:text-zinc-300"
                          >
                            {mdRawMode ? '切换排版渲染' : '查看 Markdown 原文'}
                          </button>
                        </div>
                      )}
                      {selectedFile.ext === '.md' && !mdRawMode ? (
                        <MarkdownRenderer
                          content={selectedFile.content || ''}
                          darkMode={darkMode}
                        />
                      ) : (
                        <pre className="overflow-x-auto rounded-xl border border-stone-200/80 bg-stone-50/70 p-3 font-mono text-[11.5px] leading-relaxed text-stone-800 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200">
                          {selectedFile.content}
                        </pre>
                      )}
                    </div>
                  )}

                  {selectedFile.kind === 'binary' && (
                    <div className="rounded-xl border border-stone-200/80 bg-stone-50 p-4 text-center text-xs text-stone-500 dark:border-zinc-800 dark:bg-zinc-900">
                      <div className="font-medium text-stone-700 dark:text-zinc-200">
                        {selectedFile.note}
                      </div>
                      <div className="mt-1 text-[11px]">大小：{formatSize(selectedFile.size)}</div>
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}
