import { useCallback, useEffect, useState } from 'react'
import {
  X,
  Cloud,
  HardDrive,
  Folder,
  FolderPlus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  ChevronRight,
  ArrowLeft,
  Star,
  FolderOpen,
  Loader2,
  Zap,
  ChevronDown,
} from 'lucide-react'
import type { CloudDriveStatus, WorkspaceFileEntry } from '../types'

interface WorkspacePickerModalProps {
  open: boolean
  currentWorkspace: string
  purpose?: 'switch' | 'add-project'
  onClose: () => void
  onSelectWorkspace: (nextWorkspace: string, setAsDefault?: boolean) => void
}

function isCloudUri(val: string) {
  return /^gdrive:\/\//i.test((val || '').trim())
}

function getParentCloudUri(uri: string): string | null {
  const rest = uri.replace(/^gdrive:\/\//i, '').replace(/^\/+|\/+$/g, '')
  if (!rest) return null
  const parts = rest.split('/').filter(Boolean)
  parts.pop()
  return parts.length ? `gdrive://${parts.join('/')}` : 'gdrive://'
}

/**
 * 统一「☁️ Google Drive 云端（默认） ⇄ 💻 本地目录」工作区切换弹窗：
 * - 默认优先 Google Drive 云端直连（通过跨平台 rclone OAuth），无需依赖桌面 G: 盘
 * - 未授权时提供一键拉起浏览器 Google 登录授权
 * - 已授权时支持可视化浏览/新建云端目录，一键设为默认云端工作区，或随时切换至任意本地文件夹
 */
export function WorkspacePickerModal({
  open,
  currentWorkspace,
  purpose = 'switch',
  onClose,
  onSelectWorkspace,
}: WorkspacePickerModalProps) {
  const isAddProject = purpose === 'add-project'
  const [tab, setTab] = useState<'cloud' | 'local'>('cloud')
  const [status, setStatus] = useState<CloudDriveStatus | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [browsingUri, setBrowsingUri] = useState('gdrive://')
  const [folders, setFolders] = useState<WorkspaceFileEntry[]>([])
  const [loadingFolders, setLoadingFolders] = useState(false)
  const [folderError, setFolderError] = useState<string | null>(null)
  const [newFolderName, setNewFolderName] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [authorizing, setAuthorizing] = useState(false)
  const [localInput, setLocalInput] = useState('')
  const [savingDefault, setSavingDefault] = useState(false)
  const [showAccel, setShowAccel] = useState(false)
  const [clientIdInput, setClientIdInput] = useState('')
  const [clientSecretInput, setClientSecretInput] = useState('')
  const [savingCreds, setSavingCreds] = useState(false)
  const [credsMessage, setCredsMessage] = useState<string | null>(null)

  const loadFolders = useCallback(async (uri: string, forceRefresh = false) => {
    if (!window.aiDesk?.listCloudFolders) return
    setLoadingFolders(true)
    setFolderError(null)
    try {
      const timeoutPromise = new Promise<never>((_res, rej) =>
        setTimeout(
          () =>
            rej(
              new Error(
                'Google Drive 目录读取超时（18s，可能是公共 OAuth 限速或代理波动）。可点击「立即重试」或展开下方「云端提速设置」配置免费专属 client_id。',
              ),
            ),
          18000,
        ),
      )
      const res = await Promise.race([
        window.aiDesk.listCloudFolders(uri, forceRefresh),
        timeoutPromise,
      ])
      setFolders(res.folders || [])
    } catch (err) {
      setFolders([])
      setFolderError(err instanceof Error ? err.message : '读取云端目录失败')
    } finally {
      setLoadingFolders(false)
    }
  }, [])

  const loadStatus = useCallback(async () => {
    if (!window.aiDesk?.getCloudStatus) return null
    setLoadingStatus(true)
    try {
      const st = await window.aiDesk.getCloudStatus()
      setStatus(st)
      return st
    } catch {
      return null
    } finally {
      setLoadingStatus(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setTab(isCloudUri(currentWorkspace) ? 'cloud' : 'cloud')
    setLocalInput(!isCloudUri(currentWorkspace) ? currentWorkspace : '')
    const init = async () => {
      const st = await loadStatus()
      const startUri = isCloudUri(currentWorkspace)
        ? currentWorkspace
        : st?.defaultCloudUri || 'gdrive://'
      setBrowsingUri(startUri)
      if (!isCloudUri(currentWorkspace) && st?.localMirrorDir) {
        setLocalInput(currentWorkspace || st.localMirrorDir)
      } else if (st?.localMirrorDir) {
        setLocalInput(st.localMirrorDir)
      }
      if (st?.connected) {
        void loadFolders(startUri, false)
      }
    }
    void init()
  }, [open, currentWorkspace, loadStatus, loadFolders])

  // 授权进行中每 1.5s 轮询状态，授权一完成自动刷新并载入云端目录
  useEffect(() => {
    if (!open) return
    if (!authorizing && status?.authState !== 'authorizing') return
    const timer = setInterval(async () => {
      const st = await window.aiDesk?.getCloudStatus?.()
      if (!st) return
      setStatus(st)
      if (st.connected && st.authState !== 'authorizing') {
        setAuthorizing(false)
        void loadFolders(st.defaultCloudUri || 'gdrive://', true)
      } else if (st.authState === 'error' || st.authState === 'idle') {
        setAuthorizing(false)
      }
    }, 1500)
    return () => clearInterval(timer)
  }, [open, authorizing, status?.authState, loadFolders])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const handleStartAuth = async () => {
    if (!window.aiDesk?.startCloudAuth) return
    setAuthorizing(true)
    setFolderError(null)
    try {
      const res = await window.aiDesk.startCloudAuth(status?.remoteName || 'gdrive')
      const st = await loadStatus()
      if (!res.ok) {
        setAuthorizing(false)
        setFolderError(res.error || res.message || '启动授权失败')
      } else if (res.authUrl) {
        // 某些浏览器场景下 rclone 已拉起系统浏览器；同时也提供备用点击按钮
        if (st?.connected) {
          setAuthorizing(false)
          void loadFolders(st.defaultCloudUri || 'gdrive://', true)
        }
      }
    } catch (err) {
      setAuthorizing(false)
      setFolderError(err instanceof Error ? err.message : '启动授权失败')
    }
  }

  const handleCancelAuth = async () => {
    await window.aiDesk?.cancelCloudAuth?.()
    setAuthorizing(false)
    void loadStatus()
  }

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim()
    if (!clean || !window.aiDesk?.createCloudFolder) return
    setCreatingFolder(true)
    setFolderError(null)
    try {
      await window.aiDesk.createCloudFolder(browsingUri, clean)
      setNewFolderName('')
      await loadFolders(browsingUri, true)
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : '创建云端目录失败')
    } finally {
      setCreatingFolder(false)
    }
  }

  const handleSetDefaultCloud = async (uri: string) => {
    if (!window.aiDesk?.updateCloudConfig) return
    setSavingDefault(true)
    try {
      const rootRel = uri.replace(/^gdrive:\/\//i, '').replace(/^\/+|\/+$/g, '')
      const next = await window.aiDesk.updateCloudConfig({
        defaultMode: 'cloud',
        defaultCloudRoot: rootRel,
      })
      setStatus(next)
      onSelectWorkspace(uri, true)
      onClose()
    } finally {
      setSavingDefault(false)
    }
  }

  const handlePickNativeLocal = async () => {
    const picked = await window.aiDesk?.pickWorkspace?.()
    if (picked) {
      setLocalInput(picked)
      onSelectWorkspace(picked, false)
      onClose()
    }
  }

  const handleSaveCredentials = async () => {
    if (!window.aiDesk?.updateCloudCredentials) return
    setSavingCreds(true)
    setCredsMessage(null)
    try {
      const res = await window.aiDesk.updateCloudCredentials(
        clientIdInput.trim(),
        clientSecretInput.trim(),
      )
      if (!res.ok) {
        setCredsMessage(res.error || '保存失败')
      } else {
        setCredsMessage(
          res.hasCustomClientId
            ? '已写入专属 OAuth Client ID（后续 Google Drive 列表与同步将彻底绕开公共限速）'
            : '已恢复 rclone 默认公共凭据',
        )
        setClientIdInput('')
        setClientSecretInput('')
        await loadStatus()
        await loadFolders(browsingUri, true)
      }
    } catch (err) {
      setCredsMessage(err instanceof Error ? err.message : '保存凭据失败')
    } finally {
      setSavingCreds(false)
    }
  }

  const handleApplyLocal = async (setAsDefaultLocal = false) => {
    const trimmed = localInput.trim()
    if (!trimmed) return
    if (setAsDefaultLocal && window.aiDesk?.updateCloudConfig) {
      await window.aiDesk.updateCloudConfig({ defaultMode: 'local' })
    }
    onSelectWorkspace(trimmed, setAsDefaultLocal)
    onClose()
  }

  const crumbs = browsingUri
    .replace(/^gdrive:\/\//i, '')
    .split('/')
    .filter(Boolean)

  const parentUri = getParentCloudUri(browsingUri)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-[#FAF9F7] shadow-2xl dark:border-zinc-800 dark:bg-[#141417]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-stone-200/80 bg-white px-5 py-3.5 dark:border-zinc-800 dark:bg-[#18181B]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-600 text-white">
              <Cloud className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
                {isAddProject
                  ? '添加项目文件夹（支持 Google Drive 云端与本地目录）'
                  : '工作区切换（默认云端优先 · 支持随时切本地）'}
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-zinc-400">
                {isAddProject
                  ? '选择任意云端目录或本机工程目录加入左侧「项目」分组，一键管理多会话'
                  : (
                    <>
                      当前工作区：
                      <code className="font-mono text-sky-700 dark:text-sky-400">
                        {currentWorkspace || 'gdrive://'}
                      </code>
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

        {/* 双态切换标签 */}
        <div className="flex items-center gap-2 border-b border-stone-200/80 bg-stone-50/70 px-5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <button
            type="button"
            onClick={() => setTab('cloud')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              tab === 'cloud'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-stone-600 hover:bg-stone-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <Cloud className="h-3.5 w-3.5" />
            <span>Google Drive 云端</span>
            {status?.defaultMode === 'cloud' && (
              <span className="rounded-full bg-white/20 px-1.5 py-0.2 text-[10px]">
                默认
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('local')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              tab === 'local'
                ? 'bg-stone-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900'
                : 'text-stone-600 hover:bg-stone-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span>本地目录</span>
            {status?.defaultMode === 'local' && (
              <span className="rounded-full bg-white/20 px-1.5 py-0.2 text-[10px]">
                默认
              </span>
            )}
          </button>

          <div className="ml-auto flex items-center gap-2 text-[11px] text-stone-500 dark:text-zinc-400">
            {status?.connected ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                已直连 {status.remoteName}:
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                待授权连接
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadStatus()}
              title="刷新云端状态"
              className="rounded-lg p-1 hover:bg-stone-200/70 dark:hover:bg-zinc-800"
            >
              <RefreshCw className={`h-3 w-3 ${loadingStatus ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'cloud' ? (
            <div className="space-y-4">
              {/* 未授权或正在授权引导卡 */}
              {(!status?.connected || authorizing || status?.authState === 'authorizing') && (
                <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4 dark:border-sky-500/30 dark:bg-sky-500/10">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                        {status?.rcloneInstalled
                          ? '一键连接你的 Google Drive 云端（跨 Windows / Mac，无需依赖 G: 盘）'
                          : '本机尚未安装 rclone'}
                      </div>
                      <p className="text-[11px] leading-relaxed text-sky-800/80 dark:text-sky-300/85">
                        {status?.rcloneInstalled
                          ? `已检测到 ${status.rcloneVersion || 'rclone'}（通道：${status.proxyStatus}）。点击右侧按钮后会在浏览器打开官方 Google 登录页，点「允许」即可一步到位打通全部 4 个引擎的云端直连。`
                          : '请先安装 rclone（Windows 运行 winget install Rclone.Rclone，macOS 运行 brew install rclone）后刷新。'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {authorizing || status?.authState === 'authorizing' ? (
                        <button
                          type="button"
                          onClick={() => void handleCancelAuth()}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                        >
                          取消授权
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!status?.rcloneInstalled}
                          onClick={() => void handleStartAuth()}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-50"
                        >
                          <Cloud className="h-3.5 w-3.5" />
                          一键浏览器授权 Google Drive
                        </button>
                      )}
                    </div>
                  </div>

                  {(authorizing || status?.authState === 'authorizing') && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200/80 bg-white px-3 py-2 text-[11px] text-sky-800 dark:border-sky-500/30 dark:bg-zinc-900 dark:text-sky-200">
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600" />
                        {status?.authMessage || '正在等待浏览器完成 Google 账号授权...'}
                      </span>
                      {status?.authUrl && (
                        <button
                          type="button"
                          onClick={() => void window.aiDesk?.openExternalUrl(status.authUrl!)}
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-700"
                        >
                          <ExternalLink className="h-3 w-3" />
                          打开 Google 授权页
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {folderError && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                  <span className="min-w-0 flex-1 leading-relaxed">{folderError}</span>
                  <button
                    type="button"
                    onClick={() => void loadFolders(browsingUri, true)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
                  >
                    <RefreshCw className="h-3 w-3" />
                    立即重试
                  </button>
                </div>
              )}

              {/* 已连接后的可视化云端目录浏览器 */}
              {status?.connected && (
                <>
                  {/* 面包屑 + 刷新 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
                    <div className="flex flex-wrap items-center gap-1 text-xs">
                      {parentUri && (
                        <button
                          type="button"
                          onClick={() => {
                            setBrowsingUri(parentUri)
                            void loadFolders(parentUri, false)
                          }}
                          className="mr-1 rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                          title="返回上一层"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setBrowsingUri('gdrive://')
                          void loadFolders('gdrive://', false)
                        }}
                        className="rounded-md px-1.5 py-0.5 font-medium text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-500/10"
                      >
                        我的云端硬盘
                      </button>
                      {crumbs.map((seg, i) => {
                        const target = `gdrive://${crumbs.slice(0, i + 1).join('/')}`
                        return (
                          <span key={target} className="inline-flex items-center gap-1">
                            <ChevronRight className="h-3 w-3 text-stone-400" />
                            <button
                              type="button"
                              onClick={() => {
                                setBrowsingUri(target)
                                void loadFolders(target, false)
                              }}
                              className="rounded-md px-1.5 py-0.5 font-medium text-stone-700 hover:bg-stone-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                            >
                              {seg}
                            </button>
                          </span>
                        )
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => void loadFolders(browsingUri, true)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-stone-500 hover:bg-stone-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingFolders ? 'animate-spin' : ''}`} />
                      刷新目录
                    </button>
                  </div>

                  {/* 子目录列表 */}
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-stone-200/80 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
                    {loadingFolders ? (
                      <div className="flex items-center justify-center gap-2 py-8 text-xs text-stone-400">
                        <Loader2 className="h-4 w-4 animate-spin text-sky-500" />
                        正在直连读取 Google Drive 云端目录...
                      </div>
                    ) : folders.length === 0 ? (
                      <div className="py-6 text-center text-xs text-stone-400">
                        当前云端目录下没有子文件夹，可以直接选择此目录或新建子文件夹。
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                        {folders.map((f) => {
                          const targetUri = f.cloudUri || `${browsingUri.replace(/\/+$/, '')}/${f.name}`
                          return (
                            <button
                              key={targetUri}
                              type="button"
                              onClick={() => {
                                setBrowsingUri(targetUri)
                                void loadFolders(targetUri, false)
                              }}
                              className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-stone-700 transition hover:bg-sky-50 hover:text-sky-800 dark:text-zinc-200 dark:hover:bg-sky-500/10 dark:hover:text-sky-200"
                            >
                              <span className="inline-flex min-w-0 items-center gap-2">
                                <Folder className="h-4 w-4 shrink-0 text-sky-500" />
                                <span className="truncate font-medium">{f.name}</span>
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-45" />
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* 新建云端目录 */}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleCreateFolder()
                      }}
                      placeholder="在此目录下新建云端文件夹（例如 科研工作区）..."
                      className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs text-stone-800 outline-none focus:border-sky-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                    <button
                      type="button"
                      disabled={!newFolderName.trim() || creatingFolder}
                      onClick={() => void handleCreateFolder()}
                      className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      {creatingFolder ? '创建中…' : '新建'}
                    </button>
                  </div>

                  {/* P0-2：可选专属 OAuth Client ID 提速设置（彻底告别 rclone 公共限速） */}
                  <div className="rounded-xl border border-stone-200/80 bg-white/80 dark:border-zinc-800 dark:bg-zinc-900/60">
                    <button
                      type="button"
                      onClick={() => setShowAccel((v) => !v)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-[11.5px] font-medium text-stone-600 hover:text-stone-900 dark:text-zinc-300 dark:hover:text-zinc-100"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Zap className="h-3.5 w-3.5 text-amber-500" />
                        云端提速设置（可选：配置专属免费 Google OAuth Client ID）
                        {status?.hasCustomClientId && (
                          <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                            已提速
                          </span>
                        )}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition ${showAccel ? 'rotate-180' : ''}`}
                      />
                    </button>
                    {showAccel && (
                      <div className="space-y-2 border-t border-stone-200/70 px-3 py-2.5 text-[11px] text-stone-500 dark:border-zinc-800 dark:text-zinc-400">
                        <p className="leading-relaxed">
                          AI Desk 已启用本地持久化目录缓存实现秒开；若需强制刷新时也秒级响应，可在 Google Cloud Console 免费创建一个桌面端 OAuth Client ID（留空保存可还原默认）。
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            value={clientIdInput}
                            onChange={(e) => setClientIdInput(e.target.value)}
                            placeholder="Google OAuth Client ID"
                            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-stone-800 outline-none focus:border-sky-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                          />
                          <input
                            type="password"
                            value={clientSecretInput}
                            onChange={(e) => setClientSecretInput(e.target.value)}
                            placeholder="Google OAuth Client Secret"
                            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-stone-800 outline-none focus:border-sky-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] text-emerald-600 dark:text-emerald-400">
                            {credsMessage || '凭据仅保存在本机 rclone 配置中，绝不上传或写入代码库'}
                          </span>
                          <button
                            type="button"
                            disabled={savingCreds}
                            onClick={() => void handleSaveCredentials()}
                            className="shrink-0 rounded-lg bg-sky-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-sky-700 disabled:opacity-50"
                          >
                            {savingCreds ? '保存中…' : '保存并刷新'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-stone-600 dark:text-zinc-300">
                  输入或选择本地工作区目录（适合本地代码工程或大型 COMSOL/PFC 求解目录）
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={localInput}
                    onChange={(e) => setLocalInput(e.target.value)}
                    placeholder="例如 D:\Projects\my-workspace 或 ~/Documents/workspace"
                    className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-xs text-stone-800 outline-none focus:border-stone-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickNativeLocal()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    浏览本机
                  </button>
                </div>
              </div>

              {status?.localMirrorDir && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
                    常用本机快捷路径
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setLocalInput(status.localMirrorDir)}
                      className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-mono text-[11px] text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                    >
                      {status.localMirrorDir}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/80 bg-white px-5 py-3 dark:border-zinc-800 dark:bg-[#18181B]">
          {tab === 'cloud' ? (
            <>
              <button
                type="button"
                disabled={!status?.connected || savingDefault}
                onClick={() => void handleSetDefaultCloud(browsingUri)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-45 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300"
              >
                <Star className="h-3.5 w-3.5" />
                设为默认云端根目录
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl px-3.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={!status?.connected}
                  onClick={() => {
                    onSelectWorkspace(browsingUri, false)
                    onClose()
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-45"
                >
                  <Cloud className="h-3.5 w-3.5" />
                  {isAddProject ? '添加此云端项目' : '使用此云端目录'}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={!localInput.trim()}
                onClick={() => void handleApplyLocal(true)}
                className="rounded-xl border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 disabled:opacity-45 dark:border-zinc-700 dark:text-zinc-300"
              >
                临时改默认优先为本地
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl px-3.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={!localInput.trim()}
                  onClick={() => void handleApplyLocal(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-stone-800 disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900"
                >
                  <HardDrive className="h-3.5 w-3.5" />
                  {isAddProject ? '添加此本地项目' : '切到此本地目录'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
