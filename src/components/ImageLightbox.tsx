import { useEffect, useState } from 'react'
import { X, FolderOpen, ZoomIn, ZoomOut, RotateCcw, Copy, Check } from 'lucide-react'

export interface ImageLightboxProps {
  src: string
  title: string
  localPath?: string
  onClose: () => void
}

/**
 * 增强版图像灯箱：支持 Escape 关闭、50%–300% 滚轮/按钮缩放、1 键复制图片、安全定位本地文件
 */
export function ImageLightbox({
  src,
  title,
  localPath,
  onClose,
}: ImageLightboxProps) {
  const [zoom, setZoom] = useState(100)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(300, z + 25))
      if (e.key === '-') setZoom((z) => Math.max(50, z - 25))
      if (e.key === '0') setZoom(100)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const handleCopyImage = async () => {
    try {
      const res = await fetch(src)
      const blob = await res.blob()
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const pngBlob =
          blob.type === 'image/png' ? blob : await convertBlobToPng(blob)
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }
    } catch {
      if (localPath) {
        await navigator.clipboard.writeText(localPath).catch(() => {})
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[92vh] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-white/15 bg-zinc-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-2.5 text-xs text-zinc-200">
          <span className="truncate font-medium">{title}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(50, z - 25))}
              className="rounded-lg bg-white/10 p-1 hover:bg-white/20"
              title="缩小 (-)"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-10 text-center font-mono text-[11px]">{zoom}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(300, z + 25))}
              className="rounded-lg bg-white/10 p-1 hover:bg-white/20"
              title="放大 (+)"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(100)}
              className="rounded-lg bg-white/10 p-1 hover:bg-white/20"
              title="重置 (0)"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void handleCopyImage()}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] hover:bg-white/20"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  复制图片
                </>
              )}
            </button>

            {localPath && (
              <button
                type="button"
                onClick={() => void window.aiDesk?.revealInExplorer(localPath)}
                className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] hover:bg-white/20"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                定位文件
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              title="关闭 (Esc)"
              className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div
          onWheel={(e) => {
            e.preventDefault()
            setZoom((z) =>
              Math.min(300, Math.max(50, z + (e.deltaY < 0 ? 15 : -15))),
            )
          }}
          className="flex items-center justify-center overflow-auto bg-zinc-900/60 p-4"
        >
          <img
            src={src}
            alt={title}
            style={{ transform: `scale(${zoom / 100})`, transformOrigin: 'center' }}
            className="max-h-[78vh] max-w-full rounded-lg object-contain transition-transform duration-100"
          />
        </div>
      </div>
    </div>
  )
}

function convertBlobToPng(blob: Blob): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(blob)
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      c.getContext('2d')?.drawImage(img, 0, 0)
      URL.revokeObjectURL(url)
      c.toBlob((out) => (out ? resolve(out) : reject(new Error('png failed'))), 'image/png')
    }
    img.onerror = (e) => {
      URL.revokeObjectURL(url)
      reject(e)
    }
    img.src = url
  })
}
