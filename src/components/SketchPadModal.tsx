import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Loader2, PenTool, Trash2, Undo2, X } from 'lucide-react'
import type { AttachmentItem } from '../types'

interface Point {
  x: number
  y: number
}

interface Stroke {
  color: string
  width: number
  points: Point[]
}

const INK_COLORS = [
  { id: 'black', label: '黑色', hex: '#18181B' },
  { id: 'red', label: '红色', hex: '#EF4444' },
  { id: 'blue', label: '蓝色', hex: '#2563EB' },
  { id: 'green', label: '绿色', hex: '#16A34A' },
] as const

const BRUSH_SIZES = [
  { id: 'thin', label: '细', width: 3.5, dotClass: 'h-1.5 w-1.5' },
  { id: 'bold', label: '粗', width: 8, dotClass: 'h-3 w-3' },
] as const

const CANVAS_W = 1200
const CANVAS_H = 700

export interface SketchPadModalProps {
  open: boolean
  onClose: () => void
  onSaved: (attachment: AttachmentItem) => void
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  if (stroke.points.length === 0) return
  ctx.save()
  ctx.strokeStyle = stroke.color
  ctx.fillStyle = stroke.color
  ctx.lineWidth = stroke.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (stroke.points.length === 1) {
    const pt = stroke.points[0]
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, stroke.width / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return
  }

  ctx.beginPath()
  ctx.moveTo(stroke.points[0].x, stroke.points[0].y)
  for (let i = 1; i < stroke.points.length - 1; i++) {
    const midX = (stroke.points[i].x + stroke.points[i + 1].x) / 2
    const midY = (stroke.points[i].y + stroke.points[i + 1].y) / 2
    ctx.quadraticCurveTo(stroke.points[i].x, stroke.points[i].y, midX, midY)
  }
  const last = stroke.points[stroke.points.length - 1]
  ctx.lineTo(last.x, last.y)
  ctx.stroke()
  ctx.restore()
}

/**
 * 轻量白板手绘草图弹窗（零外部依赖 HTML5 Canvas）
 * 支持 4 种墨水颜色、2 档笔触、撤销/清空与高清白底 PNG 一键保存附给 AI
 */
export function SketchPadModal({ open, onClose, onSaved }: SketchPadModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const activeStrokeRef = useRef<Stroke | null>(null)

  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [color, setColor] = useState<string>(INK_COLORS[0].hex)
  const [brushWidth, setBrushWidth] = useState<number>(BRUSH_SIZES[0].width)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const redraw = useCallback((list: Stroke[], current: Stroke | null = null) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    for (const s of list) drawStroke(ctx, s)
    if (current) drawStroke(ctx, current)
  }, [])

  useEffect(() => {
    if (!open) return
    drawingRef.current = false
    activeStrokeRef.current = null
    setStrokes([])
    setErrorMsg(null)
    setSaving(false)
  }, [open])

  useEffect(() => {
    if (!open) return
    redraw(strokes, activeStrokeRef.current)
  }, [open, strokes, redraw])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        setStrokes((prev) => prev.slice(0, -1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.currentTarget.setPointerCapture(e.pointerId)
    drawingRef.current = true
    const stroke: Stroke = { color, width: brushWidth, points: [getPoint(e)] }
    activeStrokeRef.current = stroke
    redraw(strokes, stroke)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !activeStrokeRef.current) return
    activeStrokeRef.current.points.push(getPoint(e))
    redraw(strokes, activeStrokeRef.current)
  }

  const finishStroke = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    const finished = activeStrokeRef.current
    activeStrokeRef.current = null
    if (finished && finished.points.length > 0) {
      setStrokes((prev) => [...prev, finished])
    }
  }

  const handleSave = async () => {
    const canvas = canvasRef.current
    if (!canvas || strokes.length === 0 || saving) return
    if (!window.aiDesk) {
      setErrorMsg('未检测到本地附件桥接服务，无法保存草图。')
      return
    }
    setSaving(true)
    setErrorMsg(null)
    try {
      redraw(strokes, null)
      const dataUrl = canvas.toDataURL('image/png')
      const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '')
      const att = await window.aiDesk.saveAttachmentDataUrl({
        dataUrl,
        name: `手绘草图-${stamp}.png`,
        mimeType: 'image/png',
      })
      onSaved(att)
      onClose()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存草图失败')
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="手绘草图"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#141418]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部标题栏 */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-200/80 px-4 py-2.5 dark:border-zinc-800">
          <div className="flex min-w-0 items-center gap-2">
            <PenTool className="h-4 w-4 shrink-0 text-indigo-500" />
            <span className="shrink-0 text-sm font-semibold text-stone-900 dark:text-zinc-100">
              手绘草图
            </span>
            <span className="truncate text-[11px] text-stone-400 dark:text-zinc-500">
              绘制架构、界面草图或几何示意，保存为高清 PNG 附给 AI
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭手绘草图"
            title="关闭 (Esc)"
            className="shrink-0 rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 工具栏：4 色墨水 + 2 档笔触 + 撤销/清空 + 保存按钮 */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-stone-200/80 bg-stone-50/80 px-4 py-2 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5">
              {INK_COLORS.map((c) => {
                const active = color === c.hex
                return (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    onClick={() => setColor(c.hex)}
                    className={`flex h-6 w-6 items-center justify-center rounded-full border transition ${
                      active
                        ? 'scale-110 border-stone-900 ring-2 ring-stone-900/20 dark:border-zinc-100 dark:ring-zinc-100/25'
                        : 'border-stone-300 hover:scale-105 dark:border-zinc-700'
                    }`}
                  >
                    <span
                      className="h-4 w-4 rounded-full"
                      style={{ backgroundColor: c.hex }}
                    />
                  </button>
                )
              })}
            </div>

            <span className="h-4 w-px bg-stone-200 dark:bg-zinc-700" />

            <div className="flex items-center gap-1 rounded-lg bg-stone-200/70 p-0.5 dark:bg-zinc-800">
              {BRUSH_SIZES.map((b) => {
                const active = brushWidth === b.width
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBrushWidth(b.width)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition ${
                      active
                        ? 'bg-white text-stone-900 shadow-2xs dark:bg-zinc-700 dark:text-zinc-100'
                        : 'text-stone-500 hover:text-stone-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    <span className={`rounded-full bg-current ${b.dotClass}`} />
                    {b.label}
                  </button>
                )
              })}
            </div>

            <span className="h-4 w-px bg-stone-200 dark:bg-zinc-700" />

            <button
              type="button"
              disabled={strokes.length === 0}
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              title="撤销上一笔 (Ctrl+Z)"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs text-stone-600 transition hover:bg-stone-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              <Undo2 className="h-3.5 w-3.5" />
              撤销
            </button>
            <button
              type="button"
              disabled={strokes.length === 0}
              onClick={() => setStrokes([])}
              title="清空画布"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs text-stone-600 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空
            </button>
          </div>

          <button
            type="button"
            disabled={strokes.length === 0 || saving}
            onClick={() => void handleSave()}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            {saving ? '保存中…' : '保存并附加到提问'}
          </button>
        </div>

        {errorMsg && (
          <div className="mx-4 mt-3 shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* 白纸画布区（严格适配小屏与 900px 桌面视口，绝不底部溢出裁切） */}
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-stone-100/90 p-3 dark:bg-zinc-950/90">
          <div className="flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-xl border border-stone-200/90 bg-white shadow-sm dark:border-zinc-700/80">
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
              className="block aspect-[12/7] max-h-[62vh] w-full max-w-full touch-none cursor-crosshair bg-white object-contain"
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
