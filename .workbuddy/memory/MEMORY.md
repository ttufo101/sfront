# Starland 管理后台前端 — 项目长期约定

> 事实源：`E:\sfront\release-center.md`（发布中心唯一有效方案 §13.16；落地出口声明式改造 §14，含 §14.7 执行记录 / §14.8 删除 / §14.9 出口页 / §14.10 组名 / §14.11 稳定组契约 / §14.12 删除边界；OSS 改造 §15、日志 §15.6）+ 冻结契约 `admin-contract.ts` / `deployer-contract.ts` + proto。本文件只留跨会话硬约定与排障要点，历史细节查方案文档或 `.workbuddy/memory/YYYY-MM-DD.md`。

## 技术栈与协议
- React 18 + TS + Vite + shadcn/ui 2.x + Tailwind 3.4 + react-router-dom；数据获取自研 useXrpcQuery/useXrpcMutation（无 TanStack Query）。primary=#0052D9。目录 `src/features/<domain>/{api,components,pages}`、`src/lib/xrpc`、`src/app`、`src/components/ui`；依赖 app→features→components/lib，页面禁止直接 fetch/手写信封。
- 网关 HTTP POST 信封 `{com, req:{module,method,params}}` → `{code,msg,data}`；后台 `/startlandapi`，module `starland.admin.com`（登录 `starland.login.com`、发布 `starland.deployer.com`）。int64/uint64=十进制字符串、lower-camel、data 为 native-json 不二次解析；页面不得自维护第二套契约清单。
- 待对齐：admin.proto int64 标 JS_NUMBER 与字符串约定冲突；LoginResponse 无 role（JWT 解码兜底）；GetUserSubscriptions 响应字段名暂定。

## 环境 / 构建 / 部署
- `.env`：`VITE_API_BASE`(空=同源反代)、`VITE_USE_MOCK`、`VITE_FILE_API_BASE`(仅上传)；`VITE_FILE_SERVICE_TOKEN` 已删（前端不持有服务令牌）。dev vite proxy `/startlandapi`→API_BASE、`/api/v1`→文件服务。
- 部署 develop-tg `/opt/starland-admin-web`（**不是** openresty html 目录）：`cd dist && scp -r assets develop-tg:/opt/starland-admin-web/ && scp index.html develop-tg:/opt/starland-admin-web/index.html && ssh develop-tg "systemctl reload openresty"`。先 assets 后 index.html；非交互 SSH 无 `openresty` 命令。
- 校验必须 `npx tsc --noEmit && npx vite build`；**勿用 `npm run build | tail`**（退出码恒 0 掩盖失败）。
- 沙箱 safe-delete：`npm i` 回滚会拦掉原生包（@esbuild/win32-x64、@rollup/rollup-win32-x64-msvc）并 prune 依赖，**勿用 `npm i` 修复**，用 `npm pack` + `tar -xzf --strip-components=1` 补回（rollup 4.63.2 / esbuild 0.21.5）。Python sitecustomize hook 拦 `shutil.rmtree`/`os.remove`；真删需 ctypes 直调 kernel32，仅在用户明确授权时用。

## 后端拓扑 / 排障
- develop-hy(47.120.10.73)：网关+微服务+MySQL(starlandbd:3136)，对外 `:12001` 收 `/startlandapi`；develop-tg(106.52.77.108)：文件服务(:80, openresty 前置)+ OSS。端口 admin 8050 / feedback 8060 / login 8010 / starcore 8030 / order 8040 / vfcode 8020 / uidflake 7010 / deployer 8080。
- 网关加 module：config.yaml 顶部 `starland.deployer.com: {mod: ip, network: grpc, addr: 127.0.0.1:8080, timeout: 10s}` + `api:` 加 method 白名单，重启生效。网关 deadline 15s、→deployer HTTP client 10s；长任务必须异步（Start/Get/List + 任务表），`StartDeploy` 链路禁 SSH，批次创建只做纯本地校验、复验放异步 worker fail-closed。
- **OSS（11-20 起，MinIO 已换）**：公开桶 `silentapp`/`https://oss.silentapp.store`（安装包），私有桶 `deploye`（预签名）。fileupload 只剩 5 个 POST 上传路由、HTTP GET 下载全删；下载一律用后端 gRPC `GetFileAccessUrl`/`BatchGetFileAccessUrls` 签发（log/feedback 7d、artifact 1h、secret 10min）。openresty 对 5 个上传路径配精确 POST location，其余 `/api/` deny all。前端不拼 OSS 地址、不持有 service token（§15）。
- 应用版本发布：选文件→算 SHA-256→`POST /api/v1/app-releases`（Bearer + `Idempotency-Key` UUID v4 + `X-File-Size` + `X-File-SHA256`，表单 file/platform/package_type，接受 201/200）→ `file_id/filename/size/sha256` → `PublishAppVersion` 转发；**展示与下发只认 `release.update_url`**（`https://oss.silentapp.store/app/<platform>/<file_id>`，对象键同形），上传响应 url 不当长期数据。平台 Android/APK、Windows/EXE、macOS/DMG+PKG；iOS/IPA 已下线。
- 鉴权：网关 JWT `jwt.key` 与 fileupload `JWT_SECRET` 同一密钥；上传 JWT 走 `xmd-uid` 身份。反馈附件 `attachment.url`、安装包 `release.update_url`、工单 `log_url` 均由后端签发；**只 `GetFeedbackDetail` 签发、列表不签发**。
- 反馈图片/日志（§15.6）：`AttachmentGallery` 只用 `attachment.url` 直出 `<img>`，空 URL/失败保留文件名·尺寸·类型占位，`onError` 重拉一次 `GetFeedbackDetail`（`key={url}`、按 file_id 限 1 次）+ 手动刷新。`admin.proto` `AdminFeedbackTicket.log_url=24`（reserved 20、原最大 23），单文件 protoc 重生成 pb.go（**勿跑**会清空 `src/` 的 `make compile`）；网关把 `Response.Data` 当 raw JSON 透传 → **网关不用重编**。诊断日志 file_id 实为 `t_feedback_attachment` 的 `diagnostic-log` 记录（工单表无此列），由 feedback 回填 `Ticket.FileID`。登录页密码框有显隐切换。
- SSH：develop-hy / develop-tg 走 `~/.ssh/config`；login/gateway 用 systemctl，其余 `/opt/<svc>/setup.sh`。**落地机 SSH 直连全被拒**，只有 deployer 内存中的 ed25519 纳管私钥能连；只读勘查用临时 Go 程序复用 `executor.NewSSHExecutor` + `store.GetNode()`，私钥绝不落盘。数据面写操作前必先 `ListDataPlaneNodes` 取实时状态；`RotateDataPlaneNodePassword` 会立即使在线节点失效。
- 上线手法：新二进制写 `<binary>.new` 后 `mv -f` 原子替换（避免 Text file busy）；deployer `/opt/deployer/setup.sh restart`、fileupload `systemctl restart fileupload`、admin `/opt/admin/setup.sh restart`。develop-hy glibc 2.32 二进制可在 develop-tg glibc 2.39 跑（先 `ldd`）。
- 排障要点：`WriteFile` 必须 `mkdir -p` 父目录；`restart_cmd=none`=不重启；`artifact_cache_dir` 是死配置；`t_operation_batch` 3 条历史纳管批次与 6 条历史任务不要清空。60MB+ ELF 曾因 `http.Client.Timeout=60s` 下载截断，已放宽 client 10min / itemCtx 15min；`ArtifactClient.fetch()` 对 `unexpected EOF` 最多 3 次 GET 重试（2s/4s），sha mismatch / ctx 取消不重试。**mihomo 构建**必须按 Makefile `-tags with_gvisor -trimpath -ldflags '-w -s'`，默认 `go build` 缺 TUN 栈不能上线。

## 用户硬口径
- 11-16：系统未真实上线、无真实用户，**不用考虑兼容性与线上稳定性，可删除无效代码/配置**（覆盖 11-15 的兼容约定）。
- 11-13：后续所有包/组件发布走管理后台；`/root/sproj/AGENTS.md` 的「Mihomo 人工发布」是旧约定。**deployer 不可发布自身**（deploy-one.sh 会 stop 自杀）。
- **防火墙**：不读/不生成/不改 ufw 与 nft 白名单，人工处理（已清的只有 `hysteria_*` redirect 残留表）。11-17 公网不可达的拦点在主机之外的云安全组/上游 ACL，改 ufw 无效。
- 11-21：**下架只在落地出口页做**（`SetOutletListing` 端口级）；台账页不放任何下架按钮/筛选项/状态列，不新增「服务器下架」RPC；中转下架走「中转接入」`scheduling_status=isolated`。

## 应用发布中心（§13.16，唯一有效方案）
- `app_key` = 目录名 = 二进制名 = unit 名来源；启动命令可编辑（首段须 == app_key，token 白名单，禁 `%`/元字符）；`requires_identity` 显式开关；`//go:embed assets/setup-service.tpl.sh` 由 worker **每台每次部署重新渲染覆盖** `/opt/<key>/setup.sh`（派生物，不能「存在即跳过」）。
- 身份：mihomo fork 自读 `/etc/starland/node-identity`（0600、fail-closed）；`ConfirmBootstrap` 生成 32B 明文 → bcrypt 写 `t_dataplane_node` → SSH 写身份文件，幂等+失败回滚。**`issueNodeIdentity` 必须保留**；`InitNodeIdentity` RPC 与 `LifecycleCommand` 的 `systemd:` 分支 / `safeUnitPattern` 已删。
- 统一约定 `/opt/<app_key>/{<app_key>, conf/config.yaml, conf/server.crt, conf/server.key, setup.sh, log/}` + `/etc/systemd/system/starland-<app_key>.service`；生命周期只留 `script:/opt/<key>/setup.sh`。生产应用 2 条：`mihomo`(relay, `mihomo -d ./conf`, identity=1) / `hysteria`(landing, `hysteria server -c conf/config.yaml`, identity=0)。
- 制品：用户直传 ELF（`\x7fELF` magic），内部不打包；worker 写 `.new` 后 `mv -f`；按 `bin_filename` 后缀保留 `.tgz/.zip` 解压分支供 rollback。
- **应用级 TLS（§13.16.8）**：证书属于应用定义、不随版本变；只存 `file_id+sha256`，明文在 `deployer-secrets/` 前缀（GET 仅 `X-Service-Token`，上传走管理员 JWT + `deployer-secrets:upload`）；worker 落盘 `conf/server.crt`(0644)/`conf/server.key`(0600)，半套 fail-closed、两份拉齐校验 sha 后才写。编辑三态：不传=保持 / `tls_cert`=替换 / `clear_tls_cert=true`=移除。创建/编辑只校验元数据不拉内容（守 10s）。

## 落地出口声明式改造（§14）
- 模型：`port` 唯一主键（`t_proxy_outlet`）；`t_proxy_runtime_config` 单行存 `26019-26078` 池、`landing_port=26019`、共享口令、relay/client 基础模板、digest、`revision`（乐观锁）。中转 = 1 条范围 listener `26019-26078` + 每端口 `IN-PORT,<port>,<outbound>`（未分配→`REJECT`，末尾 `MATCH,DIRECT`）；`IN-NAME` 已弃用。落地 hysteria 只听 UDP `:26019`；`GetLinks` 每次渲染注入 listed 出口。
- 半自动发布：`PreviewProxyChange` 纯内存渲染 + dry-run + diff（零写）→ 人工确认 → `PublishProxyChange` 校验 `expected_digest` 后 `ReplaceProxyOutlets`（事务内全表 DELETE + 只 INSERT 保留项）+ 建 `config_only` 版本（内联配置、继承 stable 的 ELF 四字段、worker 跳过写 ELF）+ `StartDeploy` 批次 + 轮询。`is_stable` 每应用唯一。
- **下架 ≠ 删除**：`SetOutletListing` 只改 `listing_status`；`buildRelay` 用 `byPort`（全部声明、不看 Listed），故中转规则不变、旧客户端仍能连、digest 不变 → 零批次。要 DB 不保留必须**草稿删行 → 预览 → 发布**，端口变 `REJECT` 并触发 1 个 mihomo 批次（§14.8）。只改展示名/SNI 同样零批次（`region/sni` 只进 `InjectClient`），但 `total_digest` 会变、须重新预览取 `expected_digest`。
- **删除台账闸门（§14.12，11-22 收口）**：落地 = `t_proxy_outlet WHERE node_id=?` 行数 0；中转 = `scheduling_status=isolated` 且**无任何** `t_user_relay_assignment` 固定分配用户（含 `allow_fallback=1` 松散固定，一律先迁移，命中返回 `blocked_uids` 不落库）。删除 = 台账软删 `deleted_at`（主数据留档，历史页 `include_deleted=true` 读）+ 事务内硬删 `t_dataplane_node`/`t_user_relay_assignment`；**不碰 `t_proxy_outlet`**（避免与出口发布并发时静默吞行、不触发配置发布）；历史任务/部署/审计/用量游标保留，`node_id` 被软删行占主键、删除不可恢复。`PublishProxyChange` 发布前用 `validateOutletNodeRefs` + `ListProxyLandingNodes` 校验 node_id 未软删，防孤儿出口。闸门错误拆为 `ErrOutletsRemain` / `ErrRelayNotIsolated`，中文提示可执行的下一步。前端 `gateReady`（三个依赖接口全成功才判闸门，任一失败统一置灰）+ `outletCounts` 提示剩余条数；`listProxyOutlets()` 无 WHERE、含 delisted 行。`t_node_asset.listing_status` 恒 listed 死字段不参与判定；仅 deployer `release.go:270` 剩 1 处恒真 SQL 待下次重编清理。
- **策略组稳定 ID（§14.11，11-21）**：`t_admin_proxy_config.content` 三个组 ID 固定 `proxy`(select) / `auto_select`(url-test) / `failover`(fallback)，父组 `proxies: [auto_select, failover]`，rules target 用 `,proxy`；`ValidateClientBase` 拒绝 `Proxy/urltest/flback/自动选择/故障转移`。11-17 直接 SQL 改中文名绕过校验、11-18 后端引入契约 → 11-20 重编 admin 后 dry-run 必挂；11-21 用精确替换（382 处 `,Proxy`）+ **走 `UpdateProxyConfig` 接口**保存到 revision=5，dry-run `ok=true`、digest 与线上一致（零批次），老 starcore(11-16) 订阅实测正常故未重编。**不要再直接改 SQL**。前端 `validateProxyConfig.ts` 按稳定 ID 校验（组数/type/父组引用/子组为空/rules target 旧名=error）。
- 多语言口径：YAML `name` 是订阅协议 ID 不是 UI 文案，显示名由**客户端 locale map** 承担（方案 A，优先）；§14.10 曾推荐的「服务端按 lang 渲染」方案 B 已作废、未实施。
- 出口页体验：落地机下拉只显示 `public_ip`，完整 `node_id · public_ip` 放 `SelectItem.title`；表格 `table-fixed min-w-[1000px]` + 固定列宽 + `truncate`。
- 终态（11-21）：3 条出口 `26020 JP`(delisted) / `26022 US` / `26025 UK`(listed)，runtime revision=11，5 台在册服务器（3 landing + 2 relay 全 active），控制面服务全 active。

## 11-21 诊断日志核查结论
- 新链路已端到端验证通过：`POST /api/v1/log-files` → 201 → OSS `deploye` 对象 + `t_file_object` ready → `SubmitDiagnosticLog`（只校验 UUID v4、不校验对象存在）→ `t_feedback_attachment(diagnostic-log,bound)` → `GetFeedbackDetail` 返回 `file_id` + `log_url` → 下载 200 且 sha256 一致。
- 历史 19 条 diagnostic 工单看不到日志是**数据断裂**（`t_feedback_attachment`/`t_file_object` 曾为 0 行、映射丢失），不是前端 bug；前端已补「诊断日志不可用」提示 + 日志「刷新地址」按钮。保留一条可复验样本 `diag_5713519cfc29408c8981bd8d4d01e250`。历史工单未删（DELETE 不可逆，待用户确认）。
- 上传内容必须是**真实 ZIP/GZIP**（会做 magic 校验），临时探针与 JWT 已清理。

## 遗留 P2
- **凭据轮换（§13.15，最紧迫）**：git 提交 `e092547` 含明文 `X-Service-Token` 与 4 个诊断脚本里的管理员明文密码，工作区已删但历史仍在；必须轮换管理员密码与 service token（同步 fileupload / admin / deployer）。`deployer-secrets:upload` 目前只验有效 JWT、建议收紧为管理员专用。
- 落地机 `config.yaml` 含明文 `auth.password`，用户明确选择保留，记为已知风险。今后不得把凭据写进脚本/仓库。
- 13 个孤儿制品与历史前端 bundle、develop-tg 的 MinIO :9000 进程（含 30 个日志对象 / 5 个反馈对象）待清理；`nginx.conf.bak-wb-20261120` 为 11-20 备份。deployer `release.go:270` 1 处恒真 `listing_status` SQL 待随下次重编清理；`/opt/admin/admin.bak-20261122` 与 `/tmp/wb_bak_20261122/` 为 11-22 回滚备份。
