# cf-s3-proxy

把 `https://www.starlandfile.space/app/*` 反代到 AWS S3 桶
`slientapp-256130491031-us-west-1-an`，并让 Cloudflare 边缘缓存生效。
只接管 `/app/*`（文件下载），上传接口 `/api/v1/*` 与其它路径仍回源到 edge nginx。

## 为什么需要这一层

S3 裸端点没有自定义域名绑定能力，只从请求的 Host 解析桶名：

- `Host: www.starlandfile.space` → S3 认为桶名是 `www.starlandfile.space` → `NoSuchBucket`
- `Host: slientapp-....s3.us-west-1.amazonaws.com` → 正常解析到该桶

Cloudflare 免费/Pro/Business 的 Origin Rules 又**不允许**重写 Host 头
（那是 Enterprise 专属），所以不能在 DNS 层直接把源站指到 S3。

Worker 里用桶域名构造 URL 去 `fetch()`，运行时按 URL 生成 `Host` 和 TLS SNI，
两者天然正确 —— 相当于「不重写」就解决了问题。

## 目录

```
wrangler.toml        路由、源站地址、边缘 TTL / 浏览器 TTL、兼容性开关
src/index.js         Worker 代码
scripts/verify.sh    验证 x-cache 是否 MISS -> HIT
scripts/purge.sh     下架后手动清理边缘缓存（按 S3 URL；RetireFile 已自动调用）
```

## 缓存时长：两级 TTL 分开设

| 变量 | 当前值 | 管什么 | 改动的影响 |
|---|---|---|---|
| `EDGE_TTL` | **86400（1 天）** | 每个 PoP 多久回源一次 S3 | 越长回源越少；下架后最长这么久才自然过期 |
| `BROWSER_TTL` | **300（5 分钟）** | 浏览器本地留多久 | 只影响下架生效速度，**不影响回源次数** |

必须分开的原因：S3 上的对象带着 `public, max-age=31536000, immutable`（Go 侧
`internal/service/file.go` 写的）。若原样透传给浏览器，用户机器会把安装包留一年，
那时**清边缘缓存也没用**——客户端根本不会再发请求。所以 Worker 对 `/app/` 的
2xx 响应强制覆盖成 `BROWSER_TTL`。

非 2xx 一律 `cache-control: no-store`（同时 `cacheTtlByStatus` 中 4xx/5xx 的 TTL 为 0），
避免 zone 级 Browser Cache TTL 把 403/404 补成 4 小时，或错误被边缘缓存。

边缘 1 天完全安全：浏览器过期后只是再问一次 CF，命中边缘，不会回源。

### PoP 是什么，与 TTL 的关系

PoP = Point of Presence，Cloudflare 的边缘机房节点（全球 300+ 个城市）。缓存是
**每个 PoP 各自一份**，不共享：

- 新用户打进一个「这个文件还没被缓存过」的 PoP → `MISS`，回源一次；
- 同一 PoP 内后续 1 天内的请求 → `HIT`，S3 零请求；
- 所以回源总量 ≈ **活跃 PoP 数 × 每 1 天一次**，而不是「每次下载一次」。

想再降一档可以开 **Tiered Cache**（免费版可用）：让上层 PoP 回源、下层 PoP 向上层
取，回源次数从「PoP 数」降到「上层层级数」。

## 部署

```bash
cd deploy/aws/migrate/cf-worker
npx wrangler@latest deploy     # 或全局安装 wrangler
```

部署前确认 `wrangler.toml` 里 `routes` 挂的是 `www.starlandfile.space/app/*`
（zone `starlandfile.space`）。Worker 只挂在下载路径上，DNS 记录不需要改。

部署后在 Cloudflare Dashboard 把该 route 的模式设为 **Fail closed**（token 若无 Workers
Routes 权限则只能手动切）。源站对 `/app/*` 已强制 404，即使 Fail open 也不会泄漏 S3。

## 验证

```bash
KEY="app/windows/<真实存在的文件名>"
./scripts/verify.sh "https://www.starlandfile.space/${KEY}" 3
```

期望：

```
#1  code=200  x-cache=MISS  x-served-by=s3
#2  code=200  x-cache=HIT   x-served-by=s3
#3  code=200  x-cache=HIT   x-served-by=s3
```

`x-cache` 是 Worker 从子请求的 `cf-cache-status` 镜像出来的响应头。
注意：`HIT` 是**按 PoP 各自成立**的。在另一个城市/机房首次请求仍会看到 `MISS`，
这不代表配置有问题。

## 与 Cache Rules 的关系

三层概念要分清，否则很容易「改了不生效」：

| 层 | 作用对象 | 是否受 Cache Rules 影响 |
|---|---|---|
| 本 Worker 的 `fetch()` 子请求 | 去 S3 取文件的那次请求 | **会**，但 Worker 的 `cf` 设置优先级更高（需兼容开关） |
| Worker 自身返回的响应 | 回给访客的响应 | 默认不进缓存；Workers Cache(`cache.enabled`) 开启后才缓存，且**完全不受 Cache Rules 影响** |
| Cache Rules | zone 级缓存配置 | 自身 |

优先级顺序（官方文档）：

```
Worker script settings  >  Cache Rules  >  Page Rules
```

**前提**：Worker 的 `cf` 设置要能压过 Cache Rules，必须启用兼容开关
`request_cf_overrides_cache_rules`。兼容日期 `>= 2025-04-02` 时默认开启。
若兼容日期更早且没显式加开关，**Worker 的设置会被静默忽略，Cache Rules 赢** ——
这正是 `wrangler.toml` 里同时写死 `compatibility_date = "2026-12-01"` 和
`compatibility_flags = ["request_cf_overrides_cache_rules"]` 的原因。

zone 上那条「缓存所有状态码 + Edge TTL 14400」的旧 Cache Rule 已无必要：子请求的
`cacheTtlByStatus: {"404": 0}` 会覆盖它。若还留着，建议改为只针对 `/app/*` 且
不缓存 4xx/5xx，或直接停用，缓存策略统一由 Worker 表达。

## 下架安装包：清理边缘缓存（runbook）

`EDGE_TTL = 86400` 意味着**下架后最长 1 天边缘还会发旧包**。缓存 key 是
**子请求的 URL**（S3 域名），不是访客 URL。官方原文：

> The asset will be cached under the hostname specified within the Worker's subrequest
> — not the Worker's own hostname.

### 顺序（错了就白清）

```
1. 删对象        S3 删除对象（fileupload 的 RetireFile 会删对象 + 自动 purge）
2. purge 边缘    手动场景：scripts/purge.sh <key>
3. 回查确认      x-cache 不再是 HIT；对象已删则应看到 403/404
```

**只 purge 不删对象 = 下一次请求立刻回源并重新缓存 1 天**，等于没清。反过来，先删对象
再 purge 是安全的失败模式：删完到 purge 之间，边缘还在发旧包（200），不会误报 404。

`scripts/purge.sh` 默认 `PUBLIC_BASE=https://www.starlandfile.space`，
`S3_ORIGIN` 默认是桶域名；`DRY_RUN=1` 只打印请求体不调用 API。

```bash
CF_API_TOKEN=... CF_ZONE_ID=9f37c7c2677e6459d1988f96f4472c2b \
  ./scripts/purge.sh app/windows/<file-id>
```

### 免费版 purge 限额（2026-09 官方文档）

| 类型 | 限额 |
|---|---|
| 单文件（按 URL，最多 100 URL/请求） | **800 URL/秒** |
| URL / Hostname / Tag / Prefix / Purge Everything | **5 请求/分钟**，令牌桶容量 25 |

成功返回 200 **只代表请求被接受**，不代表条目真被清掉。判据只有一条：回查
`x-cache` / `cf-cache-status` 不再是 `HIT`。

## 回滚

```bash
wrangler delete            # 删除 Worker，route 同时失效
```

删除后 `www.starlandfile.space/app/*` 回到源站 nginx，而 nginx 对 `/app/*` 返回 404
（下载只走 Worker）。因此回滚 Worker 前要先决定替代下载路径，不存在自动回退。

## 限额（Workers Free）

| 项 | 值 | 影响 |
|---|---|---|
| 请求数 | 100,000/天 | 每次下载都算 1 次，命中缓存也算 |
| CPU | 10 ms/请求 | 流式代理约 1–2 ms，网络等待不计入 |
| 缓存单对象 | 512 MB | 业务上限由 Cloudflare 单请求 100MB 决定：`max_release_file_size` = 95 MiB |
| 子请求 | 50/请求 | 只用 1 个，富余 |
