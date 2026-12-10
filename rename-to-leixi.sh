#!/bin/bash
# =====================================================================
# 把 WeKnora 前端品牌改为「雷犀知识库」
# 用法：在 WeKnora/frontend 目录下执行：bash rename-to-leixi.sh
# 改完后在仓库根目录执行：docker compose up -d --build --no-deps frontend
# 说明：只改可见文案与技术标识中的品牌名；localStorage key / CSS 类名 / 变量等
#       含 weknora 的标识符不动，避免破坏功能。可重跑（幂等）。
# =====================================================================
set -e

cd "$(dirname "$0")/frontend"

echo "[1/3] 修改 index.html 标题与描述..."
python3 - <<'PY'
from pathlib import Path
p = Path("index.html")
s = p.read_text(encoding="utf-8")
s = s.replace("<title>WeKnora</title>", "<title>雷犀知识库</title>")
s = s.replace(
    'content="WeKnora是一款基于大语言模型的文档理解与语义检索框架，专为结构复杂、内容异构的文档场景而打造。"',
    'content="雷犀知识库是一款基于大语言模型的文档理解与语义检索平台，专为结构复杂、内容异构的文档场景而打造。"'
)
p.write_text(s, encoding="utf-8")
PY

echo "[2/3] 批量替换界面文案中的品牌名（zh-CN 语言包）..."
python3 - <<'PY'
from pathlib import Path
root = Path("src/i18n/locales/zh-CN")
if not root.exists():
    raise SystemExit("未找到 zh-CN 语言包，请确认在 frontend 目录下执行")

changed = 0
for f in root.rglob("*.ts"):
    s = f.read_text(encoding="utf-8")
    orig = s
    # 只替换带空格/中文语境的独立品牌词，避免误伤 weknora_xxx 标识符
    s = s.replace("WeKnora Cloud", "雷犀知识库")
    s = s.replace("WeKnora 助手", "雷犀知识库助手")
    s = s.replace("WeKnora CLI", "雷犀知识库 CLI")
    s = s.replace("WeKnora MCP", "雷犀知识库 MCP")
    s = s.replace("我是 WeKnora", "我是雷犀知识库")
    s = s.replace("使用 WeKnora", "使用雷犀知识库")
    s = s.replace("首次使用 WeKnora", "首次使用雷犀知识库")
    s = s.replace("WeKnora 支持", "雷犀知识库支持")
    s = s.replace("欢迎使用 WeKnora", "欢迎使用雷犀知识库")
    s = s.replace("认识 WeKnora", "认识雷犀知识库")
    s = s.replace("问 WeKnora", "问雷犀知识库")
    s = s.replace("WeKnora 想要", "雷犀知识库想要")
    s = s.replace(" WeKnora，", " 雷犀知识库，")
    s = s.replace("WeKnora 的", "雷犀知识库的")
    s = s.replace("WeKnora，", "雷犀知识库，")
    if s != orig:
        f.write_text(s, encoding="utf-8")
        changed += 1
print(f"  已修改 {changed} 个语言文件")
PY

echo "[3/3] 完成。"
echo ""
echo "下一步：回到仓库根目录，重建前端镜像："
echo "  cd .. && docker compose up -d --build --no-deps frontend"
echo ""
echo "说明：登录页 Logo 仍是官方图片。如需更换，把你自己的 logo.png"
echo "      放到 frontend/src/assets/img/weknora.png 覆盖后再重建即可。"
