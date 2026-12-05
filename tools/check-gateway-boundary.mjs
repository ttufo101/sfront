// 后台入口回归：从真实调用点提取方法，校验文档，并执行真实 transport（mock fetch，无网络写入）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')
const groups = { admin: new Set(), deployer: new Set(), login: new Set() }
const groupOf = {
  adminCall: 'admin', xrpcAdminCall: 'admin', useXrpcQuery: 'admin', useXrpcMutation: 'admin',
  callDeployer: 'deployer', xrpcLoginCall: 'login',
}
for (const file of fs.readdirSync(path.join(root, 'src/features'), { recursive: true })) {
  if (!/\.(ts|tsx)$/.test(file)) continue
  const source = ts.createSourceFile(file, read(`src/features/${file}`), ts.ScriptTarget.Latest, true)
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text
      assert.notEqual(name, 'xrpcCall', `${file}: 业务调用须使用集中契约封装`)
      if (groupOf[name]) {
        assert.ok(node.arguments[0] && ts.isStringLiteral(node.arguments[0]), `${file}: 动态方法需人工核查白名单`)
        groups[groupOf[name]].add(node.arguments[0].text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}
const sorted = (set) => [...set].sort()
function contractMethods(file, name) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)
  const contract = source.statements.find((n) => ts.isInterfaceDeclaration(n) && n.name.text === name)
  assert.ok(contract, `缺少契约 ${name}`)
  return contract.members.map((n) => n.name.text).sort()
}
assert.deepEqual(sorted(groups.admin), contractMethods('src/lib/xrpc/admin-contract.ts', 'AdminContract'))
assert.deepEqual(sorted(groups.deployer), contractMethods('src/lib/xrpc/deployer-contract.ts', 'DeployerContract'))
assert.deepEqual(sorted(groups.login), ['Login', 'RefreshToken'])
const protocol = read('gateway-protocol.md')
for (const [group, methods] of Object.entries(groups)) {
  const marker = `\x60\x60\x60text\nstarland.${group}.com\n`
  const block = protocol.replaceAll('\r\n', '\n').split(marker)[1]?.split('\x60\x60\x60')[0]
  assert.ok(block, `文档缺少 ${group} 方法块`)
  assert.deepEqual(block.trim().split('\n').sort(), sorted(methods), `${group} 文档与调用点不一致`)
  console.log(`${group} (${methods.size}): ${sorted(methods).join(', ')}`)
}

function evaluate(source, imports, extra = {}) {
  const module = { exports: {} }
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(js, {
    exports: module.exports, module,
    require(name) {
      assert.ok(Object.hasOwn(imports, name), `未声明的运行时依赖 ${name}`)
      return imports[name]
    },
    ...extra,
  })
  return module.exports
}
const types = evaluate(read('src/lib/xrpc/types.ts'), {})
const contract = evaluate(read('src/lib/xrpc/admin-contract.ts'), {})
for (const dev of [true, false]) {
  let token = 'valid-admin-token'
  let refreshCalls = 0
  let clearCalls = 0
  let response = { ok: true, status: 200, body: { code: 0, msg: 'ok', data: { result: 'ok' } } }
  const requests = []
  const config = { apiBase: dev ? 'https://ignored.invalid' : '', adminEndpoint: '/startlandapi', devType: 'pc', appVersion: 'test' }
  const storage = new Map()
  const transport = evaluate(read('src/lib/xrpc/transport.ts').replaceAll('import.meta.env.DEV', String(dev)), {
    '@/config': { config },
    sonner: { toast: { error() {} } },
    '@/lib/auth/session': {
      clearSession() { clearCalls++ },
      getAccessToken: () => token,
      async getValidAccessToken() { refreshCalls++; return token },
    },
    '@/lib/utils': { uuidV4: () => 'fixed-browser-id' },
    './admin-contract': contract,
    './types': types,
  }, {
    AbortController, setTimeout, clearTimeout,
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    async fetch(url, options) {
      requests.push({ url, ...options })
      return { ok: response.ok, status: response.status, json: async () => response.body }
    },
  })
  const deployer = evaluate(read('src/lib/xrpc/deployer-contract.ts'), { './transport': transport })
  const params = { uid: '9223372036854775807', operation_reason: 'boundary regression' }
  for (const [group, methods] of Object.entries(groups)) {
    for (const method of methods) {
      const result = group === 'admin' ? await transport.adminCall(method, params)
        : group === 'deployer' ? await deployer.callDeployer(method, params)
          : await transport.xrpcLoginCall(method, params)
      assert.equal(result.result, 'ok')
      const request = requests.at(-1)
      assert.equal(request.url, '/startlandapi')
      assert.equal(request.method, 'POST')
      assert.equal(request.headers['Content-Type'], 'application/json')
      const envelope = JSON.parse(request.body)
      assert.deepEqual(Object.keys(envelope).sort(), ['com', 'req'])
      assert.equal(envelope.req.module, `starland.${group}.com`)
      assert.equal(envelope.req.method, method)
      assert.deepEqual(envelope.req.params, params)
      assert.equal(envelope.com.jwt_token, token)
      assert.equal(envelope.com.dev_type, 'pc')
    }
  }
  if (!dev) {
    config.apiBase = 'https://admin.example.invalid'
    await transport.adminCall('ListUsers', {})
    assert.equal(requests.at(-1).url, 'https://admin.example.invalid/startlandapi')
  }
  token = null
  const callsBefore = refreshCalls
  await transport.xrpcLoginCall('Login', { email: 'test@example.invalid', password: 'test-only' })
  await transport.xrpcLoginCall('RefreshToken', { refresh_token: 'test-refresh-only' })
  assert.equal(refreshCalls, callsBefore, '登录/刷新不可递归触发刷新处理器')
  assert.equal(JSON.parse(requests.at(-1).body).com.jwt_token, '')
  const before = requests.length
  await assert.rejects(() => transport.adminCall('ListUsers', {}), (e) => e.code === 401 && e.kind === 'auth')
  assert.equal(requests.length, before, '无会话时不得发出管理请求')
  token = 'expired-token'
  response = { ok: false, status: 401, body: { code: 401, msg: 'expired' } }
  const clearBefore = clearCalls
  await assert.rejects(() => transport.adminCall('ListUsers', {}), (e) => e.code === 401 && e.kind === 'auth')
  assert.equal(clearCalls, clearBefore + 1)
  await assert.rejects(() => transport.xrpcLoginCall('Login', {}), /expired/)
  assert.equal(clearCalls, clearBefore + 1, '登录业务错误不能触发清会话')
  response = { ok: true, status: 200, body: { code: 401, msg: 'expired' } }
  await assert.rejects(() => deployer.callDeployer('ListNodeAssets', {}), (e) => e.kind === 'auth')
  response = { ok: false, status: 403, body: { code: 403, msg: 'admin privilege required' } }
  await assert.rejects(() => transport.adminCall('ListUsers', {}), /admin privilege required/)
  console.log(`${dev ? '开发代理' : '生产同源/绝对 origin'}：72 个方法、明文 JSON、Token、无会话、401/403 回归通过`)
}
// ---- 入口边界静态扫描 ----
// 后台只允许走 /startlandapi（明文 JSON）。下面三类串一旦出现在非注释代码里，
// 说明有人把 C 端加密入口、C 端网关端口或外部可伪造的身份头接进来了，必须人工复核。
assert.match(
  read('src/config/index.ts'),
  /adminEndpoint:\s*'\/startlandapi'/,
  'config.adminEndpoint 必须固定为 /startlandapi',
)

const FORBIDDEN = [
  { pattern: /csapi/i, why: 'C 端加密入口 /csapi' },
  { pattern: /:12002\b/, why: 'C 端网关端口 12002' },
  { pattern: /xmd-/i, why: '外部可伪造的 xmd-* 身份头' },
]
const isCommentLine = (line) => {
  const t = line.trim()
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')
}
let scanned = 0
for (const file of fs.readdirSync(path.join(root, 'src'), { recursive: true })) {
  if (!/\.(ts|tsx)$/.test(file)) continue
  const rel = `src/${file}`
  scanned++
  read(rel).split('\n').forEach((line, index) => {
    if (isCommentLine(line)) return
    for (const rule of FORBIDDEN) {
      if (rule.pattern.test(line)) {
        assert.fail(`${rel}:${index + 1} 出现${rule.why}：${line.trim()}`)
      }
    }
  })
}

// 生产/开发基址只能是 origin：带路径会绕过同源反代，指向 C 端入口则整条链路错位。
const envPath = path.join(root, '.env')
if (fs.existsSync(envPath)) {
  const line = fs.readFileSync(envPath, 'utf8').split('\n').find((l) => l.startsWith('VITE_API_BASE=')) ?? ''
  const base = line.slice('VITE_API_BASE='.length).trim()
  assert.ok(!base.includes('/startlandapi'), 'VITE_API_BASE 不能包含 /startlandapi 路径')
  assert.ok(!base.includes('12002'), 'VITE_API_BASE 不能指向 C 端网关 12002')
}

console.log(`入口边界静态扫描：${scanned} 个文件，无 csapi / 12002 / xmd- 残留`)
console.log('后台入口回归通过；mock 网络，不替代新网关服务端授权和运行时联调。')
