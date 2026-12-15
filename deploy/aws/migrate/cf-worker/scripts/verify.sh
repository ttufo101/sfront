#!/usr/bin/env bash
# 验证 Worker 缓存是否生效。
# 用法: ./scripts/verify.sh "https://www.starlandfile.space/app/<真实key>" [次数]
# 期望: 第一次 x-cache=MISS, 第二次起 x-cache=HIT(同一 PoP 内)。
set -u

URL="${1:?用法: verify.sh <完整URL> [次数]}"
N="${2:-3}"

echo "URL: ${URL}"
for i in $(seq 1 "${N}"); do
  resp=$(curl -sI -m 30 "${URL}" || true)
  code=$(printf '%s\n' "${resp}" | awk 'tolower($1)=="http/2"||tolower($1)=="http/1.1"{c=$2} END{print c}')
  xcache=$(printf '%s\n' "${resp}" | awk 'BEGIN{IGNORECASE=1}/^x-cache:/{print $2}' | tr -d '\r')
  served=$(printf '%s\n' "${resp}" | awk 'BEGIN{IGNORECASE=1}/^x-served-by:/{print $2}' | tr -d '\r')
  length=$(printf '%s\n' "${resp}" | awk 'BEGIN{IGNORECASE=1}/^content-length:/{print $2}' | tr -d '\r')
  printf '#%d  code=%s  x-cache=%s  x-served-by=%s  bytes=%s\n' \
    "${i}" "${code:-?}" "${xcache:-?}" "${served:-?}" "${length:-?}"
  sleep 2
done

cat <<'TIP'

判读:
  x-cache=MISS 后出现 HIT      缓存生效, 第二次没有回源 S3
  x-cache 一直 MISS/BYPASS     常见原因: 兼容日期过旧导致 cf 设置被忽略、
                               Cache Rule 用 bypass 覆盖、响应带不可缓存头
  code=403/404                 S3 里没有该对象（已下架或未上传），错误响应不缓存
  code=301                     region 与桶不匹配, 看响应头 x-amz-bucket-region
TIP
