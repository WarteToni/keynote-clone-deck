// kn_core.js —— Keynote 渲染的公共函数（由 kn.js 在运行时加载；返回一个工具箱的函数表达式）
// 用法（在 kn.js 里）：const KN = (new Function('app', 'return (' + 源码 + ')(app)'))(app)
(function (app) {
  const FONT = { reg: 'HarmonyOS_Sans_SC', med: 'HarmonyOS_Sans_SC_Medium', bold: 'HarmonyOS_Sans_SC_Bold' };
  const DARK = [0x40 * 257, 0x40 * 257, 0x40 * 257];
  const INK = [0x1a * 257, 0x1a * 257, 0x1a * 257];
  const GRAY = [0x76 * 257, 0x76 * 257, 0x76 * 257];
  const WHITE = [65535, 65535, 65535];
  const TH_FILL = [18616, 0, 31388];                   // 样板页表头的紫（#49007A）
  const GOLD = [0xf5 * 257, 0xa6 * 257, 0x23 * 257];   // 星级用的金色
  const PURPLE = [0x55 * 257, 0x11 * 257, 0x8c * 257];
  const PURPLE_SOFT = [0xf7 * 257, 0xf3 * 257, 0xfb * 257];
  const GRAY_SOFT = [0xf6 * 257, 0xf6 * 257, 0xf8 * 257];
  const ZEBRA_FILL = [0xfb * 257, 0xfa * 257, 0xfd * 257];
  const BASE = { dir: '' };                            // 工作目录，kn.js 启动时填

  // 1920x1080 通用设计标尺（安全内容区 y=120..1016，中轴 568）
  const GRID = { L: 63, R: 1857, COL_R: 990, INDENT: 26, TBL_X: 96, SAFE_TOP: 120, SAFE_BOT: 1016, SAFE_MID: 568 };
  const SZ = { title: 35, sub: 19, h2: 20, body: 17, compact: 16, tblBig: 15, tblSub: 12, cap: 14, foot: 13 };

  const abs = p => (p.charAt(0) === '/' ? p : BASE.dir + '/' + p);
  const exists = p => $.NSFileManager.defaultManager.fileExistsAtPath(abs(p));
  const item = (slide, idx) => slide.textItems[idx];
  // 估位用：中日韩字符按 1 个字宽，其余按 0.55
  const estWidth = (str, size) => { let u = 0; for (const ch of str) u += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 1 : 0.55; return u * size; };
  const estLines = (str, size, width) => str.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(estWidth(line, size) / (width - 24))), 0);
  // 样板页里 20pt 的列表：行高 24、段间距约 24；18pt：行高 22、段间距约 9
  const listH = (items, size, w) => { const n = estLines(items.join('\n'), size, w), k = items.length; return size >= 20 ? n * 24 + (k - 1) * 24 + 6 : n * 22 + (k - 1) * 9 + 8; };

  // ── 文本框贴合文字（反"框宽 ≠ 文字宽"）────────────────────
  // 原理：显式设宽度后 Keynote 立即回流，height() 反映行数；二分找"不换行的最小宽度"≈文字实际宽度+内边距。
  // 必须在字体/字号设完之后调用；收缩后内部会把 position 锁回原位。
  // 安全护栏：空文本框跳过；下限 = 估宽×0.5（防止把框压到 16px 弄丢内容）；结果超出 [0.55, 2.5]×估宽区间或文字变动 → 回滚。
  const longestLine = str => String(str).split('\n').reduce((a, b) => a.length >= b.length ? a : b, '');
  function shrinkToFit(box, maxW) {
    const txt = String(box.objectText());
    if (!txt.trim()) return { fitted: false, w: box.width(), reason: '空文本框跳过' };
    const origW = box.width(), origP = box.position();
    let sz = 20;
    try { sz = Number(box.objectText.size()) || 20; } catch (e) {}
    const est = estWidth(longestLine(txt), sz);
    const probe = Math.min(maxW || 2400, Math.max(origW, Math.round(est * 1.7 + 80)));
    box.width = probe;
    const h1 = box.height();                       // 基准：探针宽度下的高度
    let lo = Math.max(24, Math.round(est * 0.5)), hi = probe;
    while (hi - lo > 2) {
      const mid = Math.round((lo + hi) / 2);
      box.width = mid;
      if (box.height() > h1) lo = mid; else hi = mid;
    }
    box.width = hi;
    box.position = origP;                          // 宽度变化会引发回流偏移，锁回原位
    if (String(box.objectText()) !== txt || hi < est * 0.55 || hi > est * 2.5 + 160) {
      box.width = origW; box.position = origP;
      return { fitted: false, w: origW, reason: '结果越界或文字变动，已回滚（est=' + Math.round(est) + ' hi=' + hi + '）' };
    }
    return { fitted: true, w: hi, h: box.height(), x: box.position().x, y: box.position().y };
  }

  // ── 文稿级 ──────────────────────────────────────────────
  // 打开大文件后 slides 一数得到不代表加载完；等页数稳定、每页对象都读得到，再往下走
  function settle(d) {
    let last = -1, stable = 0;
    for (let i = 0; i < 120 && stable < 3; i++) { let n = -1; try { n = d.slides().length; } catch (e) {} if (n > 0 && n === last) stable++; else stable = 0; last = n; delay(0.5); }
    for (let i = 0; i < 40; i++) { let ok = true; try { d.slides().forEach(s => s.iWorkItems().length); } catch (e) { ok = false; } if (ok) break; delay(1); }
    delay(2);
  }
  // “跳过”标记会被 Keynote 自动存进文件；一页都没取消跳过时导出会报一个很像路径错误的错。所以导出前全部取消跳过
  function unskipAll(d) { d.slides().forEach(s => { s.skipped = false; }); }
  function exportPdf(d, path) {
    unskipAll(d);
    for (let k = 0; k < 5; k++) {
      try { d.export({ to: Path(abs(path)), as: 'PDF', withProperties: { PDFImageQuality: 'Best', skippedSlides: false } }); } catch (e) {}
      if (exists(path)) return true;
      delay(3);
    }
    throw new Error('PDF 导出失败：' + path + '（确认每页都没有被设成”跳过”）');
  }
  // PPTX 导出：Keynote 原生转换（不是第三方库），保真度是所有转换路线里最高的一档
  function exportPptx(d, path) {
    unskipAll(d);
    for (let k = 0; k < 5; k++) {
      try { d.export({ to: Path(abs(path)), as: 'Microsoft PowerPoint' }); } catch (e) {}
      if (exists(path)) return true;
      delay(3);
    }
    throw new Error('PPTX 导出失败：' + path);
  }
  // 逐页 PNG（快速预览/目检）：直接从 Keynote 导出图片，比 PDF+pdftoppm 少一步
  // skippedSlides: true → 连”跳过”页也导出，页序与文稿一致，不会错位
  // 注意：部分 Keynote 版本的 JXA 桥对 imageFormat 枚举报 “Can't convert types”，所以先带参试、失败降级省略（默认就是 PNG）
  // 目标目录若已存在会导出失败，必须先用 removeItemAtPath 清掉
  function exportImages(d, dir, fmt) {
    const fm = $.NSFileManager.defaultManager;
    try { fm.removeItemAtPathError(abs(dir), $()); } catch (e) {}
    for (let k = 0; k < 5; k++) {
      try { d.export({ to: Path(abs(dir)), as: 'slide images', withProperties: { imageFormat: fmt || 'PNG', skippedSlides: true } }); } catch (e) {}
      try { d.export({ to: Path(abs(dir)), as: 'slide images', withProperties: { skippedSlides: true } }); } catch (e) {}
      let n = 0;
      try { n = fm.contentsOfDirectoryAtPathError(abs(dir), $()).count; } catch (e) {}
      if (n > 0) return n;
      delay(3);
    }
    throw new Error('逐页图片导出失败：' + abs(dir));
  }

  // ── 转场（deck.json 的 transitions 字段，渲染收尾统一应用）──
  // spec: {effect, duration, delay, automatic}；effect 传 null/缺省 = 清除转场
  // effect 可选：magic move / dissolve / wipe / push / reveal / object cube / object pop / page flip ...（Keynote 全部 44 种，写英文名即可）
  function setTransition(slide, spec) {
    if (!spec || !spec.effect) {
      slide.transitionProperties = { transitionEffect: 'no transition effect' };
      return slide;
    }
    slide.transitionProperties = {
      transitionEffect: spec.effect,
      transitionDuration: spec.duration !== undefined ? spec.duration : 1.0,
      transitionDelay: spec.delay || 0,
      automaticTransition: !!spec.automatic
    };
    return slide;
  }
  // 全篇转场：spec = {effect, duration, pages:{'5':'magic move','7':null}}；pages 按页覆盖，null=该页无转场
  function applyTransitions(d, spec) {
    spec = spec || {};
    d.slides().forEach((s, i) => {
      const n = String(i + 1);
      let one = spec;
      if (spec.pages && Object.prototype.hasOwnProperty.call(spec.pages, n)) {
        const v = spec.pages[n];
        one = (v === null || v === 'none') ? null : (typeof v === 'string' ? { effect: v } : Object.assign({}, spec, v));
      }
      setTransition(s, one);
    });
  }

  // ── 改样板页上现成的文本框 ────────────────────────────────
  function setLines(it, str, x, y, w) {           // 文本框会跟着最长的一行自动变宽，所以文字之后再定宽度
    it.objectText = str;
    if (x !== undefined) it.position = { x: x, y: y };
    if (w) it.width = w;
    return it;
  }
  function style(it, font, size, color) { it.objectText.font = font; it.objectText.size = size; it.objectText.color = color || DARK; return it; }
  // 样板里的编号列表框：只写条目、不写序号，Keynote 自动编号并保留悬挂缩进
  // 第 7 参 fit=true：把框宽收缩到刚好贴住文字（单行标题/图注/卡片标签用，消除"框比字宽"的对齐风险）
  function setPlain(it, str, x, y, w, size, fit) { setLines(it, str, x, y, w); const r = style(it, FONT.reg, size || 20); if (fit) shrinkToFit(it); return r; }
  function setBold(it, str, x, y, w, size, color, fit) { setLines(it, str, x, y, w); const r = style(it, FONT.bold, size || 20, color); if (fit) shrinkToFit(it); return r; }
  function setTitle(it, title, x) { it.objectText = title; if (x !== undefined) it.position = { x: x, y: 54 }; return it; }
  // 全篇锁定页标题唯一坐标与样式，杜绝翻页微跳
  function setPageTitle(it, title, x, y, size) {
    it.objectText = title;
    it.objectText.font = FONT.med;
    it.objectText.size = size || SZ.title;
    it.objectText.color = PURPLE;
    it.position = { x: x !== undefined ? x : GRID.L, y: y !== undefined ? y : 54 };
    return it;
  }
  // 回读 Keynote 回流后的真实高度并重新锁死 y，防止自动居中漂移；返回对齐坐标给图标/星标用
  // 第 6 参 fit=true：先按实测文字宽度收缩框宽再锁定（对齐图标/星标前推荐开启）
  function lockTextBox(box, x, y, w, singleLineMaxH, fit) {
    box.position = { x: x, y: y };
    if (w) box.width = w;
    if (fit) shrinkToFit(box);
    box.position = { x: x, y: y };
    const rh = box.height();
    box.position = { x: x, y: y };
    const ry = box.position().y;
    const maxSingle = singleLineMaxH || 34;
    const firstLineCY = (rh <= maxSingle) ? (ry + rh / 2) : (ry + Math.round(maxSingle * 0.42));
    return { y: ry, h: rh, firstLineCY: firstLineCY, midY: ry + rh / 2, w: box.width() };
  }
  // 居中：量出文字实际宽度后摆到 centerX 两侧
  function centerOn(it, centerX, y) { const w = it.width(); it.position = { x: Math.round(centerX - w / 2), y: y }; return it; }
  // “粗体小标题 + 编号列表”块：第二段起强制常规字重（换字后偶尔会被带成粗体）
  function setBlock(it, str, x, y, w, size) {
    setLines(it, str, x, y, w);
    it.objectText.size = size || 18; it.objectText.color = DARK;
    for (let k = 1; k < it.objectText.paragraphs().length; k++) it.objectText.paragraphs[k].font = FONT.reg;
    return it;
  }
  function paintStars(it) {                        // 行首的星：金色粗体（用 specifier 改字，避开 JXA 字符串数组坑）
    const paras = it.objectText.paragraphs();
    for (let k = 0; k < paras.length; k++) {
      const text = String(paras[k] || '');
      let n = 0;
      while (n < text.length && text.charAt(n) === '★') n++;
      for (let c = 0; c < n; c++) {
        it.objectText.paragraphs[k].characters[c].font = FONT.bold;
        it.objectText.paragraphs[k].characters[c].color = GOLD;
      }
    }
  }

  // ── 新建对象 ────────────────────────────────────────────
  // 新建的文本框在集合里的序号不可靠：先放一个唯一标记，按标记找回来，再写正式文字
  let SEQ = 0;
  function newTextItem(slide, x, y, w, h) {
    const marker = '⟪new' + (++SEQ) + '⟫';
    slide.textItems.push(app.TextItem({ position: { x: x, y: y }, width: w, height: h, objectText: marker }));
    const t = slide.textItems().filter(it => String(it.objectText()) === marker)[0];
    if (!t) throw new Error('找不到新建的文本框');
    return t;
  }
  // st: { bold, size, color, fit }
  function addText(slide, x, y, w, h, str, st) {
    st = st || {};
    const t = newTextItem(slide, x, y, w, h);
    t.objectText = str;
    t.objectText.font = st.bold ? FONT.bold : FONT.reg;
    t.objectText.size = st.size || 18;
    t.objectText.color = st.color || DARK;
    t.width = w;
    if (st.fit) shrinkToFit(t);
    return t;
  }
  function addLogo(slide, file, x, y, h) {         // logo 按高度放，宽度跟着比例走
    return addImage(slide, 'assets/logos/' + file, { x: x, y: y, h: h });
  }
  function addLogoSmart(slide, file, x, y, h) {    // 带路径按原路径，纯文件名默认 assets/logos/
    const path = file.indexOf('/') >= 0 ? file : ('assets/logos/' + file);
    return addImage(slide, path, { x: x, y: y, h: h });
  }
  // 并排 Logo 自动按同一水平中轴线 centerY 垂直居中对齐，返回右缘 X
  function placeLogoRow(slide, logos, startX, centerY, gap) {
    let x = startX;
    const g = gap || 32;
    (logos || []).forEach(l => {
      const im = addLogoSmart(slide, l.file, x, Math.round(centerY - l.h / 2), l.h);
      x += Math.round(im.width()) + g;
    });
    return x;
  }
  function addImage(slide, file, spec) {
    slide.images.push(app.Image({ file: Path(abs(file)), position: { x: spec.x, y: spec.y } }));
    const im = slide.images()[slide.images().length - 1];   // 新图片固定排在集合末尾
    const w0 = im.width(), h0 = im.height();
    let w = spec.w, h = spec.h;
    if (w !== undefined && h !== undefined) { const k = Math.min(w / w0, h / h0); w = Math.round(w0 * k); h = Math.round(h0 * k); }
    else if (w !== undefined) h = Math.round(h0 * w / w0);
    else w = Math.round(w0 * h / h0);
    im.width = w; im.height = h;
    const ox = (spec.w && spec.w > w) ? Math.round((spec.w - w) / 2) : 0;
    im.position = { x: spec.x + ox, y: spec.y };
    return im;
  }
  // 放进一个格子 {x,y,w,h}，等比缩放到刚好放得下，在格子里水平居中
  function place(slide, file, box) { return addImage(slide, file, { x: box.x, y: box.y, w: box.w, h: box.h }); }
  function deleteAll(slide, kinds, keep) {         // keep: { images: [保留的序号], ... }
    kinds.forEach(k => { const arr = slide[k](); const kp = (keep && keep[k]) || []; for (let i = arr.length - 1; i >= 0; i--) if (kp.indexOf(i) < 0) arr[i].delete(); });
  }
  function deleteTexts(slide, idxs) {              // 删对象要从大序号往小序号删，否则后面的会顶上来
    idxs.slice().sort((a, b) => b - a).forEach(i => slide.textItems[i].delete());
  }
  function framed(name) { return 'assets/framed/' + name + '.png'; }

  // ── 表格（沿用样板里带边框的表；脚本设不了边框，新建的表没有线）──────
  function fitRows(tb, n) { while (tb.rowCount() > n) tb.rows[tb.rows().length - 1].delete(); while (tb.rowCount() < n) tb.rows.push(app.Row()); }
  function fillTable(tb, header, rows) { [header].concat(rows).forEach((r, ri) => r.forEach((v, ci) => { tb.rows[ri].cells[ci].value = v; })); }
  // cols: [{ w, bold, align, star }]；紫底白字表头、白底正文
  function styleTable(tb, cols, size, rowHeight, headHeight) {
    tb.cellRange().fontName = FONT.reg;
    tb.cellRange().fontSize = size || 15;
    tb.cellRange().verticalAlignment = 'center';
    tb.cellRange().alignment = 'left';
    tb.rows[0].backgroundColor = TH_FILL; tb.rows[0].textColor = WHITE;
    tb.rows[0].fontName = FONT.bold; tb.rows[0].alignment = 'center'; tb.rows[0].height = headHeight || 42;
    for (let r = 1; r < tb.rowCount(); r++) { tb.rows[r].backgroundColor = WHITE; if (rowHeight) tb.rows[r].height = rowHeight; }
    cols.forEach((c, ci) => {
      tb.columns[ci].width = c.w;
      if (c.bold) tb.columns[ci].fontName = FONT.bold;
      if (c.align) tb.columns[ci].alignment = c.align;
      if (c.star) { tb.columns[ci].fontName = FONT.bold; tb.columns[ci].textColor = GOLD; tb.columns[ci].alignment = 'center'; }
    });
  }
  // 一次性把表格改好：行数/内容/位置/列宽/样式；可选 zebra / row_fills / col0_purple / status_col
  function redoTable(slide, spec, size) {
    const tb = slide.tables[0];
    try { tb.cellRange().unmerge(); } catch (e) {}
    try { tb.cellRange().textWrap = true; } catch (e) {}
    fitRows(tb, spec.rows.length + 1);
    fillTable(tb, spec.header, spec.rows);
    tb.position = { x: spec.x, y: spec.y };
    const widths = spec.col_widths || [];
    styleTable(tb, widths.map((w, ci) => ({ w: w, bold: (spec.col_bold || []).indexOf(ci) >= 0, align: (spec.col_align || {})[String(ci)], star: spec.star_col === ci })),
      size || spec.font_size || 15, spec.row_height || 44, spec.head_height);
    const nRows = tb.rowCount();
    const rowFills = spec.row_fills || null;
    for (let r = 1; r < nRows; r++) {
      if (rowFills && rowFills[r - 1]) {
        const rf = rowFills[r - 1];
        if (rf === 'purple') tb.rows[r].backgroundColor = PURPLE_SOFT;
        else if (rf === 'gray') tb.rows[r].backgroundColor = GRAY_SOFT;
        else if (Array.isArray(rf)) tb.rows[r].backgroundColor = rf;
      } else if (spec.zebra && r % 2 === 0) {
        tb.rows[r].backgroundColor = ZEBRA_FILL;
      }
      if (spec.status_col !== undefined) {
        const cell = tb.rows[r].cells[spec.status_col];
        const v = String(cell.value() || '').trim();
        if (v === '做') { cell.textColor = PURPLE; cell.fontName = FONT.bold; }
        else if (v === '不做') { cell.textColor = GRAY; cell.fontName = FONT.bold; }
      }
      if (spec.col0_purple) {
        tb.rows[r].cells[0].textColor = PURPLE;
        tb.rows[r].cells[0].fontName = FONT.bold;
      }
    }
    return tb;
  }

  return {
    FONT: FONT, DARK: DARK, INK: INK, GRAY: GRAY, WHITE: WHITE, TH_FILL: TH_FILL, GOLD: GOLD, PURPLE: PURPLE,
    PURPLE_SOFT: PURPLE_SOFT, GRAY_SOFT: GRAY_SOFT, ZEBRA_FILL: ZEBRA_FILL, GRID: GRID, SZ: SZ, BASE: BASE,
    abs: abs, exists: exists, item: item, estWidth: estWidth, estLines: estLines, listH: listH,
    settle: settle, unskipAll: unskipAll, exportPdf: exportPdf, exportPptx: exportPptx, exportImages: exportImages,
    shrinkToFit: shrinkToFit, longestLine: longestLine, setTransition: setTransition, applyTransitions: applyTransitions,
    setLines: setLines, style: style, setPlain: setPlain, setBold: setBold, setTitle: setTitle, setPageTitle: setPageTitle,
    lockTextBox: lockTextBox, centerOn: centerOn, setBlock: setBlock, paintStars: paintStars,
    newTextItem: newTextItem, addText: addText, addLogo: addLogo, addLogoSmart: addLogoSmart, placeLogoRow: placeLogoRow,
    addImage: addImage, place: place, deleteAll: deleteAll, deleteTexts: deleteTexts, framed: framed,
    fitRows: fitRows, fillTable: fillTable, styleTable: styleTable, redoTable: redoTable
  };
})
