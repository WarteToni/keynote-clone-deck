# keynote-clone-deck

**一个样板驱动的 Apple Keynote 自动化 Skill**：让 AI agent（Claude Code / Antigravity 等）以一份现成 `.key` 为设计样板整页克隆改稿，或对正在开着的文稿做"指哪打哪"的细节修改。产出的每一页都是**原生可编辑的 Keynote 对象**，版式、字体、配色与样板完全一致——AI 只换内容，不发明设计。

```bash
git clone https://github.com/WarteToni/keynote-clone-deck.git ~/.claude/skills/keynote-clone-deck
```

## 为什么

让 AI"从零生成 PPT"的结果一眼就是 AI 味：渐变卡片、彩色药丸、四字标签堆砌。这个 skill 的答案是把"人工做 PPT"的动作脚本化：

1. **样板锚定**——设计是人的（去年的报告、认可的模板），AI 只做"复制页面 → 改字、换图、挪位置"。版式保真度是所有生成路线里最高的，因为版式根本没有被重新生成过。
2. **去 AI 味是显式纪律**——禁用咨询黑话清单、删机械四字标签、少空泛定性多用真实数字，且由 verify 阶段机检兜底（`ai_cliche_regex`）。
3. **渲染结果回验**——每版自动导出 PDF/逐页 PNG 拼目检图，机器检查安全区垂直居中、越界、版式漂移（对照 theme token 断言标题坐标/字号），人只做终审。

## 两大工作模式

### ① Live Polish 细节修改（对开着的文稿"指哪打哪"）

文稿在 Keynote 里开着，你翻到某页、点选某个框，然后对 agent 说人话：

> 「把选中的这句改成 XX」 / 「这个数字过时了，查一下最新的再改」 / 「第 5 页加个 magic move」 / 「导一份 PPTX」

一条 `context` 命令，agent 自动拿到**最前文稿、当前页、选中对象、当页截图**——不用说文件名、不用说页码、不用说哪句话。每次改动前自动存盘 + 时间戳备份到 `.backups/`，改完自动截图回验。

### ② 整份克隆生成（六步管线）

```
样板 .key → 分析出设计规范+语态档案 → 页面映射表（人确认）
→ 高清素材（600 DPI / 官方原图铁律）→ 克隆+渲染 → 体检+逐页目检 → 交付
```

支持缓存底座复用（`--reuse-base`）与单页快调（`--only 5,14`），版本按 `_V2/_V3` 递增交付。

## 功能特性

- **原生可编辑**：文字框、表格都是真对象，交付后人还能继续改（不是图片拼的）
- **文本框贴合文字**（`shrinkToFit`）：二分实测"不换行的最小宽度"，消灭"框比字宽"的对齐风险
- **全篇转场**：Keynote 全部 44 种效果（含 Magic Move），deck.json 按页覆盖
- **原生导出**：PDF / 逐页 PNG / PPTX（Keynote 原生转换，保真度最高的转换路线）
- **版式漂移断言**：deck.json 声明 `theme` token，verify_deck 逐页校验标题坐标/字号
- **30+ 条 AppleScript/JXA 实战坑位表**：open 事件 -1712 挂起、自动回流偏移 y、晚绑定 specifier、图片导出枚举降级……全在 SKILL.md 故障表里

## 环境要求

- macOS + Keynote（AppleScript 字典标准版即可）
- Claude Code / Antigravity 等支持 SKILL.md 的 agent
- 可选：ImageMagick（目检拼图）、poppler（`pdftoppm` 转图）

## 文档

| 文件 | 给谁看 |
|---|---|
| [SKILL.md](SKILL.md) | agent——完整作业规范（六步管线 / kn_core API / 故障表） |
| [USAGE.md](USAGE.md) | 人——日常对话速查 |
| [references/theme-example.md](references/theme-example.md) | 第 1 步应沉淀出的设计规范档案示例 |

## 设计哲学

- **不发明花哨 AI UI**：直角细线表格、统一网格、字号阶梯全篇锁定，杜绝翻页微跳
- **素材三铁律**：机制图用官方原图；自绘图表必须与原生表格同风格；Logo 只用官方矢量
- **操作安全**：只操作副本；删对象倒序；改字后锁回 y；`caffeinate` 防休眠、锁屏预检、绝不误关用户文稿

## 相关生态（调研时参考过的项目）

- [oil-oil/oil-slide](https://github.com/oil-oil/oil-slide) —— 设计稿先行的 AI 生成路线（与本 skill 的"样板锚定"路线互补）
- [franzenzenhofer/whitedeck](https://github.com/franzenzenhofer/whitedeck) —— Keynote White 主题精确几何 + 反装饰哲学
- [den-frie-vilje/cupertino-files](https://github.com/den-frie-vilje/cupertino-files) —— 纯 TypeScript 读写 .key，不开 app 的编辑路线
- [easychen/keynote-mcp](https://github.com/easychen/keynote-mcp) 等 keynote MCP server

## 许可

MIT
