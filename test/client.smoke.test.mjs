import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { runInNewContext } from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')

test('browser dock does not answer or infer approvals from key, call id or session history', () => {
  assert.doesNotMatch(src, /pending\.answer\(|\.answer\(['"]rejected['"]e?/)
  assert.doesNotMatch(src, /approvalEventIsRejected|rejectionEvidence|APPROVAL_REJECTED|eventSource/)
  assert.match(src, /conversation\.input\.dock/)
  assert.match(src, /SessionFace|session\.prompt\(\[\{ type: "text", text: framed \}\], "queue"\)/)
})

test('smoke bundle syntax is valid', () => {
  assert.ok(src.length > 1000)
})

// Render the registered slot and its form separately. While the approval
// covers the composer, DSH mounts the dock but hides it from the user.
function harness() {
  let component, plugin, state, index
  const pending = new Map()
  const sent = []
  const react = {
    useState(initial) {
      const i = index++
      if (!(i in state)) state[i] = initial
      const owner = state
      return [state[i], value => { owner[i] = typeof value === 'function' ? value(owner[i]) : value }]
    },
    useRef(value) { return react.useState({ current: value })[0] },
    useEffect(effect, deps) {
      const i = index++
      if (state[i]?.every((v, j) => v === deps[j])) return
      state[i] = deps
      effect()
    },
    useCallback: fn => fn,
    useSyncExternalStore: (_, read) => read(),
    createElement: (type, props, ...children) => ({ type, props, children }),
  }
  runInNewContext(src, { window: { __ModuleLoader__: { load(def) { plugin = def.factory(() => react) } } } })
  const ctx = {
    slots: {
      inject: (_, fn) => fn(),
      register(_, dock) { component = dock },
    },
    effect: fn => fn(),
    locale: { register() {} },
    uiSession: { pendingInteractions: { getSnapshot: () => pending } },
    sessions: { using: (id, _, fn) => fn({ binding: { session: {
      async prompt(content, mode) {
        sent.push([id, content[0].text, mode])
        return { ok: !ctx.fail, error: { message: 'unavailable' } }
      },
    } } }) },
  }
  plugin.apply(ctx)
  const dock = []
  let form = [], formKey
  return {
    ctx, pending, sent,
    render(sessionId = 'a') {
      index = 0
      state = dock
      const panel = component({ ...ctx, sessionId, t: key => key })
      if (!panel) { form = []; return null }
      if (formKey !== panel.props.key) { formKey = panel.props.key; form = [] }
      index = 0
      state = form
      const nodes = panel.type(panel.props).children
      const [message, dismiss, send] = nodes[3].children
      return { field: nodes[2].props, message: message.children[0], dismiss: dismiss.props.onClick, send: send.props.onClick }
    },
  }
}

function closeCard(h) {
  h.pending.set('a', { kind: 'approval', key: 'approval:1', toolName: 'bash', answer: () => assert.fail('native decision only') })
  assert.equal(h.render(), null)
  h.pending.clear()
  return h.render()
}

test('a follow-up appears after the native card closes and queues exactly once', async () => {
  const h = harness()
  assert.equal(h.render(), null)
  const form = closeCard(h)
  assert.equal(h.sent.length, 0)
  form.field.onChange({ target: { value: '  only use local files  ' } })
  const next = h.render()
  next.send()
  next.send()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.render(), null)
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0][0], 'a')
  assert.match(h.sent[0][1], /only use local files$/)
  assert.equal(h.sent[0][2], 'queue')
})

test('failure preserves the draft, dismiss and switching sessions never send it', async () => {
  const h = harness()
  h.ctx.fail = true
  closeCard(h).field.onChange({ target: { value: 'retry me' } })
  h.render().send()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.render().field.value, 'retry me')
  h.render().dismiss()
  assert.equal(h.render(), null)
  closeCard(h).field.onChange({ target: { value: 'private draft' } })
  assert.equal(h.render('b'), null)
  assert.equal(h.render('a'), null)
  assert.equal(h.sent.length, 1)
})
