// 冻结契约：starland.Admin 与 starland.Login 的请求/响应类型与 module 映射。
// 类型直接对齐 admin.proto / login.proto；int64/uint64 一律使用十进制字符串（gateway-protocol 唯一事实源）。
// 此文件是 endpoint registry 的唯一事实源，页面不得各自维护第二套清单。

export interface ListUsersRequest {
  page?: number
  page_size?: number
  keyword?: string
}
export interface UserInfo {
  uid: string
  email: string
  role: string // user / admin
  status: number // 1正常 2禁用
  created_at: string // int64 秒级字符串
  bound_device_count: number
}
export interface ListUsersResponse {
  users: UserInfo[]
  total: string // int64 字符串
}

export interface ListPlansRequest {}
export interface PlanInfo {
  plan_id: string
  name: string
  plan_type: string // time / traffic
  duration_days: number
  traffic_bytes: string // uint64 字符串
  speed_limit_mbps: number // 来自共享权益快照，只读展示
  max_devices: number // 来自共享权益快照，只读展示
  description: string
  price_amount: string // uint64 字符串（最小货币单位）
  currency: string
  recommended: boolean
  new_user_only: boolean // 新人专享套餐
  badge: string // 套餐角标（如“限时”“热门”），空表示无
  status: number // 1启用 2停用
  sort: number
  revision: string | number // uint64 十进制字符串（乐观锁修订号）
}
export interface ListPlansResponse {
  plans: PlanInfo[]
}
// 注意：speed_limit_mbps / max_devices 在 admin.proto 中已 reserved（6,7），
// 不再由前端下发——保存时由 admin 读取共享权益配置写入套餐快照。
export interface CreatePlanRequest {
  plan_id: string
  name: string
  plan_type: string
  duration_days: number
  traffic_bytes: string
  description: string
  price_amount: string
  currency: string
  recommended: boolean
  new_user_only: boolean // 新人专享套餐
  badge: string // 套餐角标
  sort: number
}
export interface CreatePlanResponse {
  success: boolean
  revision: string | number // uint64 十进制字符串（新建后的修订号）
}
export interface UpdatePlanRequest {
  plan_id: string
  name: string
  plan_type: string
  duration_days: number
  traffic_bytes: string
  description: string
  price_amount: string
  currency: string
  recommended: boolean
  new_user_only: boolean // 新人专享套餐
  badge: string // 套餐角标
  status: number // 1启用 2停用
  sort: number
  expected_revision: string | number // uint64，必须等于当前修订号，否则 Conflict
}
export interface UpdatePlanResponse {
  success: boolean
  revision: string | number // uint64 十进制字符串（更新后的新修订号）
}

export interface GrantUserPlanRequest {
  email: string
  plan_id: string
  client_request_id: string // 管理端生成的稳定幂等键
  operation_reason: string // 人工发放原因
}
export interface GrantUserPlanResponse {
  order_no: string
}
export interface UpdateUserSubscriptionRequest {
  email: string
  plan_type: string // time / traffic
  expires_at?: string // int64 秒级字符串，仅 time 生效
  traffic_total_bytes?: string // uint64 字符串，仅 traffic 生效
  client_request_id?: string // 管理端生成的稳定幂等键
  operation_reason?: string // 调整原因
}
export interface UpdateUserSubscriptionResponse {
  success: boolean
}
export interface RevokeUserPlanRequest {
  order_no: string
  client_request_id?: string // 管理端生成的稳定幂等键
  operation_reason?: string // 撤销原因
}
export interface RevokeUserPlanResponse {
  success: boolean
  already_revoked: boolean
}

// 按邮箱查询用户的时间和流量订阅快照（Admin.GetUserSubscriptions，已对齐 admin.proto）。
// 时间套餐与流量套餐共用 AdminSubscription 结构；无某类订阅时对应字段为 null/空。
export interface GetUserSubscriptionsRequest {
  email: string
}
export interface AdminSubscription {
  plan_id: string
  plan_name: string
  plan_type: string // time / traffic
  duration_days: number // 流量套餐为 0
  speed_limit_mbps: number // 带宽限制 mbps，0 表示不限速
  max_devices: number // 最大在线设备数，单位：台
  starts_at: string // int64 秒级字符串
  expires_at: string // int64 秒级字符串；流量套餐为 "0"
  remaining_days: number
  traffic_total_bytes: string // uint64 字符串
  traffic_used_bytes: string // uint64 字符串
  remaining_traffic_bytes: string // uint64 字符串
  status: number // 数据库订阅状态
  active: boolean // 当前是否仍可用
}
export interface GetUserSubscriptionsResponse {
  uid: string
  email: string
  time_subscription: AdminSubscription | null // 无时间订阅时为空
  traffic_subscription: AdminSubscription | null // 无流量订阅时为空
}

export interface GetProxyConfigRequest {}
export interface GetProxyConfigResponse {
  content: string // 完整 proxy.yaml 文本（明文，非 base64）
  revision: string | number // uint64 十进制字符串（乐观锁修订号）
}
export interface UpdateProxyConfigRequest {
  content: string
  expected_revision: string | number // 必须等于当前修订号，否则 Conflict
  client_request_id: string // 管理端生成的稳定幂等键
  operation_reason: string // 高风险操作原因
}
export interface UpdateProxyConfigResponse {
  success: boolean
  revision: string | number // uint64 十进制字符串（更新后的新修订号）
}

// ---- Android 应用访问控制（VPN 排除）推荐包名配置 ----
// 管理端读写 Admin.GetRecommendedAndroidPackagesConfig / UpdateRecommendedAndroidPackagesConfig；
// 客户端读接口为 starland.starcore.com/GetRecommendedAndroidPackages（认证接口，仅下发 packages，不在本后台调用）。
// 两端共用同一份 DB 配置表；管理端整体替换，测试阶段单人管理，不做乐观锁。
// 包名规则与后端一致：^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$，trim、去重、保序、≤255 字符、≤100 条。
export interface GetRecommendedAndroidPackagesConfigRequest {}
export interface GetRecommendedAndroidPackagesConfigResponse {
  packages: string[]
}
export interface UpdateRecommendedAndroidPackagesConfigRequest {
  packages: string[] // 整体替换；前端先做校验，后端再兜底
}
export interface UpdateRecommendedAndroidPackagesConfigResponse {
  success: boolean
}

// ---- 数据面入口节点管理（Admin.ListDataPlaneNodes / CreateDataPlaneNode / UpdateDataPlaneNode / RotateDataPlaneNodePassword）----
// 对齐 admin.proto（t_dataplane_node）：明文密码（node_password）只在创建/轮换响应返回一次，DB 仅存 bcrypt 哈希。
// 时间字段标了 [jstype=JS_NUMBER]，按惯例用 string|number 兼容网关下行。
// 状态以服务端为准：runtime_status（unknown/online/offline）与 scheduling_status（active 已上架接入 / isolated 已下架接入 / disabled 未部署）
// 为两个独立维度，前端不得自行用客户端时间推导在线/离线（见 admin.md §12.3）。
export interface DataPlaneNode {
  node_id: string
  display_name: string
  enabled: boolean
  created_at: string | number // int64 秒级（JS_NUMBER）
  updated_at: string | number // int64 秒级（JS_NUMBER）
  advertise_host: string // GetLinks 对外返回的公网 IP/域名；空=未配置
  runtime_status: string // unknown / online / offline
  scheduling_status: string // active 已上架接入 / isolated 已下架接入 / disabled 未部署
  started_at: string | number // int64 秒级；Mihomo 启动时间，0/空=-
  heartbeat_at: string | number // int64 秒级；最近心跳，0/空=从未上报
  offline_at: string | number // int64 秒级；离线时间
  location_name?: string // 机房城市/物理位置名
  latitude?: number // WGS-84；has_coordinates=true时省略的零值按0处理
  longitude?: number
  has_coordinates?: boolean
  offline_reason: string // 离线原因
}
export interface ListDataPlaneNodesRequest {}
export interface ListDataPlaneNodesResponse {
  nodes: DataPlaneNode[]
}
export interface CreateDataPlaneNodeRequest {
  node_id: string // 节点标识（由调用方指定，非后端生成）
  display_name: string
}
export interface CreateDataPlaneNodeResponse {
  success: boolean
  node_password: string // 明文密码，仅本次响应返回一次
}
export interface UpdateDataPlaneNodeRequest {
  node_id: string
  display_name: string
  enabled: boolean // 全量更新（非 patch），未改的字段须传当前值
  advertise_host: string // 公网 IP/域名（仅 IP/域名，不含协议/端口/空格/?/#）；切到 active 时必填
  scheduling_status: string // active 已上架接入 / isolated 已下架接入 / disabled 未部署
  location_name: string
  latitude: number
  longitude: number
  has_coordinates: boolean // active必须true；false表示清除坐标
}
export interface UpdateDataPlaneNodeResponse {
  success: boolean
  blocked_uids?: string[] // 非空：被固定分配用户（含允许回退的松散固定）阻断，本次未落库，需先迁移
}
export interface RotateDataPlaneNodePasswordRequest {
  node_id: string
}
export interface RotateDataPlaneNodePasswordResponse {
  success: boolean
  node_password: string // 明文新密码，仅本次响应返回一次
}

// ---- 用户固定入口节点分配（Admin.GetUserEntryAssignment / SetUserEntryAssignment）----
// 对齐 admin.proto §14（t_user_relay_assignment）。node_id 空字符串表示清除固定分配；allow_fallback 控制
// 指定节点不可用时是否回退到地理自动分配（定位失败时HRW）（见 plan.md §14.4）。
export interface GetUserEntryAssignmentRequest {
  uid: string
}
export interface GetUserEntryAssignmentResponse {
  assigned: boolean
  uid: string
  node_id: string
  allow_fallback: boolean
  updated_at: string | number // int64 秒级（JS_NUMBER）
}
export interface SetUserEntryAssignmentRequest {
  uid: string
  node_id: string // 空字符串表示清除固定分配
  allow_fallback: boolean
}
export interface SetUserEntryAssignmentResponse {
  success: boolean
}

export interface ListUserDevicesRequest {
  email: string
}
export interface UserDevice {
  uid: string
  device_id: string
  device_type: string
  bound_at: string // int64 秒级字符串
  last_login_at: string // int64 秒级字符串
  status: number // 1已绑定 2已剔除
}
export interface ListUserDevicesResponse {
  devices: UserDevice[]
}

export interface ListAnnouncementsRequest {}
export interface Announcement {
  id: string // uint64 字符串
  title: string
  content: string
  status: string // draft / published / unpublished
  published_at: string
  created_at: string
  updated_at: string
}
export interface ListAnnouncementsResponse {
  announcements: Announcement[]
}
export interface CreateAnnouncementRequest {
  title: string
  content: string
}
export interface CreateAnnouncementResponse {
  id: string
}
export interface UpdateAnnouncementRequest {
  id: string
  title: string
  content: string
}
export interface UpdateAnnouncementResponse {
  success: boolean
}
export interface PublishAnnouncementRequest {
  id: string
}
export interface PublishAnnouncementResponse {
  success: boolean
}
export interface UnpublishAnnouncementRequest {
  id: string
}
export interface UnpublishAnnouncementResponse {
  success: boolean
}

// ---- 客户端版本发布（Admin.ListAppVersions / PublishAppVersion / DisableAppVersion）----
// 对齐 admin.proto：上传在文件服务完成，Admin 仅保存版本号/构建号/发布说明并控制生效态。
export interface AppVersionRelease {
  release_id: string
  platform: string // android / windows / mac（iOS 已下线）
  latest_version: string // major.minor.patch
  build_number: string // uint64 十进制字符串，同平台严格递增
  minimum_version: string // 低于此版本强制升级
  file_id: string // 文件服务上传返回的文件 ID
  file_name: string
  package_size_bytes: string // uint64 十进制字符串
  package_sha256: string
  package_type: string // apk / exe / dmg / pkg
  /** 后端签发的安装包公开下载地址（OSS 公开桶），前端展示与下发只认这个字段。 */
  update_url: string
  update_title: string
  update_description: string
  status: string // pending / active / disabled / superseded
  operator_uid: string
  published_at: string // int64 秒级字符串（JS_NUMBER）
  created_at: string // int64 秒级字符串（JS_NUMBER）
  updated_at: string // int64 秒级字符串（JS_NUMBER）
  client_request_id: string // 上传登记与继续发布复用，防止重复发布
}
export interface ListAppVersionsRequest {
  platform?: string // android / windows / mac；空表示全部
  include_history?: boolean // false 只查当前生效版本；true 含 disabled 与 superseded 历史
  page?: number // 第几页，从 1 开始；默认 1
  page_size?: number // 每页条数；默认 20，最大 100
}
export interface ListAppVersionsResponse {
  releases: AppVersionRelease[]
  /** 符合条件的记录总数（int64，协议按十进制字符串传输，网关也可能下发为数字） */
  total?: string | number
}
export interface PublishAppVersionRequest {
  file_id: string
  platform: string
  latest_version: string // major.minor.patch
  build_number: string // uint64 十进制字符串
  minimum_version: string
  update_title: string
  update_description: string
  client_request_id: string // 调用方生成 UUID，幂等发布
  expected_release_id: string // 已弃用：Publish 已移除乐观锁校验，传空即可（保留字段兼容；Disable 仍必填）
  // 以下 4 字段来自文件服务上传接口返回；admin 不回查文件服务，必须由前端转发
  file_name: string // 上传接口返回的原始文件名
  package_size_bytes: string // uint64 十进制字符串，上传接口返回的安装包大小
  package_sha256: string // 上传接口返回的 64 位小写十六进制 SHA-256
  package_type: string // apk / ipa / exe / dmg / pkg，须与 platform 匹配
}
export interface PublishAppVersionResponse {
  release: AppVersionRelease
}
export interface GetAppVersionRequest {
  release_id: string
}
export interface DisableAppVersionRequest {
  platform: string
  expected_release_id: string // 必须与当前生效发布一致
}
export interface DisableAppVersionResponse {
  success: boolean
}

// ---- 套餐共享权益配置（Admin.GetSharedPlanBenefitsConfig / UpdateSharedPlanBenefitsConfig）----
// 对齐 admin.proto / starcore.proto：替代原 NetworkCoverageConfig。
// 后端配置「连接性能（speed_limit_mbps / max_devices）+ 地区 → 地点」两级列表；
// 地点带连接地点数量 connection_point_count（管理员维护）；整体替换 + 乐观锁 expected_revision。
// revision 为 uint64、updated_at 为 int64（JS_NUMBER），按惯例用 string|number 兼容网关下行（可能下行为数字）。
export interface SharedPlanBenefitLocation {
  code: string // 地点 code，^[a-z][a-z0-9_]{0,31}$
  display_name: string // ≤32 字符（按 rune/字符计数）
  connection_point_count: number // 该位置对外展示的连接地点数量，管理员维护（int32）
}
export interface SharedPlanBenefitRegion {
  code: string // 地区 code，^[a-z][a-z0-9_]{0,31}$
  display_name: string // ≤32 字符
  locations: SharedPlanBenefitLocation[]
}
export interface GetSharedPlanBenefitsConfigRequest {}
export interface GetSharedPlanBenefitsConfigResponse {
  speed_limit_mbps: number // 统一展示的最高连接速度，单位 Mbps（int32）
  max_devices: number // 统一展示的支持设备数，单位：台（int32）
  regions: SharedPlanBenefitRegion[]
  revision: string | number // uint64 十进制字符串（网关亦可能下行为数字）
  updated_at: string | number // int64 秒级（JS_NUMBER）
}
export interface UpdateSharedPlanBenefitsConfigRequest {
  speed_limit_mbps: number
  max_devices: number
  regions: SharedPlanBenefitRegion[]
  expected_revision: string | number // 必须等于当前修订号，否则 Conflict
}
export interface UpdateSharedPlanBenefitsConfigResponse {
  success: boolean
  revision: string | number
  updated_at: string | number
}

// ---- 意见反馈与诊断日志（Admin.ListFeedback / GetFeedbackDetail / UpdateFeedbackStatus）----
// 对齐 admin.proto。字段与 feedback.proto 的 FeedbackTicket 一一对应，前端以 admin.proto 网关契约为准
// （feedback.proto 的 Admin* 方法标注"供 Admin 服务内部调用，不通过 Gateway 开放"）。
// 时间字段 created_at/updated_at/log_started_at/log_ended_at 标了 [jstype=JS_NUMBER]，按惯例用 string，
// formatTimestamp 已兼容 string|number，后端发数字或字符串均可正确解析。
// 对齐 feedback.proto FeedbackAttachment（后端经文件服务校验后保存的可信附件元数据）。
// url（field 10）由 GetFeedbackDetail 经 BatchGetFileAccessUrls 签发，是私有 OSS 桶的短期预签名地址；
// 列表接口不签发、签发失败时为空。前端只用 url 直接渲染原图，过期则重新请求详情换新 URL，
// 不再拼 /api/v1/feedback-files/{file_id}（HTTP 下载接口已删除）。
export interface FeedbackAttachment {
  file_id: string
  file_name: string
  file_kind: string // feedback-image
  mime_type: string // image/jpeg | image/png | image/webp
  size_bytes: string // uint64 十进制字符串
  sha256: string
  width: number
  height: number
  sort_order: number
  url?: string // 短期 OSS 访问地址；仅详情页签发，为空或过期时前端展示占位并刷新
}

export interface AdminFeedbackTicket {
  feedback_id: string
  uid: string
  ticket_type: string // feedback / diagnostic
  category: string // suggestion / issue / other
  content: string
  contact: string
  description: string
  status: string // pending / reviewing / resolved / closed
  device_id: string
  device_type: string
  app_version: string
  os_version: string
  client_ip: string
  log_started_at: string // int64 字符串（JS_NUMBER）
  log_ended_at: string // int64 字符串（JS_NUMBER）
  file_id: string
  file_name: string
  size_bytes: string // uint64 十进制字符串
  sha256: string
  content_type: string
  /** 诊断日志的短期 OSS 下载地址：由 GetFeedbackDetail 与图片附件一并签发；工单无日志、对象不存在或签发失败时省略，前端禁用下载按钮。 */
  log_url?: string
  created_at: string // int64 字符串（JS_NUMBER）
  updated_at: string // int64 字符串（JS_NUMBER）
  attachments?: FeedbackAttachment[] // 反馈图片附件（最多 3 张）
}
export interface ListFeedbackRequest {
  page?: number
  page_size?: number
  ticket_type?: string // feedback / diagnostic；空表示全部
  status?: string // pending / reviewing / resolved / closed；空表示全部
  uid?: string
  keyword?: string
  created_from?: number // int64（JS_NUMBER），可选
  created_to?: number // int64（JS_NUMBER），可选
}
export interface ListFeedbackResponse {
  tickets: AdminFeedbackTicket[]
  total: string // int64 字符串
}
export interface GetFeedbackDetailRequest {
  feedback_id: string
}
export interface GetFeedbackDetailResponse {
  ticket: AdminFeedbackTicket
}
export interface UpdateFeedbackStatusRequest {
  feedback_id: string
  status: string
}
export interface UpdateFeedbackStatusResponse {
  success: boolean
}

// ---- Login 契约（starland.Login）----
// 对齐 login.proto LoginResponse。注意：设备数达到上限时后端**不签发 token**，
// 而是返回 requires_device_replacement=true + devices 列表，客户端须让用户挑一台旧设备后
// 带 replace_device_id 重新登录。此前前端漏掉这组字段，把「无 token 的响应」当成登录成功，
// 于是存了一个空 token 会话，页面一路 401 "token is missing"。
export interface LoginBoundDevice {
  device_id?: string
  deviceId?: string
  device_type?: string
  deviceType?: string
  last_login_at?: string | number
  lastLoginAt?: string | number
}

export interface LoginResponse {
  uid: string
  access_token: string
  refresh_token: string
  access_expire_at: string // int64 秒级字符串
  refresh_expire_at: string // int64 秒级字符串
  /** 字段名同时兼容 protojson 的 camelCase 与显式 json_name 的 snake_case */
  requires_device_replacement?: boolean
  requiresDeviceReplacement?: boolean
  max_devices?: number | string
  maxDevices?: number | string
  devices?: LoginBoundDevice[]
}

// ---- 订单管理（Admin.ListOrders / GetOrderDetail / RetryOrderFulfillment）----
// 对齐 admin.proto（AdminListOrders* / AdminGetOrderDetail* / AdminRetryOrderFulfillment*）
// 与 order.proto（OrderResponse / PaymentInfo / AdminPaymentDetail / AdminPaymentEvent）。
// 金额 price_amount 为 uint64 十进制字符串；时间字段标 [jstype=JS_NUMBER] 用 string|number 兼容网关下行。
// 状态字段（order.status / payment_status / order_status）网关下行为小写字符串，取值见 admin.md §3.4：
// 订单业务状态 paying/paid/success/fulfill_failed/refund_pending/closed/revoked；
// 支付状态 creating/ready/paid/expired/creation_unknown/manual_review/failed。

export interface CryptoTransferAction {
  amount: string // 固定 USDT 实付数量，十进制字符串
  token: string // 当前为 USDT
  network: string // polygon / solana / tron
  receive_address: string
  qr_payload: string // 收款二维码原文
}
export interface RedirectAction {
  checkout_url: string
}
export interface PaymentInfo {
  payment_method_id: string
  status: number // PaymentStatus 枚举值
  action_type: number // PaymentActionType 枚举值
  payment_deadline_at: string | number // int64 秒级
  crypto_transfer?: CryptoTransferAction
  redirect?: RedirectAction
}
export interface OrderResponse {
  order_no: string
  uid: string
  plan_id: string
  plan_name: string
  plan_type: string // time / traffic
  price_amount: string // uint64 十进制字符串（最小货币单位）
  currency: string
  status: string // 订单业务状态（小写）
  paid_at: string | number // int64 秒级；未支付为 0
  created_at: string | number // int64 秒级
  payment_method_id: string
  payment_method_name: string
  payment_action_type: number // PaymentActionType 枚举值
}
export interface AdminPaymentDetail {
  payment: PaymentInfo
  provider: string
  provider_session_id: string
  transaction_id: string // 链上交易 ID
  last_error: string
  close_after_at: string | number // int64 秒级（安全关闭时间）
  next_reconcile_at: string | number // int64 秒级
}
export interface AdminPaymentEvent {
  id: string | number // int64（JS_NUMBER）
  event_type: string
  status: string
  error_message: string
  created_at: string | number // int64 秒级
  processed_at: string | number // int64 秒级
}
export interface AdminOrderItem {
  order: OrderResponse
  order_source: string // user / manual
  payment_status: string // 支付状态（小写）
  updated_at: string | number // int64 秒级
}
export interface AdminListOrdersRequest {
  email?: string
  uid?: string
  order_no?: string
  order_status?: string
  payment_status?: string
  payment_method_id?: string
  order_source?: string
  created_from?: string | number // int64 秒级
  created_to?: string | number // int64 秒级
  page?: number
  page_size?: number
}
export interface AdminListOrdersResponse {
  orders: AdminOrderItem[]
  total: string | number // int64
}
export interface AdminGetOrderDetailRequest {
  order_no: string
}
export interface AdminGetOrderDetailResponse {
  order: OrderResponse
  order_source: string
  payment: AdminPaymentDetail
  events: AdminPaymentEvent[]
  operator_uid: string
  operation_reason: string
  updated_at: string | number // int64 秒级
}
export interface AdminRetryOrderFulfillmentRequest {
  order_no: string
  client_request_id: string
  operation_reason: string
}
export interface AdminRetryOrderFulfillmentResponse {
  success: boolean
  status: string // 重试后的订单业务状态
}

// ---- 人工审核裁决（确认放行 / 驳回）----
// 仅针对 payment_status=manual_review 的订单：
// - approve（确认放行）：把支付会话 manual_review→paid、订单 paying→paid，由后台每 5 秒的补偿循环
//   或「重试发放」完成权益发放（本接口不负责发放，复用既有链路）。
// - reject（驳回）：把支付会话 manual_review→failed、订单 paying→closed，不发放权益。
// operator_uid 由网关 session 注入，前端只传决策 decision、裁决依据 operation_reason（必填）
// 以及可选的 evidence（链上交易哈希等支付证据，crypto 订单建议必填作为判定依据）。
// 该裁决为最终结论，替代自动对账（详见 admin.md §3.4）。
export interface ReviewOrderPaymentRequest {
  order_no: string
  decision: 'approve' | 'reject' // approve=确认放行；reject=驳回
  operation_reason: string // 必填，裁决依据
  evidence?: string // 可选：链上交易哈希等支付证据（crypto 订单建议必填）
}
export interface ReviewOrderPaymentResponse {
  success: boolean
  status: string // 裁决后的订单业务状态（paid 或 closed）
}

// ---- 出口节点声明式模型（端口为唯一主键）----
// 一条声明经一次渲染生成中转 mihomo / 落地 hysteria / 客户端订阅三份配置。
// 上下架只影响客户端可见性；增删出口或出口节点走「预览 → 人工确认 → 发纯配置批次」。
export interface ListProxyOutletsRequest {}
export interface ProxyLandingNode {
  node_id: string
  public_ip: string
  display_name: string
}
export interface ProxyOutlet {
  port: number // 唯一主键 / 出口编号
  node_id: string // 归属落地机
  public_ip: string
  region: string // 客户端 proxies[].name
  sni: string
  listing_status: string // listed / delisted
  route_mode: string // port / sni / both
  entry_port: number // 只读：当前订阅下客户端实际拨号端口
}
export interface ListProxyOutletsResponse {
  outlets: ProxyOutlet[]
  pool_start: number
  pool_end: number
  landing_port: number
  landing_nodes: ProxyLandingNode[]
  client_entry_mode: string // port / sni：双入口出口订阅拨号方式
  sni_listen_port: number // 只读：443
  config_pending: boolean // 当前声明与已发布中转配置不一致
}

export interface SetOutletListingRequest {
  port: number
  listing_status: string
}
export interface SetOutletListingResponse { success: boolean }

export interface GetProxyRuntimeConfigRequest {}
export interface ProxyRuntimeConfig {
  port_pool_start: number
  port_pool_end: number
  landing_port: number
  landing_password_set: boolean // 明文口令不回传
  relay_base: string
  revision: number | string
  last_relay_digest: string
  last_landing_digest: string
  client_entry_mode: string // port / sni
  sni_listen_port: number
}
export interface GetProxyRuntimeConfigResponse { config: ProxyRuntimeConfig }
export interface UpdateProxyRuntimeConfigRequest {
  port_pool_start: number
  port_pool_end: number
  landing_port: number
  landing_password?: string // 空 = 保持
  relay_base: string
  expected_revision: number | string
  client_request_id: string
  operation_reason: string
}
export interface UpdateProxyRuntimeConfigResponse { success: boolean; revision: number | string }
export interface SetClientEntryModeRequest {
  client_entry_mode: string // port / sni
  client_request_id: string
  operation_reason: string
  expected_revision: number | string
}
export interface SetClientEntryModeResponse {
  success: boolean
  revision: number | string
  affected_outlets: number
}

/** 期望的完整出口声明：提交 / 预览 / 发布共用，确认前不写库。 */
export interface ProxyOutletSpec {
  port: number
  node_id: string
  region: string
  sni: string
  listing_status: string
  route_mode: string // port / sni / both
}
export interface PreviewProxyChangeRequest { outlets: ProxyOutletSpec[] }
export interface PreviewProxyChangeResponse {
  ok: boolean
  digest: string
  diff: string
  relay_config: string
  landing_config: string
  client_config: string
  relay_digest: string
  landing_digest: string
  errors: string[]
  sni_listen_enabled: boolean
  port_count: number
  sni_count: number
  both_count: number
  subscription_changes: string[]
  warnings: string[]
  requires_batch: boolean
}
export interface PublishProxyChangeRequest {
  outlets: ProxyOutletSpec[]
  expected_digest: string
  change_note: string
  client_request_id: string
  operation_reason: string
}
export interface ProxyBatch {
  app_key: string
  version_label: string
  batch_id: string
}
export interface PublishProxyChangeResponse {
  success: boolean
  batches: ProxyBatch[]
  message: string
}


// ---- 服务器删除（admin 单事务：台账软删留档 + 活跃依赖硬删）----
// 闸门：落地机名下 t_proxy_outlet 声明行数=0；中转 scheduling_status=isolated 且无任何固定分配用户。
// 台账行不物理删除，只写 deleted_at，供「历史服务器」页展示；历史任务/部署记录/审计日志保留。
// 入口节点与固定分配行在事务内硬删；出口节点声明由发布流程提前删净，删除事务不再触碰出口表。
export interface DeleteNodeAssetRequest {
  node_id: string
}
export interface DeleteNodeAssetResponse {
  success: boolean
  node_type: string // relay / landing
  deleted_outlets: number // 历史字段：落地删除前置已清空出口，恒为 0
  deleted_assignments: number // 事务内清理的固定分配数（门禁要求先迁移，正常为 0）
  blocked_uids?: string[] // 非空：被任何固定分配用户阻断，本次未删除，需先迁移
}

// ---- 入口网络诊断（仅公网链路，端口使用探测工具默认行为）----
export interface DiagnosticLocation {
  country: string
  city?: string
  asn?: number
  network?: string
  probe_count?: number
}
export interface NetworkDiagnosticOptions {
  locations: DiagnosticLocation[]
  quota_available?: boolean
  quota_limit?: number
  quota_remaining?: number
  quota_reset_seconds?: number
  max_locations?: number
  authenticated?: boolean
}
export type DiagnosticTestType = 'ping' | 'mtr' | 'traceroute'
export type DiagnosticProtocol = 'ICMP' | 'TCP' | 'UDP'
export interface StartNodeNetworkDiagnosticRequest {
  node_id: string
  test_type: DiagnosticTestType
  protocol: DiagnosticProtocol
  locations: DiagnosticLocation[]
  client_request_id: string
  direction?: 'global_entry' | 'entry_landing'
  outlet_port?: number // 登记出口的主键，不是探测端口
}
export interface DiagnosticStats {
  min_ms?: number
  avg_ms?: number
  max_ms?: number
  loss_pct?: number
  sent?: number
  received?: number
  dropped?: number
}
export interface DiagnosticHop {
  hop: number
  ip?: string
  hostname?: string
  asns?: number[]
  networks?: { asn: number; name?: string }[] // 公网IP的ASN归属组织，与实际线路服务商不一定相同
  stats?: DiagnosticStats
  rtts_ms?: string[]
}
export interface DiagnosticProbeResult {
  country: string
  city?: string
  network?: string
  asn?: number
  status: string
  error?: string
  stats?: DiagnosticStats
  hops?: DiagnosticHop[]
  raw_output?: string
}
export interface NodeNetworkDiagnostic {
  direction?: 'global_entry' | 'entry_landing'
  source_name?: string
  target_name?: string
  outlet_port?: number
  landing_node_id?: string
  task_id: string
  node_id: string
  target: string
  test_type: DiagnosticTestType
  protocol: DiagnosticProtocol
  status: 'running' | 'finished' | 'partial' | 'failed' | 'timed_out'
  requested_probes: number
  allocated_probes?: number
  completed_probes?: number
  results?: DiagnosticProbeResult[]
  error?: string
  created_at: string
  locations: DiagnosticLocation[]
}

// ---- 集中映射 ----
export interface AdminContract {
  GetNetworkDiagnosticOptions: { req: Record<string, never>; res: NetworkDiagnosticOptions }
  StartNodeNetworkDiagnostic: { req: StartNodeNetworkDiagnosticRequest; res: NodeNetworkDiagnostic }
  GetNodeNetworkDiagnostic: { req: { task_id: string }; res: NodeNetworkDiagnostic }
  SavePendingAppVersion: { req: PublishAppVersionRequest; res: PublishAppVersionResponse }
  GetAppVersion: { req: GetAppVersionRequest; res: PublishAppVersionResponse }
  ListUsers: { req: ListUsersRequest; res: ListUsersResponse }
  ListPlans: { req: ListPlansRequest; res: ListPlansResponse }
  CreatePlan: { req: CreatePlanRequest; res: CreatePlanResponse }
  UpdatePlan: { req: UpdatePlanRequest; res: UpdatePlanResponse }
  GrantUserPlan: { req: GrantUserPlanRequest; res: GrantUserPlanResponse }
  UpdateUserSubscription: { req: UpdateUserSubscriptionRequest; res: UpdateUserSubscriptionResponse }
  RevokeUserPlan: { req: RevokeUserPlanRequest; res: RevokeUserPlanResponse }
  GetUserSubscriptions: { req: GetUserSubscriptionsRequest; res: GetUserSubscriptionsResponse }
  GetProxyConfig: { req: GetProxyConfigRequest; res: GetProxyConfigResponse }
  UpdateProxyConfig: { req: UpdateProxyConfigRequest; res: UpdateProxyConfigResponse }
  GetRecommendedAndroidPackagesConfig: { req: GetRecommendedAndroidPackagesConfigRequest; res: GetRecommendedAndroidPackagesConfigResponse }
  UpdateRecommendedAndroidPackagesConfig: { req: UpdateRecommendedAndroidPackagesConfigRequest; res: UpdateRecommendedAndroidPackagesConfigResponse }
  ListDataPlaneNodes: { req: ListDataPlaneNodesRequest; res: ListDataPlaneNodesResponse }
  CreateDataPlaneNode: { req: CreateDataPlaneNodeRequest; res: CreateDataPlaneNodeResponse }
  UpdateDataPlaneNode: { req: UpdateDataPlaneNodeRequest; res: UpdateDataPlaneNodeResponse }
  RotateDataPlaneNodePassword: { req: RotateDataPlaneNodePasswordRequest; res: RotateDataPlaneNodePasswordResponse }
  GetUserEntryAssignment: { req: GetUserEntryAssignmentRequest; res: GetUserEntryAssignmentResponse }
  SetUserEntryAssignment: { req: SetUserEntryAssignmentRequest; res: SetUserEntryAssignmentResponse }
  ListProxyOutlets: { req: ListProxyOutletsRequest; res: ListProxyOutletsResponse }
  SetOutletListing: { req: SetOutletListingRequest; res: SetOutletListingResponse }
  GetProxyRuntimeConfig: { req: GetProxyRuntimeConfigRequest; res: GetProxyRuntimeConfigResponse }
  UpdateProxyRuntimeConfig: { req: UpdateProxyRuntimeConfigRequest; res: UpdateProxyRuntimeConfigResponse }
  SetClientEntryMode: { req: SetClientEntryModeRequest; res: SetClientEntryModeResponse }
  PreviewProxyChange: { req: PreviewProxyChangeRequest; res: PreviewProxyChangeResponse }
  PublishProxyChange: { req: PublishProxyChangeRequest; res: PublishProxyChangeResponse }
  DeleteNodeAsset: { req: DeleteNodeAssetRequest; res: DeleteNodeAssetResponse }
  GetSharedPlanBenefitsConfig: { req: GetSharedPlanBenefitsConfigRequest; res: GetSharedPlanBenefitsConfigResponse }
  UpdateSharedPlanBenefitsConfig: { req: UpdateSharedPlanBenefitsConfigRequest; res: UpdateSharedPlanBenefitsConfigResponse }
  ListUserDevices: { req: ListUserDevicesRequest; res: ListUserDevicesResponse }
  ListAnnouncements: { req: ListAnnouncementsRequest; res: ListAnnouncementsResponse }
  CreateAnnouncement: { req: CreateAnnouncementRequest; res: CreateAnnouncementResponse }
  UpdateAnnouncement: { req: UpdateAnnouncementRequest; res: UpdateAnnouncementResponse }
  PublishAnnouncement: { req: PublishAnnouncementRequest; res: PublishAnnouncementResponse }
  UnpublishAnnouncement: { req: UnpublishAnnouncementRequest; res: UnpublishAnnouncementResponse }
  ListAppVersions: { req: ListAppVersionsRequest; res: ListAppVersionsResponse }
  PublishAppVersion: { req: PublishAppVersionRequest; res: PublishAppVersionResponse }
  DisableAppVersion: { req: DisableAppVersionRequest; res: DisableAppVersionResponse }
  ListFeedback: { req: ListFeedbackRequest; res: ListFeedbackResponse }
  GetFeedbackDetail: { req: GetFeedbackDetailRequest; res: GetFeedbackDetailResponse }
  UpdateFeedbackStatus: { req: UpdateFeedbackStatusRequest; res: UpdateFeedbackStatusResponse }
  ListOrders: { req: AdminListOrdersRequest; res: AdminListOrdersResponse }
  GetOrderDetail: { req: AdminGetOrderDetailRequest; res: AdminGetOrderDetailResponse }
  RetryOrderFulfillment: { req: AdminRetryOrderFulfillmentRequest; res: AdminRetryOrderFulfillmentResponse }
  ReviewOrderPayment: { req: ReviewOrderPaymentRequest; res: ReviewOrderPaymentResponse }
}

export type AdminMethod = keyof AdminContract

export const ADMIN_MODULE = 'starland.admin.com'
export const LOGIN_MODULE = 'starland.login.com'
