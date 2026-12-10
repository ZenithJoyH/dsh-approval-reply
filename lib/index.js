// dsh-approval-reply — Host half.
//
// A pending approval normally offers only allow/reject. This plugin lets the
// browser attach a written instruction: the Host records the agent behind each
// approval request, and a fenced HTTP route quietly steers that agent with the
// text the human typed. The browser still rejects the call through the normal
// approval channel, so nothing here can turn a rejected call into an allowed
// one.
//
// Constraints learned from the other profile plugins in this workspace:
//   * a plugin loaded from a profile cannot resolve @deepseek-ai/* bare
//     imports, so this file is plain ESM with no runtime dependencies;
//   * HTTP routes live outside /api and must pass the shared Host/Origin and
//     browser-session check (ctx.connection.requestRejection);
//   * every failure is reported to the browser and never mutates the approval
//     outcome.

import { randomUUID } from 'node:crypto'

export const name = 'approval-reply'

/** Services required at mount time. */
export const inject = ['webServer', 'connection']

const DEFAULT_ROUTE = '/plugin/approval-reply/reply'
const MAX_BODY_BYTES = 32 * 1024
const MAX_TEXT_CHARS = 8_000

/** @returns the configured route or the default one. */
export function resolveOptions(config = {}) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  return {
    route: typeof raw.route === 'string' && raw.route.startsWith('/') ? raw.route : DEFAULT_ROUTE,
    maxTextChars: positiveInt(raw.maxTextChars, MAX_TEXT_CHARS),
  }
}

function positiveInt(value, fallback) {
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback
}

/** Index only live approval requests. The host releases each exact record. */
export function createPendingIndex() {
  const bySession = new Map()
  return {
    remember(agent, callId, toolName) {
      const sessionId = agent?.session?.id
      if (typeof sessionId !== 'string') return undefined
      const pending = bySession.get(sessionId) ?? new Set()
      const record = { sessionId, agent, callId, toolName }
      pending.add(record)
      bySession.set(sessionId, pending)
      return record
    },
    release(record) {
      const pending = bySession.get(record?.sessionId)
      if (!pending?.delete(record)) return
      if (!pending.size) bySession.delete(record.sessionId)
    },
    lookup(sessionId, callId) {
      const pending = bySession.get(sessionId)
      if (!pending) return undefined
      return Array.from(pending).findLast(record => !callId || record.callId === callId)
    },
  }
}

/**
 * Frame the instruction the human typed so the model cannot mistake it for a
 * fresh task or for approval of the call that was just rejected.
 */
export function frameSteering(toolName, text) {
  return [
    `The user did not approve tool "${toolName}". They replied with this instruction instead:`,
    '',
    text,
    '',
    'Treat it as the replacement scope for the work. Do not retry the rejected call as-is.',
  ].join('\n')
}

/**
 * Validate one reply body.
 * @returns { sessionId, callId, text } or throws a message.
 */
export function normalizeReply(body, limit = MAX_TEXT_CHARS) {
  if (body === null || typeof body !== 'object') throw new Error('body must be a JSON object')
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
  if (sessionId === '') throw new Error('sessionId is required')
  const callId = typeof body.callId === 'string' ? body.callId.trim() : ''
  const text = typeof body.text === 'string' ? body.text.replace(/\u0000/g, '').trim() : ''
  if (text === '') throw new Error('text is required')
  if (text.length > limit) throw new Error(`text exceeds ${limit} characters`)
  return { sessionId, callId, text }
}

/**
 * Deliver one written reply to the agent waiting on an approval.
 * @returns { delivered: true, toolName, mode }.
 */
export function deliverReply(index, request) {
  const record = index.lookup(request.sessionId, request.callId)
  if (record === undefined) throw new Error('no pending approval matches this session and call')
  const agent = record.agent
  if (agent === undefined || agent === null || typeof agent !== 'object') {
    throw new Error('the pending approval no longer has a live agent')
  }
  const message = {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: frameSteering(record.toolName, request.text) }],
    source: { kind: 'user' },
  }
  if (typeof agent.steer === 'function') {
    agent.steer(message)
    return { delivered: true, toolName: record.toolName, mode: 'steer' }
  }
  if (typeof agent.followup === 'function') {
    agent.followup(message)
    return { delivered: true, toolName: record.toolName, mode: 'followup' }
  }
  throw new Error('the pending approval agent cannot receive a message')
}

async function readJsonBody(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function makeHandler(scoped, options, index) {
  return async function handleReply(req, res) {
    try {
      const connection = scoped.connection
      const rejection = connection === undefined ? undefined : connection.requestRejection(req)
      if (rejection !== undefined) {
        res.writeHead(rejection, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('unauthorized')
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' })
        res.end('method not allowed')
        return
      }
      const request = normalizeReply(await readJsonBody(req), options.maxTextChars)
      const result = deliverReply(index, request)
      sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const status = message === 'request body is too large' ? 413 : 400
      sendJson(res, status, { ok: false, message })
    }
  }
}

/**
 * Mount the Host half.
 * @param ctx Cordis context.
 * @param [config] loader config.
 */
export function apply(ctx, config = {}) {
  const options = resolveOptions(config)
  const index = createPendingIndex()
  // Prepend: the Remote bridge usually claims the waterfall, so a listener
  // registered later would never observe the request.
  ctx.on('approval/request', async (request, next) => {
    const callId = request.callId === undefined ? undefined : String(request.callId)
    const record = index.remember(request.agent, callId, request.toolName)
    const release = () => index.release(record)
    if (request.signal?.aborted) release()
    else request.signal?.addEventListener('abort', release, { once: true })
    try {
      return await next()
    } finally {
      request.signal?.removeEventListener('abort', release)
      release()
    }
  }, { prepend: true })
  ctx.inject(['webServer', 'connection'], (scoped) => {
    const handler = makeHandler(scoped, options, index)
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: options.route, handler }),
      `dsh-approval-reply: ${options.route}`,
    )
  })
}

export const __test = { createPendingIndex, deliverReply, frameSteering, makeHandler, normalizeReply, resolveOptions }
