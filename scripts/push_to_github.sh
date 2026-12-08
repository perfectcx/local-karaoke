#!/usr/bin/env bash
# 将 local-karaoke 项目推送到 GitHub。
# 用法：
#   1. 在 GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)
#      生成 token，勾选 repo 权限（repo:status / repo_deployment 等全选即可）。
#   2. 设置环境变量：export GITHUB_TOKEN=你的token
#   3. 运行：bash scripts/push_to_github.sh
# 注意：token 只通过环境变量传递，不会写入脚本或 git 历史。

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REMOTE_URL="https://github.com/perfectcx/local-karaoke.git"

if [[ -z "${GITHUB_TOKEN:-}" ]]; then
  echo "错误：请先设置 GITHUB_TOKEN 环境变量" >&2
  echo "  export GITHUB_TOKEN=你的token" >&2
  exit 1
fi

cd "$REPO_DIR"

if [[ ! -d .git ]]; then
  git init -b main
  echo "已初始化 git 仓库"
fi

git config user.name "perfectcx"
git config user.email "perfectcx@users.noreply.github.com"

# 避免把凭据写入 .git/config，推送时用临时 URL
AUTH_URL="https://perfectcx:${GITHUB_TOKEN}@github.com/perfectcx/local-karaoke.git"

if git remote get-url origin >/dev/null 2>&1; then
  git remote set-url origin "$REMOTE_URL"
else
  git remote add origin "$REMOTE_URL"
fi

git add -A

if git diff --cached --quiet; then
  echo "没有需要提交的变更"
else
  git commit -m "feat: 本地 K 歌应用完整实现"
  echo "已提交变更"
fi

# 推送前先验证令牌权限，失败时给出明确原因，而不是让用户看 git 的 403
echo "正在验证令牌权限 ..."
REPO_JSON=$(curl -s -H "Authorization: token ${GITHUB_TOKEN}" \
  "https://api.github.com/repos/perfectcx/local-karaoke")
if echo "$REPO_JSON" | grep -q '"message"[[:space:]]*:[[:space:]]*"Not Found"'; then
  echo "错误：令牌看不到仓库 local-karaoke（细粒度令牌需勾选该仓库）。" >&2
  exit 1
fi
if ! echo "$REPO_JSON" | tr ',' '\n' | grep -q '"push"[[:space:]]*:[[:space:]]*true'; then
  echo "错误：令牌没有仓库写权限。" >&2
  echo "  - Classic 令牌：重新生成时勾选 repo（或 public_repo）。" >&2
  echo "  - 细粒度令牌：勾选仓库 local-karaoke，Contents 设为 Read and write。" >&2
  echo "  可运行 bash scripts/diagnose_github_token.sh 查看详细诊断。" >&2
  exit 1
fi

echo "正在推送到 $REMOTE_URL ..."
# 不用 -u：否则会把带令牌的 URL 写进 .git/config
git push "$AUTH_URL" "main:main"
git config branch.main.remote origin
git config branch.main.merge refs/heads/main
unset AUTH_URL

echo "推送完成：https://github.com/perfectcx/local-karaoke"
