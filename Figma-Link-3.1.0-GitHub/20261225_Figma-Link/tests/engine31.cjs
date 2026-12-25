'use strict'

// Run the plugin's actual job handler with a small, in-memory Figma document.
// This checks scene data and transactions, not fonts or pixel rendering.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const vm = require('node:vm')

const source = readFileSync(join(__dirname, '..', 'plugin/code.js'), 'utf8')
const plugin = new vm.Script(source, { filename: 'figma-link-plugin.js' })

function documentHost() {
  let serial = 0
  const nodes = new Map()
  class Layer {
    constructor(type, parent) {
      this.type = this.name = type
      this.id = '1:' + ++serial
      this.x = this.y = 0
      this.resize(100, 100)
      this.data = Object.create(null)
      if (type !== 'TEXT') this.children = []
      nodes.set(this.id, this)
      if (parent) parent.appendChild(this)
    }
    resize(width, height) { Object.assign(this, { width, height }) }
    resizeWithoutConstraints(width, height) { this.resize(width, height) }
    get absoluteBoundingBox() {
      const { width, height } = this
      const origin = this.parent?.absoluteBoundingBox
      return { x: (origin?.x ?? 0) + this.x, y: (origin?.y ?? 0) + this.y, width, height }
    }
    detach() {
      if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this)
      this.parent = null
    }
    appendChild(node) {
      node.detach()
      this.children.push(node)
      node.parent = this
    }
    remove() {
      for (const child of this.children || []) child.remove()
      this.detach()
      this.removed = true
      nodes.delete(this.id)
    }
    setPluginData(key, value) { this.data[key] = value }
    getPluginData(key) { return this.data[key] ?? '' }
    async setReactionsAsync(reactions) {
      await host.onLink?.(this)
      this.reactions = reactions
    }
  }
  const root = new Layer('DOCUMENT')
  const page = new Layer('PAGE', root)
  page.loadAsync = async () => {}
  const original = new Layer('FRAME', page)
  original.name = 'Original'
  original.resize(240, 300)
  new Layer('TEXT', original).characters = 'Keep this text'
  page.selection = [original]

  // Keep child order, node IDs, geometry, plugin data and selection in snapshots.
  const snapshot = node => JSON.stringify(node, (key, value) => key === 'parent' ? value?.id : value)
  const canvas = () => [snapshot(page), [...nodes.keys()]]
  const host = { page, original, snapshot, canvas, onLink: null }
  host.start = async () => {
    let reply
    const figma = {
      root, currentPage: page,
      getNodeByIdAsync: async id => nodes.get(id) || null,
      createFrame: () => new Layer('FRAME', page),
      createSection: () => new Layer('SECTION', page),
      createRectangle: () => new Layer('RECTANGLE', page),
      createText: () => new Layer('TEXT', page),
      loadFontAsync: async () => {},
      viewport: { scrollAndZoomIntoView() {} },
      ui: { postMessage(message) { reply = structuredClone(message) } },
      on() {}, showUI() {}
    }
    plugin.runInNewContext({ figma, __html__: '' })
    const send = (type, fields = {}) => figma.ui.onmessage({
      channel: 'a'.repeat(32), session: 'sample', type, ...fields
    })
    await send('ready')
    await send('bound')
    host.stop = () => send('stop')
    host.run = async (args, op = 'apply') => {
      reply = undefined
      await send('job', { job: { id: 'sample-job', op, args: { ...structuredClone(args), design31: true } } })
      assert.equal(reply?.type, 'result')
      if (!reply.ok) throw new Error(reply.error)
      return reply.data
    }
  }
  host.design = {
    id: page.id, requestId: 'sample-001',
    frames: [
      { name: 'Overview', width: 320, height: 480, children: [
        { type: 'TEXT', ref: 'open', name: 'Action', text: 'Open details', width: 120, height: 24 }
      ] },
      { name: 'Details', ref: 'details', width: 320, height: 480 }
    ],
    links: [{ from: 'open', to: 'details' }]
  }
  return host
}

test('import two linked boards, verify and deduplicate after restarting the plugin', async () => {
  const h = documentHost()
  await h.start()
  const before = h.canvas()
  const original = h.snapshot(h.original)
  assert.equal((await h.run(h.design, 'verify')).complete, false)
  assert.deepEqual(h.canvas(), before)

  const result = await h.run(h.design)
  assert.equal(result.complete, true)
  assert.equal(result.revisions.length, 2)
  assert.ok(result.revisions.every(Boolean))
  assert.equal(h.page.children.length, 3)
  const [existing, first, second] = h.page.children
  assert.equal(existing, h.original)
  assert.equal(h.snapshot(existing), original)
  assert.ok(first.x >= existing.x + existing.width)
  assert.ok(second.x >= first.x + first.width)
  assert.deepEqual(result.frames.map(n => n.id), [first.id, second.id])
  assert.equal(first.children[0].characters, 'Open details')
  assert.equal(first.children[0].reactions[0].actions[0].destinationId, second.id)

  const saved = h.canvas()
  await h.start()
  for (const op of ['verify', 'apply']) {
    const replay = await h.run(h.design, op)
    assert.equal(replay.complete, true)
    assert.equal(replay.alreadyExists, true)
    assert.deepEqual(replay.frames, result.frames)
    assert.deepEqual(replay.revisions, result.revisions)
    assert.deepEqual(h.canvas(), saved)
  }
  const changed = structuredClone(h.design)
  changed.frames[0].name = 'Updated'
  assert.equal((await h.run(changed, 'verify')).complete, false)
  await assert.rejects(h.run(changed), /同编号设计不完整或内容已变化/)
  assert.deepEqual(h.canvas(), saved)
})

test('a partial batch is reported, never silently rebuilt', async () => {
  const h = documentHost()
  await h.start()
  await h.run(h.design)
  h.page.selection = [h.original]
  h.page.children[2].remove()
  const before = h.canvas()
  const partial = await h.run(h.design, 'verify')
  assert.equal(partial.complete, false)
  assert.equal(partial.frames.length, 1)
  await assert.rejects(h.run(h.design), /同编号设计不完整/)
  assert.deepEqual(h.canvas(), before)
})

test('explicit placement cannot cover an existing board', async () => {
  const h = documentHost()
  await h.start()
  const before = h.canvas()
  await assert.rejects(h.run({ ...h.design, placement: 'point', x: 0, y: 0 }), /指定坐标已有内容/)
  assert.deepEqual(h.canvas(), before)
})

test('replacement requires approval and preserves manually edited boards as originals', async () => {
  const h = documentHost()
  await h.start()
  const initial = { ...h.design, frames: [h.design.frames[0]], links: [] }
  const result = await h.run(initial)
  const imported = h.page.children[1]
  const update = {
    ...initial, requestId: 'sample-002', replaceRequestId: initial.requestId,
    replaceIds: [imported.id], replaceRevisions: result.revisions
  }
  const before = h.canvas()
  await assert.rejects(h.run(update), /覆盖需在 Mac 端单独确认/)
  assert.deepEqual(h.canvas(), before)

  imported.children[0].characters = 'Manual change'
  const edited = h.snapshot(imported)
  const next = await h.run({ ...update, approved: true })
  assert.equal(next.complete, true)
  assert.equal(next.copied, true)
  assert.equal(h.page.children[1], imported)
  assert.equal(h.snapshot(imported), edited)
  assert.equal(h.page.children[2].children[0].characters, 'Open details')
})

test('disconnect during linking rolls back both boards, their section and selection', async () => {
  const h = documentHost()
  await h.start()
  const before = h.canvas()
  const design = { ...h.design, section: 'Sample section' }
  h.onLink = async node => {
    assert.equal(node.parent.parent.type, 'SECTION')
    assert.equal(node.parent.parent.children.length, 2)
    await h.stop()
  }
  await assert.rejects(h.run(design), /文件已断开/)
  assert.deepEqual(h.canvas(), before)
  h.onLink = null
  await h.start()
  const retry = await h.run(design)
  assert.equal(retry.complete, true)
  assert.equal(h.page.children[1].children.length, 2)
})

for (const name of ['minimal', 'two-frames']) {
  test('import the public example ' + name, async () => {
    const design = JSON.parse(readFileSync(join(__dirname, '..', 'examples', name + '.json'), 'utf8'))
    const h = documentHost()
    await h.start()
    const before = h.snapshot(h.original)
    const result = await h.run({ ...design, id: h.page.id })
    assert.equal(result.complete, true)
    assert.equal(result.frames.length, design.frames.length)
    assert.equal(h.snapshot(h.original), before)
    if (design.links) {
      const [first, second] = h.page.children.slice(1)
      assert.equal(first.children[0].reactions[0].actions[0].destinationId, second.id)
    }
  })
}
