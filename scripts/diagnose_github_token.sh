#!/usr/bin/env bash
# 诊断 GITHUB_TOKEN：类型、归属、对目标仓库的写权限。
# 用法：在报错的那个终端执行 bash scripts/diagnose_github_token.sh
# 注意：只输出令牌前缀，不会泄露完整令牌。
set -uo pipefail

if [[ -z "${GITHUB_TOKEN:-}" ]]; then
  echo "GITHUB_TOKEN 未设置。"
  echo "请在运行 push 脚本的同一个终端先执行："
  echo '  export GITHUB_TOKEN="你的令牌"'
  exit 1
fi

echo "令牌长度: ${#GITHUB_TOKEN}"
echo "令牌前缀: ${GITHUB_TOKEN:0:8}…"

case "$GITHUB_TOKEN" in
  ghp_*)        echo "令牌类型: Classic PAT（经典个人令牌）" ;;
  github_pat_*) echo "令牌类型: Fine-grained PAT（细粒度个人令牌）" ;;
  ghs_*)        echo "令牌类型: GitHub App Token（不能用于 git 推送）" ;;
  gho_*)        echo "令牌类型: OAuth Token" ;;
  *)            echo "令牌类型: 未知（可能不是有效令牌，或复制时出错）" ;;
esac

HDR="Authorization: token ${GITHUB_TOKEN}"
API="https://api.github.com"

echo ""
echo "── 1) 令牌归属 ──"
USER_JSON=$(curl -s -H "$HDR" "$API/user")
echo "$USER_JSON" | tr ',' '\n' | grep -E '"(login|type|message)"' | head -5

echo ""
echo "── 2) 作用域（Classic 令牌看 x-oauth-scopes）──"
curl -s -D - -o /dev/null -H "$HDR" "$API/user" \
  | tr -d '\r' | grep -iE '^(HTTP/|x-oauth-scopes:|x-accepted-oauth-scopes:)' || true

echo ""
echo "── 3) 目标仓库权限 ──"
REPO_JSON=$(curl -s -H "$HDR" "$API/repos/perfectcx/local-karaoke")
echo "$REPO_JSON" | tr ',' '\n' | grep -E '"(full_name|message|private|push|pull|admin)"' | head -10

echo ""
echo "── 4) 结论 ──"
LOGIN=$(echo "$USER_JSON" | tr ',' '\n' | grep -m1 '"login"' | sed -E 's/.*"login"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/')
if [[ -z "$LOGIN" ]]; then
  echo "[X] 令牌无效：GitHub 不认这个令牌。重新生成并确保复制完整。"
elif [[ "$LOGIN" != "perfectcx" ]]; then
  echo "[X] 令牌属于 '$LOGIN'，不是 perfectcx。请用 perfectcx 账号生成的令牌。"
elif echo "$REPO_JSON" | grep -q '"message"[[:space:]]*:[[:space:]]*"Not Found"'; then
  echo "[X] 该令牌看不到仓库 local-karaoke。若是细粒度令牌，需在 Resource owner 选 perfectcx 并勾选该仓库。"
else
  PUSH=$(echo "$REPO_JSON" | tr ',' '\n' | grep -m1 '"push"' | sed -E 's/.*"push"[[:space:]]*:[[:space:]]*([a-z]+).*/\1/')
  if [[ "$PUSH" == "true" ]]; then
    echo "[OK] 令牌归属正确且具备仓库写权限。若仍推送失败，请把上面全部输出发给助手继续排查。"
  else
    echo "[X] 令牌无写权限（push=$PUSH）。"
    echo "    - Classic 令牌：重新生成时勾选 repo（或至少 public_repo）。"
    echo "    - 细粒度令牌：勾选仓库 local-karaoke，并把 Contents 权限设为 Read and write。"
  fi
fi
