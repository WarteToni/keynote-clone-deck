#!/usr/bin/env osascript -l JavaScript
// probe_windows.js —— 只读：列出屏幕上的窗口（判断是否有系统弹窗挡住 Keynote）
ObjC.import('CoreGraphics');
ObjC.import('Foundation');
function run() {
  const opts = $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements;
  const list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo(opts, $.kCGNullWindowID));
  const n = list.count;
  const out = [];
  const owners = {};
  for (let i = 0; i < n; i++) {
    const w = list.objectAtIndex(i);
    const owner = String(ObjC.unwrap(w.objectForKey('kCGWindowOwnerName')));
    owners[owner] = (owners[owner] || 0) + 1;
    if (!/Keynote|UserNotificationCenter|SecurityAgent|tccd|CoreServicesUIAgent|Notification|ControlCenter/i.test(owner)) continue;
    let name = '';
    try { name = String(ObjC.unwrap(w.objectForKey('kCGWindowName'))); } catch (e) {}
    let bounds = '';
    try { const b = w.objectForKey('kCGWindowBounds'); bounds = [b.objectForKey('X'), b.objectForKey('Y'), b.objectForKey('Width'), b.object(forKey = 'kCGWindowBounds')]; } catch (e) {}
    try { const b = w.objectForKey('kCGWindowBounds'); bounds = JSON.stringify({ x: ObjC.unwrap(b.objectForKey('X')), y: ObjC.unwrap(b.objectForKey('Y')), w: ObjC.unwrap(b.objectForKey('Width')), h: ObjC.unwrap(b.objectForKey('Height')) }); } catch (e) {}
    out.push({ owner: owner, layer: ObjC.unwrap(w.objectForKey('kCGWindowLayer')), name: name, bounds: bounds });
  }
  console.log('屏幕窗口总数: ' + n);
  console.log('按属主: ' + JSON.stringify(owners));
  console.log(JSON.stringify(out, null, 1));
}
