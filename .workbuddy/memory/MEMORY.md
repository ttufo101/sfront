# Starland 管理后台前端 — 长期约定

> 事实源：`E:\sfront\release-center.md`（含 §13.16 发布中心 / §14 落地出口改造 / §15 OSS / §17 待发布修复 / §18–§23 诊断与坐标）+ `admin.md` + `gateway-protocol.md` + `readme.md` + 冻结契约 `admin-contract.ts`/`deployer-contract.ts`。历史验收回传、批次号、hash、备份路径一律只查这些文档和每日日志，本文件只留硬约定。

## 技术栈与协议
- React 18 + TS + Vite + shadcn/ui 2.x + Tailwind 3.4；自研 `useXrpcQuery`/`useXrpcMutation`；primary `#0052D9`。目录 `src/features/<domain>/{api,components,pages}`、`src/lib/xrpc`、`src/app`、`src/components/ui`。
- 网关 HTTP POST 信封 `{com, req:{module,method,params}}` → `{code,msg,data}`；入口 `/startlandapi`，module `starland.admin.com`（登录 `starland.login.com`、发布 `starland.deployer.com`）。int64/uint64 用十进制字符串，lower-camel，data 为 native-json。
- **双入口**：`wigatewayin` :12001 `/startlandapi` 只服务后台（Login/RefreshToken + Admin + Deployer + dataplane 5 方法），Body 明文 JSON；`gatewaycs` :12002 `/csapi` 只服务 C 端，X25519/HKDF/AES-GCM 加密 Body。前端**不引加密库、不碰 csapi**。可信 `xmd-*` 元数据由网关重建，外部传入一律丢弃。
- **前端不做授权判断**：access token 只有 `UserId`/`TokenType`，**无 role claim**；`isAdmin` 已删。`RequireAuth` 只表示「有会话」。授权全在服务端两道锁：`requireWIGatewayAdmin`（只作用于 Login/RefreshToken）+ 每个 Admin/Deployer 方法的 `requireAdmin`。
- `npm run check:gateway` 是入口边界可执行断言：白名单与文档一致 + `config.adminEndpoint === '/startlandapi'` + 非注释代码无 `csapi`/`:12002`/`xmd-` + `VITE_API_BASE` 不含路径或 C 端端口。
- UI 约定：后端返回的 IP/地址一律 `components/common/CopyableText`；剪贴板统一 `lib/clipboard.ts`（**必须含 execCommand 回退——站点同时开 80/443，HTTP 下 Clipboard API 不可用**）；时间统一 `lib/format.ts`；幂等键统一 `lib/utils.uuidV4()`。
- 待对齐：admin.proto int64 标 JS_NUMBER 与字符串约定冲突。

## 构建 / 部署 / 排障
- 校验必须 `npx tsc --noEmit && npx vite build`；**勿用 `npm run build | tail`**（退出码恒 0）。
- 前端部署 `/opt/starland-admin-web`（不是 openresty html 目录）：先 scp assets 再 index.html，最后 `systemctl reload openresty`。
- **openresty 配置源头** `47.120.10.73:/root/sproj/openresty/nginx/conf/`，`bash deploy-openresty.sh --apply` **单向**推 edge 106.52.77.108。在 edge 上直接改运行配置必须回写源头，否则下次被覆盖。
- **勿用 `-c` 起临时 nginx 而不带 `-p`**：默认 prefix 与生产相同会覆盖 `logs/nginx.pid`，`reload` 报 `invalid PID number ""`；修复 `echo <master_pid> > logs/nginx.pid && kill -HUP <master_pid>`。`pkill -f` 会匹配自身 ssh 命令行自杀，用精确 pid。
- 沙箱 safe-delete 会拦 `npm i` 回滚删原生包（@esbuild/@rollup win32-x64），**勿用 `npm i` 修复**，用 `npm pack` + `tar -xzf --strip-components=1`；真删需用户明确授权。
- 后端服务上线：新二进制写 `<binary>.new` 后 `mv -f` 原子替换（避免 Text file busy）；deployer `/opt/deployer/setup.sh restart`、fileupload/systemd、admin `/opt/admin/setup.sh restart`。
- 排障：`WriteFile` 必须 `mkdir -p` 父目录；`restart_cmd=none`=不重启；`artifact_cache_dir` 是死配置；`t_operation_batch` 3 条纳管批次与 6 条历史任务不清空。60MB+ ELF 需 client 10min / itemCtx 15min + `unexpected EOF` 重试 3 次。mihomo 按 Makefile `-tags with_gvisor -trimpath -ldflags '-w -s'` 构建。

## 节点与密钥
- **SSH 账号（12-01 收敛）**：4 台在册节点 `ssh_user` 统一 `deployer`（自动化号，`NOPASSWD: ALL` + deployer 公钥）。密钥**全局一对** ed25519（`t_deploy_secret` id=1，无 per-node key）。`privCommand` 对非 root 包 `sudo -n sh -c '<cmd>'`，**任何非 root 登录号都必须在目标机有免密 sudo，否则全站部署同时挂**。
- 改 `ssh_user` 走 `UpdateNodeAsset`（**全量覆盖语义**，先取全量再改单字段），改完立刻 `TestConnection`（只建会话不写入）。坑：`deployer` 占位号 uid=994（`/sbin/nologin`）会 `unable to authenticate`，需 `/bin/bash` + 正确 HOME；**deployer 服务本身以 root 运行**。
- 密钥体系：`ssh-keygen -t ed25519 -N ''` 手工生成 → `import-keypair` CLI → AES-256-GCM(`AAD=key_name|key_version`) 存 `t_deploy_secret`。`/opt/deployer/master.key` 是全盘唯一 KEK，**丢失则所有部署报 `decrypt deploy secret`，只能重建钥 + 全节点重 bootstrap，必须离线备份**。`key_version` 现恒为 1（import 是覆盖不是新增）；纳管命令 `grep -qF || echo` 只加不删，换钥后旧钥仍可登录。
- **deployer 不可发布自身**（deploy-one.sh 会 stop 自杀），只能人工/CI 升级。

## 用户硬口径
- 系统未真实上线、无真实用户，**不用考虑兼容性与线上稳定性，可删无效代码/配置**。
- 所有包/组件发布走管理后台。
- **防火墙**：不读/不生成/不改 ufw 与 nft 白名单，人工处理；公网不可达拦点在云安全组/上游 ACL。
- **下架只在落地出口页做**（`SetOutletListing` 端口级）；台账页不放任何下架按钮/筛选项/状态列，不新增「服务器下架」RPC；中转下架走 `scheduling_status=isolated`。

## 关键模型
- 应用发布：`app_key` = 目录名 = 二进制名 = unit 名来源；worker 每台每次重渲染 `/opt/<key>/setup.sh`；制品直传 ELF；应用级 TLS 只存 `file_id+sha256`（明文在 `deployer-secrets/`），落盘 crt/key 半套 fail-closed。生产应用：`mihomo`(relay) / `hysteria`(landing)。
- 出口：`port` 唯一主键（`t_proxy_outlet`）；中转 = range listener `26019-26078` + 每端口 `IN-PORT,<port>,<outbound>`；落地 hysteria 只听 UDP `:26019`。`PreviewProxyChange`(零写) → `PublishProxyChange`(expected_digest + 全表替换 + config_only 版本 + 批次)。
- **中转 outbound 事实源是出口，不是节点台账**：`buildRelay()` 只给「被出口引用过」的落地机写 `hy2-*`（delisted 也算）。下发**全量**：所有未软删 relay 各收完整 `config.yaml`，landing 只在 `landing_digest` 变时发。无增量。
- **生效方式**：`config_only` 先 `setup.sh reload`（解析 `external-controller` → `PUT /configs`，实测 204/270ms，PID + listener fd 不变、已建 TLS 连接不断），非 0 静默回退 `restart`（该机连接瞬断）；hysteria 无 `external-controller` 恒走 restart。**判真热重载：PID 不变 + setup.sh 指纹变化，两者同时成立**，只看批次 succeeded 不够。listener 增删场景未测。
- **下架 ≠ 删除**：`SetOutletListing` 只改 `listing_status`，零批次。删除台账闸门：落地 = 出口行数 0；中转 = isolated 且无任何固定分配用户（含 allow_fallback）。删除 = 软删 `deleted_at` + 硬删 `t_dataplane_node`/`t_user_relay_assignment`，不碰 `t_proxy_outlet`。
- 出口页删除是草稿（必须先预览再发布）。`PublishProxyChange` 先替换出口表再建版本，建版本失败会半提交，补发一次即收敛。
- 策略组稳定 ID：`proxy`(select) / `auto_select`(url-test) / `failover`(fallback)，rules target 用 `,proxy`；**禁止直接改 SQL**，走 `UpdateProxyConfig`。YAML `name` 是订阅协议 ID，非 UI 文案。
- 订阅/发布：`GetLinks` 每次渲染注入 listed 出口；`PublishAppVersion` 只认 `release.update_url`（`https://oss.silentapp.store/app/<platform>/<file_id>`）；iOS/IPA 已下线。
- 文件：公开桶 `silentapp`、私有桶 `deploye`（预签名）；下载一律后端 `GetFileAccessUrl` 签发（log/feedback 7d、artifact 1h、secret 10min）；前端不拼 OSS 地址、不持 service token。
- **fileupload 不拆分（12-13 决策）**：它没有「读服务」——3 个 gRPC 方法全是签 URL/查元数据，文件字节由客户端直连 OSS 拉，不回流进程；唯一有带宽的是流式上传（`io.TeeReader`→`Put`，501MB 过境 RSS 不涨）。拆「写 edge / 读私网」的代价：OSS 双桶密钥 + `JWT_SECRET` + 业务库写权限全部落到唯一公网机 edge（信任边界倒退）；`idempotency/memory.go` 是进程内状态，拆开后 replay 保护失效。真要拆的维度是信任边界而非读写：`fileupload-public`(log/feedback) + `fileupload-secret`(deployer-secrets/artifacts，仅 admin)，两者都留 app 私网。减负正解是 presigned PUT 直传 OSS（不由 EC2 承载字节），但六层校验要重写，当前量级不值。
- epusdt `/opt/epusdt` 是 Go 单体 + `//go:embed all:www`，每次启动 `releaseStatic()` 重解压；205 个文件为正常分块（Monaco 双份占 5.6MB），**不要动**。
- admin 本机旁路：`127.0.0.1:8050` + `xmd-uid=o19eQveMo1`。

## 当前态与遗留
- 在册 4 台：relay 47.120.10.73 / 106.52.77.108，landing 45.32.20.165 / 47.251.121.91（`land-ld-101` 已软删）。出口 `26022 US` listed，`26020 JP`/`26025 UK` 已删。
- **P0 凭据轮换**：git `e092547` 含明文 `X-Service-Token` 与管理员明文密码，历史仍在；需轮换管理员密码 + service token（fileupload/admin/deployer 同步），`deployer-secrets:upload` 建议收紧为管理员专用。
- P1：`/opt/deployer/master.key` 离线备份；换钥加旧钥清理；`key_version` 真正递增。
- P2：落地机 `config.yaml` 明文 `auth.password`（用户选择保留）；13 个孤儿制品、MinIO :9000 遗留进程、`release.go:270` 恒真 SQL 待清理。
- netdata 只 `bind 127.0.0.1`，走 openresty `/netdata/` + basic auth。epusdt `init-password-hash` 已在 nginx `return 404` 封堵，登录限流 5r/m。
