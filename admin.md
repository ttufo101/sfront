# Admin 服务优化与实施记录

更新日期：2026-10-29。

本文以当前 `proto/starland/admin.proto`、`starland/apps/admin`、Gateway、Order、Starcore、Feedback 及现有数据库结构为准。目标是让 Admin 成为统一的管理入口，同时避免它直接破坏其他服务负责的数据状态机。

## 1. 总体结论

Admin 已覆盖用户、套餐、权益、代理配置、数据面节点、公告、反馈、版本发布和订单管理。本轮已解决原有四类核心问题：

1. 管理员鉴权同时检查 `role=admin` 和 `status=1`；
2. 人工订单与订单状态归 Order，订阅调整归 Starcore，Admin 不再直接写这两类核心状态；
3. 人工发放使用稳定请求号幂等，Order 负责发放与失败重试；
4. 已增加管理审计表，并覆盖本轮核心高风险操作。

建议把职责收敛为：

```text
管理端 / Gateway
        -> Admin：管理员鉴权、参数校验、操作编排、管理视图、审计
             -> Login 数据：只读账号资料和管理员状态
             -> Starcore：套餐、订阅、代理和共享权益的业务写入
             -> Order：人工订单、支付订单和权益发放状态机
             -> Feedback：反馈查询和状态更新
```

Admin 仍保留必要的跨域只读查询及当前由它负责的数据写入；订单数据库连接和订阅直接更新 SQL 已删除。

## 2. 当前已经具备的能力

Admin 当前共有 33 个 RPC，包含：

- 用户、订阅和设备查询；
- 套餐新增、编辑和停用；
- 人工发放、调整和撤销权益；
- 代理 YAML 和套餐共享权益配置；
- 数据面节点创建、启停、调度管理、密码轮换和用户固定节点分配；
- 公告管理；
- 反馈和诊断日志管理；
- 客户端版本发布、历史查询和停用；
- 支付订单管理列表、详情和受约束的权益发放重试。

## 2.1 本轮已实施

- `requireAdmin` 同时校验管理员角色和启用状态，并有禁用管理员测试；
- `GrantUserPlan`、`RevokeUserPlan` 改为调用 Order 的内部人工订单接口；
- `UpdateUserSubscription` 改为调用 Starcore 的幂等 `AdjustSubscription`；
- Order 增加人工订单创建、撤销、管理查询和权益重试，人工订单失败保持 `fulfill_failed`；
- Admin 增加订单列表、详情及发放重试接口，Gateway 已加入对应路由；
- 代理配置和套餐编辑使用 `revision + expected_revision` 防止旧页面覆盖新内容；
- 增加 `t_admin_audit_log`，核心操作记录操作者、请求号、原因、资源、结果和错误摘要；
- 删除 Admin 的订单库连接、人工订单 SQL、订阅直接更新 SQL及空的 `Close()`；
- 数据库迁移已应用，协议生成、服务测试、构建和部署结果见文末实施状态。

已经完成的支付模型同步：

- Admin 人工订单不再写已经删除的订单 `expires_at`；
- 人工订单不创建支付会话；
- 普通用户订单的固定支付信息、回调、补偿查询和权益发放仍由 Order 负责；
- Admin 第一阶段不动态管理收款地址、渠道密钥和支付方式启停；
- Polygon、Solana、TRON 的用户购买链路不依赖 Admin。

## 3. 已完成：正确性和可恢复性

### 3.1 修复管理员状态校验

原实现的 `requireAdmin` 只判断角色，禁用管理员在 access token 失效前仍可调用接口。现已在每次管理请求读取账号后同时校验：

```text
account.role == "admin"
account.status == 1
```

缺少账号、角色不符或账号禁用统一返回无权限。版本发布的指定邮箱限制继续叠加在此校验之上，后续有正式权限模型后再移除邮箱白名单。

验收重点：正常管理员可调用；普通用户、禁用管理员和已删除账号均不可调用。

### 3.2 把人工订单状态机收归 Order

旧版 `GrantUserPlan` 的流程是：

```text
Admin 直接插入 paid 人工订单
  -> Admin 调用 Starcore.GrantSubscription
  -> Admin 直接把订单改为 success / fulfill_failed
```

如果权益已发放但最后一次订单更新失败，订单会停在 `paid`；如果调用失败，Order 的现有补偿任务又只扫描 `order_source='user'`，人工订单不会自动恢复。

现已在 Order 增加仅供内部服务调用的人工订单能力：

- `CreateManualOrder`：校验幂等键、保存套餐快照、创建人工订单并发放权益；
- `RevokeManualOrder`：校验订单来源和状态，调用 Starcore 幂等撤销；
- `RetryOrderFulfillment`：重试 `paid` 或 `fulfill_failed` 的权益发放。

Admin 的 `GrantUserPlan` 和 `RevokeUserPlan` 保留为管理端接口，但内部只调用 Order，不再直接写 `t_order_order`。

`GrantUserPlanRequest` 增加：

```proto
string client_request_id = 3; // 管理端一次操作的稳定幂等键。
string operation_reason = 4;  // 人工发放原因。
```

Order 使用“操作者 UID + client_request_id”做唯一约束。同一请求重试返回原订单，不重复发放权益。人工订单多次补偿失败后保持 `fulfill_failed` 并等待管理员处理，不进入用户支付订单的退款流程。

### 3.3 把订阅修改收归 Starcore

旧版 `UpdateUserSubscription` 直接执行 SQL 修改 `t_starcore_user_subscription`，绕过 Starcore 的业务校验和历史记录。现已新增 Starcore 内部 RPC `AdjustSubscription`：

- 明确调整时间权益或流量总额；
- 保证总流量不低于已使用流量；
- 在同一事务中修改订阅并保存调整记录；
- 使用 `operator_uid + client_request_id` 幂等；
- 返回调整前后快照供 Admin 审计。

Admin 只负责根据邮箱找到 UID、执行管理员校验并调用该 RPC。完成后删除 Admin 的 `UpdateSubscription` SQL 和对应 store 方法。

### 3.4 增加支付订单管理

Admin 现已增加普通支付订单、支付会话及异常状态管理能力：

- `ListOrders`：按订单号、邮箱/UID、业务状态、支付状态、支付方式、订单来源和时间范围分页；
- `GetOrderDetail`：查看订单快照、固定支付信息、支付事件和错误摘要；
- `RetryOrderFulfillment`：仅重试 `paid`、`fulfill_failed` 的权益发放。
- `ReviewOrderPayment`：对 `manual_review` 订单做人工裁决（确认放行 / 驳回），为最终结论，替代自动对账；确认即标记 `paid` 并触发权益发放，驳回即 `closed`。

订单查询和状态变更均通过 Order 内部 RPC 完成。人工审核（`manual_review`）由管理员据实裁决为最终结论：确认放行即标记 `paid`（权益由后台补偿循环或「重试发放」发放），驳回即标记 `closed` 并关闭订单；不再依赖自动对账。裁决需带 `operator_uid` / `client_request_id` / `operation_reason`，crypto 订单建议附链上交易哈希作为证据。

详情可返回：

- 套餐和人民币价格快照、订单来源、业务状态；
- 支付方式、网络、币种和固定支付金额；
- 付款截止时间、安全关闭时间、支付时间；
- 渠道交易号、链上交易 ID、最近错误；
- 回调和补偿事件的时间、状态及错误摘要。

默认不返回渠道原始响应、原始回调正文、签名、密钥或其他敏感配置。

管理端应能快速筛选 `creation_unknown`、`manual_review`、`paid`、`fulfill_failed`、`refund_pending` 及超过付款截止仍未终结的订单。

## 4. 已完成：审计和并发保护

### 4.1 统一操作审计

已新增只追加的 `t_admin_audit_log`，记录：

- `operator_uid`；
- `action`；
- `resource_type`、`resource_id`；
- `client_request_id`；
- `operation_reason`；
- 修改前后摘要；
- `trace_id`、客户端 IP；
- 执行结果和错误摘要；
- `created_at`。

优先覆盖：人工发放和撤销、直接调整订阅、套餐变更、代理配置、共享权益、数据面节点变更、节点密码轮换、版本发布/停用和反馈状态更新。

本地数据库写入与审计尽量放在同一事务。跨服务调用无法与 Admin 审计形成数据库事务时，使用同一个 `client_request_id` 串联“已受理、成功或失败”的审计记录。审计中不保存节点明文密码、完整渠道载荷或其他密钥。

### 4.2 防止配置覆盖

共享套餐权益、代理 YAML 和套餐编辑现均使用 `revision + expected_revision` 防止两名管理员相互覆盖。代理配置契约为：

```text
GetProxyConfig -> content + revision
UpdateProxyConfig(content, expected_revision)
```

更新时执行条件更新；版本不一致返回冲突，由管理端重新加载后再编辑。更新前继续做 YAML 结构和必要字段校验。

套餐更新也建议增加版本号或 `updated_at` 条件，至少避免两个编辑页面后提交的人覆盖先提交者。版本发布已经有 `expected_release_id` 和 `client_request_id`，继续保留。

### 4.3 最小权限管理

第一阶段不需要构建复杂 RBAC，但至少做到：

- 所有 Admin RPC 同时检查管理员角色和账号状态；
- 高风险操作要求 `operation_reason`；
- 发布权限暂时保留指定邮箱白名单；
- 数据库账号按实际需要拆分只读和写权限；
- 配置文件中的数据库密码等秘密迁移到环境变量或受控配置，并轮换已经进入静态配置的凭据。

后续出现多个运营角色后，再增加 `admin_permissions`，按订单、套餐、发布、节点等资源拆分权限，避免现在提前设计复杂角色系统。

## 5. 服务边界建议

| 数据或操作 | 负责写入的服务 | Admin 的角色 |
| --- | --- | --- |
| 账号状态、角色 | Login | 查询并校验；后续通过 Login 管理 RPC 修改 |
| 套餐、订阅、代理配置、共享权益 | Starcore | 管理入口、参数校验、审计 |
| 用户订单、人工订单、支付会话、发放重试 | Order | 管理查询、操作编排、审计 |
| 数据面节点身份 | 当前仍由 Admin 管理 | 创建、启停、轮换和审计 |
| 反馈与诊断日志 | Feedback | 身份校验和转发 |
| 版本发布历史 | Admin | 发布、停用、审计；Starcore 保留客户端当前版本读模型 |

套餐、代理和数据面节点目前直接写共享数据库，短期可以保留。涉及金额、订单状态和用户权益的写操作优先迁移，因为这些操作有明确状态机和幂等要求。

## 6. 代码结构优化

`internal/service/admin.go` 当前同时放置用户、套餐、权益、代理、节点、公告和反馈处理，store 接口也包含全部领域方法。建议在不改变部署方式的前提下按领域拆文件：

```text
auth.go
users.go
plans.go
subscriptions.go
orders.go
proxy.go
dataplane.go
announcements.go
feedback.go
app_release.go
audit.go
```

仍然编译成一个 Admin 进程，不需要拆成更多微服务。每个领域使用窄接口，测试只构造本领域依赖；公共的分页、邮箱和请求元数据校验保持集中。

需要补充的关键测试：

- 禁用管理员拒绝访问；
- 人工发放相同幂等键只产生一个订单和一份权益；
- 人工发放在 RPC 超时和进程重启后可恢复；
- 只有允许状态能重试发放；
- 代理配置版本冲突不会覆盖新内容；
- 审计能关联操作者、资源和业务请求；
- Order/Starcore 调用失败时 Admin 返回稳定错误且不会伪造成功。

## 7. 无效或待决代码

### 7.1 已删除

- 空的 `AdminService.Close()`；真正的数据资源仍由 `data.NewData` 返回的 cleanup 清理；
- Admin 的 `ManualOrder` 数据结构、人工订单增删改 SQL、订单库连接和配置；
- Admin 的 `UpdateSubscription` 直接 SQL；
- 已迁移后不再使用的 store 方法和重复转换逻辑。

### 7.2 公告模块需要产品决策

公告目前只有 Admin 新增、编辑、发布和下线，没有客户端读取已发布公告的接口，是不可消费的孤立功能：

- 近期需要公告：在客户端服务增加只读的已发布公告接口；
- 近期不做公告：删除 5 个公告 RPC、Gateway 路由、service/data 代码和 `t_admin_announcement` 表。

在方向确定前不继续扩展公告管理。

### 7.3 必须保留

- 数据库中的代理配置仍是 `Starcore.GetLinks` 的实际来源，旧 `proxy.yaml` 不应恢复为运行时配置；
- Feedback 转发层用于集中执行管理员鉴权；
- 版本发布历史和 Starcore 当前版本读模型分别服务后台历史和客户端检查更新；
- `speed_limit_mbps`、`max_devices` 仍用于套餐/订单/订阅快照及数据面授权；
- 发布邮箱白名单是当前明确采用的临时策略；
- Order 的可信收款地址副本继续用于校验 epusdt 返回地址。

## 8. 暂不实施

第一阶段不通过 Admin 动态修改：

- USDT 收款地址；
- epusdt 密钥或回调密钥；
- 支付方式启停；
- Stripe、PayPal 占位渠道。

这些配置直接影响资金去向，必须等到具备密钥托管、配置审计、双人复核和可靠配置下发后再开放。

## 9. 已执行的实施顺序

1. 修复 `requireAdmin` 的账号状态校验并补测试。
2. 定义统一的 `client_request_id`、`operation_reason` 和审计表，先覆盖高风险操作。
3. 在 Order 实现人工订单创建、撤销和权益重试内部 RPC；Admin 改为调用 Order 并移除订单库直接写入。
4. 在 Starcore 实现订阅调整内部 RPC；Admin 删除直接更新订阅 SQL。
5. 增加 Order 的管理查询 RPC，再由 Admin 提供订单列表、详情和发放重试接口。
6. 给代理配置和套餐更新增加并发版本保护。
7. 按领域拆分 `admin.go` 和大 store 接口，清理空方法及已迁移的数据访问代码。
8. 明确公告方向，补客户端读取或完整删除。
9. 使用单进程方式运行 Admin、Order、Starcore 和 Gateway 的测试、构建及协议链路测试，再按单服务脚本逐个部署。

## 9.1 后续优化项

- 继续按领域拆分仍然较大的 `admin.go` 和 store 接口；本轮已先拆出 Order RPC 客户端；
- 明确公告模块是否提供客户端读取；若近期不用则整体删除；
- 将静态配置中的数据库凭据迁移到受控密钥配置并轮换；
- 多运营角色出现后再设计细粒度权限，不提前引入复杂 RBAC；
- 为所有非核心写操作补齐失败审计和统一的 `operation_reason`，当前核心订单、订阅和代理操作已覆盖成功与失败审计。

## 10. 验收标准

- 被禁用的管理员立即失去 Admin 接口权限；
- 同一人工发放请求无论重试多少次，只产生一个订单和一次权益增量；
- Admin 重启或网络超时后，人工订单能自动或手工幂等恢复；
- Admin 不再直接修改订单状态和用户订阅核心字段；
- 管理端能查询支付异常并触发受约束的权益重试；
- 每个高风险操作都能查到操作者、原因、目标资源和执行结果；
- 两名管理员同时编辑配置时，旧版本提交不会覆盖新版本；
- 无效代码和跨库写权限随迁移完成而删除；
- Admin、Order、Starcore、Gateway 的协议、生成代码、测试、构建和部署版本保持一致。

## 11. 2026-10-26 部署状态

- 协议已重新生成，九份协议合计 71 个 RPC；
- Order、Starcore、Admin、Gateway 的目标测试与部署脚本完整测试均通过；
- 数据库迁移已应用：人工订单操作字段、订阅调整记录、Admin 审计、代理配置 revision、套餐 revision；
- 已按 Starcore、Order、Admin、Gateway 顺序部署，分别监听 8030、8040、8050、12001；
- `/opt` 二进制与工作区构建产物 SHA-256 一致，Admin/Gateway 运行配置与工作区一致；
- 最近启动日志无 warning/error；Gateway 的 `ListOrders`、`GetOrderDetail`、`RetryOrderFulfillment` 均已注册，未携带 token 时返回 401；
- 公告取舍、配置密钥外置、完整领域拆分和细粒度权限属于后续工作，不影响本轮已上线能力。

## 12. Admin 前端：中转节点管理与用户分配（2026-10-29）

本节是 Admin Web 的实现约束。节点生命周期、健康判断和 `GetLinks` 分配规则以 `plan.md` 第 14 节为准。后端协议和服务已经部署；远程工作区不包含 Admin 前端源码，因此下述页面改造仍需在对应前端项目实施和验收。

### 12.1 信息架构

统一「节点管理」（/nodes?tab=relay|outlets|assets|history），四个 tab 复用既有页面；用户详情页仍保留“中转节点分配”区域：

```text
节点管理 /nodes
  ├─ 入口节点：节点列表 / 新增 / 编辑 / 轮换密码 / 下架接入
  ├─ 出口节点：出口归属绑定 / 按机器上下架
  ├─ 服务器台账：公钥纳管 / 批量运维 / 删除已下架服务器（二次确认）
  ├─ 历史服务器：已删除服务器只读留档（不可恢复）
  └─ 用户详情：中转节点分配（自动 / 固定 / 允许回退）

下架（业务动作，不是单一字段）
  ├─ 中转：scheduling_status=isolated，不再被选为接入 IP
  └─ 落地：SetNodeListing 按 node_id 级联 delisted

删除（下架之后的第二步，不可恢复）
  ├─ 闸门：落地 listing_status=delisted / 中转 isolated 且无严格固定用户（否则回 blocked_uids）
  └─ DeleteNodeAsset 单事务：t_node_asset 软删 deleted_at + 硬删 t_dataplane_node /
     t_proxy_outlet / t_user_relay_assignment；deployer.ListNodeAssets 默认过滤 deleted_at，
     include_deleted=true 供历史页查询

GetLinks 出口裁剪：以 t_proxy_outlet 的 listing_status=listed 为白名单，
  ├─ 只下发白名单内的出口，同步清理 proxy-groups[].proxies 中的引用
  ├─ 已下架 / 随服务器删除被硬删 / 未登记归属的出口都不会「复活」
  └─ 剩余 0 个返回 503 no available proxy outlet
```

节点列表使用 `Admin.ListDataPlaneNodes`；创建、编辑和轮换分别调用 `CreateDataPlaneNode`、`UpdateDataPlaneNode`、`RotateDataPlaneNodePassword`。用户详情通过 `GetUserEntryAssignment` 读取，通过 `SetUserEntryAssignment` 保存或清除固定关系。

### 12.2 节点列表

列表至少展示：

| 列 | 数据来源 | 展示要求 |
| --- | --- | --- |
| 节点 | `display_name`、`node_id` | 名称为主，节点 ID 可复制 |
| 公网地址 | `advertise_host` | 空值显示“未配置”，不能显示为正常可用 |
| 运行状态 | `runtime_status` | `online`、`offline`、`unknown` 分别展示“在线”“离线”“从未连接” |
| 调度状态 | `scheduling_status` | 独立展示“参与调度”“排空”“已隔离”“已禁用” |
| 最近心跳 | `heartbeat_at` | 显示相对时间，悬浮或详情显示绝对时间；无值显示“从未上报” |
| 启动时间 | `started_at` | 无值显示 `-` |
| 离线信息 | `offline_at`、`offline_reason` | 离线时展示时间和原因，在线时不占用主视觉 |
| 创建时间 | `created_at` | 使用本地时区格式化 |
| 操作 | - | 编辑、隔离/恢复、停用/启用、轮换密码 |

运行状态和调度状态必须分成两列或两个标签，不能再合并成单一“状态”。例如 Mihomo 可以正常在线但被管理员隔离，此时应同时显示“在线”和“已隔离”，不能显示“离线”。

页面每 15 秒静默刷新一次节点列表，也提供手动刷新。静默刷新不能清空表格、关闭编辑弹窗或反复出现全屏 loading；失败时保留最后一次成功数据，在页面顶部显示非阻塞错误和“重试”入口。页面不根据客户端连接反馈修改任何节点状态。

### 12.3 状态语义和操作

前端只展示服务端状态，不自行用浏览器时间推导在线/离线：

- `enabled=false`：节点身份被停用，节点请求会被拒绝；显示高风险“已停用”。
- `runtime_status=online`：Mihomo 生命周期心跳正常。
- `runtime_status=offline`：Mihomo 主动离开或心跳超时。
- `runtime_status=unknown`：节点创建后从未成功上线。
- `scheduling_status=active`：已上架接入，允许进入新的 `GetLinks` 分配。
- `isolated`：运维人工「下架接入」，不再被选为接入 IP；若存在严格固定用户（`allow_fallback=0`），服务端返回 `blocked_uids` 并阻断，需先迁移。
- `disabled`：未部署完成，不参与调度。
- 故障（`runtime_status` 与心跳）与人工上下架是两个独立维度：故障节点仍展示，只是不参与选路；只有人工下架才让客户端列表不再出现。

“可分配”是组合结果，不单独保存：节点必须启用、运行在线、调度状态为 `active`、心跳有效且 `advertise_host` 非空。前端可以显示一个只读的“当前可分配/不可分配”提示，但不能让这个派生标签代替原始状态字段。

编辑弹窗包含 `display_name`、`enabled`、`advertise_host` 和 `scheduling_status`：

- `advertise_host` 只填写公网 IP 或域名，不包含协议、端口、路径、空格、`?` 或 `#`；
- 切换为 `active` 时公网地址必填；
- 从 `active` 切换为其他状态前显示影响说明；
- 停用节点属于高风险操作，必须二次确认并显示节点名称和 ID；
- 保存成功后立即刷新该行，失败时保留用户输入。

### 12.4 新增节点和一次性密码

新增节点只要求 `node_id` 和 `display_name`。`node_id` 是部署身份，创建后不支持编辑；建议使用 `relay-<IP>-<序号>` 或其他稳定命名规则。

创建成功后必须展示专用的一次性密码弹窗：

- 明确提示“密码只显示一次，关闭后无法再次查看”；
- 提供复制密码按钮，不把明文写入浏览器本地存储、URL、日志或埋点；
- 同时展示 `node_id`，方便运维填写 Mihomo 配置；
- 用户确认已经保存后才关闭弹窗；
- 密码丢失只能执行轮换，不能尝试从服务端读取旧密码。

节点创建后默认不应直接参与调度。正确流程是：创建节点、保存密码、人工部署 Mihomo、确认心跳上线、配置公网地址，最后将调度状态改为 `active`。

### 12.5 轮换密码

轮换前显示不可忽略的影响说明：旧密码会立即失效，若未同步更新 Mihomo，节点身份认证将失败并在心跳超时后离线。确认框必须要求管理员核对节点名称和 ID。

推荐操作顺序：

```text
先将节点设为 isolated
→ 轮换密码并复制一次性新密码
→ 更新对应服务器 /opt/mihomo 配置
→ 重启并等待 NodeOnline/Heartbeat 正常
→ 将节点恢复为 active
```

轮换响应中的新密码使用与创建节点相同的一次性展示组件。前端不能假设轮换操作会自动修改远端 Mihomo 配置。

### 12.6 用户固定节点分配

在用户详情页使用当前用户的可信 `uid` 调用 `GetUserEntryAssignment`，不要让管理员重新手工输入 UID。交互采用两种互斥模式：

1. “自动分配”：清除固定关系，保存时发送空 `node_id`；
2. “固定到指定节点”：从节点下拉框选择 `node_id`，并设置“节点不可用时允许自动回退”。

节点下拉框展示名称、节点 ID、公网地址、运行状态和调度状态。不能只列在线节点，否则已固定但刚离线的节点会从表单消失；不可用节点仍展示，但置灰状态说明和风险提示。后端允许保存存在但当前不可用的节点，前端必须在保存严格固定关系前明确提示：节点不可用时用户将无法获得代理链接。

`allow_fallback` 语义：

- 开启：固定节点可用时优先使用；不可用时回到地理自动分配，无法定位时再使用 HRW 稳定选择。
- 关闭：严格固定；指定节点不可用时 `GetLinks` 返回暂无可用节点。

保存或清除后重新调用查询接口确认最终值，并提示“配置通常在 15 秒内同步到 Starcore”。不要承诺立即影响已经下发到客户端的旧代理配置；新规则在客户端下一次调用 `GetLinks` 时生效。

### 12.7 页面反馈与安全要求

- 所有写操作按钮提交期间禁用，避免重复请求；成功和失败均提供明确反馈。
- 节点列表轮询和编辑保存请求分离，轮询结果不能覆盖正在编辑的表单。
- 时间统一按管理端当前时区展示，并保留秒级精度的详情。
- 密码字段默认遮罩，一次性弹窗关闭后从组件内存清除；错误上报不得包含密码。
- 管理员登录失效或账号被禁用时统一返回登录页，不把 401/403 当普通网络错误重试。
- 前端不提供“客户端报告故障后隔离”或“自动轮换密码”等操作。

### 12.8 Admin 前端验收

1. 在线但隔离的节点能同时正确显示两个状态，不再被误标为离线。
2. 心跳更新时列表静默刷新，弹窗和用户输入不受影响。
3. 公网地址为空时不能把节点切换为 `active`。
4. 新建和轮换密码只展示一次，刷新页面后无法再次获取明文。
5. 下架接入、停用节点身份和轮换密码均有明确影响提示及二次确认；阻断时给出严格固定用户列表与迁移入口。
6. 用户可选择自动、严格固定、固定且允许回退三种策略。
7. 已固定但离线或隔离的节点仍能在用户详情中识别和修改。
8. 清除固定关系后，下一次 `GetLinks` 恢复地理自动分配（无法定位或同址时HRW稳定选择）。
9. 写入失败不会伪造成功，也不会丢失尚未提交的表单内容。
10. 前端不会从客户端反馈、页面时间或网络探测自行修改服务端节点状态。


## 2026-12-06 页面命名更新

节点管理中的入口页统一命名“入口节点”，出口页统一命名“出口节点”。页面标题、诊断目标选择、跨页链接、操作提示和删除说明采用同一名称。路由tab=relay/outlets、RPC、字段和按出口声明管理的行为保持原有定义；名称调整不改变节点/出口数据关系。历史实施记录中的旧页面名称按本节理解。

2026-12-06 部署补充：入口节点/出口节点新命名及诊断扩展已上线，验收见release-center.md §21。


## 2026-12-07 入口地理调度前端契约

权威后端admin.proto已将固定入口RPC更名为GetUserEntryAssignment/SetUserEntryAssignment，旧RPC删除；前端类型、API、组件和深链统一为EntryAssignment及/users/entry/:uid。自动分配按可信客户端位置选择最近健康入口；无法定位或同址时稳定选择。严格固定与不可用时允许回退的含义不变。

入口节点展示机房城市与WGS-84坐标，编辑支持城市、纬度[-90,90]、经度[-180,180]。已上架(active)必须具备一对有效坐标；isolated/disabled可同时留空清除。零坐标合法，以has_coordinates区分未配置。Update为全量更新：改名、启停、上下架都必须保留并回传location_name/latitude/longitude/has_coordinates。仅前端消费已部署契约，不修改后端或节点数据。
