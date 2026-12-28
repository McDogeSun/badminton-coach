// 静态服务、无 openssl 自签证书与 Windows 启动脚本格式测试
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createSelfSignedCert, createHandler } from '../serve.mjs';

const req = (mod, url, opt = {}) => new Promise((resolve, reject) => {
  const r = mod.request(url, opt, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  r.on('error', reject);
  r.end();
});

test('纯 Node 生成的自签证书包含 localhost 与局域网 IP，且可用于 HTTPS', async () => {
  const { key, cert } = createSelfSignedCert(['192.168.1.23', '10.0.0.5']);
  const x = new X509Certificate(cert);
  assert.equal(x.checkHost('localhost'), 'localhost');
  assert.equal(x.checkIP('192.168.1.23'), '192.168.1.23');
  assert.equal(x.checkIP('10.0.0.5'), '10.0.0.5');
  assert.equal(x.checkIP('192.168.1.99'), undefined);
  assert.ok(Date.parse(x.validTo) > Date.now() + 300 * 86400_000);

  const srv = https.createServer({ key, cert }, createHandler());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const { port } = srv.address();
    const res = await req(https, `https://127.0.0.1:${port}/`, { rejectUnauthorized: false });
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.match(res.body.toString('utf8'), /挥拍教练/);
  } finally {
    await new Promise(r => srv.close(r));
  }
});

test('静态服务 MIME、缓存头与路径穿越防护', async () => {
  const srv = http.createServer(createHandler());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const { port } = srv.address();
    const base = `http://127.0.0.1:${port}`;

    const head = await req(http, `${base}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.ok(Number(head.headers['content-length']) > 500);

    const js = await req(http, `${base}/app.js`, { method: 'HEAD' });
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /^text\/javascript/);
    assert.equal(js.headers['cache-control'], 'no-cache');

    const wasm = await req(http, `${base}/vendor/wasm/vision_wasm_module_internal.wasm`, { method: 'HEAD' });
    assert.equal(wasm.status, 200);
    assert.equal(wasm.headers['content-type'], 'application/wasm');
    assert.equal(wasm.headers['cache-control'], 'max-age=604800');

    for (const bad of ['/../serve.mjs', '/%2e%2e/serve.mjs', '/%2e%2e%5cserve.mjs', '/not-exist.js']) {
      const r = await req(http, `${base}${bad}`);
      assert.equal(r.status, 404, bad);
    }
  } finally {
    await new Promise(r => srv.close(r));
  }
});

test('Windows 启动脚本编码与换行符符合 PowerShell 5.1 / cmd.exe 规范', () => {
  for (const name of ['../打开挥拍教练.bat', '../打开挥拍教练-局域网.bat']) {
    const buf = readFileSync(new URL(name, import.meta.url));
    assert.notDeepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${name} 不应含 UTF-8 BOM`);
    assert.ok(buf.every(b => b < 0x80), `${name} 应为纯 ASCII 避免 cmd 编码乱码`);
    const text = buf.toString('ascii');
    assert.ok(text.includes('\r\n') && !text.replaceAll('\r\n', '').includes('\n'), `${name} 应为 CRLF 换行`);
  }

  const ps1 = readFileSync(new URL('../win/launch.ps1', import.meta.url));
  assert.deepEqual([...ps1.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'win/launch.ps1 必须带 UTF-8 BOM 兼容 PowerShell 5.1');
  const psText = ps1.subarray(3).toString('utf8');
  assert.ok(psText.includes('\r\n') && !psText.replaceAll('\r\n', '').includes('\n'), 'win/launch.ps1 应为 CRLF 换行');
});
