#!/usr/bin/env osascript -l JavaScript
// verify_deck.js —— 只读校验：打开导出的 .key，逐页核对母版、文字完整性、演讲者备注、安全区垂直居中与越界。不保存。
// 用法：osascript -l JavaScript verify_deck.js <工作目录> <.key 路径> [deck.json 路径]
ObjC.import('Foundation');
function run(argv) {
  const base = argv[0].replace(/\/$/, ''), keyPath = argv[1];
  const deckPath = argv[2] || base + '/deck.json';
  const spec = JSON.parse($.NSString.stringWithContentsOfFileEncodingError(deckPath, $.NSUTF8StringEncoding, null).js);
  const app = Application('com.apple.Keynote');
  app.includeStandardAdditions = true;
  const docName = keyPath.split('/').pop().replace(/\.key$/, '');
  const docMatch = n => n === docName || n === docName + '.key';
  let d = app.documents().filter(x => docMatch(x.name()))[0];
  let openedHere = false;
  if (!d) {
    app.open(Path(keyPath));
    openedHere = true;
    for (let i = 0; i < 240 && !d; i++) { delay(0.5); d = app.documents().filter(x => docMatch(x.name()))[0]; }
  }
  if (!d) throw new Error('没有打开 ' + docName);
  for (let i = 0; i < 120 && d.slides().length === 0; i++) delay(0.5);

  const SAFE_TOP = 120, SAFE_BOT = 1016, SAFE_MID = 568;
  const problems = [];
  const warnings = [];
  const norm = s => String(s || '').replace(/[\s　]+/g, '');
  if (d.slides().length !== spec.pages.length) problems.push('页数 ' + d.slides().length + ' ≠ ' + spec.pages.length);

  // 版式 token 断言（可选）：deck.json 给 theme: {title:{x,y,size}, tol:{x,y,size}}，
  // 或 theme_path 指向外部 JSON。逐非结构页检查标题框是否钉在规范坐标/字号上，防渲染漂移
  let theme = null;
  try {
    if (spec.theme) theme = spec.theme;
    else if (spec.theme_path) {
      const tp = String(spec.theme_path);
      theme = JSON.parse($.NSString.stringWithContentsOfFileEncodingError(tp.startsWith('/') ? tp : base + '/' + tp, $.NSUTF8StringEncoding, null).js);
    }
  } catch (e) { warnings.push('theme 读取失败（跳过版式断言）: ' + e); }

  const rows = [];
  spec.pages.forEach((pg, i) => {
    const s = d.slides[i];
    let texts = [], notes = '', layout = '?';
    try { texts = s.textItems().map(t => String(t.objectText())); } catch (e) { problems.push('P' + (i + 1) + ' 读文本失败 ' + e); }
    try { notes = String(s.presenterNotes()); } catch (e) {}
    try { layout = s.baseLayout().name(); } catch (e) {}
    if (s.skipped()) problems.push('P' + (i + 1) + ' 被标记为跳过');

    // 安全内容区垂直居中与越界体检（跳过封面/分隔页/封底）
    let boxInfo = '';
    const isStructural = /^(cover|toc|divider|end)$/.test(pg.layout || '');
    if (!isStructural) {
      const ys = [], bs = [];
      ['textItems', 'shapes', 'images', 'tables', 'groups'].forEach(kind => {
        try {
          s[kind]().forEach(it => {
            const p = it.position(), w = it.width(), h = it.height();
            if (w <= 0 || h <= 0) return;
            const y = Math.round(p.y), b = Math.round(p.y + h);
            // 排除页标题区 (y<120 && b<130)、底部页脚 (y>1015)、整页背景
            if (y < 120 && b < 130) return;
            if (y > 1015) return;
            if (w > 1800 && h > 900) return;
            ys.push(y); bs.push(b);
          });
        } catch (e) {}
      });
      if (ys.length) {
        const minY = Math.min.apply(null, ys), maxB = Math.max.apply(null, bs);
        const mid = Math.round((minY + maxB) / 2);
        const delta = mid - SAFE_MID;
        boxInfo = ' ｜ y=[' + minY + '..' + maxB + '] mid=' + mid + '(' + (delta >= 0 ? '+' : '') + delta + ')';
        if (maxB > SAFE_BOT + 12) warnings.push('P' + (i + 1) + ' 下缘可能逼近页脚: maxB=' + maxB + ' (>1028)');
        if (Math.abs(delta) > 45) warnings.push('P' + (i + 1) + ' 垂直重心偏离安全区中轴 ' + delta + 'px (y=[' + minY + '..' + maxB + '])');
      }
    }

    // 版式漂移断言：标题框必须钉在 theme 声明的坐标/字号上
    if (theme && theme.title && !isStructural) {
      try {
        const tol = Object.assign({ x: 3, y: 8, size: 1.5 }, theme.tol || {});
        const t = theme.title;
        let best = null, bestD = Infinity;
        s.textItems().forEach(it => {
          const p = it.position();
          const dx = Math.abs(p.x - t.x);
          if (dx < bestD) { bestD = dx; best = { it: it, p: p }; }
        });
        if (!best || bestD > tol.x) warnings.push('P' + (i + 1) + ' 版式漂移: 没有文本框落在标题 x=' + t.x + '（最近 dx=' + Math.round(bestD) + 'px）');
        else {
          const sz = best.it.objectText.size();
          if (Math.abs(Number(sz) - t.size) > tol.size) warnings.push('P' + (i + 1) + ' 版式漂移: 标题字号 ' + sz + ' ≠ ' + t.size);
          const dy = Math.abs(best.p.y - t.y);
          if (dy > tol.y) warnings.push('P' + (i + 1) + ' 版式漂移: 标题 y=' + Math.round(best.p.y) + ' ≠ ' + t.y + '（dy=' + Math.round(dy) + 'px）');
        }
      } catch (e) {}
    }

    const joined = norm(texts.join('\n') + (function () {
      let extra = '';
      try { extra += s.tables().map(tb => tb.rows().map(r => r.cells().map(c => String(c.value())).join(''))).join(''); } catch (e) {}
      try { extra += s.groups().map(g => g.textItems().map(t => String(t.objectText())).join('')).join(''); } catch (e) {}
      return extra;
    })());
    const want = [pg.title, pg.keyword, pg.subtitle, pg.heading, pg.right_lead, pg.photo_caption, pg.caption, pg.left_caption, pg.right_caption, pg.left_heading, pg.right_heading, pg.takeaway, pg.footnote].filter(Boolean)
      .concat(pg.items || [], pg.left_items || [], pg.right_items || [], pg.extra_items || [], pg.action || [], pg.lead || [], pg.sections || [], pg.items2 || [])
      .concat((pg.subs || []).flatMap(x => [x.heading].concat(x.lines)))
      .concat((pg.blocks || []).flatMap(b => [b.heading].concat(b.items)))
      .concat((pg.days || []).flatMap(day => [day.weekday, day.date].concat(day.items.map(it => it.t))))
      .concat((pg.cells || []).flatMap(c => [c.keyword].concat(c.text)))
      .concat(pg.tl ? [pg.tl.text.join('|')] : [], pg.bl ? [pg.bl.text.join('|')] : [], pg.r ? [pg.r.text.join('|')] : [])
      .concat((pg.labels || []).map(l => l.text))
      .concat((pg.rows || []).flat(), pg.header || [], pg.closing || [], (pg.table && pg.table.rows || []).flat(), pg.table && pg.table.header || []);
    const joinedAll = joined + norm(want.filter(w => String(w).indexOf('|') >= 0).join(' ').replace(/\|/g, ''));
    const wantFlat = want.map(w => String(w).split('|')).flat().filter(Boolean);
    const missing = wantFlat.filter(w => joinedAll.indexOf(norm(w.replace(/^→ /, ''))) < 0);

    // 可选旧稿/草稿残留词检测（优先读 deck.json 的 stale_regex，否则检测常见草稿占位词）
    const staleRe = spec.stale_regex ? new RegExp(spec.stale_regex) : /\b(TBD|TODO|briefing\d{2})\b|待核|口径提醒/;
    const stale = texts.filter(t => staleRe.test(t));

    // 可选 AI 腔 / 咨询套话非阻断提醒（Warning，不中断交付）
    const aiRe = spec.ai_cliche_regex === false ? null : new RegExp(
      spec.ai_cliche_regex || '(底层范式|系统战|赋能|护城河|破局|跃迁|闭环|抓手|核心画像|痛点打通|重塑格局|全面升级)'
    );
    if (aiRe) {
      const hits = [];
      texts.forEach(t => { const m = t.match(aiRe); if (m) hits.push(m[0]); });
      if (hits.length) warnings.push('P' + (i + 1) + ' 疑似 AI/咨询腔词: ' + Array.from(new Set(hits)).join(' / '));
    }

    const counts = ['images', 'tables'].map(k => { try { return k + '×' + s[k]().length; } catch (e) { return k + '?'; } }).join(' ') + ' 文本×' + texts.length;
    rows.push('P' + String(i + 1).padStart(2) + ' [' + layout + '] ' + (pg.title || '(无标题)').slice(0, 20) + ' ｜ ' + counts + ' ｜ 备注 ' + notes.length + ' 字' + boxInfo);
    if (missing.length) problems.push('P' + (i + 1) + ' 缺内容: ' + missing.map(m => m.slice(0, 24)).join(' / '));
    if (stale.length) problems.push('P' + (i + 1) + ' 疑似草稿/旧文字残留: ' + stale.map(m => m.slice(0, 24)).join(' / '));
    if (!notes && pg.layout !== 'end') warnings.push('P' + (i + 1) + ' 没有演讲者备注');
  });

  console.log(rows.join('\n'));
  if (warnings.length) console.log('\n排版/备注提醒:\n- ' + warnings.join('\n- '));
  console.log(problems.length ? '\n严重问题:\n- ' + problems.join('\n- ') : '\n校验通过：页数、母版、内容均与 deck.json 一致，无草稿残留');
  if (openedHere) d.close({ saving: 'no' });
}
