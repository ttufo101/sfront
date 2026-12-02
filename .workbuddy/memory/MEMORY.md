# Starland 管理后台前端 — 项目长期约定

> 事实源：`E:\sfront\release-center.md`（§13.16 应用发布中心 / §14 落地出口声明式改造 / §15 OSS）+ `admin.md` + `readme.md` + `gateway-protocol.md` + 冻结契约 `admin-contract.ts`/`deployer-contract.ts`。本文件只留跨会话硬约定；细节查方案文档与每日日志。

## 技术栈与协议
- React 18 + TS + Vite + shadcn/ui 2.x + Tailwind 3.4；自研 useXrpcQuery/useXrpcMutation；primary=#0052D9。目录 `src/features/<domain>/{api,components,pages}`、`src/lib/xrpc`、`src/app`、`src/components/ui`。
- 网关 HTTP POST 信封 `{com, req:{module,method,params}}` → `{code,msg,data}`；`/startlandapi`，module `starland.admin.com`（登录 `starland.login.com`、发布 `starland.deployer.com`）。int64/uint64=十进制字符串、lower-camel、data 为 native-json。
- 待对齐：admin.proto int64 标 JS_NUMBER 与字符串约定冲突；LoginResponse 无 role（JWT 解码兜底）。

## 构建 / 部署 / 排障
- 校验必须 `npx tsc --noEmit && npx vite build`；**勿用 `npm run build | tail`**（退出码恒 0）。
- 前端部署 develop-tg `/opt/starland-admin-web`（不是 openresty html 目录）：先 scp assets 再 index.html，最后 `systemctl reload openresty`。
- **openresty 配置源头**：`47.120.10.73:/root/sproj/openresty/nginx/conf/`，部署 `bash /root/sproj/ops/deploy-openresty.sh --apply`（**单向：源头 → edge 106.52.77.108**，只同步 nginx.conf / epusdt_proxy.conf / netdata.htpasswd）。**在 edge 上直接改运行配置后必须回写源头**，否则下次部署被覆盖。11-25 曾发现源头落后 77 行（线上独有的 `deployer-artifacts`/`deployer-secrets` 上传入口未回写），已以线上为准收敛。
- **勿用 `-c` 起临时 nginx 实例而不带 `-p`**：默认 prefix 与生产相同会覆盖写 `logs/nginx.pid`，导致 `systemctl reload openresty` 报 `invalid PID number ""`；修复 `echo <master_pid> > logs/nginx.pid && kill -HUP <master_pid>`。`pkill -f` 会匹配自身 ssh 命令行导致会话自杀，用精确 pid。
- 沙箱 safe-delete 会拦住 `npm i` 回滚删原生包（@esbuild/@rollup win32-x64），**勿用 `npm i` 修复**，用 `npm pack` + `tar -xzf --strip-components=1`；Python hook 拦 rmtree/os.remove，真删需用户明确授权。
- 后端服务上线：新二进制写 `<binary>.new` 后 `mv -f` 原子替换（避免 Text file busy）；deployer `/opt/deployer/setup.sh restart`、fileupload `systemctl restart fileupload`、admin `/opt/admin/setup.sh restart`。
- 排障：`WriteFile` 必须 `mkdir -p` 父目录；`restart_cmd=none`=不重启；`artifact_cache_dir` 是死配置；`t_operation_batch` 3 条纳管批次与 6 条历史任务不要清空。60MB+ ELF 需 client 10min / itemCtx 15min + `unexpected EOF` 重试 3 次。mihomo 必须按 Makefile `-tags with_gvisor -trimpath -ldflags '-w -s'` 构建。
- **节点 SSH 账号（12-01 收敛）**：4 台在册节点 `t_node_asset.ssh_user` 统一为 `deployer`（自动化号，`NOPASSWD: ALL` + deployer 公钥）。密钥**全局一对** ed25519（`t_deploy_secret` id=1，无 per-node key）。`privCommand` 对非 root 包 `sudo -n sh -c '<cmd>'`，**所以任何非 root 登录号都必须在目标机有免密 sudo，否则全站部署同时挂**。改 `ssh_user` 走 `UpdateNodeAsset`（**全量覆盖语义**，必须先取全量再改单字段），改完立刻 `TestConnection` 验（仅建会话无写入），审计落 `t_deploy_audit`。坑：本机 `relay-47-120-10-73-01` 的 `deployer` 原是 uid=994 占位号（`HOME=/opt/deployer`、`/sbin/nologin`），会导致 `unable to authenticate`，已改 `/home/deployer` + `/bin/bash`；**deployer 服务本身以 root 运行**（`systemctl show -p User` 为空）。人工号 `ttufo` 待建（sudo 走密码）。

## 用户硬口径
- 系统未真实上线、无真实用户，**不用考虑兼容性与线上稳定性，可删无效代码/配置**。
- 所有包/组件发布走管理后台；**deployer 不可发布自身**（deploy-one.sh 会 stop 自杀）。
- **防火墙**：不读/不生成/不改 ufw 与 nft 白名单，人工处理；公网不可达拦点在云安全组/上游 ACL。
- **下架只在落地出口页做**（`SetOutletListing` 端口级）；台账页不放任何下架按钮/筛选项/状态列，不新增「服务器下架」RPC；中转下架走 `scheduling_status=isolated`。

## 关键模型结论
- 应用发布：`app_key` = 目录名 = 二进制名 = unit 名来源；worker 每台每次重渲染 `/opt/<key>/setup.sh`；制品直传 ELF；应用级 TLS 只存 `file_id+sha256`（明文在 `deployer-secrets/`），worker 落盘 crt/key 半套 fail-closed。生产应用 2 条：`mihomo`(relay) / `hysteria`(landing)。
- 出口模型：`port` 唯一主键（`t_proxy_outlet`）；中转 = 范围 listener `26019-26078` + 每端口 `IN-PORT,<port>,<outbound>`；落地 hysteria 只听 UDP `:26019`。半自动发布 `PreviewProxyChange`(零写) → `PublishProxyChange`(校验 expected_digest + 全表替换 + config_only 版本 + 批次)。
- **下架 ≠ 删除**：`SetOutletListing` 只改 `listing_status`，零批次；要清 DB 必须草稿删行→预览→发布。
- **删除台账闸门**：落地 = 出口行数 0；中转 = isolated 且无任何固定分配用户（含 allow_fallback）。删除 = 软删 `deleted_at` + 硬删 `t_dataplane_node`/`t_user_relay_assignment`，不碰 `t_proxy_outlet`；node_id 被软删行占主键、不可恢复。
- **策略组稳定 ID**：`proxy`(select) / `auto_select`(url-test) / `failover`(fallback)，rules target 用 `,proxy`；**禁止直接改 SQL**，走 `UpdateProxyConfig`。YAML `name` 是订阅协议 ID，非 UI 文案（显示名由客户端 locale map 承担）。
- 订阅/发布链路：`GetLinks` 每次渲染注入 listed 出口；`PublishAppVersion` 只认 `release.update_url`（`https://oss.silentapp.store/app/<platform>/<file_id>`）；iOS/IPA 已下线。
- 文件：公开桶 `silentapp`（安装包）、私有桶 `deploye`（预签名）；下载一律后端 `GetFileAccessUrl` 签发（log/feedback 7d、artifact 1h、secret 10min）；前端不拼 OSS 地址、不持 service token。
- **当前态（11-23）**：在册 4 台（relay 47.120.10.73 / 106.52.77.108，landing 45.32.20.165 / 47.251.121.91）；`land-ld-101`(45.77.230.246) 已软删。出口仅 `26022 US`(listed)，`26020 JP`/`26025 UK` 已删，runtime revision=11。
- **出口页删除是草稿**：垃圾桶只改前端 draft，必须「预览变更」→「确认发布」才落库；`PublishProxyChange` 先替换出口表再建版本，**建版本失败会半提交**（声明已改、无批次），补发一次即可收敛。
- **发布中心版本表为空**：`t_app_version`/`t_app_deployment` 0 行，deployer 已改为允许无 stable 的 config_only（`release.go` stable!=nil 才继承 ELF）。admin 本机旁路：`127.0.0.1:8050` + `xmd-uid=o19eQveMo1`。

## 遗留 P2
- **凭据轮换（最紧迫）**：git `e092547` 含明文 `X-Service-Token` 与管理员明文密码，历史仍在；需轮换管理员密码 + service token（fileupload/admin/deployer 同步）。`deployer-secrets:upload` 建议收紧为管理员专用。
- 落地机 `config.yaml` 含明文 `auth.password`（用户选择保留，已知风险）。13 个孤儿制品、MinIO :9000 遗留进程、`release.go:270` 恒真 SQL 待清理。
- **epusdt 管理员口令需轮换**：`GET /admin/api/v1/auth/init-password-hash` 曾无鉴权返回无盐 sha256（已在 nginx 层 `return 404` 封堵，源头 `epusdt_proxy.conf` 已下发），但哈希已外泄。该值实为**初始口令**指纹（`settings.system.init_admin_password_*`），当前口令走 bcrypt、已改密，故无需轮换。登录已加 nginx 限流 `zone=epusdtlogin rate=5r/m burst=5` → 429（JSON）。8001 上游 `/opt/epusdt` 为 Go 单体 + 内嵌静态站，**任何路径（含 `../../etc/passwd`）都返回 SPA index.html**，故海量扫描器流量无代码执行面。
- netdata：`bind to = 127.0.0.1`（仅走 openresty `/netdata/` + basic auth），口令 `netdata` / `vmOzORamyOMDlVKWj3`（11-25 重置，edge 与源头 md5 `12d9915…`）。
