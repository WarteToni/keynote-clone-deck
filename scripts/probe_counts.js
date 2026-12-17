// probe_counts.js —— 只读：打印中间文件每页的对象数，验证克隆是否干净
ObjC.import('Foundation');
function run(argv) {
  const base = argv[0].replace(/\/$/, '');
  const app = Application('com.apple.Keynote');
  app.includeStandardAdditions = true;
  const docName = argv[1] || 'base';
  const keyPath = argv[2] ? (argv[2].startsWith('/') ? argv[2] : base + '/.ref/' + argv[2]) : base + '/.ref/base.key';
  const docMatch = n => n === docName || n === docName + '.key';
  let d = app.documents().filter(x => docMatch(x.name()))[0];
  if (!d) { app.open(Path(keyPath)); for (let i = 0; i < 240 && !d; i++) { delay(0.5); d = app.documents().filter(x => docMatch(x.name()))[0]; } }
  if (!d) throw new Error('没有打开 ' + docName);
  const out = [];
  d.slides().forEach((s, i) => {
    const c = k => { try { return s[k]().length; } catch (e) { return '?'; } };
    out.push('P' + (i + 1) + ': texts ' + c('textItems') + ' / imgs ' + c('images') + ' / tables ' + c('tables') + ' / groups ' + c('groups') + ' / shapes ' + c('shapes'));
  });
  return out.join('\n');
}
