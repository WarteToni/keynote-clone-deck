#!/usr/bin/env osascript -l JavaScript
// analyze_deck.js —— 只读分析：打开旧报告副本，逐页导出对象清单（位置/尺寸/文字/字体/字号/颜色）+ 整份 PDF
// 用法：osascript -l JavaScript analyze_deck.js <.key 副本路径> <输出 JSON> <输出 PDF>
ObjC.import('Foundation');
function run(argv) {
  const keyPath = argv[0], outJson = argv[1], outPdf = argv[2];
  const fm = $.NSFileManager.defaultManager;
  const app = Application('com.apple.Keynote');
  app.includeStandardAdditions = true;
  const docName = keyPath.split('/').pop().replace(/\.key$/, '');
  const J = v => { try { return JSON.parse(JSON.stringify(v, null, 0)); } catch (e) { return 'ERR'; } };
  const hex = c => { try { const v = c.map(x => Math.round((x <= 1 ? x : x / 65535) * 255)); return '#' + v.map(x => ('0' + x.toString(16)).join('').slice(-2)).join('').toUpperCase(); } catch (e) { return null; } };
  const describe = (it, depth) => {
    const p = it.properties();
    const rec = { cls: String(p.pcls || ''), pos: p.position ? [Math.round(p.position.x), Math.round(p.position.y)] : null, size: p.width !== undefined ? [Math.round(p.width), Math.round(p.height)] : null };
    const txt = String(p.objectText || '');
    if (txt) {
      rec.text = txt.slice(0, 160);
      rec.paras = txt.split('\n').length;
      try { const t = it.objectText; rec.style = { font: t.font(), size: t.size(), color: hex(t.color()) }; } catch (e) {}
      try { rec.paraStyles = it.objectText.paragraphs().slice(0, 4).map(pa => { try { return { f: pa.font(), s: pa.size(), c: hex(pa.color()), n: pa.characters().length }; } catch (e) { return null; } }); } catch (e) {}
    }
    if (rec.cls === 'group' && depth < 3) { try { rec.children = it.iWorkItems().map(c => describe(c, depth + 1)); } catch (e) { rec.childrenErr = String(e).slice(0, 60); } }
    if (rec.cls === 'table') { try { rec.table = { rows: it.rowCount(), cols: it.columnCount(), hdr: it.headerRowCount() }; const r0 = it.rows[0]; try { rec.headerFill = hex(r0.backgroundColor()); rec.headerText = hex(r0.textColor()); rec.headerFont = { f: r0.fontName(), s: r0.fontSize() }; } catch (e) {} try { rec.bodyFont = { f: it.cellRange().fontName(), s: it.cellRange().fontSize() }; } catch (e) {} } catch (e) {} }
    return rec;
  };
  app.open(Path(keyPath));
  let d = null;
  for (let i = 0; i < 120 && !d; i++) { delay(0.5); d = app.documents().filter(x => x.name() === docName)[0]; }
  if (!d) throw new Error('60 秒内没有打开文稿 ' + docName);
  for (let i = 0; i < 60 && d.slides().length === 0; i++) delay(0.5);
  const out = { name: d.name(), size: [d.width(), d.height()], slides: [] };
  const layouts = d.slideLayouts();
  const layoutName = l => { try { return l.name(); } catch (e) { return '?'; } };
  for (let i = 0; i < d.slides().length; i++) {
    const s = d.slides[i];
    const rec = { n: i + 1, layout: layoutName(s.baseLayout()), items: [] };
    for (const els of ['textItems', 'shapes', 'images', 'tables', 'groups', 'lines', 'movies']) {
      let arr = [];
      try { arr = s[els](); } catch (e) { continue; }
      arr.forEach(it => { try { const r = describe(it, 0); r.el = els; rec.items.push(r); } catch (e) { rec.items.push({ el: els, err: String(e).slice(0, 80) }); } });
    }
    out.slides.push(rec);
    console.log('slide ' + rec.n + ' [' + rec.layout + '] items=' + rec.items.length);
  }
  const str = $.NSString.stringWithUTF8String(JSON.stringify(out, null, 1));
  str.writeToFileAtomicallyEncodingError(outJson, true, $.NSUTF8StringEncoding, $());
  if (fm.fileExistsAtPath(outPdf)) fm.removeItemAtPathError(outPdf, $());
  d.export({ to: Path(outPdf), as: 'PDF', withProperties: { PDFImageQuality: 'Good', skippedSlides: false } });
  d.close({ saving: 'no' });
  return 'done: ' + out.slides.length + ' slides';
}
