// 入口坐标规则与全量更新回归；无网络写入。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = fs.readFileSync(new URL('../src/features/data-plane-nodes/lib/location.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const module = { exports: {} }
vm.runInNewContext(code, { module, exports: module.exports })
const { parseEntryCoordinates: parse, buildEntryNodeUpdate: update } = module.exports

for (const [latitude, longitude] of [['0', '0'], ['-90', '-180'], ['90', '180'], ['23.129100', '113.264400']]) {
  const result = parse(latitude, longitude, 'active')
  assert.equal(result.ok, true)
  assert.equal(result.has_coordinates, true)
  assert.equal(result.latitude, Number(latitude))
  assert.equal(result.longitude, Number(longitude))
}
for (const [latitude, longitude] of [['', ''], ['23', ''], ['', '113'], ['90.1', '0'], ['-90.1', '0'], ['0', '180.1'], ['0', '-180.1'], ['NaN', '0'], ['0', 'Infinity']]) {
  assert.equal(parse(latitude, longitude, 'active').ok, false)
}
for (const status of ['isolated', 'disabled']) {
  const cleared = parse(' ', '', status)
  assert.equal(cleared.ok, true)
  assert.equal(cleared.has_coordinates, false)
  assert.equal(cleared.latitude, 0)
  assert.equal(cleared.longitude, 0)
  assert.equal(parse('23', '', status).ok, false)
}

const node = { node_id: 'relay-existing', display_name: '入口', enabled: true, advertise_host: 'example.com', scheduling_status: 'active', location_name: '广州', has_coordinates: true, latitude: 23.1291, longitude: 113.2644 }
for (const patch of [{ display_name: '改名称' }, { enabled: false }, { enabled: true }, { scheduling_status: 'isolated' }, { scheduling_status: 'active' }]) {
  const request = update(node, patch)
  assert.equal(request.node_id, node.node_id)
  assert.equal(request.location_name, '广州')
  assert.equal(request.has_coordinates, true)
  assert.equal(request.latitude, 23.1291)
  assert.equal(request.longitude, 113.2644)
}
const zero = update({ ...node, latitude: undefined, longitude: undefined })
assert.equal(zero.has_coordinates, true)
assert.equal(zero.latitude, 0)
assert.equal(zero.longitude, 0)
const cleared = update(node, { has_coordinates: false, latitude: 0, longitude: 0 })
assert.equal(cleared.has_coordinates, false)
assert.equal(cleared.latitude, 0)
console.log('入口坐标边界、零值、成对清除及所有节点更新路径的坐标保留检查通过')
