import assert from 'node:assert/strict'
import test from 'node:test'
import {
  apply,
  createPendingIndex,
  deliverReply,
  frameSteering,
  normalizeReply,
  resolveOptions,
} from '../lib/index.js'

const agentFor = (id = 'session-1') => ({ session: { id }, steered: [], followed: [] })

test('normalizeReply requires a session and non-empty text', () => {
  assert.deepEqual(normalizeReply({ sessionId: 's1', callId: 'c1', text: '  keep it local  ' }),
    { sessionId: 's1', callId: 'c1', text: 'keep it local' })
  assert.throws(() => normalizeReply({ text: 'x' }), /sessionId is required/)
  assert.throws(() => normalizeReply({ sessionId: 's1', text: '   ' }), /text is required/)
  assert.throws(() => normalizeReply({ sessionId: 's1', text: 'x'.repeat(11) }, 10), /exceeds/)
  assert.throws(() => normalizeReply(null), /JSON object/)
})

test('resolveOptions keeps the default route and clamps a bad override', () => {
  assert.equal(resolveOptions({}).route, '/plugin/approval-reply/reply')
  assert.equal(resolveOptions({ route: 'not-a-path' }).route, '/plugin/approval-reply/reply')
  assert.equal(resolveOptions({ route: '/x' }).route, '/x')
  assert.equal(resolveOptions({ maxTextChars: 0 }).maxTextChars, 8000)
  assert.equal(resolveOptions({ maxTextChars: 42 }).maxTextChars, 42)
})

test('the pending index scopes records to the call and the session', () => {
  const index = createPendingIndex()
  const agent = agentFor('session-a')
  index.remember(agent, 'call-1', 'bash')
  assert.equal(index.lookup('session-a', 'call-1')?.agent, agent)
  assert.equal(index.lookup('session-b', 'call-1'), undefined)
  assert.equal(index.lookup('session-a', 'call-2'), undefined)
  // A call-less asker falls back to the session's latest pending record.
  index.remember(agent, undefined, 'write')
  assert.equal(index.lookup('session-a', '')?.toolName, 'write')
})

test('a long-lived approval and overlapping call-less requests follow host lifetime', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  const index = createPendingIndex()
  const agent = agentFor()
  const older = index.remember(agent, 'call-1', 'read')
  t.mock.timers.tick(24 * 60 * 60 * 1000)
  assert.equal(index.lookup('session-1', 'call-1'), older)
  const latest = index.remember(agent, undefined, 'write')
  index.release(latest)
  assert.equal(index.lookup('session-1', ''), older)
  index.release(older)
  assert.equal(index.lookup('session-1', ''), undefined)
})

test('a delivered reply steers the agent and never looks like approval', () => {
  const index = createPendingIndex()
  const agent = agentFor('session-1')
  agent.steer = (message) => { agent.steered.push(message) }
  index.remember(agent, 'call-1', 'bash')
  const result = deliverReply(index, { sessionId: 'session-1', callId: 'call-1', text: '只改本地文件' })
  assert.deepEqual(result, { delivered: true, toolName: 'bash', mode: 'steer' })
  assert.equal(agent.steered.length, 1)
  const [message] = agent.steered
  assert.equal(message.role, 'user')
  assert.deepEqual(message.source, { kind: 'user' })
  assert.match(message.content[0].text, /did not approve tool "bash"/)
  assert.match(message.content[0].text, /只改本地文件/)
  assert.match(message.content[0].text, /Do not retry the rejected call/)
})

test('a reply without steer falls back to followup, and unknown calls fail closed', () => {
  const index = createPendingIndex()
  const agent = agentFor('session-1')
  agent.followup = (message) => { agent.followed.push(message) }
  index.remember(agent, 'call-1', 'write')
  assert.equal(deliverReply(index, { sessionId: 'session-1', callId: 'call-1', text: 'x' }).mode, 'followup')
  assert.equal(agent.followed.length, 1)
  assert.throws(() => deliverReply(index, { sessionId: 'session-1', callId: 'call-9', text: 'x' }),
    /no pending approval/)
})

test('apply prepends one approval listener that releases its record afterwards', async () => {
  const calls = []
  const ctx = {
    on: (event, handler, options) => { calls.push({ event, handler, options }) },
    inject: () => {},
  }
  apply(ctx)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].event, 'approval/request')
  assert.deepEqual(calls[0].options, { prepend: true })
  const agent = agentFor('session-1')
  const outcome = await calls[0].handler({ agent, toolName: 'bash', callId: 'call-1' }, async () => 'allowed-once')
  assert.equal(outcome, 'allowed-once')
})

test('frameSteering quotes the tool and keeps the text verbatim', () => {
  const framed = frameSteering('bash', 'line one\nline two')
  assert.ok(framed.includes('"bash"'))
  assert.ok(framed.includes('line one\nline two'))
})
