// 静态服务器，无依赖。localhost 用 http；手机等局域网设备用 https（摄像头权限要求）。
import http from 'node:http'; import https from 'node:https'; import os from 'node:os';
import { readFile, mkdir } from 'node:fs/promises'; import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, 'web'), P = +process.env.PORT || 8765;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };
const handler = async (q, r) => {
  try {
    const u = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = path.join(root, u === '/' ? 'index.html' : u);
    if (!f.startsWith(root + path.sep)) throw 0;
    const b = await readFile(f), big = /\.(wasm|task)$/.test(f);
    r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'content-length': b.length, 'cache-control': big ? 'max-age=604800' : 'no-cache' });
    r.end(b);
  } catch { r.writeHead(404); r.end('404'); }
};
http.createServer(handler).listen(P, '127.0.0.1', () => console.log(`本机打开：http://localhost:${P}`));
if (process.argv.includes('--lan')) {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
  const dir = path.join(here, '.cert'), key = path.join(dir, 'key.pem'), crt = path.join(dir, 'cert.pem');
  try { // 换了网络或过期就重新生成
    const c = new X509Certificate(await readFile(crt)); if (Date.parse(c.validTo) < Date.now() || !ips.every(i => c.checkIP(i))) throw 0;
  } catch {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '800', '-keyout', key, '-out', crt, '-subj', '/CN=badminton-coach', '-addext', 'subjectAltName=' + ['DNS:localhost', ...ips.map(i => 'IP:' + i)].join(',')], { stdio: 'ignore' });
  }
  https.createServer({ key: await readFile(key), cert: await readFile(crt) }, handler).listen(P + 1, '0.0.0.0', () => ips.forEach(i => console.log(`同一 Wi-Fi 的设备打开：https://${i}:${P + 1}`)));
}
