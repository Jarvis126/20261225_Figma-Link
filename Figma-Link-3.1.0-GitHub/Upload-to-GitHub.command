#!/bin/bash
# macOS / Bash 3.2
set -euo pipefail
umask 077
export LC_ALL=C
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
repo=Jarvis126/20261225_Figma-Link
url="https://github.com/$repo.git"
ssh_url="git@github.com:$repo.git"
manifest_sha=216081ac7ba69f5533396f5e3f21b717d0076bb99059c2b42fb82094d4311702
tmp=''
phase='检查运行环境'

finish() {
    local rc=$?
    trap - EXIT
    if [[ -n "$tmp" ]]; then rm -rf -- "$tmp" || true; fi
    if (( rc != 0 )); then printf '\n未完成「%s」。排除以上问题后可重新双击，脚本会重新核对 main。\n' "$phase" >&2; fi
    if [[ -t 0 ]]; then read -r -p '按回车键结束。' unused || true; fi
    exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT TERM HUP
fail() { printf '\n%s\n' "$*" >&2; exit 1; }
sha256() { shasum -a 256 < "$1" | awk '{print $1}'; }
git_local() { git -c core.hooksPath=/dev/null -c core.ignorecase=false -c push.followTags=false "$@"; }
git_remote() {
    if [[ "$auth" = gh ]]; then
        git_local -c credential.helper= -c 'credential.https://github.com.helper=!gh auth git-credential' "$@"
    else
        git_local "$@"
    fi
}

printf 'Figma Link 3.1.0 (310) → https://github.com/%s  [main]\n' "$repo"
git --version >/dev/null 2>&1 || fail '需要 Git。请在终端运行 xcode-select --install，安装完成后重试。'
command -v shasum >/dev/null || fail '未找到 macOS 自带的 shasum。'
cd -P -- "$(dirname "$0")"
base=$PWD
src="$base/20261225_Figma-Link"
list="$base/SHA256SUMS"
[[ -d "$src" && ! -L "$src" && -f "$list" && ! -L "$list" ]] || fail '请先完整解压 ZIP，并保留脚本、SHA256SUMS 和源码文件夹的相对位置。'
tmp=$(mktemp -d "${TMPDIR:-/tmp}/figma-link.XXXXXXXX")
cd "$tmp"
phase='校验发布文件'
printf '\n1/3  正在核对文件清单与内容…\n'
cp "$list" manifest
[[ "$(sha256 manifest)" = "$manifest_sha" ]] || fail 'SHA256SUMS 已变化，请重新解压原始发布包。'
count=0
mkdir files
while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^([0-9a-f]{64})[[:blank:]][[:blank:]]([A-Za-z0-9._/@+-]+)$ ]] || fail '文件清单格式异常。'
    digest=${BASH_REMATCH[1]}
    path=${BASH_REMATCH[2]}
    case "/$path/" in
        *//*|*/./*|*/../*|*/.[Gg][Ii][Tt]/*) fail "清单含不安全路径 $path" ;;
    esac
    part="$src/$path"
    while [[ "$part" != "$src" ]]; do
        [[ ! -L "$part" ]] || fail "不允许符号链接 $path"
        part=${part%/*}
    done
    [[ -f "$src/$path" ]] || fail "文件缺失 $path"
    [[ ! -e "files/$path" ]] || fail "路径重复 $path"
    mkdir -p "$(dirname "files/$path")"
    cp "$src/$path" "files/$path"
    [[ "$(sha256 "files/$path")" = "$digest" ]] || fail "文件内容已变化 $path，请重新解压后重试。"
    printf '%s\n' "$path" >> paths
    count=$((count + 1))
done < manifest
(( count > 0 )) || fail '文件清单为空。'
printf '已核对 %s 个文件，清单外的文件不会上传。\n' "$count"

phase='连接 GitHub'
printf '\n2/3  正在检查 GitHub 授权并读取 main…\n'
auth=https
export GH_HOST=github.com
if command -v gh >/dev/null && gh auth status --hostname github.com >/dev/null 2>&1; then
    auth=gh
elif GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=8' \
    git_local ls-remote --exit-code "$ssh_url" refs/heads/main >/dev/null 2>&1; then
    auth=ssh
    url=$ssh_url
    export GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=8'
elif printf 'protocol=https\nhost=github.com\npath=%s.git\n\n' "$repo" | \
    GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never git_local credential fill >/dev/null 2>&1; then
    auth=https
elif command -v gh >/dev/null; then
    printf '请按 GitHub CLI 提示在浏览器登录有本仓库写入权限的账号。\n'
    GIT_CONFIG_GLOBAL=/dev/null gh auth login --hostname github.com --git-protocol https --web || fail '登录未完成。请完成 GitHub CLI 授权后重试。'
    auth=gh
else
    printf '将使用 Git HTTPS。若提示 Username，请输入 GitHub 用户名。Password 请使用具有本仓库 Contents 读写权限的令牌。\n'
fi
printf '连接方式为 %s。\n' "$auth"
git_remote clone --quiet --no-tags --single-branch --branch main --no-checkout "$url" work || fail '读取 main 失败。请检查 GitHub 网络连接、仓库地址及账号权限。'
cd work
git_local read-tree HEAD
git_local ls-files --stage > ../index-before
# Detect file/directory collisions (including symlinks, submodules and case variants).
awk -F '\t' '
NR==FNR {
    name=tolower($2)
    old[name]=$2
    while(sub(/\/[^/]+$/, "", name)) dirs[name]=1
    next
}
{
    name=tolower($0)
    if ((name in seen) || (name in dirs) || ((name in old) && old[name]!=$0)) {
        print "路径冲突 " $0
        exit 1
    }
    seen[name]=1
    while(sub(/\/[^/]+$/, "", name)) if (name in old) {
        print "父路径冲突 " $0
        exit 1
    }
}' ../index-before ../paths || fail '请先人工核对远端目录结构。'

phase='核对远端文件'
printf '\n3/3  正在核对仓库已有内容…\n'
while IFS= read -r path; do
    file="../files/$path"
    mode=100644
    case "$path" in *.command|*.sh) if [[ -x "$file" ]]; then mode=100755; fi ;; esac
    blob=$(git_local hash-object -w --stdin < "$file")
    entry=$(git_local ls-files --stage -- "$path")
    if [[ -n "$entry" ]]; then
        read -r oldmode oldblob rest <<< "$entry"
        [[ "$oldmode" = "$mode" ]] || fail "远端文件类型或权限冲突 $path"
        if [[ "$oldblob" = "$blob" ]]; then continue; fi
        [[ "$path" = README.md ]] || fail "远端文件已有不同内容 $path，已停止上传。"
        git_local cat-file blob "$oldblob" | tr -d '[:space:]' > ../old-readme
        printf '%s' '# 20261225_Figma-Link 专门用于远程开发机链接figma 文件，实现读取、访问、写入的功能' | tr -d '[:space:]' > ../initial-readme
        cmp -s ../old-readme ../initial-readme || fail '远端 README.md 已被编辑，已停止上传。'
    fi
    git_local update-index --add --cacheinfo "$mode,$blob,$path"
done < ../paths
if git_local diff --cached --quiet --exit-code; then
    printf '\nmain 已包含本次发布的全部文件，无需重复提交。\n'
else
    phase='创建本地提交'
    author_name=$(git_local config --get user.name || true)
    author_email=$(git_local config --get user.email || true)
    git_local -c user.name="${author_name:-Figma Link Release}" -c user.email="${author_email:-release@figma-link.invalid}" \
        commit --quiet --no-gpg-sign -m 'Publish Figma Link 3.1.0 (310) source and documentation'
    phase='推送到 GitHub'
    git_remote push origin HEAD:refs/heads/main || fail '推送未确认。请检查账号是否有 main 写入权限、分支保护和网络连接。如远端有新提交，可重新双击核对。'
    phase='验证 GitHub 提交'
    remote_head=$(git_remote ls-remote --exit-code origin refs/heads/main | awk '{print $1}')
    [[ "$remote_head" = "$(git_local rev-parse HEAD)" ]] || fail 'main 已发生变化，请重新双击核对。'
    printf '\n上传成功，已核对 main 的提交 %s。\n' "$remote_head"
fi
printf 'https://github.com/%s/tree/main\n' "$repo"
