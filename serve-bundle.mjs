// 光唤醒 · 手机下载服务
// 用途：把 Termux 安装包 (bslamp2-termux.tar.gz) 提供给同一 Wi-Fi 下的手机下载。
// 无依赖，只用 Node 内置模块。只暴露当前目录里的 *.tar.gz / *.zip / *.apk。
import { createServer } from 'node:http';
import { readdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const arg = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const DIR = path.resolve(arg('--dir', path.dirname(fileURLToPath(import.meta.url))));
const PORT = Number(arg('--port', 8790));
const HOST = arg('--host', '0.0.0.0');
const ALLOWED = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(tar\.gz|zip|apk)$/i;

const page = (files) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>光唤醒 · 手机下载</title>
<style>
 body{margin:0;background:#0f1320;color:#eef2fb;font-family:system-ui,"Microsoft YaHei",sans-serif;padding:28px 18px}
 h1{font-size:24px;margin:0 0 6px} .sub{color:#8b96b3;font-size:14px;margin:0 0 22px}
 a.card{display:block;background:#171d2e;border:1px solid #2a3350;border-radius:14px;padding:18px;text-decoration:none;color:#eef2fb;margin:0 0 12px}
 a.card b{display:block;font-size:16px;margin-bottom:4px} a.card span{color:#ffb454;font-size:14px}
 .tip{color:#8b96b3;font-size:13px;line-height:1.7;margin-top:22px;background:#171d2e;border:1px solid #2a3350;border-radius:12px;padding:14px}
 code{background:#10162a;border-radius:6px;padding:2px 6px;color:#ffd9a0}
</style></head><body>
<h1>光唤醒 · 手机下载</h1>
<p class="sub">点下面的文件下载到手机（保持电脑这个窗口开着）</p>
${files.map(f => `<a class="card" href="/files/${encodeURIComponent(f.name)}?v=${f.mtimeMs}"><b>${f.name}</b><span>${(f.size / 1024).toFixed(0)} KB · ${new Date(f.mtimeMs).toLocaleString('zh-CN', { hour12: false })} · 点击下载</span></a>`).join('\n') || '<p class="sub">目录里没有可下载的安装包。</p>'}
<div class="tip">
 <b>Termux 里直接下载（不用浏览器）：</b><br>
 <code>curl -O http://${lanAddress()}:${PORT}/files/<i>文件名</i></code><br>
 <b>USB 拷贝也可以用：</b>手机连电脑选「传输文件」，把文件拷到手机的 Download 文件夹。
</div></body></html>`;

function lanAddress() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) for (const n of list || []) {
    if (n.family === 'IPv4' && !n.internal) return n.address;
  }
  return '127.0.0.1';
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const names = (await readdir(DIR)).filter(n => ALLOWED.test(n));
      const files = [];
      for (const name of names) {
        const st = await stat(path.join(DIR, name));
        if (st.isFile()) files.push({ name, size: st.size, mtimeMs: st.mtimeMs });
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(page(files));
      return;
    }
    const m = url.pathname.match(/^\/files\/([^/]+)$/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      if (!ALLOWED.test(name)) { res.writeHead(403); res.end('forbidden'); return; }
      const file = path.join(DIR, name);
      const st = await stat(file);
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': st.size,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        'cache-control': 'no-store',
      });
      createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500); res.end('error');
  }
});

server.listen(PORT, HOST, () => {
  console.log('光唤醒 · 手机下载服务已启动（保持这个窗口开着，用完关掉即可）');
  console.log(`  电脑本机： http://127.0.0.1:${PORT}/`);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) for (const n of list || []) {
    if (n.family === 'IPv4' && !n.internal) console.log(`  手机/同一 Wi-Fi： http://${n.address}:${PORT}/`);
  }
  console.log('  手机浏览器打开上面的网址，点 bslamp2-termux.tar.gz 下载。');
});
