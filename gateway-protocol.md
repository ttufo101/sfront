---
name: gateway-protocol
description: xrpc 网关 HTTP 调用协议。当公司前端调用后端、写接口封装、处理请求/响应信封时加载。固定路径、信封、成功码与 JSON 编码以此为准。
---

# xrpc 网关调用协议

> 本文件是固定路径、信封、成功码与 JSON 编码的唯一事实源。2026-12-04 已确认 wigatewayin 部署及后台只读入口联调；gatewaycs 跨机网络已通，主会话已确认公网 HTTPS 的真实 Dart initial/resume、CheckUpdate 和加密 401 解密成功。身份授权验证边界与安全组待办见下文。

## 一、一句话

本管理前端**不直接调微服务**，只调 `wigatewayin` 的 `/startlandapi`。请求固定为明文 JSON xrpc 信封 `{ com, req }`，响应固定为 `{ code, msg, data }`；公网 HTTPS 入口保持。文件上传和 OSS 下载使用各自协议。

## 二、传输与路由

- 方法：`POST`，`Content-Type: application/json`。
- 路由（前端只引用、不拼接）：

| 用途 | 路径 | 前端允许 |
|---|---|---|
| 运营后台登录、刷新、Admin、Deployer（wigatewayin，12001） | `/startlandapi` | ✅ |
| 中转节点身份与业务上报（wigatewayin，12001） | `/startlandapi` | ❌ 本前端不调用 |
| Silent C 端业务（gatewaycs，12002） | `/csapi` | ❌ 本前端不调用 |
| internal-only | — | ❌ 不得生成 Web endpoint |

- 原 `gateway` 更名 `wigatewayin`，保留后台和中转节点入口，不保留 C 端专属方法的明文入口。旧 `/tools/api`、`/tools/adminapi` 不属于本前端当前协议。
- `gatewaycs` 的 Body 使用 X25519 / HKDF / AES-GCM 加密；具体握手、报文格式和错误契约以跨端冻结协议为准。本前端不接入其加密库，不复用其端口或路径。
- `VITE_API_BASE` 仍指向 wigatewayin 的 origin，不能包含 `/startlandapi` 路径，也不能改指向 gatewaycs。生产推荐留空，由 OpenResty 同源转发 `/startlandapi` 到 HY:12001；开发仍由 Vite 代理。
- `/api/v1` 上传与后端签发 OSS URL 下载均不进入上述 Body 加密协议；前端不重新拼装或加密预签名 URL。

### 后台方法白名单（2026-12-04）

来源为当前 `src` 的 TypeScript AST 调用提取，不使用 `prototype`。当前为 75 个 module/method 对：公开登录/刷新 2、受保护 Admin 48、受保护 Deployer 25（2026-12-05 新增待发布与入口网络诊断）。以下代码块可由 `npm run check:gateway` 校验与源码一致。

公开仅表示不要求现有 access token，不表示任何角色都能登录后台。最终部署中，wigatewayin 注入可信 `wi audience`；Login 服务在 WI Login 签发令牌及 WI RefreshToken 刷新令牌之前，强制校验账号为启用管理员（`role=admin && status=1`）。普通 C 端账号不能借 WI 的 Login / RefreshToken 绕过入口边界。密码或 refresh token 自身仍须校验。后台无验证码调用，也无注册、找回密码、重置密码入口。

外部传入的 `xmd-*` metadata 由后端丢弃，不能作为可信 audience、身份或权限来源；可信标记由网关服务端建立。前端继续发送原 `{com,req}` 信封，不增加 audience 字段或自定义身份头。以上为主会话回传的后端最终部署行为。

```text
starland.login.com
Login
RefreshToken
```

受保护 Admin：JWT 身份校验后，服务端必须查询账号并检查 `role=admin && status=1`。发布及停用客户端版本还须 `requirePublisher` 指定邮箱授权。

```text
starland.admin.com
GetNetworkDiagnosticOptions
StartNodeNetworkDiagnostic
GetNodeNetworkDiagnostic
SavePendingAppVersion
GetAppVersion
CreateAnnouncement
CreateDataPlaneNode
CreatePlan
DeleteNodeAsset
DisableAppVersion
GetFeedbackDetail
GetOrderDetail
GetProxyConfig
GetProxyRuntimeConfig
GetRecommendedAndroidPackagesConfig
GetSharedPlanBenefitsConfig
GetUserEntryAssignment
GetUserSubscriptions
GrantUserPlan
ListAnnouncements
ListAppVersions
ListDataPlaneNodes
ListFeedback
ListOrders
ListPlans
ListProxyOutlets
ListUserDevices
ListUsers
PreviewProxyChange
PublishAnnouncement
PublishAppVersion
PublishProxyChange
RetryOrderFulfillment
ReviewOrderPayment
RevokeUserPlan
RotateDataPlaneNodePassword
SetOutletListing
SetUserEntryAssignment
UnpublishAnnouncement
UpdateAnnouncement
UpdateDataPlaneNode
UpdateFeedbackStatus
UpdatePlan
UpdateProxyConfig
UpdateProxyRuntimeConfig
UpdateRecommendedAndroidPackagesConfig
UpdateSharedPlanBenefitsConfig
UpdateUserSubscription
```

受保护 Deployer：JWT 身份校验后，每个方法同样必须检查数据库管理员角色及启用状态。

```text
starland.deployer.com
CancelOperationBatch
ConfirmBootstrap
CreateAppDefinition
CreateAppVersion
CreateNodeAsset
GetAppDefinition
GetAppVersionConfig
GetBootstrapCommand
GetDeployBatch
GetOperationBatch
GetPublicKey
GetTaskLog
ListAppDefinitions
ListAppDeployments
ListAppVersions
ListDeployBatches
ListDeployableNodes
ListNodeAssets
ListOperations
RetryDeployItem
StartDeploy
SubmitOperationBatch
TestConnection
UpdateAppDefinition
UpdateNodeAsset
```

不存在后台直接调用的其他共享 RPC。`GetSharedPlanBenefitsConfig` 是 Admin 管理方法，与 C 端 Starcore 的 `GetSharedPlanBenefits` 不同；`ListAppVersions` 在 Admin 和 Deployer 中语义不同，白名单必须使用 module/method 对，不能只按方法名。

### 中转与 C 端的入口边界

中转节点继续通过 wigatewayin 调用以下方法，必须保持现有节点专用鉴权，不能误改成管理员 JWT 鉴权，也不能列入匿名公开方法：

```text
starland.dataplane.com
NodeOnline
Heartbeat
NodeOffline
AuthorizeUser
ReportUsage
```

后台不调用 `Register`、`GetRestToken`、`ResetPassword`、`SendEmailCode`、`VerifyEmailCode`，也不直接调用 Starcore / Order / Feedback 的客户端 RPC。将 C 端专属方法从 wigatewayin 移除不影响上述后台调用。Admin 转调 Order/Starcore/Feedback 的内部 RPC 不是浏览器入口，不应因网关公开列表收紧而删除。

### 后端权威出处与核查范围

2026-12-04 经 SSH 只读核查 develop-hy 当前源码及运行配置：

| 证据 | 位置 / 结果 |
|---|---|
| RPC 契约 | `/root/sproj/proto/starland/{login,vfcode,admin,deployer,dataplane}.proto`；Admin 43、Deployer 25，与前端集合一致 |
| 当前网关配置 | `/opt/gateway/conf/config.yaml`；拆分前含后台全部 70 个方法对、中转 5 个方法及待移走的 C 端方法 |
| Admin 授权 | `/root/sproj/starland/apps/admin/internal/service/admin.go:129` 的 `requireAdmin` 校验数据库角色和状态；41 个 RPC 直接调用 |
| 发布授权 | 同目录 `app_release.go:45` 的 `requirePublisher` 先调用 `requireAdmin`，再核对邮箱；另 2 个 RPC `PublishAppVersion`、`DisableAppVersion` 走此链路 |
| Deployer 授权 | `/root/sproj/starland/apps/deployer/internal/service/common.go:55`；25 个 RPC 均直接调用 `requireAdmin` |
| Admin proto SHA-256 | `e5f10199bfcb12818b5262b58d9703e546b4514a99fedec8c1d8f03016dd679b` |
| Deployer proto SHA-256 | `9fc7f2605281277b22f51bb69ddcd388d0559cb3c4eec21a0fb51adb8175aeae` |

这是源码授权链路核查，不代表已用普通用户/禁用管理员对新入口完成运行时负向验证；新网关策略与部署由后端项目实施验收。本次不修改后端。

前端 `isAdmin()` 对未知角色默认 true、`RequireAuth` 只检查会话，属于既有风险，不能作为授权依据。本次记录但不扩大修复范围；服务端授权必须独立成立。

### 新部署只读联调（2026-12-04 13:37–13:40，Asia/Shanghai）

以下为本前端会话在后端切流后独立实测，区别于上面的拆分前配置快照：

| 检查 | 实际结果 |
|---|---|
| 运行服务与进程 | `starland-wigatewayin.service` active，MainPID=3660501，启动于 10:02:03；`/proc/3660501/exe` 指向 `/opt/wigatewayin/wigatewayin`，监听 12001；不是旧 `/opt/gateway/gateway` 进程 |
| 新二进制 SHA-256 | `33a3084fa44c04abfaaeb46ea369d56ce0d7590a0f7cbcbfcd7c57a4fd9edb96`；旧 gateway 文件 SHA-256 为 `e3760305e3070945ad1ca413b88bcd6e4f37d81309b2dac128261fdd7a5ec3a8` |
| 新运行配置 | `/opt/wigatewayin/conf/config.yaml`；public_api 仅 Login / RefreshToken，api 为同两个登录方法 + Admin 43 + Deployer 25，node_api 为 dataplane 5 方法。Admin / Deployer 与远端 proto 集合分别比较，missing=[]、extra=[] |
| TG OpenResty | active；运行配置 `/usr/local/openresty/nginx/conf/nginx.conf:164` 的精确 `/startlandapi` 转发至 `http://47.120.10.73:12001/startlandapi`；`/csapi` 单独转发 12002 |
| HY 新服务本机直连 | 对全部 31 个以 List/Get 开头的后台查询方法，POST `http://127.0.0.1:12001/startlandapi`、空 JWT、空 params，全部为 HTTP 401 + JSON code=401 |
| 公网 HTTPS 后台反代 | 从 HY 对同 31 个查询方法 POST `https://106.52.77.108/startlandapi`，全部为 HTTP 401 + JSON code=401，无 5xx、超时或非 JSON 响应；TG 本机 HTTP 入口抽测 ListUsers / ListNodeAssets 也为 401 |
| 公开登录/刷新路由 | HY 直连、TG HTTP、TG HTTPS 均可达；Login 空 params 返回 400 / `email is invalid`，RefreshToken 空 params 返回 400 / `refresh token is required`。未提交实际账号、密码或刷新令牌 |
| C 端专属方法拒绝 | HY 新服务直连 Register / ResetPassword / SendEmailCode / CheckUpdate / GetLinks 均 400 / `bad request`；TG HTTP/HTTPS 抽测 Register / CheckUpdate 同样拒绝。运行配置中也没有这些方法；不能仅凭 HTTP 400 就认定覆盖所有 C 端方法 |
| 跨机 TCP | TG → HY:12001 成功；TG → HY:12002 在 13:39:37 三秒超时，用户放行后于 **13:40:55 复测 CONNECTED**。先前网络阻断已解除；TCP 通不等于 C 端加密端到端验收通过 |

HTTPS 探测仅为确认链路，未携带秘密，使用未验证证书的客户端上下文；不代表公网证书信任链验收通过。请求仅涉及查询方法、空参数登录/刷新和入口拒绝探测，没有创建/修改记录、发送验证码或触发部署。没有运行受保护写方法。

**身份验证边界与后端回传**：本前端会话未取得有效管理员、普通用户、禁用管理员的认证身份，未使用签名密钥自行构造身份或改变账号状态；上述 31 个查询的匿名 401 仅证明无凭证不能访问。主会话回传后端现场结果为 Admin 普通用户 401、启用管理员 200，CS 使用普通用户 JWT 的 GetDevices initial/resume 成功，节点在线。这些明确记为后端实测，不冒充本会话独立验证；它们也不等于完整密码登录流程或禁用管理员线上验证通过，后两项仍未完成。

**C 端最终同步（来源：Silent 主会话回传）**：公网 HTTPS `/csapi` 的真实 Dart initial/resume、CheckUpdate 已成功；匿名 GetPlans 的错误响应也成功通过 AEAD 解密，得到 401。网络卡点已消除。这些是主会话的跨端实测结果，区别于本会话的后台只读验证；加密 401 可解密不代表普通/禁用管理员的角色授权已验证。

主会话最后一轮真实 Dart HTTPS 回归：initial/resume 的业务 code 均为 0；明文请求为 HTTP 400，重放请求的 AEAD 响应解密后为 409，nonce 篡改为 HTTP 400。成功与拒绝路径分别记录，不能把 replay 的加密业务 409 混写为未经解密确认的 HTTP 状态。

**安全组待收紧（来源：主会话云控制台核查）**：TCP 12002 当前放行来源为 `0.0.0.0/0`，尚未限制为边缘机。应收紧到 `106.52.77.108/32` 后复测公网 HTTPS initial/resume，当前不能标记为最小权限已完成。本前端会话未修改安全组。

## 三、请求信封

```json
{
  "com": {
    "dev_id": "DEV-ABC123-XYZ456",
    "dev_type": "ios",            // android / ios / pc
    "app_ver": "v1.0.1",
    "os_ver": "ios8",
    "jwt_token": ""
  },
  "req": {
    "module": "im.ImContacts.com",   // 目标微服务模块名（三段式）
    "method": "Login",                // RPC 名，大驼峰
    "params": {}                      // 业务参数（protobuf.Struct，JSON对象）
  }
}
```

- `module`/`method` 来自冻结的契约（contract.yaml / 接口清单），**不得根据页面或服务名猜测**。
- `com` 由传输层运行时统一注入；字段名/内容由目标项目确定，Feature 和页面**不得手写**。
- `gateway-call` 与 `gateway-admin` 自动映射协议清单路径；`internal-only` 不得生成 Web endpoint。

## 四、响应信封

```json
{ "code": 0, "msg": "ok", "data": { "userId": "123", "name": "Tom" } }
```

- `data` 使用 `native-json`：业务 Proto Response 直接映射为 JSON 对象，**不包装成 JSON 字符串**。
- `code === 0` → 成功取 `data`；`code !== 0` → 业务错误，用 `msg` 提示。
- 无业务响应的 `google.protobuf.Empty` 映射为 `{}`。
- **客户端不得对 `data` 再执行 JSON 解析**，也不得用"字符串或对象均可"的兼容分支掩盖协议违规。
- 处理顺序固定：验证传输结果 → 验证公共信封 → `code != 0` 转业务错误 → 按 endpoint Response 解码验证 `data` → 返回业务对象。

## 五、Proto 序列化约定

| 项 | 规则 |
|---|---|
| int64 / uint64 | **十进制字符串**传输（避免 JS 精度损失） |
| enum | symbolic-name |
| bytes | base64-string |
| timestamp | rfc3339 |
| 字段名 | lower-camel-case |
| 未设置字段 | omitted |
| 空消息 | object |

- 字段命名、枚举、bytes、Timestamp、未设置字段和空消息不得由各接口另行约定。
- 协议升级必须在本 Markdown 中完成评审，并同步检查调用方、服务方和已有冻结契约；项目存在协议版本机制时按项目规则更新版本，不得虚构本规则未定义的版本号或校验值。

## 六、前端封装要点

1. 统一入口 `xrpcCall(module, method, params)`（后台用 `xrpcAdminCall`），不存在"每接口一个 URL"。
2. 封装层自动注入 `com`、自动解包 `code/msg/data`。
3. 接口按 `module` + `method` 注册，不写 HTTP path；请求/响应类型化，禁止 `any`。
4. **禁止**：页面直接 `fetch`/`axios` 拼 URL 或手写信封；每个接口各自 new client/写拦截器；在页面散落 `module`/`method` 字符串。
5. `npm run check:gateway` 是入口边界的可执行断言：除比对当前75对白名单与文档一致外，还静态扫描非注释代码里的 `csapi`、`:12002`、`xmd-` 三类禁用串，并校验 `config.adminEndpoint` 固定为 `/startlandapi`、`VITE_API_BASE` 不含路径或 C 端端口。任何一项不满足即失败，防止以后误接 C 端加密入口。

## 七、客户端分层与错误边界

- 页面/组件 → Feature Hook/API → endpoint registry → 共享 XRPC transport → 冻结契约；禁止跨层绕过。
- endpoint registry 必须集中映射冻结契约中的 `module/method`、exposure、请求/响应类型；不得并行维护第二套手写清单。
- transport 只负责路径选择、`com` 注入、信封、单次 JSON 解析、超时/取消和传输错误归一，不负责弹窗、路由跳转或业务恢复。
- 必须区分网络/超时/取消、`code != 0` 业务错误和响应形态错误；Feature 再把错误映射为用户可见状态。
- 已有可靠客户端或生成代码必须优先适配；未经批准不得创建平行 transport。


## 八、诊断方向与纳管工具检查扩展（2026-12-05，源码完成、未部署）

既有StartNodeNetworkDiagnostic追加direction和outlet_port，空/global_entry继续Globalping，entry_landing复用Deployer的SubmitOperationBatch/GetOperationBatch固定net.diagnostic操作。outlet_port是出口主键，不是测试端口；仅ICMP，不接收任意地址或命令。GetNodeNetworkDiagnostic按nd_转原任务管理器、nb_转持久化纳管批次并核对发起UID。响应追加direction/source_name/target_name/outlet_port/landing_node_id快照。

ConfirmBootstrap/TestConnection响应追加可选diagnostic_tools，缺工具不阻断纳管；安装命令供复制，不自动执行。无新增RPC，后台仍75对。契约SHA-256：21bcec44b5117be2ec0b52e17b525969ee58a0c0758813809663212828b0fabe（admin.proto字节+deployer.proto字节），双方提案及冻结索引位于后端docs/network-diagnostics。需同步部署Admin、Deployer、WI描述和前端，未部署不能按新字段验收。详见release-center.md §19。


2026-12-06 命名说明：管理界面统一使用“入口节点”“出口节点”；仅展示名称更新，内部relay/outlets、RPC名称、参数与75对入口白名单保持不变。


2026-12-06 部署验收：Admin、Deployer、WI及前端已同步上线，75对运行清单不变；公网direction/outlet_port及diagnostic_tools真实调用通过，三类入口到出口测试完成，匿名诊断拒绝401。回滚路径与完整验证边界见release-center.md §21。


2026-12-06 逐跳归属扩展：DiagnosticHop追加networks字段7（DiagnosticNetwork.asn/name），保留asns字段4，无新增RPC/路径/白名单，仍75对。Admin原授权和任务归属校验通过后统一补全两方向的公网逐跳信息；外部查询失败降级，原测量保持。契约与验证见release-center.md §22及后端docs/hop-networks；契约SHA-256 ac8ad8dcb6790444abd6c1a1db970a7b1bbf8d6587453d47c4ea85587662c618。

2026-12-06 逐跳归属部署完成：Admin/WI/前端已同步上线，公网两方向×两类型均返回networks，原测量保持；运行白名单75对不变，验收及独立DoH代理配置见release-center.md §22.1。


2026-12-07 入口地理调度契约：GetUserEntryAssignment/SetUserEntryAssignment替代旧固定入口RPC，后台方法总数仍75（Admin48/Deployer25/Login2）。DataPlaneNode追加location_name/latitude/longitude/has_coordinates，UpdateDataPlaneNode全量回传这些字段；active必须具有合法坐标。权威proto SHA-256为620d8df8b1f7e6792f4c37e3a682e26b39fd2f96e05e75b071dbc0b3651ab237（本轮只读核验，不改后端）。
