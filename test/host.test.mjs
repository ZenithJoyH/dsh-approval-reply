import assert from 'node:assert/strict'
import test from 'node:test'
import * as host from '../lib/index.js'

test('compatibility host is inert: no approval hook or private HTTP bridge', () => {
  assert.equal(host.name, 'approval-reply')
  assert.deepEqual(host.inject, [])
  assert.equal(typeof host.apply, 'function')
  const ctx = { on() { assert.fail('host must not listen to approval events') }, inject() { assert.fail('host must not inject web services') } }
  assert.equal(host.apply(ctx), undefined)
})
