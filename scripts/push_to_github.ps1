# 将 local-karaoke 项目推送到 GitHub。
# 用法：
#   1. 在 GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)
#      生成 token，勾选 repo 权限。
#   2. 在 PowerShell 中设置：$env:GITHUB_TOKEN = "你的token"
#   3. 运行：powershell -ExecutionPolicy Bypass -File scripts\push_to_github.ps1
# 注意：token 只通过环境变量传递，不会写入脚本或 git 历史。

$ErrorActionPreference = 'Stop'

$repoDir = Split-Path -Parent $PSScriptRoot
$remoteUrl = 'https://github.com/perfectcx/local-karaoke.git'

if (-not $env:GITHUB_TOKEN) {
    Write-Error '请先设置 GITHUB_TOKEN 环境变量：$env:GITHUB_TOKEN = "你的token"'
    exit 1
}

Set-Location $repoDir

if (-not (Test-Path .git)) {
    git init -b main
    Write-Host '已初始化 git 仓库'
}

git config user.name 'perfectcx'
git config user.email 'perfectcx@users.noreply.github.com'

if (git remote get-url origin 2>$null) {
    git remote set-url origin $remoteUrl
} else {
    git remote add origin $remoteUrl
}

git add -A

$staged = git diff --cached --quiet 2>$null
if ($LASTEXITCODE -ne 0) {
    git commit -m 'feat: 本地 K 歌应用完整实现'
    Write-Host '已提交变更'
} else {
    Write-Host '没有需要提交的变更'
}

# 推送前先验证令牌权限，失败时给出明确原因
Write-Host '正在验证令牌权限 ...'
$headers = @{ Authorization = "token $($env:GITHUB_TOKEN)" }
try {
    $repo = Invoke-RestMethod -Uri 'https://api.github.com/repos/perfectcx/local-karaoke' -Headers $headers
} catch {
    Write-Error '令牌无效，或看不到仓库 local-karaoke。运行 bash scripts/diagnose_github_token.sh 查看诊断。'
    exit 1
}
if ($repo.permissions.push -ne $true) {
    Write-Error '令牌没有仓库写权限：Classic 令牌需勾选 repo；细粒度令牌需勾选本仓库并将 Contents 设为 Read and write。'
    exit 1
}

Write-Host "正在推送到 $remoteUrl ..."
$authUrl = "https://perfectcx:$($env:GITHUB_TOKEN)@github.com/perfectcx/local-karaoke.git"
# 不用 -u：否则会把带令牌的 URL 写进 .git/config
git push $authUrl 'main:main'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
git config branch.main.remote origin
git config branch.main.merge refs/heads/main

Write-Host '推送完成：https://github.com/perfectcx/local-karaoke'
