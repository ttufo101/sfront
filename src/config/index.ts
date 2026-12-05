interface AppConfig {
  /** wigatewayin origin（12001），留空表示同源；不可配置为 gatewaycs（12002） */
  apiBase: string
  /** 文件服务基址（仅用于上传，独立 REST 服务；下载地址一律由后端签发，协议不同于网关） */
  fileApiBase: string
  /** 应用版本号，写入 xrpc 信封 com.app_ver */
  appVersion: string
  /** 设备类型，管理后台固定 pc */
  devType: string
  /** 后台管理调用路径（统一网关） */
  adminEndpoint: string
}

const env = import.meta.env

export const config: AppConfig = {
  apiBase: (env.VITE_API_BASE ?? '').replace(/\/$/, ''),
  // 文件服务地址（用户给定）：106.52.77.108:80，路径前缀 /api/v1
  fileApiBase: (env.VITE_FILE_API_BASE ?? '').replace(/\/$/, ''),
  appVersion: env.VITE_APP_VERSION ?? 'v0.1.0',
  devType: env.VITE_DEV_TYPE ?? 'pc',
  // 后台保留明文 JSON Body（HTTPS 入口照旧）；gatewaycs /csapi 的加密协议仅用于 Silent C 端。
  adminEndpoint: '/startlandapi',
}
