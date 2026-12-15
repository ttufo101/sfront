// 客户端「基础模板」校验：与服务端 proxyrender.ValidateClientBase 保持同一套契约。
// proxy / auto_select / failover 是订阅协议稳定 ID，不是 UI 文案；显示名由客户端 locale map 承担。
// 模板里禁止出现 Proxy / urltest / flback / 自动选择 / 故障转移 等旧名或本地化组名。

import yaml from 'js-yaml'

export interface ValidationResult {
  ok: boolean
  errors: string[] // 阻塞保存
  warnings: string[] // 非阻塞提示
}

const STABLE_GROUP_TYPES: Record<string, string> = {
  proxy: 'select',
  auto_select: 'url-test',
  failover: 'fallback',
}
const STABLE_GROUP_IDS = Object.keys(STABLE_GROUP_TYPES)
const LEGACY_GROUP_NAMES = new Set(['Proxy', 'urltest', 'flback', '自动选择', '故障转移'])
const BUILTIN_TARGETS = new Set(['DIRECT', 'REJECT', 'PASS', 'REJECT-DROP'])

/** 校验基础模板：合法 YAML + proxies/proxy-groups/rules 骨架 + 服务端稳定组契约。 */
export function validateProxyConfig(text: string): ValidationResult {
  const trimmed = text.trim()
  if (!trimmed) {
    return { ok: false, errors: ['配置内容不能为空'], warnings: [] }
  }
  let doc: unknown
  try {
    doc = yaml.load(trimmed)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { ok: false, errors: [message], warnings: [] }
  }
  const errors: string[] = []
  const warnings: string[] = []
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: ['配置根节点必须是 YAML 映射'], warnings: [] }
  }
  const root = doc as Record<string, unknown>

  if (!Array.isArray(root.proxies)) {
    errors.push('基础模板必须包含 proxies 序列（留空写 proxies: []，由系统每次渲染注入）')
  } else if (root.proxies.length > 0) {
    warnings.push('proxies 应留空：出口由出口节点声明生成，模板里手写的节点会被覆盖。')
  }

  const groups = root['proxy-groups']
  if (!Array.isArray(groups)) {
    errors.push('基础模板必须包含 proxy-groups 序列')
  } else {
    if (groups.length !== 3) {
      errors.push(
        `proxy-groups 必须恰好包含 3 个稳定策略组（当前 ${groups.length} 个）：${STABLE_GROUP_IDS.join(' / ')}`,
      )
    }
    const specs = new Map<string, { type: string; refs: string[] }>()
    for (const group of groups as Record<string, unknown>[]) {
      const name = String(group?.name ?? '').trim()
      const type = String(group?.type ?? '').trim()
      if (!name) {
        errors.push('存在未命名策略组')
        continue
      }
      if (specs.has(name)) {
        errors.push(`策略组名称「${name}」重复`)
        continue
      }
      if (LEGACY_GROUP_NAMES.has(name)) {
        errors.push(`策略组「${name}」是旧名或本地化名，必须改用稳定 ID：${STABLE_GROUP_IDS.join(' / ')}`)
      }
      if (!Array.isArray(group?.proxies)) {
        errors.push(`策略组「${name}」必须包含 proxies 序列（留空写 proxies: []）`)
        continue
      }
      specs.set(name, { type, refs: (group.proxies as unknown[]).map(String) })
    }
    for (const [name, wantType] of Object.entries(STABLE_GROUP_TYPES)) {
      const spec = specs.get(name)
      if (!spec) {
        errors.push(`缺少稳定策略组「${name}」（type: ${wantType}）`)
      } else if (spec.type !== wantType) {
        errors.push(`策略组「${name}」的 type 必须是 ${wantType}，当前为 ${spec.type || '空'}`)
      }
    }
    const parent = specs.get('proxy')
    if (parent && (parent.refs.length !== 2 || parent.refs[0] !== 'auto_select' || parent.refs[1] !== 'failover')) {
      errors.push('策略组「proxy」的 proxies 必须严格为 [auto_select, failover]')
    }
    for (const name of ['auto_select', 'failover']) {
      const spec = specs.get(name)
      if (spec && spec.refs.length > 0) {
        errors.push(`策略组「${name}」的 proxies 必须留空：出口由渲染器注入`)
      }
    }
    for (const [name, spec] of specs) {
      for (const ref of spec.refs) {
        if (ref && !BUILTIN_TARGETS.has(ref) && !specs.has(ref)) {
          warnings.push(`策略组「${name}」引用了未定义的分组「${ref}」。`)
        }
      }
    }
  }

  const rules = root.rules
  if (rules === undefined) {
    warnings.push('未检测到 rules 段，客户端可能没有分流规则。')
  } else if (!Array.isArray(rules)) {
    errors.push('rules 必须是序列')
  } else {
    for (const raw of rules as unknown[]) {
      if (typeof raw !== 'string') {
        errors.push('rules 中只能包含字符串规则')
        continue
      }
      const parts = raw.split(',')
      if (parts.length < 2) continue
      const target = parts[parts.length - 1].trim()
      if (LEGACY_GROUP_NAMES.has(target)) {
        errors.push(`分流规则「${raw}」引用了旧名或本地化组名「${target}」，请改用稳定 ID「proxy」`)
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings }
}
