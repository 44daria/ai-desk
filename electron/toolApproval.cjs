const crypto = require('crypto')

// 挂起中的工具审批回调池：approvalId -> { resolve, timer, requestId }
const pendingApprovals = new Map()
// 本轮会话内用户选择「本轮全部允许」的 requestId 集合
const sessionAutoApproved = new Set()

const APPROVAL_TIMEOUT_MS = 3 * 60 * 1000

/**
 * 发起一次交互式工具审批（受控可写模式下写文件、执行命令前必须由用户点击 允许 / 本轮全部允许 / 拒绝）
 */
function requestToolApproval(
  { requestId, agentId, toolName, summary, argsPreview, risk = 'write' },
  onEvent,
  signal = null,
) {
  if (sessionAutoApproved.has(requestId)) {
    return Promise.resolve({ approved: true, decision: 'approve_session' })
  }

  const id = `appr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`

  return new Promise((resolve) => {
    const cleanup = () => {
      const entry = pendingApprovals.get(id)
      if (entry?.timer) clearTimeout(entry.timer)
      pendingApprovals.delete(id)
    }

    const timer = setTimeout(() => {
      cleanup()
      onEvent({
        requestId,
        agentId,
        type: 'approval_resolved',
        approvalId: id,
        decision: 'deny',
      })
      resolve({ approved: false, decision: 'timeout', reason: '审批超时（3 分钟未操作）自动拒绝' })
    }, APPROVAL_TIMEOUT_MS)

    pendingApprovals.set(id, {
      requestId,
      agentId,
      onEvent,
      timer,
      resolve: (res) => {
        cleanup()
        resolve(res)
      },
    })

    if (signal) {
      if (signal.aborted) {
        cleanup()
        return resolve({ approved: false, decision: 'aborted', reason: '用户已停止本次执行' })
      }
      signal.addEventListener(
        'abort',
        () => {
          const entry = pendingApprovals.get(id)
          if (entry) {
            entry.resolve({ approved: false, decision: 'aborted', reason: '用户已停止本次执行' })
          }
        },
        { once: true },
      )
    }

    onEvent({
      requestId,
      agentId,
      type: 'approval_request',
      approval: {
        id,
        requestId,
        toolName,
        summary,
        argsPreview: String(argsPreview || '').slice(0, 1200),
        risk,
        status: 'pending',
        createdAt: Date.now(),
      },
    })
  })
}

/**
 * 前端用户点击「允许本次 / 本轮全部允许 / 拒绝」后调用
 */
function respondToolApproval(approvalId, decision) {
  const entry = pendingApprovals.get(approvalId)
  if (!entry) return { ok: false, error: '该审批请求已失效或已处理' }

  const norm =
    decision === 'approve_session'
      ? 'approve_session'
      : decision === 'approve'
        ? 'approve'
        : 'deny'

  if (norm === 'approve_session') {
    sessionAutoApproved.add(entry.requestId)
  }

  entry.onEvent({
    requestId: entry.requestId,
    agentId: entry.agentId,
    type: 'approval_resolved',
    approvalId,
    decision: norm,
  })

  entry.resolve({
    approved: norm === 'approve' || norm === 'approve_session',
    decision: norm,
  })
  return { ok: true, decision: norm }
}

function clearRequestApprovals(requestId) {
  sessionAutoApproved.delete(requestId)
  for (const [id, entry] of pendingApprovals.entries()) {
    if (entry.requestId === requestId) {
      entry.resolve({ approved: false, decision: 'aborted', reason: '会话结束' })
      pendingApprovals.delete(id)
    }
  }
}

module.exports = {
  requestToolApproval,
  respondToolApproval,
  clearRequestApprovals,
}
