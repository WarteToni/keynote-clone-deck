#!/usr/bin/env osascript -l JavaScript
// kn_edit.js —— Live Polish：对"正在 Keynote 里打开的文稿"做细节级定点修改（保留原样式）
// 场景：用户盯着一页说"把这句改成 XX / 把这个数字更新成最新的 / 给这页加个 magic move"
// 安全模型：任何改动（set/notes/transition）前自动 save + 时间戳备份到文稿同目录 .backups/；
//           只操作最前面的文稿，绝不 close other documents。
// 配合 AI 使用：show 导出当页 PNG → AI 用 Read 看图定位 → set 定点改字 → 自动截图回验。
// 用法（页码缺省=用户正在看的当前页；选择器 = list 里的序号 / "sel"=当前选中对象 / 文字包含匹配）：
//   context                                    ★一条命令拿到全部现场：最前文稿/当前页/选中对象/当页截图（AI 自动定位的入口）
//   status                                     文稿/页数/当前页/当前选中
//   show   [页码]                              导出该页 PNG，返回路径
//   list   [页码]                              列出该页对象：序号/类型/位置/尺寸/文字摘要
//   get    <页码> <选择器>                      打印匹配文本框完整内容与样式
//   set    <页码> <选择器> <新文字> [--fit] [--width N] [--size N] [--bold]
//   set    sel <新文字> [...]                   ★直接改"用户当前选中"的框（页码自动取当前页）
//   notes  <页码> <备注文字>                    写演讲者备注
//   transition <页码|all> <effect> [duration]   如: transition 5 "magic move" 0.8 / transition all dissolve
//   pptx   <输出路径>                           前文稿导出 PPTX（Keynote 原生转换）
//   任意命令可加 --doc <名称子串> 指定文稿（多文稿同时打开时必加！缺省=最前面的文稿）
ObjC.import('Foundation');

function run(argv) {
  const app = Application('com.apple.Keynote');
  app.includeStandardAdditions = true;
  const fm = $.NSFileManager.defaultManager;
  const cmd = String(argv[0] || 'status');
  let docSel = null;
  const di = argv.indexOf('--doc');
  if (di >= 0 && argv[di + 1] !== undefined) { docSel = String(argv[di + 1]); }
  if (!app.running() || app.documents().length === 0) throw new Error('Keynote 没有打开的文稿。先在 Keynote 里打开要改的文件。');
  let d;
  if (docSel) {
    const hits = app.documents().filter(x => { const n = String(x.name()); return n.indexOf(docSel) >= 0 || n.replace(/\.key$/, '').indexOf(docSel) >= 0; });
    if (!hits.length) throw new Error('没有名称包含 "' + docSel + '" 的打开文稿。当前打开: ' + app.documents().map(x => String(x.name())).join(' / '));
    if (hits.length > 1) throw new Error('"' + docSel + '" 匹配到多个文稿: ' + hits.map(x => String(x.name())).join(' / ') + '，请用更长的子串');
    d = hits[0];
  } else {
    d = app.documents[0];                        // 注意：此 app 没有 frontDocument()，document 1 = 最前面的文稿
  }
  const docName = String(d.name());
  const nSlides = d.slides().length;
  // documents[0] 是晚绑定的 specifier，脚本中途文稿顺序可能变化——所有文稿级标量在此一次性快照
  function readDocPath(doc) {
    try { const p = doc.path(); if (p && String(p)) return String(p); } catch (e) {}
    try { const f = doc.file(); if (f) { const s = String(f).replace(/^file:\/\//, '').replace(/%20/g, ' '); if (s) return decodeURIComponent(s); } } catch (e) {}
    return null;
  }
  const DOC_PATH = readDocPath(d);

  // ── 小工具（与 kn_core.js 同源逻辑的精简拷贝；改核心算法时两处同步）──
  const estWidth = (str, size) => { let u = 0; for (const ch of String(str)) u += /[⺀-鿿豈-﫿＀-￯]/.test(ch) ? 1 : 0.55; return u * size; };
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
    const h1 = box.height();
    let lo = Math.max(24, Math.round(est * 0.5)), hi = probe;
    while (hi - lo > 2) {
      const mid = Math.round((lo + hi) / 2);
      box.width = mid;
      if (box.height() > h1) lo = mid; else hi = mid;
    }
    box.width = hi;
    box.position = origP;
    if (String(box.objectText()) !== txt || hi < est * 0.55 || hi > est * 2.5 + 160) {
      box.width = origW; box.position = origP;
      return { fitted: false, w: origW, reason: '结果越界或文字变动，已回滚' };
    }
    return { fitted: true, w: hi, h: box.height() };
  }
  const boldify = f => { if (!f) return null; if (/bold/i.test(f)) return f; if (/medium|_Med/i.test(f)) return f.replace(/Medium|_Med/g, 'Bold'); return f + '_Bold'; };

  // ── 文稿/页面工具 ────────────────────────────────────────
  const curNum = () => { try { return d.currentSlide().slideNumber(); } catch (e) { return 1; } };
  const slideAt = n => { const i = Math.round(Number(n)) - 1; if (!(i >= 0 && i < nSlides)) throw new Error('页码越界: ' + n + '（共 ' + nSlides + ' 页）'); return d.slides[i]; };
  const pageArg = a => (a === undefined || a === '' || String(a) === 'current') ? curNum() : Number(a);
  function backup() {
    try { d.save(); } catch (e) {}                     // 先把自动保存状态落盘，备份才是完整的
    const p = DOC_PATH;
    const dir = p ? p.split('/').slice(0, -1).join('/') + '/.backups' : '/tmp/kn_edit_backups';
    try { fm.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(dir, true, $(), $()); } catch (e) {}
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const dest = dir + '/' + docName.replace(/\.key$/, '') + '.' + ts + '.key';
    if (!p) return '(文稿未保存到磁盘，跳过备份)';
    try { fm.copyItemAtPathToPathError(p, dest, $()); } catch (e) { return '(备份失败，改动已继续: ' + e + ')'; }
    return dest;
  }
  // 导出某页 PNG（不改动文稿：skippedSlides=true 连跳过页也导，页序不错位）
  // 注意：目标目录必须不存在 Keynote 才肯导，且不能嵌套在缺失的父目录下（sandbox 扩展按直接父目录申请权限）；
  // JXA 桥对 imageFormat 枚举可能报 "Can't convert types"，带参失败就降级省略
  function showPage(n) {
    const dir = '/tmp/kn_edit_show_' + docName.replace(/[^\w一-龥.-]/g, '_');
    try { fm.removeItemAtPathError(dir, $()); } catch (e) {}
    let ok = false;
    try { d.export({ to: Path(dir), as: 'slide images', withProperties: { imageFormat: 'PNG', skippedSlides: true } }); ok = true; } catch (e) {}
    if (!ok) { try { d.export({ to: Path(dir), as: 'slide images', withProperties: { skippedSlides: true } }); } catch (e) {} }
    for (let k = 0; k < 30; k++) { try { if (fm.contentsOfDirectoryAtPathError(dir, $()).count > 0) break; } catch (e) {} delay(1); }
    const arr = fm.contentsOfDirectoryAtPathError(dir, $());
    const files = [];
    for (let i = 0; i < arr.count; i++) files.push(String(ObjC.unwrap(arr.objectAtIndex(i))));
    const withNum = files.map(f => { const m = f.match(/(\d+)\.(png|jpe?g|tiff)$/i); return m ? { f: f, n: Number(m[1]) } : null; }).filter(Boolean);
    let hit = null;
    if (withNum.length === files.length && withNum.length) hit = withNum.find(x => x.n === n) || withNum.find(x => x.n === n - 1);
    if (!hit) { const sorted = files.sort(); if (sorted[n - 1]) hit = { f: sorted[n - 1] }; }
    if (!hit) throw new Error('导出的图片里没找到第 ' + n + ' 页（目录: ' + dir + '，文件: ' + files.join(', ') + '）');
    return dir + '/' + hit.f;
  }
  function styleOf(it) {
    const o = {};
    try { o.font = it.objectText.font(); } catch (e) {}
    try { o.size = it.objectText.size(); } catch (e) {}
    try { const c = it.objectText.color(); if (c) o.color = c.map(x => Math.round(x / 257)); } catch (e) {}
    return o;
  }
  // 选择器：'#N'=list 里的序号；'sel'=当前选中；其他=文字包含匹配（必须唯一）
  function pickTextItem(s, sel) {
    if (sel === undefined || sel === null || String(sel) === '') throw new Error('缺选择器。用法: <命令> <页码> <#序号|"文字片段"|sel>（zsh 里 # 开头要加引号 \'#3\'）');
    const items = s.textItems();
    sel = String(sel).replace(/^#/, '');
    if (sel === 'sel') {
      const sa = d.selection();
      if (!sa || !sa.length) throw new Error('当前没有选中对象。先在 Keynote 里点一下目标文本框，再跑一次。');
      const t = sa.filter(x => { try { return x.objectText !== undefined && x.objectText() !== undefined; } catch (e) { return false; } })[0];
      if (!t) throw new Error('选中的对象不是文本框（选中 ' + sa.length + ' 个对象）。');
      return t;
    }
    if (/^\d+$/.test(sel)) {
      const i = Number(sel);
      if (i >= items.length) throw new Error('序号越界: #' + i + '（本页 ' + items.length + ' 个文本框，先 list 看一眼）');
      return items[i];
    }
    const hits = items.filter(it => String(it.objectText()).indexOf(sel) >= 0);
    if (!hits.length) throw new Error('没有文本框包含 "' + sel + '"。先 list <页码> 看序号。');
    if (hits.length > 1) throw new Error('"' + sel + '" 匹配到 ' + hits.length + ' 个框，用 list 里的序号精确指定:\n' +
      items.map((it, i) => { const t = String(it.objectText()).replace(/\n/g, '⏎'); return hits.indexOf(it) >= 0 ? '  #' + i + ' ← "' + t.slice(0, 40) + '"' : '  #' + i + '   "' + t.slice(0, 24) + '"'; }).join('\n'));
    return hits[0];
  }

  // ── 命令 ─────────────────────────────────────────────────
  // 一条命令拿到全部现场：最前文稿/当前页/选中对象/当页截图 —— AI 用它做"零上下文指令"的自动定位
  if (cmd === 'context') {
    const n = curNum();
    const s = slideAt(n);
    let layout = '?';
    try { layout = s.baseLayout().name(); } catch (e) {}
    const selArr = (function () { try { return d.selection(); } catch (e) { return []; } })();
    const sel = selArr.map(x => {
      try { return { kind: 'text', text: String(x.objectText()).slice(0, 120), pos: (function (p) { return [Math.round(p.x), Math.round(p.y)]; })(x.position()), size: [Math.round(x.width()), Math.round(x.height())] }; } catch (e) {
        try { if (x.rowCount) return { kind: 'table' }; } catch (e2) {}
        try { if (x.file) return { kind: 'image', file: String(x.file()).split('/').pop() }; } catch (e3) {}
        return { kind: 'object' };
      }
    });
    const png = showPage(n);
    return JSON.stringify({
      文稿: docName,
      路径: DOC_PATH || '(未保存)',
      页数: nSlides,
      当前页: n,
      版式: layout,
      选中: sel.length ? sel : '(无——用户没选中任何对象)',
      截图: png,
      下一步: '改选中: set sel "新文字"；改本页某句: set ' + n + ' "旧文字片段" "新文字"；先 Read 截图确认现场'
    }, null, 1);
  }

  if (cmd === 'status') {
    let selDesc = [];
    try {
      selDesc = d.selection().map(x => {
        try { return 'text "' + String(x.objectText()).slice(0, 30) + '"'; } catch (e) {
          try { if (x.rowCount) return 'table'; } catch (e2) {}
          try { if (x.file) return 'image'; } catch (e3) {}
          return 'object';
        }
      });
    } catch (e) {}
    return '文稿: ' + docName + '\n路径: ' + (DOC_PATH || '(未保存)') + '\n页数: ' + nSlides + '，当前页: P' + curNum() +
      '\n选中: ' + (selDesc.length ? selDesc.join(' / ') : '(无)') +
      '\n下一步: list 看对象 → set 改字；配合 show 截图核对';
  }

  if (cmd === 'show') {
    const n = pageArg(argv[1]);
    const png = showPage(n);
    return 'P' + n + ' 预览: ' + png + '（用 Read 打开这张图核对）';
  }

  if (cmd === 'list') {
    const n = pageArg(argv[1]);
    const s = slideAt(n);
    const out = ['P' + n + ' [' + (function () { try { return s.baseLayout().name(); } catch (e) { return '?'; } })() + ']'];
    s.textItems().forEach((it, i) => {
      const p = it.position();
      const t = String(it.objectText()).replace(/\n/g, '⏎');
      out.push('#' + i + ' text  (' + Math.round(p.x) + ',' + Math.round(p.y) + ') ' + Math.round(it.width()) + '×' + Math.round(it.height()) + '  "' + (t.length > 48 ? t.slice(0, 48) + '…' : t) + '"');
    });
    s.images().forEach((it, i) => {
      const p = it.position();
      let f = ''; try { f = String(it.file()).split('/').pop(); } catch (e) {}
      out.push('#' + i + ' image (' + Math.round(p.x) + ',' + Math.round(p.y) + ') ' + Math.round(it.width()) + '×' + Math.round(it.height()) + '  ' + f);
    });
    s.tables().forEach((it, i) => {
      const p = it.position();
      out.push('#' + i + ' table (' + Math.round(p.x) + ',' + Math.round(p.y) + ') ' + it.rowCount() + '行×' + it.columnCount() + '列');
    });
    s.shapes().forEach((it, i) => {
      const p = it.position();
      let t = ''; try { t = String(it.objectText()).replace(/\n/g, '⏎').slice(0, 30); } catch (e) {}
      out.push('#' + i + ' shape (' + Math.round(p.x) + ',' + Math.round(p.y) + ') ' + Math.round(it.width()) + '×' + Math.round(it.height()) + (t ? '  "' + t + '"' : ''));
    });
    s.lines().forEach((it, i) => {
      const p = it.position();
      out.push('#' + i + ' line  (' + Math.round(p.x) + ',' + Math.round(p.y) + ')');
    });
    return out.join('\n') + '\n改字: set ' + n + ' <#序号|文字片段> "新文字" [--fit]';
  }

  if (cmd === 'get') {
    const n = pageArg(argv[1]);
    const it = pickTextItem(slideAt(n), argv[2]);
    const p = it.position();
    return JSON.stringify({ text: String(it.objectText()), pos: [Math.round(p.x), Math.round(p.y)], size: [Math.round(it.width()), Math.round(it.height())], style: styleOf(it) }, null, 1);
  }

  if (cmd === 'set') {
    // 两种形式：set <页码> <选择器> "新文字" ... ｜ set sel "新文字" ...（直接改用户当前选中的框，页码自动取当前页）
    let n, selTok, newText, flagStart;
    if (String(argv[1]) === 'sel') { n = curNum(); selTok = 'sel'; newText = String(argv[2] || ''); flagStart = 3; }
    else { n = pageArg(argv[1]); selTok = argv[2]; newText = String(argv[3] || ''); flagStart = 4; }
    const s = slideAt(n);
    const it = pickTextItem(s, selTok);
    if (!newText) throw new Error('用法: set <页码> <选择器> "新文字" [--fit] [--width N] [--size N] [--bold] ｜ set sel "新文字"');
    const opts = {};
    for (let i = flagStart; i < argv.length; i++) {
      const a = String(argv[i]);
      if (a === '--fit') opts.fit = true;
      else if (a === '--bold') opts.bold = true;
      else if (a === '--width') opts.width = Number(argv[++i]);
      else if (a === '--size') opts.size = Number(argv[++i]);
      else if (a.startsWith('--width=')) opts.width = Number(a.slice(8));
      else if (a.startsWith('--size=')) opts.size = Number(a.slice(7));
    }
    const before = String(it.objectText());
    const oldP = it.position();
    const st = styleOf(it);
    const bk = backup();
    it.objectText = newText;
    try { if (opts.bold && st.font) it.objectText.font = boldify(st.font); else if (st.font) it.objectText.font = st.font; } catch (e) {}
    if (opts.size) st.size = opts.size;
    try { if (st.size) it.objectText.size = st.size; } catch (e) {}
    try { if (st.color) it.objectText.color = st.color; } catch (e) {}
    if (opts.width) it.width = opts.width;
    let fitMsg = '';
    if (opts.fit) {
      const fr = shrinkToFit(it);
      fitMsg = fr.fitted ? '（已收缩贴合文字: ' + Math.round(fr.w) + 'px）' : '（fit 未生效保留原宽: ' + (fr.reason || '?') + '）';
    }
    it.position = { x: oldP.x, y: oldP.y };          // 改字回流会漂移，锁回原位
    const png = showPage(n);
    return '已修改 P' + n + fitMsg + ' ｜ 备份: ' + bk + '\n旧: ' + before.replace(/\n/g, '⏎').slice(0, 60) + '\n新: ' + String(it.objectText()).replace(/\n/g, '⏎') +
      '\n几何: (' + Math.round(it.position().x) + ',' + Math.round(it.position().y) + ') ' + Math.round(it.width()) + '×' + Math.round(it.height()) +
      '\n预览: ' + png + '（用 Read 打开核对，不合适就再 set 或手动撤销）';
  }

  if (cmd === 'notes') {
    const n = pageArg(argv[1]);
    const rest = argv.slice(2);
    const di = rest.indexOf('--doc');
    const text = (di >= 0 ? rest.slice(0, di).concat(rest.slice(di + 2)) : rest).join(' ').trim();
    if (!text) throw new Error('用法: notes <页码> <备注文字>');
    const bk = backup();
    slideAt(n).presenterNotes = text;
    return 'P' + n + ' 备注已写入（' + text.length + ' 字）｜ 备份: ' + bk;
  }

  if (cmd === 'transition') {
    const pagesArg = String(argv[1] || 'current');
    const effect = argv[2] !== undefined ? String(argv[2]) : 'magic move';
    const dur = argv[3] !== undefined ? Number(argv[3]) : 1.0;
    const spec = (effect === 'none' || effect === '无') ? null : { effect: effect, duration: dur };
    const bk = backup();
    const setT = s => {
      if (!spec) s.transitionProperties = { transitionEffect: 'no transition effect' };
      else s.transitionProperties = { transitionEffect: spec.effect, transitionDuration: spec.duration, transitionDelay: 0, automaticTransition: false };
    };
    let applied;
    if (pagesArg === 'all') { d.slides().forEach(setT); applied = '全部 ' + nSlides + ' 页'; }
    else { const ns = pagesArg.split(',').map(x => String(x).trim()).filter(Boolean); ns.forEach(x => setT(slideAt(x))); applied = 'P' + ns.join(',P'); }
    const readBack = (() => { try { const tp = slideAt(pagesArg === 'all' ? 1 : pagesArg.split(',')[0]).transitionProperties(); return String(tp.transitionEffect); } catch (e) { return '?'; } })();
    return '转场已设置: ' + applied + ' → ' + (spec ? effect + ' ' + dur + 's（回读: ' + readBack + '）' : '已清除') + ' ｜ 备份: ' + bk;
  }

  if (cmd === 'pptx') {
    let p = String(argv[1] || '');
    if (!p) throw new Error('用法: pptx <输出.pptx 绝对路径>');
    if (!p.startsWith('/')) { const dp = DOC_PATH; p = (dp ? dp.split('/').slice(0, -1).join('/') : '/tmp') + '/' + p; }
    if (fm.fileExistsAtPath(p)) throw new Error('目标已存在，拒绝覆盖: ' + p);
    for (let k = 0; k < 5; k++) {
      try { d.export({ to: Path(p), as: 'Microsoft PowerPoint' }); } catch (e) {}
      if (fm.fileExistsAtPath(p)) return 'PPTX 已导出: ' + p;
      delay(3);
    }
    throw new Error('PPTX 导出失败: ' + p);
  }

  throw new Error('未知命令 ' + cmd + '。可用: status / show / list / get / set / notes / transition / pptx');
}
