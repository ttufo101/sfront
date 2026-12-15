#!/usr/bin/env bash
# 手动清理 Cloudflare 边缘缓存（下架安装包时用）。
#
# 为什么不能 purge 访客域名:
#   缓存 key 是 Worker 子请求的 URL(S3 域名), 对 www.starlandfile.space 做单 URL
#   purge 不生效。本脚本自动把 key 拼成 S3 URL 再提交。
#
# 用法:
#   CF_API_TOKEN=xxx CF_ZONE_ID=yyy ./scripts/purge.sh app/windows/setup-1.1.36.exe
#   CF_API_TOKEN=xxx CF_ZONE_ID=yyy ./scripts/purge.sh --everything
#   加 DRY_RUN=1 只打印将提交的请求体, 不真调 API。
#
# Token 权限: Zone -> Cache Purge -> Purge, 资源限 starlandfile.space 这个 zone。
#
# 顺序提醒(重要):
#   1. 先删 S3 对象（fileupload 的 RetireFile 会删对象并自动 purge，无需手动跑）
#   2. 手动清理时再跑本脚本
#   3. 最后用 verify 段确认 x-cache 不再是 HIT
#   只 purge 不删对象 = 下一次请求立刻回源重新缓存 1 天, 等于白清。
set -euo pipefail

S3_ORIGIN="${S3_ORIGIN:-https://slientapp-256130491031-us-west-1-an.s3.us-west-1.amazonaws.com}"
PUBLIC_BASE="${PUBLIC_BASE:-https://www.starlandfile.space}"
API="https://api.cloudflare.com/client/v4"
DRY_RUN="${DRY_RUN:-0}"

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

[[ $# -ge 1 ]] || die "用法: purge.sh <key> [key...] | purge.sh --everything"

if [[ "${1}" == "--everything" ]]; then
  body='{"purge_everything":true}'
  label="purge_everything"
else
  body=$(S3_ORIGIN="${S3_ORIGIN}" python3 - "$@" <<'PY'
import json, os, sys

origin = os.environ["S3_ORIGIN"].rstrip("/")
keys = [k.lstrip("/") for k in sys.argv[1:]]
print(json.dumps({"files": [origin + "/" + k for k in keys]}))
PY
)
  label="files($#)"
fi

echo "mode   : ${label}"
echo "body   : ${body}"

if [[ "${DRY_RUN}" == "1" ]]; then
  echo "dry-run: 未调用 API"
  exit 0
fi

[[ -n "${CF_API_TOKEN:-}" ]] || die "缺少 CF_API_TOKEN"
[[ -n "${CF_ZONE_ID:-}" ]] || die "缺少 CF_ZONE_ID"

resp=$(curl -sS -m 30 -X POST "${API}/zones/${CF_ZONE_ID}/purge_cache" \
  -H "Authorization: Bearer ${CF_API_TOKEN}" \
  -H "Content-Type: application/json" \
  --data "${body}")

if printf '%s' "${resp}" | grep -q '"success":true'; then
  echo "purge  : accepted"
else
  printf '%s\n' "${resp}" >&2
  die "purge 被拒绝(看上面 errors)"
fi

# 200 只代表请求被接受, 不代表条目真被清掉。必须回查 cf-cache-status。
if [[ "${1}" != "--everything" ]]; then
  echo
  echo "验证(首请求应为 MISS/EXPIRED; 若对象已删则应为 403/404):"
  for key in "$@"; do
    key="${key#/}"
    hdr=$(curl -sI -m 30 "${PUBLIC_BASE}/${key}" || true)
    code=$(printf '%s\n' "${hdr}" | awk 'tolower($1)=="http/2"||tolower($1)=="http/1.1"{c=$2} END{print c}')
    xcache=$(printf '%s\n' "${hdr}" | awk 'BEGIN{IGNORECASE=1}/^x-cache:/{print $2}' | tr -d '\r')
    printf '  %s  code=%s  x-cache=%s\n' "${key}" "${code:-?}" "${xcache:-?}"
  done
  cat <<'TIP'

判读:
  x-cache=MISS  已清掉, 本次回源(对象还在就会重新缓存 EDGE_TTL 秒)
  x-cache=HIT   仍是旧条目 -> 换一个 PoP 再试, 或确认 purge 用的 hostname 是 S3 域名
  code=404/403  对象已删, 客户端拿不到旧包了(错误码 TTL=0, 不会重新缓存)
TIP
fi
