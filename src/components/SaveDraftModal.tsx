import { useEffect, useState } from 'react'
import {
  X,
  Save,
  Cloud,
  HardDrive,
  FolderOpen,
  FileText,
  CheckCircle2,
  Image as ImageIcon,
  RefreshCw,
  ExternalLink,
  AlertTriangle,
} from 'lucide-react'
import type { AttachmentItem, LocalDraftFile } from '../types'

interface SaveDraftModalProps {
  open: boolean
  initialTitle: string
  initialContent: string
  initialAttachments?: AttachmentItem[]
  onClose: () => void
  onSaved: (savedPath: string, fileName: string) => void
  onOpenCloudSetup?: () => void
}

const FALLBACK_DIR_LABEL = 'Documents/AI-Desk-Drafts'

function buildSuggestedFilename(title: string): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`
  const cleanTitle = (title || '多模态草稿')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 42)
  return `${stamp}_${cleanTitle || '草稿'}.md`
}

/**
 * 「保存草稿（云端优先 · 支持本地镜像）」弹窗：
 * - 默认优先直存 Google Drive 云端（gdrive://AI-Desk-Drafts），并可选同步镜像一份到本地 AI_DESK_DRAFTS_DIR
 * - 也可一键切换为「仅存本地目录」
 */
export function SaveDraftModal({
  open,
  initialTitle,
  initialContent,
  initialAttachments = [],
  onClose,
  onSaved,
  onOpenCloudSetup,
}: SaveDraftModalProps) {
  const [saveMode, setSaveMode] = useState<'cloud' | 'local'>('cloud')
  const [cloudConnected, setCloudConnected] = useState(false)
  const [cloudDir, setCloudDir] = useState('gdrive://AI-Desk-Drafts')
  const [mirrorToLocal, setMirrorToLocal] = useState(true)

  const [dirPath, setDirPath] = useState('')
  const [defaultDir, setDefaultDir] = useState('')
  const [filename, setFilename] = useState('')
  const [content, setContent] = useState('')
  const [copyAttachments, setCopyAttachments] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedPath, setSavedPath] = useState<string | null>(null)
  const [savedMirrorPath, setSavedMirrorPath] = useState<string | null>(null)
  const [recentFiles, setRecentFiles] = useState<LocalDraftFile[]>([])
  const [loadingList, setLoadingList] = useState(false)

  const imageAttachments = initialAttachments.filter(
    (a) => a.kind === 'image' || a.mimeType?.startsWith('image/'),
  )

  const loadRecent = async (targetDir: string) => {
    if (!window.aiDesk?.listLocalDrafts || !targetDir) return
    setLoadingList(true)
    try {
      const res = await window.aiDesk.listLocalDrafts(targetDir)
      setRecentFiles(res.files || [])
    } catch {
      setRecentFiles([])
    } finally {
      setLoadingList(false)
    }
  }

  // 启动即预拉取一次配置，零路径闪烁
  useEffect(() => {
    let active = true
    window.aiDesk
      ?.getDraftsConfig?.()
      .then((cfg) => {
        if (!active || !cfg) return
        if (cfg.defaultDir) {
          setDefaultDir(cfg.defaultDir)
          setDirPath((cur) => cur || cfg.defaultDir)
        }
        if (cfg.defaultCloudDir) setCloudDir(cfg.defaultCloudDir)
        setCloudConnected(Boolean(cfg.cloudConnected))
        setMirrorToLocal(cfg.mirrorDraftsToLocal !== false)
        setSaveMode(cfg.defaultMode === 'local' ? 'local' : 'cloud')
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setError(null)
    setSavedPath(null)
    setSavedMirrorPath(null)
    setFilename(buildSuggestedFilename(initialTitle))
    setContent(initialContent)

    const init = async () => {
      let resolvedLocal = defaultDir
      let resolvedCloud = cloudDir
      let isConnected = cloudConnected
      let mode: 'cloud' | 'local' = saveMode
      try {
        const cfg = await window.aiDesk?.getDraftsConfig?.()
        if (cfg) {
          if (cfg.defaultDir) resolvedLocal = cfg.defaultDir
          if (cfg.defaultCloudDir) resolvedCloud = cfg.defaultCloudDir
          isConnected = Boolean(cfg.cloudConnected)
          mode = cfg.defaultMode === 'local' ? 'local' : 'cloud'
          setCloudConnected(isConnected)
          setMirrorToLocal(cfg.mirrorDraftsToLocal !== false)
          setSaveMode(mode)
        }
      } catch {
        // ignore
      }
      if (resolvedLocal) {
        setDefaultDir(resolvedLocal)
        setDirPath(resolvedLocal)
      }
      if (resolvedCloud) setCloudDir(resolvedCloud)

      if (mode === 'cloud' && isConnected) {
        await loadRecent(resolvedCloud)
      } else {
        await loadRecent(resolvedLocal)
      }
    }
    void init()
  }, [open, initialTitle, initialContent])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const handlePickDir = async () => {
    const picked = await window.aiDesk?.pickDraftsDir?.(dirPath)
    if (picked) {
      setDirPath(picked)
      void loadRecent(picked)
    }
  }

  const handleSave = async () => {
    if (!window.aiDesk?.saveLocalDraft) {
      setError('当前环境暂未连接后端写入接口')
      return
    }
    if (!content.trim()) {
      setError('草稿内容不能为空')
      return
    }
    if (saveMode === 'cloud' && !cloudConnected) {
      setError('尚未完成 Google Drive 云端授权，请先点击下方「一键授权 Google Drive」，或切换为本地保存。')
      return
    }

    setSaving(true)
    setError(null)
    try {
      const res = await window.aiDesk.saveLocalDraft({
        title: initialTitle,
        filename: filename.trim(),
        content,
        saveToCloud: saveMode === 'cloud',
        cloudDir: cloudDir.trim() || 'gdrive://AI-Desk-Drafts',
        mirrorToLocal: saveMode === 'cloud' ? mirrorToLocal : false,
        localMirrorDir: dirPath.trim() || defaultDir,
        dirPath: saveMode === 'cloud' ? cloudDir.trim() : dirPath.trim() || defaultDir,
        attachments: imageAttachments,
        copyAttachments,
      })
      setSavedPath(res.path)
      setSavedMirrorPath(res.localMirrorPath || null)
      onSaved(res.path, res.fileName)
      void loadRecent(res.dirPath || res.dir || (saveMode === 'cloud' ? cloudDir : dirPath))
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const activeListDir = saveMode === 'cloud' ? cloudDir : dirPath || defaultDir

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-[#FAF9F7] shadow-2xl dark:border-zinc-800 dark:bg-[#141417]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-stone-200/80 bg-white px-5 py-3.5 dark:border-zinc-800 dark:bg-[#18181B]">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-8 w-8 items-center justify-center rounded-xl text-white ${
                saveMode === 'cloud' ? 'bg-sky-600' : 'bg-emerald-600'
              }`}
            >
              {saveMode === 'cloud' ? <Cloud className="h-4 w-4" /> : <Save className="h-4 w-4" />}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
                {saveMode === 'cloud'
                  ? '保存草稿到 Google Drive 云端（先云后本）'
                  : '保存草稿到本地目录'}
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-zinc-400">
                {saveMode === 'cloud' ? (
                  <>
                    云端目标：<code className="font-mono text-sky-700 dark:text-sky-400">{cloudDir}</code>
                    {mirrorToLocal && (
                      <>
                        {' '}· 同步镜像本地 <code className="font-mono">{defaultDir || FALLBACK_DIR_LABEL}</code>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    本地目录：<code className="font-mono text-emerald-700 dark:text-emerald-400">{defaultDir || FALLBACK_DIR_LABEL}</code>
                  </>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体表单 */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
          {/* 云端 / 本地一键切换 */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setSaveMode('cloud')
                  if (cloudConnected) void loadRecent(cloudDir)
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  saveMode === 'cloud'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                <Cloud className="h-3.5 w-3.5" />
                Google Drive 云端（默认）
              </button>
              <button
                type="button"
                onClick={() => {
                  setSaveMode('local')
                  void loadRecent(dirPath || defaultDir)
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  saveMode === 'local'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" />
                仅存本地目录
              </button>
            </div>

            {saveMode === 'cloud' && !cloudConnected && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenCloudSetup?.()
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-300"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                未授权 · 点此一键授权 Google Drive
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* 输出目录 */}
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
                {saveMode === 'cloud' ? '云端目录（gdrive://）' : '本地输出目录'}
              </label>
              {saveMode === 'cloud' ? (
                <input
                  type="text"
                  value={cloudDir}
                  onChange={(e) => setCloudDir(e.target.value)}
                  placeholder="gdrive://AI-Desk-Drafts"
                  className="w-full rounded-xl border border-sky-200 bg-white px-3 py-1.5 font-mono text-xs text-stone-800 outline-none focus:border-sky-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={dirPath}
                    onChange={(e) => setDirPath(e.target.value)}
                    className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-mono text-xs text-stone-800 outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickDir()}
                    title="更换目录（桌面端）"
                    className="rounded-xl border border-stone-200 bg-white p-1.5 text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.aiDesk?.revealInExplorer(dirPath || defaultDir)}
                    title="在资源管理器中打开草稿目录"
                    className="rounded-xl border border-stone-200 bg-white p-1.5 text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* 草稿文件名 */}
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
                草稿文件名（.md）
              </label>
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                placeholder="例如：2026-12-25_章节草稿.md"
                className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-mono text-xs text-stone-800 outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>
          </div>

          {saveMode === 'cloud' && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-stone-200/80 bg-white px-3 py-2 text-xs text-stone-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
              <input
                type="checkbox"
                checked={mirrorToLocal}
                onChange={(e) => setMirrorToLocal(e.target.checked)}
                className="rounded border-stone-300 text-sky-600"
              />
              <HardDrive className="h-3.5 w-3.5 text-emerald-600" />
              <span>
                先存入 Google Drive 云端，同时镜像留存一份到本地{' '}
                <code className="font-mono text-[11px]">{dirPath || defaultDir || FALLBACK_DIR_LABEL}</code>
              </span>
            </label>
          )}

          {imageAttachments.length > 0 && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-stone-200/80 bg-white px-3 py-2 text-xs text-stone-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
              <input
                type="checkbox"
                checked={copyAttachments}
                onChange={(e) => setCopyAttachments(e.target.checked)}
                className="rounded border-stone-300 text-emerald-600"
              />
              <ImageIcon className="h-3.5 w-3.5 text-indigo-500" />
              <span>
                同步将 {imageAttachments.length} 张附图上传/复制到{' '}
                <code className="font-mono text-[11px]">assets/</code> 并在草稿顶部自动插入 Markdown 图片引用
              </span>
            </label>
          )}

          {/* 草稿正文编辑区 */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-stone-500 dark:text-zinc-400">
              <span className="font-medium">草稿内容（可直接微调后保存）</span>
              <span className="font-mono">{content.length} 字</span>
            </div>
            <textarea
              rows={10}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full resize-y rounded-xl border border-stone-200 bg-white p-3 font-mono text-xs leading-relaxed text-stone-800 outline-none focus:border-sky-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              {error}
            </div>
          )}

          {savedPath && (
            <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  已保存：<code className="font-mono text-[11px]">{savedPath}</code>
                </span>
                {(!savedPath.startsWith('gdrive://') || savedMirrorPath) && (
                  <button
                    type="button"
                    onClick={() =>
                      void window.aiDesk?.revealInExplorer(savedMirrorPath || savedPath)
                    }
                    className="rounded-lg border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-500/40 dark:bg-zinc-900 dark:text-emerald-300"
                  >
                    定位本地文件
                  </button>
                )}
              </div>
              {savedMirrorPath && (
                <div className="text-[11px] text-emerald-700/90 dark:text-emerald-300/90">
                  已同步本地镜像：<code className="font-mono">{savedMirrorPath}</code>
                </div>
              )}
            </div>
          )}

          {/* 近期草稿列表 */}
          <div className="rounded-xl border border-stone-200/80 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-600 dark:text-zinc-300">
                {activeListDir || FALLBACK_DIR_LABEL} 近期草稿（{recentFiles.length}）
              </span>
              <button
                type="button"
                onClick={() => void loadRecent(activeListDir)}
                className="inline-flex items-center gap-1 text-[10.5px] text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200"
              >
                <RefreshCw className={`h-3 w-3 ${loadingList ? 'animate-spin' : ''}`} />
                刷新
              </button>
            </div>
            {recentFiles.length === 0 ? (
              <div className="py-2 text-[11px] text-stone-400">
                {saveMode === 'cloud' && !cloudConnected
                  ? '完成 Google Drive 授权后即可直接浏览云端草稿。'
                  : '该目录尚无 Markdown / 文本草稿文件，点击右下角立即写入。'}
              </div>
            ) : (
              <div className="max-h-28 space-y-1 overflow-y-auto">
                {recentFiles.slice(0, 8).map((f) => (
                  <div
                    key={f.path}
                    className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[11px] text-stone-700 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <FileText className="h-3 w-3 shrink-0 text-stone-400" />
                      <span className="truncate font-mono">{f.name}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-stone-400">
                      {new Date(f.updatedAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="flex items-center justify-between border-t border-stone-200/80 bg-white px-5 py-3 dark:border-zinc-800 dark:bg-[#18181B]">
          <span className="text-[11px] text-stone-400">
            {saveMode === 'cloud'
              ? '优先写入 Google Drive 云端，跨 Windows / Mac 随时续写'
              : '如文件名重名将自动递增编号，绝不误覆盖原有文稿'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition disabled:opacity-50 ${
                saveMode === 'cloud'
                  ? 'bg-sky-600 hover:bg-sky-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {saveMode === 'cloud' ? (
                <Cloud className="h-3.5 w-3.5" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving
                ? '保存中…'
                : saveMode === 'cloud'
                  ? '保存到 Google Drive 云端'
                  : '保存到本地草稿'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
