#!/bin/bash
# pipeline.sh —— 一键出片（泛化版）：样板 .key → 抽样板页 → 按页序克隆 → 渲染 → PDF → 逐页图 + 目检拼图
# 用法：pipeline.sh --original <样板.key> --work <工作目录> --donors <保留页序号> --order <克隆页序>
#                 --version v01 [--deck deck.json] [--skill <skill 目录>] [--ref-dir <临时底座目录>] [--reuse-base] [--only "5,14"]
# 前提：--work 下已有 deck.json 和 scripts/kn_pages*.js；工作目录由调用方准备
set -euo pipefail
ORIG=""; WORK=""; DONORS=""; ORDER=""; VER=""; DECK="deck.json"; REUSE_BASE="0"; ONLY=""; REF_DIR=""
SKILL="$(cd "$(dirname "$0")/.." && pwd)"
while [[ $# -gt 0 ]]; do case "$1" in
  --original) ORIG="$2"; shift 2;;
  --work) WORK="$2"; shift 2;;
  --donors) DONORS="$2"; shift 2;;
  --order) ORDER="$2"; shift 2;;
  --version) VER="$2"; shift 2;;
  --deck) DECK="$2"; shift 2;;
  --skill) SKILL="$2"; shift 2;;
  --ref-dir) REF_DIR="$2"; shift 2;;
  --reuse-base) REUSE_BASE="1"; shift 1;;
  --only) ONLY="$2"; shift 2;;
  *) echo "未知参数 $1" >&2; exit 1;;
esac; done
[[ -n "$ORIG" && -n "$WORK" && -n "$DONORS" && -n "$ORDER" && -n "$VER" ]] || { sed -n 2,6p "$0" >&2; exit 1; }

# 0. 锁屏预检：macOS 锁屏时 Keynote AppleEvent 会无限挂起，提前快速失败
if ioreg -n Root -d1 -a 2>/dev/null | grep -A1 "CGSSessionScreenIsLocked" | grep -q "<true/>"; then
  echo "错误：当前 macOS 处于锁屏状态，Keynote AppleEvent 会挂起。请先解锁屏幕后再运行。" >&2
  exit 2
fi

# 仅关闭流水线临时文稿，绝不误关用户自己打开的 Keynote 文稿
close_temp_docs() {
  osascript -l JavaScript -e '
    const kn = Application("com.apple.Keynote");
    if (kn.running()) {
      for (const d of kn.documents()) {
        try { if (/^(src|donors|base|verify_v\d+)(\.key)?$/.test(d.name())) d.close({saving: "no"}); } catch (e) {}
      }
    }
  ' >/dev/null 2>&1 || true
}

KEYNOTE="Keynote"
[[ -d "/Applications/Keynote Creator Studio.app" ]] && KEYNOTE="/Applications/Keynote Creator Studio.app"

# 工作目录在 iCloud 下且未指定 --ref-dir 时提示（仍兼容默认 $WORK/.ref）
[[ -z "$REF_DIR" ]] && REF_DIR="$WORK/.ref"
mkdir -p "$REF_DIR" "$WORK/exports" "$WORK/qa"

close_temp_docs

if [[ "$REUSE_BASE" == "1" && -f "$REF_DIR/base_clean.key" ]]; then
  echo "[1-2/4] 复用已缓存的干净底座 $REF_DIR/base_clean.key（跳过重拆样板）"
  cp -f "$REF_DIR/base_clean.key" "$REF_DIR/base.key"
else
  cp -p "$ORIG" "$REF_DIR/src.key"                    # 原件从不直接打开
  open -a "$KEYNOTE" "$REF_DIR/src.key"; sleep 8      # 用 shell 唤起（脚本的 open 事件会挂）
  echo "[1/4] 抽样板页"
  caffeinate -di osascript "$SKILL/scripts/make_donors.applescript" "$REF_DIR/src.key" "src" "$DONORS" "$REF_DIR/donors.key" "$WORK/qa/build.log"
  close_temp_docs; sleep 2
  echo "[2/4] 克隆成 $(echo "$ORDER" | tr ',' '\n' | wc -l | tr -d ' ') 页中间文件"
  open -a "$KEYNOTE" "$REF_DIR/donors.key"; sleep 10
  caffeinate -di osascript "$SKILL/scripts/clone_pages.applescript" "$REF_DIR/donors.key" "donors" "$ORDER" "$REF_DIR/base.key"
  cp -f "$REF_DIR/base.key" "$REF_DIR/base_clean.key" # 留一份只读干净底座供后续 --reuse-base 复用
  echo "[2b] 核对每页对象数（对照页型需要的对象）"
  osascript -l JavaScript "$SKILL/scripts/probe_counts.js" "$WORK" base "$REF_DIR/base.key" || true
  close_temp_docs; sleep 2
fi

echo "[3/4] 渲染${ONLY:+（仅页码：${ONLY}）}"
open -a "$KEYNOTE" "$REF_DIR/base.key"; sleep 10
caffeinate -di osascript -l JavaScript "$SKILL/scripts/kn.js" "$WORK" "$DECK" "$ONLY" "$SKILL/scripts"
close_temp_docs

echo "[4/4] 逐页转图与目检拼图"
rm -rf "$WORK/qa/${VER}"; mkdir -p "$WORK/qa/${VER}"
pdftoppm -r 95 -png "$WORK/qa/${VER}.pdf" "$WORK/qa/${VER}/p"

# 若安装了 ImageMagick montage，自动拼出 2×4 目检总览图（每张 8 页）
if command -v montage >/dev/null 2>&1; then
  rm -f "$WORK/qa/${VER}_sheet"*.png
  (
    cd "$WORK/qa/${VER}"
    shopt -s nullglob
    files=(p-*.png)
    total=${#files[@]}
    idx=0; sheet=1
    while [[ $idx -lt $total ]]; do
      chunk=("${files[@]:$idx:8}")
      n=${#chunk[@]}
      rows=$(( (n + 1) / 2 ))
      montage -tile "2x${rows}" -geometry 960x540+10+10 -background "#F0F0F4" "${chunk[@]}" "$WORK/qa/${VER}_sheet${sheet}.png"
      idx=$(( idx + 8 ))
      sheet=$(( sheet + 1 ))
    done
  )
  echo "已生成目检拼图：qa/${VER}_sheet*.png"
fi

echo "完成：exports/ 下的 .key + qa/${VER}.pdf + qa/${VER}/ 逐页图（干净底座留存于 $REF_DIR/base_clean.key）"
