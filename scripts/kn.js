#!/usr/bin/env osascript -l JavaScript
// kn.js —— 渲染器（泛化版）：打开已克隆好的中间文件，按 deck.json 逐页调页型改内容，导出 PDF，另存 .key
// core（公共函数库）与页型分离：core 默认取本 skill 目录，项目可在 scripts/ 里放自己的覆盖版；
// 页型 = 项目 scripts/ 下所有 kn_pages_*.js，每个文件是一个 (function (KN) { return {页型名: fn} })(KN)
// 用法：osascript -l JavaScript kn.js <工作目录> [deck.json] [只渲染页码] [core 目录]
ObjC.import('Foundation');

const BUNDLE = 'com.apple.Keynote';
const OPEN_TRIES = 240, WAIT = 0.5;

function run(argv) {
  const base = argv[0].replace(/\/$/, '');
  const specPath = base + '/' + (argv[1] || 'deck.json');
  const only = String(argv[2] || '').split(',').filter(Boolean).map(Number);
  const coreDir = argv[3] || base + '/scripts';
  const fm = $.NSFileManager.defaultManager;
  const exists = p => fm.fileExistsAtPath(p);
  const read = p => $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null).js;
  const spec = JSON.parse(read(specPath));
  const resolvePath = p => (String(p || '').startsWith('/') ? p : base + '/' + p);
  const srcKey = resolvePath(spec.source_key), outKey = resolvePath(spec.output_key), outPdf = resolvePath(spec.output_pdf);
  if (exists(outKey)) throw new Error('目标文件已存在，拒绝覆盖：' + outKey);
  const app = Application(BUNDLE);
  app.includeStandardAdditions = true;
  const corePath = exists(coreDir + '/kn_core.js') ? coreDir + '/kn_core.js' : argv[3];
  const KN = (new Function('app', 'return (' + read(coreDir + '/kn_core.js').trim().replace(/;\s*$/, '') + ')(app)'))(app);
  KN.BASE.dir = base;
  const RENDER = {};
  const fm2 = $.NSFileManager.defaultManager;
  const scriptsDir = base + '/scripts';
  const pageFiles = (function () { const arr = fm2.contentsOfDirectoryAtPathError(scriptsDir, $()); const names = [];
    for (let i = 0; i < arr.count; i++) names.push(String(ObjC.unwrap(arr.objectAtIndex(i))));
    return names; })().filter(f => /^kn_pages(_.*)?\.js$/.test(f));
  pageFiles.forEach(f => {
    const content = read(scriptsDir + '/' + f).trim().replace(/;\s*$/, '');
    let obj = (new Function('KN', 'return (' + content + ')'))(KN);
    if (typeof obj === 'function') obj = obj(KN);      // 兼容两种写法：自调用 IIFE / 纯函数表达式
    Object.assign(RENDER, obj);
  });
  if (!Object.keys(RENDER).length) throw new Error(scriptsDir + ' 下没有 kn_pages_*.js 页型文件');

  const docName = srcKey.split('/').pop().replace(/\.key$/, '');
  // Keynote 对脚本发的 open 事件有时不回话（-1712）：优先用已打开的文稿
  const docMatch = n => n === docName || n === docName + '.key';
  let d = app.documents().filter(x => docMatch(x.name()))[0];
  if (!d) {
    app.open(Path(srcKey));
    for (let i = 0; i < OPEN_TRIES && !d; i++) { delay(WAIT); d = app.documents().filter(x => docMatch(x.name()))[0]; }
  }
  if (!d) throw new Error('没有打开中间文件 ' + docName);
  KN.settle(d);
  if (d.slides().length !== spec.pages.length) throw new Error('中间文件 ' + d.slides().length + ' 页，规格 ' + spec.pages.length + ' 页，对不上');
  KN.unskipAll(d);

  spec.pages.forEach((pg, i) => {
    if (only.length && only.indexOf(i + 1) < 0) return;
    const fn = RENDER[pg.layout];
    if (!fn) throw new Error('未知版式 ' + pg.layout + '（可用：' + Object.keys(RENDER).join(' ') + '）');
    const s = d.slides[i];
    try { fn(app, s, pg); } catch (e) { throw new Error('P' + (i + 1) + ' ' + pg.layout + ' 页型执行失败: ' + e); }
    try { if (pg.notes) s.presenterNotes = pg.notes; } catch (e) { throw new Error('P' + (i + 1) + ' 写备注失败: ' + e); }
    console.log('P' + (i + 1) + ' ' + pg.layout + ' 完成');
  });

  // 转场（deck.json 的 transitions 字段，可选；先于导出应用，转场会随 .key 保存）
  if (spec.transitions) {
    try { KN.applyTransitions(d, spec.transitions); console.log('转场已应用'); }
    catch (e) { console.log('转场应用失败（不中断）: ' + e); }
  }
  KN.exportPdf(d, outPdf);
  // PPTX（deck.json 的 output_pptx 字段，可选）：Keynote 原生导出
  if (spec.output_pptx) {
    const outPptx = resolvePath(spec.output_pptx);
    if (exists(outPptx)) throw new Error('目标文件已存在，拒绝覆盖：' + outPptx);
    KN.exportPptx(d, outPptx);
    console.log('PPTX: ' + outPptx);
  }
  d.save({ in: Path(outKey) });
  d.close({ saving: 'no' });
  return '完成：' + spec.pages.length + ' 页 → ' + outKey + (spec.output_pptx ? ' + ' + resolvePath(spec.output_pptx) : '');
}
