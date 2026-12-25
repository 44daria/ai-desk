const { execFile } = require('child_process')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const store = require('./store.cjs')

/**
 * 跨环境原生整屏截图（专供本地 HTTP 后端 Web 模式及 Electron 兜底使用）：
 * - Windows: 使用系统内置 .NET System.Drawing.Graphics.CopyFromScreen 无弹窗截取真实屏幕
 * - macOS: 使用原生 `screencapture -x`
 */
function capturePrimaryScreenNative() {
  return new Promise((resolve) => {
    const tmpFile = path.join(
      store.getTmpDir(),
      `screen-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.png`,
    )

    const finish = (ok) => {
      if (!ok || !fs.existsSync(tmpFile)) {
        try {
          if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile)
        } catch {
          // ignore
        }
        return resolve(null)
      }
      try {
        const buf = fs.readFileSync(tmpFile)
        fs.unlinkSync(tmpFile)
        const dataUrl = `data:image/png;base64,${buf.toString('base64')}`
        resolve({ dataUrl, size: buf.length })
      } catch {
        resolve(null)
      }
    }

    if (process.platform === 'win32') {
      const escaped = tmpFile.replace(/'/g, "''")
      const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save('${escaped}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { timeout: 8000, windowsHide: true },
        (err) => finish(!err),
      )
      return
    }

    if (process.platform === 'darwin') {
      execFile('screencapture', ['-x', tmpFile], { timeout: 8000 }, (err) => finish(!err))
      return
    }

    resolve(null)
  })
}

async function listNativeCaptureSources() {
  const shot = await capturePrimaryScreenNative()
  if (!shot) return []
  return [
    {
      id: 'screen:primary',
      name: '主显示器整屏画面（点击框选裁切或红框标注）',
      kind: 'screen',
      thumbnailDataUrl: shot.dataUrl,
    },
  ]
}

async function captureAndSaveNativeScreen() {
  const shot = await capturePrimaryScreenNative()
  if (!shot) return null
  return store.saveAttachmentFromDataUrl({
    dataUrl: shot.dataUrl,
    name: `屏幕截图-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.png`,
    mimeType: 'image/png',
  })
}

module.exports = {
  capturePrimaryScreenNative,
  listNativeCaptureSources,
  captureAndSaveNativeScreen,
}
