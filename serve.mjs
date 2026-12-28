// 静态服务器，无依赖。localhost 用 http；手机等局域网设备用 https（摄像头权限要求）。
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { X509Certificate, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, 'web');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// 纯 Node.js 生成自签 X.509 v3 证书（含 SAN），Windows 无需安装 openssl 也能开 --lan
export function createSelfSignedCert(ips = [], days = 365) {
  const derLen = n => {
    if (n < 0x80) return Buffer.from([n]);
    const b = [];
    for (let x = n; x > 0; x >>= 8) b.unshift(x & 0xff);
    return Buffer.from([0x80 | b.length, ...b]);
  };
  const tlv = (tag, ...parts) => {
    const body = Buffer.concat(parts);
    return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
  };
  const seq = (...p) => tlv(0x30, ...p);
  const set = (...p) => tlv(0x31, ...p);
  const oct = b => tlv(0x04, b);
  const bit = (b, unused = 0) => tlv(0x03, Buffer.from([unused]), b);
  const int = buf => {
    let i = 0;
    while (i < buf.length - 1 && buf[i] === 0 && !(buf[i + 1] & 0x80)) i++;
    const s = buf.subarray(i);
    return tlv(0x02, s[0] & 0x80 ? Buffer.concat([Buffer.from([0]), s]) : s);
  };
  const oid = str => {
    const n = str.split('.').map(Number);
    const out = [n[0] * 40 + n[1]];
    for (let i = 2; i < n.length; i++) {
      let v = n[i];
      const g = [v & 0x7f];
      while ((v >>= 7) > 0) g.unshift((v & 0x7f) | 0x80);
      out.push(...g);
    }
    return tlv(0x06, Buffer.from(out));
  };
  const utc = d => {
    const p2 = n => String(n).padStart(2, '0');
    const s = `${p2(d.getUTCFullYear() % 100)}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z`;
    return tlv(0x17, Buffer.from(s, 'ascii'));
  };

  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const algId = seq(oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00])); // sha256WithRSAEncryption
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x01;
  const name = seq(set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from('badminton-coach', 'utf8')))));
  const now = Date.now();
  const validity = seq(utc(new Date(now - 86400_000)), utc(new Date(now + days * 86400_000)));
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const sanEntries = [
    tlv(0x82, Buffer.from('localhost', 'ascii')),
    ...ips
      .filter(ip => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip))
      .map(ip => tlv(0x87, Buffer.from(ip.split('.').map(Number)))),
  ];
  const exts = tlv(
    0xa3,
    seq(
      seq(oid('2.5.29.19'), Buffer.from([0x01, 0x01, 0xff]), oct(seq())), // BasicConstraints CA:FALSE
      seq(oid('2.5.29.15'), Buffer.from([0x01, 0x01, 0xff]), oct(bit(Buffer.from([0xa0]), 5))), // KeyUsage: digitalSignature, keyEncipherment
      seq(oid('2.5.29.37'), oct(seq(oid('1.3.6.1.5.5.7.3.1')))), // EKU: serverAuth
      seq(oid('2.5.29.17'), oct(seq(...sanEntries))), // SAN
    ),
  );
  const tbs = seq(tlv(0xa0, int(Buffer.from([2]))), int(serial), algId, name, validity, name, spki, exts);
  const sig = sign('sha256', tbs, privateKey);
  const der = seq(tbs, algId, bit(sig));
  const pem = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem };
}

export function createHandler(staticRoot = root) {
  const base = path.resolve(staticRoot);
  return async (q, r) => {
    try {
      const u = decodeURIComponent(new URL(q.url, 'http://x').pathname);
      const relPath = u === '/' ? 'index.html' : u.replace(/^\/+/, '');
      const f = path.resolve(base, relPath);
      const rel = path.relative(base, f);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw 0;
      const b = await readFile(f);
      const big = /\.(wasm|task)$/i.test(f);
      r.writeHead(200, {
        'content-type': types[path.extname(f).toLowerCase()] || 'application/octet-stream',
        'content-length': b.length,
        'cache-control': big ? 'max-age=604800' : 'no-cache',
      });
      r.end(q.method === 'HEAD' ? undefined : b);
    } catch {
      r.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      r.end('404');
    }
  };
}

function lanIPs() {
  return [...new Set(
    Object.values(os.networkInterfaces())
      .flat()
      .filter(i => i && (i.family === 'IPv4' || i.family === 4) && !i.internal)
      .map(i => i.address),
  )];
}

async function ensureCert(dir, ips) {
  const keyPath = path.join(dir, 'key.pem');
  const crtPath = path.join(dir, 'cert.pem');
  try { // 换了网络或快过期就重新生成
    const [key, cert] = await Promise.all([readFile(keyPath), readFile(crtPath)]);
    const c = new X509Certificate(cert);
    if (Date.parse(c.validTo) < Date.now() + 86400_000 || !ips.every(i => c.checkIP(i))) throw 0;
    return { key, cert };
  } catch {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const pair = createSelfSignedCert(ips);
    await Promise.all([
      writeFile(keyPath, pair.key, { mode: 0o600 }),
      writeFile(crtPath, pair.cert, { mode: 0o644 }),
    ]);
    return pair;
  }
}

async function main() {
  const P = +process.env.PORT || 8765;
  const handler = createHandler(root);
  const onListenError = (port, label) => err => {
    if (err.code === 'EADDRINUSE') {
      console.error(`${label}端口 ${port} 已被占用。请关闭已运行的挥拍教练窗口，或设置环境变量 PORT=${port + 2} 后重试。`);
    } else {
      console.error(`${label}启动失败：`, err.message);
    }
    process.exit(1);
  };

  const httpServer = http.createServer(handler);
  httpServer.on('error', onListenError(P, '本机 HTTP '));
  httpServer.listen(P, '127.0.0.1', () => console.log(`本机打开：http://localhost:${P}`));

  if (process.argv.includes('--lan')) {
    const ips = lanIPs();
    const { key, cert } = await ensureCert(path.join(here, '.cert'), ips);
    const httpsServer = https.createServer({ key, cert }, handler);
    httpsServer.on('error', onListenError(P + 1, '局域网 HTTPS '));
    httpsServer.listen(P + 1, '0.0.0.0', () => {
      if (ips.length) {
        ips.forEach(i => console.log(`同一 Wi-Fi 的设备打开：https://${i}:${P + 1}`));
        if (process.platform === 'win32') {
          console.log('提示：如弹出 Windows 防火墙提示，请勾选「专用网络」并点击「允许访问」。');
        }
      } else {
        console.log(`未检测到局域网 IP（请确认已连接 Wi-Fi 或网线），本机可访问：https://localhost:${P + 1}`);
      }
    });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
