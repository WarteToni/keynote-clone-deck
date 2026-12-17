---
name: keynote-clone-deck
description: 用 AppleScript/JXA 控制 macOS Keynote。① 整页克隆改稿——以现成 .key 为设计样板，克隆并替换内容，版式/字体/配色与样板完全一致；② Live Polish 细节修改——对正在打开的文稿定点改字/写备注/加转场（改前自动备份、改后截图回验），可配合联网搜索更新数据；③ 全篇转场（含 magic move）、原生导出 PPTX/PDF/逐页 PNG；④ 文本框宽度自动贴合文字（shrinkToFit）。适用：照样板做报告、批量同款 PPT、已打开的 Keynote 里"把这句改成 XX"式细节修改、加转场、导出 PPTX。不适用：从零凭空设计新 PPT、改 PDF。
---

# Keynote 克隆改稿（keynote-clone-deck）

把"人工做 PPT"的动作脚本化：**复制去年的页面 → 在副本上改字、换图、挪位置**。产出的 .key 每个文字框、表格都是原生对象，可以直接编辑。核心思路是"样板驱动"——版式与语态都以样板和作者往年作品为锚点，不发明花哨 AI UI。

## 总原则（先读这个）

1. **只操作副本**。`cp -p` 一份样板再干活，iCloud 原件从不打开。Keynote 会随时自动保存，任何直接打开原件的脚本都可能改坏它。
2. **页面 = 克隆样板页再改**。新页面永远从样板页复制出来（AppleScript `duplicate slide N to end of slides`），不空建页面。
3. **文字框按"内容特征"定位，不按索引**。索引在删除/重排后会整体位移；文本框按所在列 + 原文字内容匹配（如日程卡片按 `/^Day /`、`/^November/` 找框）。
4. **删对象一律按快照序号从大到小**。删一个，同集合后面所有索引前移一位；正序删会删错对象。
5. **Keynote 对脚本发的 `open` 事件经常不回话（-1712 超时，with timeout 也拦不住）**。用 shell `open -a "Keynote" 文件` 打开，脚本里检测"文稿已在"就跳过 open。
6. **失败的渲染会通过自动保存污染中间文件**。每次渲染前从干净的 `base_clean.key` 拷出工作副本 `base.key`，不能复用被写坏过的文件。
7. **导出前把每页 `skipped = false` 重设一遍**。"跳过"标记会被自动保存；一页没取消跳过时导出报一个像路径错误的 I/O Error。
8. **克隆完先核对对象数再渲染**（probe_counts.js）：页型的对象需求（表格列数、文本框个数）必须和克隆到的样板页一致。表格改不了列数——内容按样板列数合并。
9. **克隆页序按"压缩后的样板文件"算**。make_donors 删页另存后页码变成 1..N，克隆顺序表必须按压缩后的序号写。
10. **新建对象定位**：新文本框先写唯一标记 `⟪newN⟫` 再按标记找回；新图片固定在集合末尾。位置必须传 `{x, y}` 对象（数组会变 0,0），只能直接赋值 `o.prop = v`。
11. **安全内容区垂直居中（反头重脚轻）**：1920×1080 扣掉顶部标题/Logo（`y ≤ 112`）和底部页脚（`y ≥ 1030`），可用内容区为 **`y = 120..1016`（中轴 `y = 568`）**。每页正文内容块重心应尽量落在 `568 ± 25 px` 内，避免内容堆在上半页、底部大片留白；全篇锁定统一的网格线与字号层级，杜绝翻页微跳。
12. **先写字、回读实测高度、锁死 Y、再对齐图标**：Keynote 改文字/宽度会自动回流并悄悄偏移 `position.y`（12–14 px）。凡是「图标 + 文字」「星标 + 文字」并排，必须设完文字与宽度后回读 `box.height()`、重新锁死 `box.position = {x, curY}`，再按实测 `(ry, rh)` 把同列图标水平居中到同一轴线 `iconCX`、垂直对齐首行中线（参考 `KN.lockTextBox`）。
13. **锁屏/休眠防护、临时底座隔离与定点关窗**：macOS 锁屏时 Keynote AppleEvent 会无限挂起，渲染前先用 `ioreg` 查锁屏状态，且命令包一层 `caffeinate -di` 防中途休眠；工作目录在 iCloud Drive 下时，把 `src/donors/base` 临时文件放 `/tmp`（`--ref-dir /tmp/...`）避免 iCloud 同步抢锁；收尾只关流水线临时文稿（`src/donors/base/verify_v*`），**严禁 `close every document`** 误关用户自己打开的文稿。

## 工作流（六步）

### 第 1 步：给样板建立"设计规范 + 语态档案"
```bash
cp -p <样板.key> /tmp/analyze.key
osascript -l JavaScript <skill>/scripts/analyze_deck.js /tmp/analyze.key <out>/items.json <out>/sample.pdf
pdftoppm -r 100 -png <out>/sample.pdf <out>/ref
```
产出：每页对象清单（文本/位置/字体/字号/颜色/表格结构）+ 逐页 PNG。从中提取两套规范：
- **视觉规范（Design System Tokens）**：页标题坐标/字号/字色、安全内容区 `y=120..1016`、左右安全线、对称双栏坐标、字号阶梯、表格表头色与列宽、图片比例（示例见 [references/theme-example.md](references/theme-example.md)）。
- **作者语态规范（去 AI 味）**：通读往年作者手搓报告的措辞风格——中英混排习惯、小标题句式（直给判断 / 设问 / 具体对比交替，不整篇强行对仗）、引号使用频率、跨年呼应方式。**去 AI 味实操清单**：① 删掉行首机械四字标签（`会议目的：/ 核心启示：/ 关键洞察：`）；② 禁用咨询黑话（`底层范式 / 系统战 / 赋能 / 护城河 / 破局 / 跃迁 / 闭环 / 抓手 / 核心画像`）；③ 少空泛定性、多用真实数字与具体对象说话；④ **自绘 HTML 图表里的文字同步去 AI 味**。草稿标签（`TBD`、`待核`、`briefingXX`）和内部口径提醒严禁进正文，统一放入 `notes`（演讲者备注）。

### 第 2 步：页面映射表（先确认、再渲染）
先出一张结构规划表给用户确认：**每页序号 ↔ 样板页 ↔ 一句话论点 ↔ 视觉素材来源**，不要未经确认直接跑全量渲染。
- **结构顺畅性检查**：各章节收尾自然，不把跨主题的孤页突兀挂在末尾；**没有素材的页面明确跳过**（放占位不如不放）；图片对象改不了字的（饼图/词云/图表），列出"照样板结构用新数据重生成"的计划。

### 第 3 步：高清素材（300–600 DPI + 官方图与原图铁律）
- **机制 / 原理 / 架构图铁律**：凡涉及专业机制、方法学、产品结构或工作流的示意图，**优先采集官方原图（产品页/白皮书/应用笔记）或权威开源论文原图**，再用统一裁边+细灰框+白边+柔和阴影+600 DPI 标准化；**严禁用代码画简陋文字框拼图冒充原理图**。
- **自生成图表/卡片/词云（仅用于结构化数据）**：写极简 HTML+CSS，无头 Chrome **`--force-device-scale-factor=4`** 截图，再 `magick -units PixelsPerInch -density 600` 写入 600 DPI 标尺。**严禁生成 AI 味 UI 组件**（禁止圆角卡片阴影、彩色药丸 badge、Tailwind 竖条色块），自绘表格/柱状图必须与 Keynote 原生表格一致（直角细线 + 主题色表头 + 纯白底）。
- **公司 Logo 铁律**：优先从样板提取（提取中文 `.key` 包内媒体用 Python `zipfile`，避免 macOS `unzip` 中文路径编码错），缺失的从官网/Wikimedia 下载**官方矢量 SVG 转 600 DPI 透明 PNG**；**严禁用代码拼文字框/色条冒充 Logo**。多 Logo 并排统一用 `KN.placeLogoRow` 按同一水平中轴居中。
- **slide 翻拍图与现场照片**：按实测像素精准裁掉投影黑边与观众人头，加细浅灰框+白边+柔和阴影（`magick -bordercolor "#E6E3EC" -border 2 -bordercolor white -border 8 \( +clone -background "#2D1845" -shadow 16x10+0+6 \) +swap -background none -layers merge +repage -units PixelsPerInch -density 600`）。
- **放图前先量宽高比 + 防撞细节**：`KN.place` 会按比例缩放到盒子内并顶对齐。放图前用 `magick identify` 核对真实 `w/h`，避免把 16:9 图塞进正方形框导致图注与图片脱节 100+ px；**并排双图时，左图图注宽度严格 `≤` 左图实际框宽**（防挤占右图）；封面副标题随主标题实测高度自动下移避让；目录页按实际章节数自适应行距。

### 第 4 步：deck.json + 页型
`deck.json` 结构：`{source_key, output_key, output_pdf, pages: [{layout, title, ...页型参数, notes}]}`（`source_key`/`output_key`/`output_pdf` 均支持相对路径或绝对路径，便于把临时底座放 `/tmp`）。每页 notes = 讲稿要点 + 数据来源 + 内部口径提醒（会写进 Keynote 演讲者备注）。
**可选全局字段**：
- `output_pptx`：渲染收尾顺手导出 PPTX（Keynote 原生转换，所有转换路线里保真度最高；目标已存在会拒绝覆盖）
- `transitions`：全篇转场 `{effect, duration, delay, automatic, pages}`——`pages` 按页覆盖：`"5": "magic move"`、`"7": null`（该页无转场）；effect 写英文名（`magic move / dissolve / wipe / push / reveal / object cube / page flip ...`，Keynote 全部 44 种）
- `theme`（或 `theme_path` 指外部 JSON）：版式 token `{title: {x, y, size}, tol: {x, y, size}}`——verify_deck 会逐页断言"标题框钉在规范坐标/字号上"，违例报"版式漂移"（防 LLM 渲染时规范漂移；结构页 cover/toc/divider/end 自动豁免）
页型文件 `scripts/kn_pages.js` 或 `scripts/kn_pages_<章>.js`，导出 `{页型名: function(app, slide, pg)}`。**写法契约（两种都支持）**：
```js
// 写法 A（推荐）：自调用 IIFE
(function (KN) { function cover(app, s, pg) {...} return { cover: cover }; })(KN);
// 写法 B：纯函数表达式
(function (KN) { function cover(app, s, pg) {...} return { cover: cover }; })
```
页型 = 克隆来的那页的对象改造：先 `setPageTitle`，再逐框 `setPlain/setBold`，并排 Logo 用 `placeLogoRow`，图片 `place`，表格 `redoTable`。

### 第 5 步：渲染（支持缓存底座与单页快调）
```bash
# 首次全量构建（工作目录在 iCloud 时建议加 --ref-dir /tmp/<proj>_ref 隔离临时底座）
<skill>/scripts/pipeline.sh --original <样板.key> --work <工作目录> \
  --donors "2,3,4" --order "1,2,1" --version v01 [--ref-dir /tmp/proj_ref]

# 页序未变时快速重渲（复用缓存的 base_clean.key，跳过重拆样板）
<skill>/scripts/pipeline.sh --original <样板.key> --work <工作目录> \
  --donors "2,3,4" --order "1,2,1" --version v02 --reuse-base

# 仅调某几页版式时快速预览（如只重渲第 5、14 页）
<skill>/scripts/pipeline.sh --original <样板.key> --work <工作目录> \
  --donors "2,3,4" --order "1,2,1" --version v02_p14 --reuse-base --only "5,14"
```
`pipeline.sh` 已内置：锁屏预检、`caffeinate -di` 防休眠、定点清理临时文稿（不误关用户文稿），以及 `montage` 自动拼出 `2×4` 全页目检图（`qa/<版本>_sheet*.png`）。
渲染失败排查顺序：probe_counts 对象数 → 页型报错页 → 下方故障表。

### 第 6 步：自动体检 + 逐页目检 + 递增版本交付
```bash
osascript -l JavaScript <skill>/scripts/verify_deck.js <工作目录> <成品.key> [deck.json 路径]
```
`verify_deck.js` 会同步检查：**页数、母版、正文完整性、演讲者备注、安全区垂直居中偏移（`y=[min..max]` / `mid` / `delta`）、越界预警、版式漂移断言（deck.json 声明 `theme` 时逐页校验标题坐标/字号）与 AI/咨询套话非阻断提醒**（可在 `deck.json` 里用 `ai_cliche_regex` 自定义或设 `false` 关闭）。
再先扫总览拼图 `qa/<版本>_sheet*.png` 把握全局节奏与对齐，再点查单页 `qa/<版本>/p-NN.png`：重点核对垂直居中、图标对齐、单字孤行、图注间距与宽度防撞、分割线对称、官方 Logo 与原理图清晰度。
交付：成品 `.key` + `.pdf` 拷到目标目录（deck.json 里给了 `output_pptx` 时连同 `.pptx` 一起交付），**迭代版本一律按 `_V2 / _V3 / _V4` 递增命名**（避免 macOS 预览/Keynote 同名缓存导致看到旧版），不覆盖原件。

## 细节修改（Live Polish，kn_edit.js）

场景：文稿正在 Keynote 里开着，用户盯着某一页说"把这句改成 XX / 这个数字更新成最新的 / 给这页加 magic move / 导一份 PPTX"。不改版式，只做定点手术；与六步克隆管线互不干扰。

**零上下文指令（AI 默认行为，不要反问用户）**：用户说"把我选中的这句改成 X / 这页标题换成 X / 这个数字不对 / 这页太空了"这类含糊指令时，**第一步一律跑 `context`**——一条命令拿到：最前文稿名、用户正在看的页、选中的对象内容、当页截图。自己从截图+选中定位目标，定位清楚就直接动手；只有 context 结果真有歧义（如多文稿同时开着且不确定用户指哪个）才把读到的现场亮出来让用户确认。改完 `set` 自动返回新截图，AI 主动 Read 核对并把结果告诉用户。

常用零上下文句式 → 动作：
- "把选中的这句改成 X" → `set sel "X" --fit`
- "这页标题换成 X" → `context` → `set <当前页> "<旧标题片段>" "X" --fit`
- "这个数字过时了，查一下最新的" → web 搜索 → `set` → `notes` 写来源 → Read 截图核对
- "这页太挤/太空/不对劲" → `context` 拿截图 → Read 看图 → 给方案再动手

**纪律**——多文稿同时打开时缺省操作"最前面"那份（`documents[0]`），动手前在回复里**复述一遍 context 读到的文稿名**让用户可纠错；指定文稿一律带 `--doc <名称子串>`；改任何一页前先 `list` 看序号，改完看 `show` 截图核对。

```bash
cd <skill>/scripts
osascript -l JavaScript kn_edit.js context                                 # ★一条命令拿全现场：文稿/当前页/选中/截图（零上下文指令的入口）
osascript -l JavaScript kn_edit.js status                                  # 最前文稿/页数/当前页/选中对象
osascript -l JavaScript kn_edit.js list 11 --doc 行业报告                   # 列该页对象（#序号 类型 位置 尺寸 文字摘要）
osascript -l JavaScript kn_edit.js show 11 --doc 行业报告                   # 导出该页 PNG（AI 用 Read 看图定位）
osascript -l JavaScript kn_edit.js set 11 '营收3.2' '营收 4.1 亿元' --fit --doc 行业报告
osascript -l JavaScript kn_edit.js set sel '新结论' --doc 行业报告          # ★直接改"用户当前选中"的框（页码自动取当前页）
osascript -l JavaScript kn_edit.js notes 11 '数据来源：2026 版指南 p12' --doc 行业报告
osascript -l JavaScript kn_edit.js transition 5 'magic move' 0.8 --doc 行业报告
osascript -l JavaScript kn_edit.js transition all dissolve --doc 行业报告   # 全篇转场；effect=none 清除
osascript -l JavaScript kn_edit.js pptx ~/Desktop/导出.pptx --doc 行业报告  # Keynote 原生 PPTX 导出
```

- **安全模型**：`set`/`notes`/`transition` 前自动 save + 时间戳备份到文稿同目录 `.backups/`；改完自动导出当页 PNG 供回验；绝不 close 其他文稿。撤销 = Keynote ⌘Z，或从 `.backups/` 找备份。
- **配合联网搜索**："把这个数字/事实更新成最新的"类需求的标准三步：web 搜索拿到可靠来源 → `set` 改字 → `notes` 把来源与口径写进演讲者备注 → `show` 截图核对。
- **选择器**：`#序号`（list 输出的序号；zsh 命令行记得引号 `'#3'`，`#` 会被当注释吃掉）｜ `"文字片段"`（包含匹配，多命中会列出候选）｜ `sel`（用户当前选中的对象）。
- **`--fit`**：改完字把框宽实测收缩到刚好贴住文字（单行标题/图注/并排对齐必带）。不带 `--fit` 时保留原框宽。
- **样式保留**：`set` 自动沿用原框的字体/字号/颜色；`--bold` 把字体切到对应 Bold 名（`Medium` 后缀自动替换）；`--size N` 改字号。

## kn_core.js API 速查

| 函数 / 常量 | 用途 |
|---|---|
| `GRID` / `SZ` / `PURPLE_SOFT` / `GRAY_SOFT` | 1920×1080 安全区与双栏标尺（`L:63, R:1857, COL_R:990, TBL_X:96, SAFE_TOP:120, SAFE_BOT:1016, SAFE_MID:568`）与标准字号阶梯 |
| `settle(d)` / `unskipAll(d)` / `exportPdf(d, path)` | 等大文件加载完 / 清跳过标记 / 带重试导出 |
| `exportPptx(d, path)` / `exportImages(d, dir)` | Keynote 原生 PPTX / 逐页 PNG 导出（带重试；图片目录必须不存在由 Keynote 自建，skippedSlides=true 页序不乱） |
| `shrinkToFit(box, maxW)` | **实测收缩框宽到贴住文字**（二分找不换行最小宽度）；空框跳过、结果越界自动回滚；返回 `{fitted, w, h}` |
| `setPlain/setBold(it, str, x, y, w, size[, fit])` | 末参 `fit=true`：设完样式后自动贴合文字宽度（单行标题/图注/卡片标签推荐） |
| `lockTextBox(box, x, y, w, maxH[, fit])` | 第 6 参 `fit=true`：先贴宽再锁定，返回值多带实测 `w` |
| `addText(slide, x, y, w, h, str, {fit})` | 新建文本框可带 `fit: true` |
| `setTransition(slide, spec)` / `applyTransitions(d, spec)` | 单页/全篇转场；spec `{effect, duration, delay, automatic}`，effect 缺省=清除；`applyTransitions` 的 `pages` 按页覆盖（`"5":"magic move"`、`"7":null`） |
| `setPageTitle(it, title, x, y, size)` | 锁定页标题唯一坐标与样式（默认 `(63, 54)` 35pt Medium 紫），杜绝翻页微跳 |
| `setPlain(it, str, x, y, w, size)` / `setBold` / `setTitle` | 改样板页现成文本框（先写文字再定宽） |
| `lockTextBox(box, x, y, w)` | 写字定宽后回读实测 `h` 并重新锁死 `y`，返回 `{y, h, firstLineCY, midY}` 供图标/星标像素对齐 |
| `centerOn(it, centerX, y)` | 量宽后水平居中 |
| `setBlock(it, str, ...)` | 粗体小标题+编号列表块（第二段起强制常规字重） |
| `paintStars(it)` | 行首★金色粗体（已修复 JXA `paragraphs` specifier 写法） |
| `newTextItem` / `addText` | 唯一标记 `⟪newN⟫` 找回新建文本框 |
| `addImage` / `place(slide, file, box)` | 加图；`place` 按格子等比缩放水平居中、顶对齐 |
| `addLogoSmart` / `placeLogoRow(slide, logos, startX, centerY, gap)` | 兼容绝对/相对路径放 Logo；多 Logo 自动按中轴线垂直居中排布并返回右缘 X |
| `deleteAll(slide, kinds, keep)` / `deleteTexts(slide, idxs)` | 倒序删对象 |
| `redoTable(slide, spec, size)` | 一次性改表格：支持 `zebra` 斑马纹、`row_fills`（`'purple'/'gray'/'white'`）、`col0_purple` 首列紫粗、`status_col` 做/不做着色 |
| `estWidth` / `estLines` | 中日韩按 1 字宽估排版 |

字体常量：`FONT.reg/med/bold`（样板用什么字体就写什么，如 `HarmonyOS_Sans_SC`）、`PURPLE` 标题紫、`GOLD` 星级金。**颜色写 `[r*257, g*257, b*257]`**（Keynote 用 0–65535）。

## 常见故障速查

| 症状 | 原因 | 对策 |
|---|---|---|
| AppleEvent timed out (-1712) 在 open | 脚本 open 挂起 | shell `open -a` 打开 + 脚本跳过 open |
| export 报 I/O Error 路径不存在 | 有页被设成"跳过" | unskipAll 后重试（exportPdf 已内建 5 次重试） |
| Invalid index (-2700/-1719) | 页型引用的对象不在（表格列数/克隆错页/索引位移） | probe_counts 核对 + 按内容定位 |
| 渲染越跑越怪 | 自动保存污染了中间文件 | 从 `.ref/base_clean.key` 重新拷出 `base.key` |
| 改过的页重渲报错 | 页型不幂等（删了又删） | 页型写成"有才删"，或每次从干净 `base_clean.key` 跑 |
| 图标/星标与旁边文字高低错位 12–14px | Keynote 改字后自动回流并偏移 `position.y` | 用 `lockTextBox()` 回读实测 `h`、锁死 `y`，再按 `firstLineCY` 对齐图标 |
| 旋转 90° 的竖分割线设 `endPoint` 无效 | Keynote 旋转线条长度由 `width` 控制 | 直接设 `line.width = 长度; line.position = {x, y}` |
| `paras[k] is not a function` | JXA `paragraphs()` 返回字符串数组 | 改局部段样式必须用 specifier：`it.objectText.paragraphs[k]` |
| 图注离图片太远（100+ px 空隙） | `place()` 顶对齐，而盒子 `h` 远大于图片真实比例高 | 先 `magick identify` 量宽高比再定 `box.h` 与图注 `y` |
| 覆盖同名 `.key` 后打开仍是旧版 | macOS 预览 / Keynote 窗口缓存旧文件 | 交付改用 `_V2 / _V3 / _V4` 递增命名，并用 `unzip -l` 验包内资产 |
| 对话框挡住 / 锁屏后脚本无限挂起 | 锁屏时 macOS 挂起 Keynote AppleEvents，或被弹窗挡住 | `pipeline.sh` 已内置 `ioreg` 锁屏预检 + `caffeinate -di`；异常时跑 `probe_windows.js` 看窗口标题 |
| iCloud 目录里的中间 `.key` 读写卡顿/冲突 | Keynote 自动保存与 iCloud Drive 同步抢锁 | 传 `--ref-dir /tmp/<proj>_ref` 把临时底座放本地 `/tmp`（`kn.js` 支持绝对 `source_key`） |
| 流水线把用户自己打开的 Keynote 也关了 | 脚本用了 `close every document` | 改用白名单定点关窗，只关 `src/donors/base/verify_v*`（`pipeline.sh` 已内置） |
| `unzip` 提取中文 `.key` 包内图片报编码/磁盘错 | macOS 自带 `unzip` 对非 UTF-8 中文文件名支持差 | 改用 Python `zipfile` 流式提取 `Data/*` |
| 并排双图时左图图注向右挤占右图 | 图注文本框宽度设大于左图实际框宽 | 左图图注 `w` 严格 `≤` 左图框宽 |
| "没有打开文稿 donors" | 文稿名有时带 `.key` 后缀有时不带 | 脚本双名兜底：`n === name \|\| n === name + '.key'` |
| NSArray `.js` 转出 `[null]` | JXA 桥接怪癖 | 逐个 `String(ObjC.unwrap(arr.objectAtIndex(i)))` |
| 页型加载 "is not a function" | 文件尾分号被包进 `return(...)` | `kn.js` 已剥尾分号并兼容两种写法 |
| JXA 导图片设 `imageFormat:'PNG'` 报 "Can't convert types" | 部分版本 JXA 桥不认图片格式枚举 | 带参失败后省略该属性重试（默认就是 PNG），`exportImages`/`showPage` 已内置降级 |
| JXA `frontDocument()` 报 -1708 Message not understood | 此 app 不响应该消息 | 用 `app.documents[0]`（document 1 = 最前文稿）；`kn_edit.js` 已内置 |
| `make new text item with properties {...}` 报 -1700 | 文本框属性不接受 with-properties 整包 | 先 `make new text item` 再逐个 set 属性 |
| JXA `make new document` 报 "Can't convert types" | JXA 不支持新建文稿 | AppleScript `make new document`；按本 skill 哲学应永远从现成 .key 克隆 |
| 新建文稿首页的 `textItems[0..N]` 读回空文字 | 那是版式占位框（本来就空），不是你的框 | 先 `list`/dump 全部对象按**文字内容**定位，别按固定索引拿 |
| 逐页图片导出报错/产物为空 | 目标目录已存在，或目录嵌套在缺失的父目录下（sandbox 按直接父目录申请权限） | 目录必须不存在且只差一层就到已有目录；`exportImages`/`showPage` 已内置 remove+单层路径 |
| 单行框框宽 ≠ 文字宽（对齐发虚） | 页型显式设了定宽，Keynote 不会自动收缩 | 页型里加 `fit`（setPlain/setBold/lockTextBox/addText），或改后调 `shrinkToFit`；空占位框会自动跳过 |

## 安装与部署

- **Claude Code**：`git clone <本仓库> ~/.claude/skills/keynote-clone-deck`（用户级，全局可用），或放进项目级 `.claude/skills/`。
- **Antigravity / Gemini CLI**：克隆到 `~/.gemini/config/skills/keynote-clone-deck`。
- 多端各自持有独立拷贝，升级后各自 `git pull`。
- 给"人"看的日常使用说明在 [USAGE.md](USAGE.md)；本文档（SKILL.md）是给 agent 看的作业规范。
