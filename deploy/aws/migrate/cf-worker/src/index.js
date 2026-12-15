// ============================================================
// www.starlandfile.space/app/* -> AWS S3 桶 的反向代理
//
// 为什么需要这一层:
//   S3 裸端点只从 Host 解析桶名, 没有 "自定义域名绑定" 能力。CF 会把访客的
//   Host(www.starlandfile.space) 透传给源站, S3 会当成桶名 -> NoSuchBucket。
//   免费/Pro/Business 的 Origin Rules 又不允许改 Host(Enterprise 专属),
//   所以在 Worker 里用桶域名构造 URL 去 fetch: 运行时按 URL 生成 Host 与
//   TLS SNI, 天然正确, 等于 "不重写" 就解决了。
//
// 缓存要点:
//   1) fetch() 子请求自己走 CF 缓存, 命中时不建连、不回源。
//      判据只有一个: 响应头 cf-cache-status。不能用 x-amz-request-id 判断,
//      因为缓存保存的是整个响应(含响应头), 命中时 x-amz-* 依然在。
//   2) 两级 TTL 解耦:
//      EDGE_TTL    边缘 1 天      -> 决定每个 PoP 多久回源 S3
//      BROWSER_TTL 浏览器 5 分钟  -> 决定下架后旧包彻底消失的最长时间
//      S3 对象自带 "max-age=31536000, immutable", 必须覆盖, 否则浏览器留一年。
//   3) 403/404/5xx 的 TTL 一律为 0, 错误绝不进边缘缓存; 同时响应头强制
//      cache-control: no-store, 防止 zone 级 Browser Cache TTL 给错误补上 4 小时。
// ============================================================

const APP_PREFIX = "/app/";
const PASS_HEADERS = ["range", "if-none-match", "if-modified-since"];

// 边缘缓存策略。0 = 不写入缓存。
function edgeCache(edgeTtl) {
  return {
    // .exe/.dmg/.apk 不在默认可缓存扩展名清单里, 不显式打开就永远进不了缓存。
    cacheEverything: true,
    cacheTtlByStatus: {
      "200-299": edgeTtl,
      "301-302": 60, // region 配错时的 301, 短暂缓存便于观察
      "403": 0, // S3 无 ListBucket 时, 不存在的 key 也回 403, 绝不能缓存
      "404": 0,
      "500-599": 0, // 源站抖动不要把错误钉在边缘
    },
  };
}

// 只透传这三个头: 断点续传(Range)、协商缓存(If-None-Match / If-Modified-Since)。
// 刻意不带 Cookie / Authorization —— 带了会被 S3 当成签名请求而拒绝。
function forwardedHeaders(request) {
  const headers = new Headers();
  for (const name of PASS_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

// redirect: manual —— S3 在 region 配错时回 301, 让它透出来暴露问题,
// 而不是默默跟到另一个区域。
function fetchOrigin(origin, url, request, cache) {
  return fetch(origin + url.pathname + url.search, {
    method: request.method,
    headers: forwardedHeaders(request),
    redirect: "manual",
    cf: cache,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("method not allowed\n", {
        status: 405,
        headers: { allow: "GET, HEAD" },
      });
    }

    const cache = edgeCache(Number(env.EDGE_TTL ?? 86400));
    const browserTtl = Number(env.BROWSER_TTL ?? 300);

    // 单一源站, 没有回退分支。
    // 曾经的 OSS_FALLBACK 已移除: 阿里云禁止经 OSS 裸端点分发 APK
    // (ApkDownloadForbidden), 而 CNAME 域名就是本 Worker, 回退只能自调用。
    const upstream = await fetchOrigin(env.S3_ORIGIN, url, request, cache);

    const response = new Response(upstream.body, upstream);
    response.headers.set("x-cache", upstream.headers.get("cf-cache-status") ?? "UNKNOWN");
    response.headers.set("x-served-by", "s3");

    // 2xx 且落在 /app/ 下: 覆盖 S3 对象自带的 immutable 1 年。
    // 2xx 但不在 /app/ 下(私有部署包): 保持上游原样, 不要动它的缓存头。
    if (upstream.status >= 200 && upstream.status < 300) {
      if (url.pathname.startsWith(APP_PREFIX)) {
        response.headers.set("cache-control", `public, max-age=${browserTtl}`);
      }
    } else {
      // 非 2xx 一律 no-store。
      // 原因: S3 的错误响应本身不带 Cache-Control, zone 级的 Browser Cache TTL
      // (默认 14400 = 4h) 会补一个 max-age=14400 上去, 结果是浏览器把 403/404
      // 记住 4 小时 —— 迁移期补传文件后用户仍然看到失败。
      // 边缘侧不用管: 子请求的 cacheTtlByStatus 已把 403/404/5xx 设为 0。
      response.headers.set("cache-control", "no-store");
    }
    return response;
  },
};
