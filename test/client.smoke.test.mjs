import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')

function boot(sessionId) {
  let loaded
  const store = {
    getSnapshot: () => new Map(),
    subscribe: () => () => {},
  }
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial = sessionId) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useCallback: (fn) => fn,
    useRef: () => ({ current: null }),
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useEffect: () => {},
  }
  const registrations = []
  const ctx = {
    effect: (fn) => { fn() },
    locale: { register: () => () => {} },
    uiSession: { pendingInteractions: store },
    slots: {
      inject: (_name, fn) => { fn() },
      register: (options, component) => {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  const window = {
    __ModuleLoader__: {
      load: (definition) => {
        loaded = definition.factory((specifier) => {
          if (specifier === 'react') return react
          throw new Error('unexpected require: ' + specifier)
        })
      },
    },
  }
  vm.runInNewContext(source, {
    window,
    document: { getElementById: () => null, head: { appendChild() {} }, createElement: () => ({}) },
    fetch: async () => ({}),
  })
  return { loaded, ctx, registrations }
}

test('the client bundle registers one frame layer and exports apply/inject', () => {
  const { loaded, ctx, registrations } = boot()
  assert.equal(typeof loaded.apply, 'function')
  assert.deepEqual(Array.from(loaded.inject), ['slots', 'locale', 'uiSession'])
  loaded.apply(ctx)
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].options.name, 'conversation.hero.frame')
  assert.equal(registrations[0].options.id, 'approval-reply')
  assert.equal(typeof registrations[0].component, 'function')
})

test('the frame layer keeps rendering its children', () => {
  const { loaded, ctx, registrations } = boot()
  loaded.apply(ctx)
  const Layer = registrations[0].component
  const rendered = Layer({ children: 'CHILD', t: (key) => key })
  assert.equal(rendered.type, 'div')
  assert.ok(rendered.children.includes('CHILD'))
})

for (const layout of ['sessionStatus', 'pendingInteractions']) {
  test('reads the current session approval from ' + layout, () => {
    const { loaded, ctx, registrations } = boot('target')
    const approval = { kind: 'approval', key: 'approval:1', answer() {} }
    const entries = new Map()
    ctx.uiSession = { [layout]: { getSnapshot: () => entries, subscribe: () => () => {} } }
    loaded.apply(ctx)
    const { component: Layer, options } = registrations[0]
    const slot = Layer({ children: 'native card', ...options.inject() }).children[1]
    const wrap = (pending) => layout === 'sessionStatus' ? { pendingInteraction: pending } : pending
    entries.set('other', wrap(approval))
    assert.equal(slot.type(slot.props), null)
    entries.set('target', wrap({ kind: 'question' }))
    assert.equal(slot.type(slot.props), null)
    entries.set('target', wrap(approval))
    const panel = slot.type(slot.props)
    assert.equal(panel.props.pending, approval)
    assert.equal(panel.props.key, approval.key)
    assert.equal(panel.type(panel.props).props['data-dsh-approval-reply'], true)
    entries.delete('target')
    assert.equal(slot.type(slot.props), null)
  })
}
