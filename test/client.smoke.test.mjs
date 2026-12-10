import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')

function boot() {
  let loaded
  const store = {
    getSnapshot: () => new Map(),
    subscribe: () => () => {},
  }
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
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
