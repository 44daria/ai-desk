import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Camera,
  Crop,
  Square,
  Undo2,
  X,
  RefreshCw,
  Monitor,
  AppWindow,
  Check,
  Loader2,
  Upload,
  AlertTriangle,
} from 'lucide-react'
import type { AttachmentItem, CaptureSourceItem } from '../types'

interface BoxRect {
  x: number
  y: number
  w: number
  h: number
}

export interface ScreenCaptureModalProps {
  open: boolean
  onClose: () => void
  onCaptured: (attachment: AttachmentItem) => void
}

/**
 * 可视化屏幕/应用窗口选择器 + 互动画布（支持框选裁切 & 红框高亮圈注）
 * 同时支持：
 * 1. Electron 原生桌面/窗口捕捉 (`desktopCapturer`)
 * 2. 本地后端原生整屏捕捉 (`/api/capture/sources`，Web 浏览器直访立即可用！)
 * 3. 浏览器原生 `getDisplayMedia` 选任意应用窗口/标签页截取
 * 4. 本地导入任意图片直接进入红框圈注与裁切画布
 */
export function ScreenCaptureModal({
  open,
  onClose,
  onCaptured,
}: ScreenCaptureModalProps) {
  const [sources, setSources] = useState<CaptureSourceItem[]>([])
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [selected, setSelected] = useState<CaptureSourceItem | null>(null)
  const [tool, setTool] = useState<'box' | 'crop'>('box')
  const [boxes, setBoxes] = useState<BoxRect[]>([])
  const [cropRect, setCropRect] = useState<BoxRect | null>(null)
  const [draftRect, setDraftRect] = useState<BoxRect | null>(null)
  const [saving, setSaving] = useState(false)

  const imgRef = useRef<HTMLImageElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dragStartRef = useRef<{ x: number; y: number } | null>(null)

  const loadSources = useCallback(async () => {
    if (!window.aiDesk) return
    setLoading(true)
    setErrorMsg(null)
    try {
      const list = await window.aiDesk.listCaptureSources()
      setSources(Array.isArray(list) ? list : [])
    } catch (err) {
      setSources([])
      setErrorMsg(err instanceof Error ? err.message : '抓取屏幕列表失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setSelected(null)
    setBoxes([])
    setCropRect(null)
    setDraftRect(null)
    setErrorMsg(null)
    void loadSources()
  }, [open, loadSources])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current
    const img = imgRef.current
    if (!canvas || !img || !img.complete || img.naturalWidth === 0) return
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0)

    ctx.strokeStyle = '#EF4444'
    ctx.lineWidth = Math.max(3, Math.round(canvas.width / 320))
    for (const b of boxes) {
      ctx.strokeRect(b.x, b.y, b.w, b.h)
    }

    const activeCrop = tool === 'crop' && draftRect ? draftRect : cropRect
    if (activeCrop && Math.abs(activeCrop.w) > 8 && Math.abs(activeCrop.h) > 8) {
      const norm = normalizeRect(activeCrop)
      ctx.save()
      ctx.fillStyle = 'rgba(0,0,0,0.42)'
      ctx.fillRect(0, 0, canvas.width, norm.y)
      ctx.fillRect(0, norm.y + norm.h, canvas.width, canvas.height - (norm.y + norm.h))
      ctx.fillRect(0, norm.y, norm.x, norm.h)
      ctx.fillRect(norm.x + norm.w, norm.y, canvas.width - (norm.x + norm.w), norm.h)
      ctx.strokeStyle = '#6366F1'
      ctx.lineWidth = Math.max(2, Math.round(canvas.width / 400))
      ctx.setLineDash([8, 5])
      ctx.strokeRect(norm.x, norm.y, norm.w, norm.h)
      ctx.restore()
    }

    if (tool === 'box' && draftRect) {
      ctx.strokeStyle = '#EF4444'
      ctx.lineWidth = Math.max(3, Math.round(canvas.width / 320))
      ctx.strokeRect(draftRect.x, draftRect.y, draftRect.w, draftRect.h)
    }
  }, [boxes, cropRect, draftRect, tool])

  useEffect(() => {
    redrawCanvas()
  }, [redrawCanvas])

  const getCanvasPoint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    }
  }

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e)
    dragStartRef.current = pt
    setDraftRect({ x: pt.x, y: pt.y, w: 0, h: 0 })
  }

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragStartRef.current) return
    const pt = getCanvasPoint(e)
    setDraftRect({
      x: dragStartRef.current.x,
      y: dragStartRef.current.y,
      w: pt.x - dragStartRef.current.x,
      h: pt.y - dragStartRef.current.y,
    })
  }

  const handleMouseUp = () => {
    if (!dragStartRef.current || !draftRect) {
      dragStartRef.current = null
      return
    }
    const norm = normalizeRect(draftRect)
    if (norm.w > 10 && norm.h > 10) {
      if (tool === 'box') {
        setBoxes((prev) => [...prev, norm])
      } else {
        setCropRect(norm)
      }
    }
    dragStartRef.current = null
    setDraftRect(null)
  }

  const handleConfirmAttach = async () => {
    const img = imgRef.current
    if (!img || !selected || !window.aiDesk || saving) return
    setSaving(true)
    setErrorMsg(null)
    try {
      const outCanvas = document.createElement('canvas')
      const crop = cropRect && cropRect.w > 10 && cropRect.h > 10 ? cropRect : null
      outCanvas.width = crop ? Math.round(crop.w) : img.naturalWidth
      outCanvas.height = crop ? Math.round(crop.h) : img.naturalHeight
      const ctx = outCanvas.getContext('2d')!
      if (crop) {
        ctx.drawImage(
          img,
          crop.x,
          crop.y,
          crop.w,
          crop.h,
          0,
          0,
          outCanvas.width,
          outCanvas.height,
        )
      } else {
        ctx.drawImage(img, 0, 0)
      }

      ctx.strokeStyle = '#EF4444'
      ctx.lineWidth = Math.max(3, Math.round(img.naturalWidth / 320))
      for (const b of boxes) {
        ctx.strokeRect(
          b.x - (crop ? crop.x : 0),
          b.y - (crop ? crop.y : 0),
          b.w,
          b.h,
        )
      }

      const dataUrl = outCanvas.toDataURL('image/png')
      const att = await window.aiDesk.saveAttachmentDataUrl({
        dataUrl,
        name: `${selected.name.slice(0, 24) || '窗口截图'}.png`,
        mimeType: 'image/png',
      })
      onCaptured(att)
      onClose()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存标注截图失败')
    } finally {
      setSaving(false)
    }
  }

  const handleSilentFullscreen = async () => {
    if (!window.aiDesk || saving) return
    setSaving(true)
    setErrorMsg(null)
    try {
      const att = await window.aiDesk.captureScreen()
      if (att) {
        onCaptured(att)
        onClose()
      } else {
        setErrorMsg('静默截屏未能获取画面，请点击下方「选择浏览器/窗口截取」或「导入图片标注」。')
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '静默截屏失败')
    } finally {
      setSaving(false)
    }
  }

  // 浏览器原生窗口/屏幕捕捉（无需 Electron，Chrome / Edge 均可直接选窗口截一帧进红框画布！）
  const handleBrowserDisplayCapture = async () => {
    setErrorMsg(null)
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorMsg('当前浏览器环境不支持 getDisplayMedia，可使用「静默全屏截图」或直接导入图片标注。')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 5 },
        audio: false,
      })
      const video = document.createElement('video')
      video.srcObject = stream
      video.muted = true
      await video.play()
      await new Promise((r) => setTimeout(r, 150))

      const w = video.videoWidth || 1280
      const h = video.videoHeight || 720
      const cv = document.createElement('canvas')
      cv.width = w
      cv.height = h
      const ctx = cv.getContext('2d')
      ctx?.drawImage(video, 0, 0, w, h)
      stream.getTracks().forEach((t) => t.stop())

      const dataUrl = cv.toDataURL('image/png')
      setSelected({
        id: `display-${Date.now()}`,
        name: `窗口截图-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}`,
        kind: 'window',
        thumbnailDataUrl: dataUrl,
      })
      setBoxes([])
      setCropRect(null)
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') return
      setErrorMsg(err instanceof Error ? err.message : '未能获取屏幕画面')
    }
  }

  const handleImportImageForAnnotate = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setSelected({
        id: `local-${Date.now()}`,
        name: file.name,
        kind: 'window',
        thumbnailDataUrl: String(reader.result || ''),
      })
      setBoxes([])
      setCropRect(null)
    }
    reader.readAsDataURL(file)
  }

  if (!open) return null

  const screens = sources.filter((s) => s.kind === 'screen')
  const windows = sources.filter((s) => s.kind === 'window')

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#141417]"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImportImageForAnnotate}
          className="hidden"
        />

        {/* 头部 */}
        <div className="flex shrink-0 items-center justify-between border-b border-stone-200/80 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-indigo-500" />
            <span className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
              {selected ? `标注 / 裁切：${selected.name}` : '选择要截取的屏幕或应用窗口'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {!selected && (
              <>
                <button
                  type="button"
                  onClick={() => void handleSilentFullscreen()}
                  disabled={saving}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <Monitor className="h-3.5 w-3.5" />
                  静默全屏截图
                </button>
                <button
                  type="button"
                  onClick={() => void handleBrowserDisplayCapture()}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                >
                  <AppWindow className="h-3.5 w-3.5" />
                  选窗口/标签页
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  导入图片标注
                </button>
                <button
                  type="button"
                  onClick={() => void loadSources()}
                  title="重新抓取当前屏幕与窗口"
                  className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800"
                >
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 主体 */}
        {!selected ? (
          <div className="min-h-[260px] flex-1 space-y-4 overflow-y-auto p-4">
            {loading ? (
              <div className="flex items-center justify-center py-16 text-xs text-stone-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                正在抓取当前屏幕与应用窗口画面…
              </div>
            ) : sources.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-stone-200 bg-stone-50/70 py-12 text-center dark:border-zinc-800 dark:bg-zinc-900/40">
                <Monitor className="h-8 w-8 text-stone-400" />
                <div className="space-y-1">
                  <div className="text-sm font-medium text-stone-800 dark:text-zinc-200">
                    暂未获取到窗口预览列表
                  </div>
                  <p className="max-w-md text-xs text-stone-500 dark:text-zinc-400">
                    你可以直接点击下方按钮截取任意窗口、静默全屏截图，或导入本地图片进行红框标注与裁切。
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleBrowserDisplayCapture()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    <AppWindow className="h-3.5 w-3.5" />
                    选择屏幕 / 应用窗口截取
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSilentFullscreen()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    <Monitor className="h-3.5 w-3.5" />
                    静默全屏截图
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    导入图片进标注画布
                  </button>
                </div>
              </div>
            ) : (
              <>
                {screens.length > 0 && (
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-stone-500 dark:text-zinc-400">
                      <Monitor className="h-3.5 w-3.5" />
                      显示器屏幕（点击进入红框圈注与裁切）
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {screens.map((src) => (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => {
                            setSelected(src)
                            setBoxes([])
                            setCropRect(null)
                          }}
                          className="group overflow-hidden rounded-xl border border-stone-200 bg-stone-50 text-left transition hover:border-indigo-400 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
                        >
                          <img
                            src={src.thumbnailDataUrl}
                            alt={src.name}
                            className="aspect-video w-full object-cover"
                          />
                          <div className="truncate px-2.5 py-1.5 text-xs font-medium text-stone-700 dark:text-zinc-200">
                            {src.name}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {windows.length > 0 && (
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-stone-500 dark:text-zinc-400">
                      <AppWindow className="h-3.5 w-3.5" />
                      打开的应用窗口（直接框选重点发给 AI）
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {windows.map((src) => (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => {
                            setSelected(src)
                            setBoxes([])
                            setCropRect(null)
                          }}
                          className="group overflow-hidden rounded-xl border border-stone-200 bg-stone-50 text-left transition hover:border-indigo-400 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
                        >
                          <img
                            src={src.thumbnailDataUrl}
                            alt={src.name}
                            className="aspect-video w-full object-cover"
                          />
                          <div className="truncate px-2.5 py-1.5 text-xs font-medium text-stone-700 dark:text-zinc-200">
                            {src.name}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          /* 第 2 步：交互式框选裁切 & 红框圈注画布 */
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/80 bg-stone-50/80 px-4 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900/70">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  重选窗口
                </button>
                <button
                  type="button"
                  onClick={() => setTool('box')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                    tool === 'box'
                      ? 'bg-rose-600 text-white'
                      : 'border border-stone-200 bg-white text-stone-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  <Square className="h-3.5 w-3.5" />
                  红框圈注 ({boxes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTool('crop')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                    tool === 'crop'
                      ? 'bg-indigo-600 text-white'
                      : 'border border-stone-200 bg-white text-stone-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  <Crop className="h-3.5 w-3.5" />
                  框选裁切 {cropRect ? '✓' : ''}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (tool === 'crop' && cropRect) setCropRect(null)
                    else setBoxes((prev) => prev.slice(0, -1))
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  撤销
                </button>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmAttach()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
              >
                <Check className="h-3.5 w-3.5" />
                {saving ? '保存中…' : '附加到提问框'}
              </button>
            </div>

            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-stone-950/90 p-4">
              <img
                ref={imgRef}
                src={selected.thumbnailDataUrl}
                alt={selected.name}
                onLoad={redrawCanvas}
                className="hidden"
              />
              <canvas
                ref={canvasRef}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                className="max-h-[66vh] max-w-full cursor-crosshair rounded-lg shadow-2xl"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function normalizeRect(r: BoxRect): BoxRect {
  return {
    x: r.w >= 0 ? r.x : r.x + r.w,
    y: r.h >= 0 ? r.y : r.y + r.h,
    w: Math.abs(r.w),
    h: Math.abs(r.h),
  }
}
