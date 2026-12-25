const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta'

// 维护多轮对话历史（按 sessionId 隔离，单进程内存上限保护）
const sessionHistories = new Map()
const MAX_SESSIONS = 40
const MAX_TURNS_PER_SESSION = 30
const MAX_INLINE_BYTES = 18 * 1024 * 1024 // Gemini inlineData 上限约 20MB，保守取 18MB

let envRefreshedOnce = false

/**
 * 优先直接读取 process.env.GEMINI_API_KEY；
 * 若在 Windows 刚配置完系统/用户环境变量、但当前父终端尚未重启继承，则做一次标准 .NET 环境变量同步。
 * 严格禁止打印或返回任何密钥原文。
 */
function getGeminiApiKey() {
  let key = (process.env.GEMINI_API_KEY || '').trim()
  if (key) return key

  if (process.platform === 'win32' && !envRefreshedOnce) {
    envRefreshedOnce = true
    try {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$k = [Environment]::GetEnvironmentVariable("GEMINI_API_KEY","User"); if (-not $k) { $k = [Environment]::GetEnvironmentVariable("GEMINI_API_KEY","Machine") }; if ($k) { [Console]::Out.Write($k.Trim()) }',
        ],
        { timeout: 3000, windowsHide: true, encoding: 'utf8' },
      )
      if (out && out.trim()) {
        process.env.GEMINI_API_KEY = out.trim()
        key = process.env.GEMINI_API_KEY
      }
    } catch {
      // ignore
    }
  }
  return key
}

function hasGeminiApiKey() {
  return Boolean(getGeminiApiKey())
}

function detectMimeType(filePath, fallbackMime) {
  if (fallbackMime && fallbackMime !== 'application/octet-stream') {
    return fallbackMime
  }
  const ext = path.extname(filePath || '').toLowerCase()
  const map = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.pdf': 'application/pdf',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.json': 'application/json',
    '.csv': 'text/csv',
  }
  return map[ext] || 'application/octet-stream'
}

function isBinaryMultimodalMime(mime) {
  return (
    mime.startsWith('image/') ||
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    mime === 'application/pdf'
  )
}

function parseDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/)
  if (!m) return null
  return { mimeType: m[1], data: m[2] }
}

function buildUserParts(prompt, attachments = [], inlineImages = []) {
  const parts = []

  // 1. 支持浏览器/HTTP 直传的 base64 images 数组
  if (Array.isArray(inlineImages)) {
    for (const img of inlineImages) {
      if (!img) continue
      if (img.dataUrl) {
        const parsed = parseDataUrl(img.dataUrl)
        if (parsed && parsed.data) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType || parsed.mimeType,
              data: parsed.data,
            },
          })
        }
      } else if (img.data && img.mimeType) {
        parts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: String(img.data),
          },
        })
      }
    }
  }

  // 2. 支持桌面端本地多模态附件（图片 / PDF / 音视频 / 文本）
  const extraTextBlocks = []
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (!att) continue

      // 若没有本地路径但携带 dataUrl（Web 模式上传）
      if ((!att.path || !fs.existsSync(att.path)) && att.previewDataUrl) {
        const parsed = parseDataUrl(att.previewDataUrl)
        if (parsed && isBinaryMultimodalMime(parsed.mimeType)) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType || parsed.mimeType,
              data: parsed.data,
            },
          })
          continue
        }
      }

      if (!att.path || !fs.existsSync(att.path)) continue
      try {
        const stat = fs.statSync(att.path)
        const mime = detectMimeType(att.path, att.mimeType)

        if (isBinaryMultimodalMime(mime) && stat.size <= MAX_INLINE_BYTES) {
          const buf = fs.readFileSync(att.path)
          parts.push({
            inlineData: {
              mimeType: mime,
              data: buf.toString('base64'),
            },
          })
        } else if (stat.size <= 300 * 1024) {
          const txt = fs.readFileSync(att.path, 'utf8')
          extraTextBlocks.push(`--- 附件：${att.name || path.basename(att.path)} ---\n${txt}`)
        } else {
          extraTextBlocks.push(
            `[附件 ${att.name || path.basename(att.path)} 体积过大 (${(stat.size / 1024 / 1024).toFixed(1)} MB)，未内联传输]`,
          )
        }
      } catch {
        // ignore unreadable attachment
      }
    }
  }

  const finalText = [
    ...extraTextBlocks,
    String(prompt || '').trim(),
  ]
    .filter(Boolean)
    .join('\n\n')

  if (finalText) {
    parts.push({ text: finalText })
  } else if (parts.length > 0) {
    parts.push({ text: '请详细分析这张图片的内容、构图、色彩与细节。' })
  }

  return parts
}

function getOrCreateSession(sessionId) {
  const sid = sessionId || `gem-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  if (!sessionHistories.has(sid)) {
    if (sessionHistories.size >= MAX_SESSIONS) {
      const oldestKey = sessionHistories.keys().next().value
      if (oldestKey) sessionHistories.delete(oldestKey)
    }
    sessionHistories.set(sid, [])
  }
  return { sessionId: sid, history: sessionHistories.get(sid) }
}

/**
 * 动态拉取当前 GEMINI_API_KEY 可调用的真实多模态模型列表
 */
async function listGeminiApiModels() {
  const key = getGeminiApiKey()
  const fallback = {
    agentId: 'gemini',
    defaultModel: 'gemini-3.5-flash-lite',
    defaultEffort: 'medium',
    models: [
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'gemini-3.5-flash',
        label: 'Gemini 3.5 Flash',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'gemini-flash-latest',
        label: 'Gemini Flash Latest',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'gemini-pro-latest',
        label: 'Gemini Pro Latest',
        efforts: ['low', 'medium', 'high'],
      },
    ],
  }

  if (!key) return fallback

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12000)
    const res = await fetch(`${GEMINI_API_BASE}/models?pageSize=100`, {
      method: 'GET',
      headers: { 'x-goog-api-key': key },
      signal: controller.signal,
    })
    clearTimeout(timer)
    if (!res.ok) return fallback

    const data = await res.json()
    const rawList = Array.isArray(data?.models) ? data.models : []

    const filtered = rawList
      .filter((m) => {
        const name = String(m.name || '')
        const methods = Array.isArray(m.supportedGenerationMethods)
          ? m.supportedGenerationMethods
          : []
        if (!methods.includes('generateContent')) return false
        const id = name.replace(/^models\//, '')
        // 保留主流现役多模态对话模型，过滤已退役的 2.5 及专用音频/转写/机器人端点
        if (!/^gemini-/i.test(id)) return false
        if (/^gemini-2\./i.test(id)) return false
        if (
          /embedding|imagen|veo|tts|transcribe|native-audio|live|aqa|bisociat|robotics|computer-use|customtools|-image(-preview)?$/i.test(
            id,
          )
        ) {
          return false
        }
        return true
      })
      .map((m) => {
        const id = String(m.name || '').replace(/^models\//, '')
        const displayName = m.displayName || id
        const supportsThinking = /gemini-(3|4|flash-latest|pro-latest)/i.test(id)
        return {
          id,
          label: displayName,
          efforts: supportsThinking ? ['low', 'medium', 'high'] : [],
        }
      })

    if (filtered.length === 0) return fallback

    // 智能排序：优先展示高可用、低延迟主力现役多模态模型（Gemini 3.5 / 3.1 / 4 系列）
    const score = (id) => {
      if (id === 'gemini-3.5-flash-lite') return 112
      if (id === 'gemini-3.5-flash') return 110
      if (id === 'gemini-flash-lite-latest') return 108
      if (id === 'gemini-3.1-flash-lite') return 106
      if (id === 'gemini-pro-latest') return 104
      if (id === 'gemini-4-neon') return 102
      if (id === 'gemini-4-carbon') return 100
      if (id === 'gemini-4-helium') return 98
      if (id === 'gemini-4-hydrogen') return 96
      if (id === 'gemini-4-argon') return 94
      if (id === 'gemini-3.8-flash') return 92
      if (id === 'gemini-3.7-flash') return 90
      if (id === 'gemini-3.6-flash') return 88
      if (id === 'gemini-3.1-pro-preview') return 86
      if (id === 'gemini-flash-latest') return 84
      if (id === 'gemini-3-flash-preview') return 80
      if (/^gemini-nano-banana/i.test(id)) return 60
      return 50
    }

    filtered.sort((a, b) => score(b.id) - score(a.id) || a.id.localeCompare(b.id))
    const dedup = filtered.slice(0, 16)

    const preferredDefault =
      dedup.find((m) => m.id === 'gemini-3.5-flash-lite')?.id ||
      dedup.find((m) => m.id === 'gemini-3.5-flash')?.id ||
      dedup.find((m) => m.id === 'gemini-flash-lite-latest')?.id ||
      dedup[0].id

    return {
      agentId: 'gemini',
      defaultModel: preferredDefault,
      defaultEffort: /gemini-(3|4|flash-latest|pro-latest)/i.test(preferredDefault)
        ? 'medium'
        : null,
      models: dedup,
    }
  } catch {
    return fallback
  }
}

function mapEffortToThinkingBudget(effort) {
  if (effort === 'low') return 1024
  if (effort === 'medium') return 4096
  if (effort === 'high' || effort === 'xhigh' || effort === 'max') return 12288
  return null
}

/**
 * 流式调用 Google Gemini REST API（直读 process.env.GEMINI_API_KEY）
 * 完整支持：多模态图片/PDF/音视频/文本输入、SSE 实时流、思考轨迹、Token 统计、多轮上下文、随时中断
 */
async function streamGeminiChat(
  {
    requestId,
    prompt,
    model = null,
    effort = null,
    sessionId = null,
    attachments = [],
    images = [],
    history = null,
    systemPrompt = null,
    signal = null,
  },
  onEvent,
) {
  const startedAt = Date.now()
  const apiKey = getGeminiApiKey()
  if (!apiKey) {
    onEvent({
      requestId,
      agentId: 'gemini',
      type: 'error',
      text: '未检测到系统环境变量 GEMINI_API_KEY。请配置后重启 AI Desk 或本地后端服务。',
      elapsedMs: 0,
    })
    return { ok: false, error: 'GEMINI_API_KEY 未配置' }
  }

  const resolvedModel =
    model && model !== 'default' && model !== 'auto'
      ? String(model).replace(/^models\//, '')
      : 'gemini-3.5-flash-lite'

  const session = getOrCreateSession(sessionId)
  onEvent({
    requestId,
    agentId: 'gemini',
    type: 'session',
    sessionId: session.sessionId,
  })

  const userParts = buildUserParts(prompt, attachments, images)
  if (userParts.length === 0) {
    onEvent({
      requestId,
      agentId: 'gemini',
      type: 'error',
      text: '请输入文本或附加图片后再发送。',
      elapsedMs: 0,
    })
    return { ok: false, error: '内容为空' }
  }

  // 构造多轮上下文：若调用方显式传入 history 则优先使用，否则复用 sessionHistories
  const baseHistory = Array.isArray(history)
    ? history
        .filter((h) => h && (h.role === 'user' || h.role === 'model' || h.role === 'assistant'))
        .map((h) => ({
          role: h.role === 'assistant' ? 'model' : h.role,
          parts: Array.isArray(h.parts)
            ? h.parts
            : [{ text: String(h.content || h.text || '') }],
        }))
    : session.history

  const contents = [...baseHistory, { role: 'user', parts: userParts }]

  const buildRequestBody = (includeThinking) => {
    const body = { contents }
    if (systemPrompt && String(systemPrompt).trim()) {
      body.systemInstruction = {
        parts: [{ text: String(systemPrompt).trim() }],
      }
    }
    const genConfig = {}
    if (includeThinking && /gemini-(3|4|flash-latest|pro-latest)/i.test(resolvedModel)) {
      const budget = mapEffortToThinkingBudget(effort)
      if (budget !== null) {
        genConfig.thinkingConfig = {
          thinkingBudget: budget,
          includeThoughts: true,
        }
      }
    }
    if (Object.keys(genConfig).length > 0) {
      body.generationConfig = genConfig
    }
    return body
  }

  onEvent({
    requestId,
    agentId: 'gemini',
    type: 'raw',
    text: `$ [Gemini API Direct] POST /v1beta/models/${resolvedModel}:streamGenerateContent?alt=sse (parts=${userParts.length}, env=GEMINI_API_KEY)`,
  })

  const doFetch = (includeThinking, targetModel = resolvedModel) =>
    fetch(
      `${GEMINI_API_BASE}/models/${encodeURIComponent(targetModel)}:streamGenerateContent?alt=sse`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(buildRequestBody(includeThinking)),
        signal: signal || undefined,
      },
    )

  try {
    let activeModel = resolvedModel
    let response = await doFetch(Boolean(effort), activeModel)

    // 若遭遇临时 503 高负载且当前不是 gemini-3.5-flash-lite，自动轻重试回退一次保障可用性
    if (response.status === 503 && activeModel !== 'gemini-3.5-flash-lite') {
      activeModel = 'gemini-3.5-flash-lite'
      onEvent({
        requestId,
        agentId: 'gemini',
        type: 'raw',
        text: `[Gemini API] ${resolvedModel} 临时高负载 (503)，已自动切换至 ${activeModel} 重试`,
      })
      response = await doFetch(Boolean(effort), activeModel)
    }

    // 若所选模型不支持 thinkingConfig，自动回退为标准请求重试一次
    if (response.status === 400 && effort) {
      const errPreview = await response.text()
      if (/thinking/i.test(errPreview)) {
        response = await doFetch(false, activeModel)
      } else {
        throw new Error(formatGeminiHttpError(response.status, errPreview))
      }
    }

    if (!response.ok) {
      const errText = await response.text()
      const msg = formatGeminiHttpError(response.status, errText)
      const is429 = response.status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(errText)
      if (is429) {
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'rate_limit',
          rateLimit: {
            limited: true,
            reason: msg,
            resetAt: Date.now() + 60 * 1000,
            resetLabel: '1 minute',
          },
        })
      }
      onEvent({
        requestId,
        agentId: 'gemini',
        type: 'error',
        text: msg,
        elapsedMs: Date.now() - startedAt,
      })
      return { ok: false, error: msg }
    }

    if (!response.body) {
      throw new Error('Gemini API 未返回响应流')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let fullAssistantText = ''
    let thinkingBuf = ''
    let thinkingStepEmitted = false
    const thinkStepId = `gemini-think-${Date.now()}`

    const processSseData = (rawJson) => {
      if (!rawJson || rawJson === '[DONE]') return
      let chunk
      try {
        chunk = JSON.parse(rawJson)
      } catch {
        return
      }

      const candidates = chunk?.candidates
      if (Array.isArray(candidates) && candidates[0]?.content?.parts) {
        for (const p of candidates[0].content.parts) {
          if (typeof p.text !== 'string' || !p.text) continue
          if (p.thought) {
            thinkingBuf += p.text
            thinkingStepEmitted = true
            onEvent({
              requestId,
              agentId: 'gemini',
              type: 'step',
              step: {
                id: thinkStepId,
                kind: 'thinking',
                title: 'Gemini 深度思考',
                detail: thinkingBuf.slice(-1000),
                status: 'running',
              },
            })
          } else {
            if (thinkingStepEmitted) {
              onEvent({
                requestId,
                agentId: 'gemini',
                type: 'step',
                step: {
                  id: thinkStepId,
                  kind: 'thinking',
                  title: 'Gemini 深度思考',
                  detail: thinkingBuf.slice(-1000),
                  status: 'done',
                },
              })
              thinkingStepEmitted = false
            }
            fullAssistantText += p.text
            onEvent({
              requestId,
              agentId: 'gemini',
              type: 'delta',
              text: p.text,
            })
          }
        }
      }

      if (chunk?.usageMetadata) {
        const u = chunk.usageMetadata
        onEvent({
          requestId,
          agentId: 'gemini',
          type: 'usage',
          usage: {
            inputTokens: u.promptTokenCount || 0,
            outputTokens: u.candidatesTokenCount || 0,
            thinkingTokens: u.thoughtsTokenCount || 0,
          },
        })
      }
    }

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed.startsWith('data:')) {
          processSseData(trimmed.slice(5).trim())
        }
      }
    }

    if (buffer.trim().startsWith('data:')) {
      processSseData(buffer.trim().slice(5).trim())
    }

    if (thinkingStepEmitted) {
      onEvent({
        requestId,
        agentId: 'gemini',
        type: 'step',
        step: {
          id: thinkStepId,
          kind: 'thinking',
          title: 'Gemini 深度思考',
          detail: thinkingBuf.slice(-1000),
          status: 'done',
        },
      })
    }

    // 写入多轮会话历史（为节省内存，历史中保留文本与轻图片占位说明，最新 2 轮保留图片）
    const lightweightUserParts = userParts.map((p) =>
      p.inlineData
        ? { text: `[已附带多模态媒体：${p.inlineData.mimeType}]` }
        : p,
    )
    session.history.push({ role: 'user', parts: lightweightUserParts })
    if (fullAssistantText) {
      session.history.push({ role: 'model', parts: [{ text: fullAssistantText }] })
    }
    if (session.history.length > MAX_TURNS_PER_SESSION * 2) {
      session.history.splice(0, session.history.length - MAX_TURNS_PER_SESSION * 2)
    }

    onEvent({
      requestId,
      agentId: 'gemini',
      type: 'done',
      elapsedMs: Date.now() - startedAt,
      sessionId: session.sessionId,
      exitCode: 0,
    })
    return { ok: true, sessionId: session.sessionId, text: fullAssistantText }
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      onEvent({
        requestId,
        agentId: 'gemini',
        type: 'done',
        cancelled: true,
        elapsedMs: Date.now() - startedAt,
        exitCode: 0,
      })
      return { ok: true, cancelled: true }
    }
    const msg = err instanceof Error ? err.message : String(err)
    onEvent({
      requestId,
      agentId: 'gemini',
      type: 'error',
      text: `Gemini API 请求失败：${msg}`,
      elapsedMs: Date.now() - startedAt,
    })
    return { ok: false, error: msg }
  }
}

function formatGeminiHttpError(status, rawBody) {
  try {
    const parsed = JSON.parse(rawBody)
    const msg = parsed?.error?.message || rawBody
    return `Gemini API (${status})：${String(msg).slice(0, 320)}`
  } catch {
    return `Gemini API (${status})：${String(rawBody || '未知错误').slice(0, 320)}`
  }
}

module.exports = {
  getGeminiApiKey,
  hasGeminiApiKey,
  listGeminiApiModels,
  streamGeminiChat,
}
