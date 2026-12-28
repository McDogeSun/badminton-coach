// 合成骨架测试：已知动作 -> 预期判定
import { test } from 'node:test'; import assert from 'node:assert/strict';
import { SwingEngine } from '../web/engine.js'; import { readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
const D = Math.PI / 180, lerp = (ks, t) => { let i = 1; while (i < ks.length - 1 && t > ks[i][0]) i++; const [a, b] = [ks[i - 1], ks[i]], u = Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0]))); return a.slice(1).map((x, j) => x + (b[j + 1] - x) * u); };
// 角度：0 度朝前（画面右），90 度朝上。关键帧为 [毫秒, 大臂角, 前臂角]
function run({ keys, end = 3000, fps = 30, view = 'side', free = 20, feet = 0.6, turn = [[0, .3], [1200, .3], [1500, .8], [9999, .8]], walk = 0, drop = () => false, hand = 'right', gone = false, raw = false, flush = false, height = 1.7 }) {
  const e = new SwingEngine({ view, hand, height }), out = [], T = 0.25, A = 16 / 9;
  for (let t = 0; t < end; t += 1000 / fps) {
    const lm = Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: .9 }));
    const cx = 0.8 + walk * t / 1000, sy = 0.62, hw = (view === 'side' ? 0.1 : lerp(turn, t)[0]) * T / 2;
    const set = (i, x, y, vis = .95) => lm[i] = { x: x / A, y: 1 - y, visibility: vis };
    const [ua, fa] = lerp(keys, t), al = 0.6 * T, fl = 0.55 * T, pt = (x, y, a, l) => [x + Math.cos(a * D) * l, y + Math.sin(a * D) * l];
    const s = [cx - hw, sy], el = pt(...s, ua, al), wr = pt(...el, fa, fl);
    const o = [cx + hw, sy], oe = pt(...o, free, al), ow = pt(...oe, free, fl);
    const [S, E, W, H, K] = hand === 'right' ? [12, 14, 16, 24, 28] : [11, 13, 15, 23, 27], q = hand === 'right' ? -1 : 1;
    set(S, ...s); set(E, ...el); set(W, ...wr, drop(t) ? .1 : .95); set(H, cx - hw * .6, sy - T); set(K, cx - feet * T / 2, .1);
    set(S + q, ...o); set(E + q, ...oe); set(W + q, ...ow); set(H + q, cx + hw * .6, sy - T); set(K + q, cx + feet * T / 2, .1);
    const r = e.push(t, gone && drop(t) ? null : lm, A); if (r) out.push(r);
  }
  if (flush) { const r = e.flush(); if (r) out.push(r); }
  return raw ? out : out.filter(x => x.type === 'swing');
}
const good = [[0, -80, -70], [500, 190, 80], [1200, 180, 80], [1330, 140, 200], [1430, 85, 80], [1560, 10, -20], [1700, -60, -70], [3000, -80, -70]];
for (const fps of [30, 60]) {
  test(`标准挥拍只计一次且不误报 ${fps}fps`, () => { const r = run({ keys: good, fps }); assert.equal(r.length, 1); assert.deepEqual(r[0].bad, []); assert.ok(r[0].checked >= 4); assert.ok(r[0].tEnd - r[0].t <= 470); });
  test(`弯臂击球 ${fps}fps`, () => { const k = [[0, -80, -70], [500, 20, 100], [1200, 20, 100], [1330, 20, 190], [1430, 20, 110], [1560, 10, -20], [1700, -60, -70], [3000, -80, -70]]; const r = run({ keys: k, fps }); assert.equal(r.length, 1); assert.equal(r[0].main, 'reach'); });
}
test('左手', () => assert.equal(run({ keys: good, hand: 'left' }).length, 1));
test('塌肘', () => { const k = structuredClone(good); k[0] = [0, 280, 290]; k[1] = [500, 250, 80]; k[2] = [1200, 250, 80]; k[3] = [1330, 230, 170]; assert.ok(run({ keys: k })[0].bad.includes('elbow')); });
test('另一只手垂着', () => assert.deepEqual(run({ keys: good, free: -85 })[0].bad, ['free']));
test('持拍脚没后撤', () => assert.deepEqual(run({ keys: good, feet: 0 })[0].bad, ['feet']));
test('正面没侧身', () => { assert.ok(run({ keys: good, view: 'front', turn: [[0, .8], [9999, .8]] })[0].bad.includes('turn')); assert.ok(!run({ keys: good, view: 'front' })[0].bad.includes('turn')); });
test('随挥急停', () => { const k = good.slice(0, 5).concat([[1500, 10, 30], [3000, 10, 30]]); assert.ok(run({ keys: k })[0].bad.includes('follow')); });
test('走路、慢举手、只举拍不挥、手快速放下，都不计', () => {
  assert.equal(run({ keys: [[0, -100, -90], [500, -60, -50], [1000, -100, -90], [1500, -60, -50], [2000, -100, -90], [3000, -60, -50]], walk: .3 }).length, 0);
  assert.equal(run({ keys: [[0, -80, -70], [1500, 85, 85], [3000, -80, -70]] }).length, 0);
  assert.equal(run({ keys: [[0, -80, -70], [250, 180, 80], [3000, 180, 80]] }).length, 0);
});
for (const gone of [false, true]) test(`击球附近丢点时不点评（${gone ? '整个人丢' : '只丢手腕'}）`, () => {
  for (const [a, b] of [[1300, 1420], [1300, 1480], [1380, 1520]]) for (const r of run({ keys: good, gone, drop: t => t > a && t < b })) { assert.equal(r.clear, false); assert.equal(r.main, null); }
});
test('一拍只响一声', () => { for (const fps of [30, 60]) assert.equal(run({ keys: good, fps, raw: true }).filter(x => x.type === 'contact').length, 1); });
test('录像在收拍前结束也能结算', () => assert.equal(run({ keys: good, end: 1620, flush: true }).length, 1));
test('球速：两种帧率接近，按身高缩放，正后机位不给', () => {
  const b = o => run({ keys: good, ...o })[0].ball, a30 = b({ fps: 30 }), a60 = b({ fps: 60 });
  assert.ok(a30 > 60 && a30 < 400, a30); assert.ok(Math.abs(a30 / a60 - 1) < 0.2, a30 + ' ' + a60);
  assert.ok(Math.abs(b({ height: 1.87 }) / b({ height: 1.7 }) - 1.1) < 0.001); assert.equal(b({ view: 'back' }), null);
  const slow = good.map(([t, x, y]) => [t < 1200 ? t : 1200 + (t - 1200) * 1.3, x, y]); assert.ok(b({ fps: 60, keys: slow, end: 3500 }) < a60 * 0.9);
});
test('连续三拍计三次', () => { const k = []; for (let i = 0; i < 3; i++) for (const [t, a, b] of good.slice(0, 7)) k.push([t + i * 1900, a, b]); assert.equal(run({ keys: k, end: 6000 }).length, 3); });
// 真实录像的骨架数据（Wikimedia Commons, CC BY / CC BY-SA），不含画面
const replay = (f, view) => { const e = new SwingEngine({ view }); return JSON.parse(gunzipSync(readFileSync(new URL(f, import.meta.url)))).map(r => e.push(r.t, r.lm?.map(([x, y, v]) => ({ x, y, visibility: v })) ?? null, r.a)).filter(x => x?.type === 'swing'); };
test('真实比赛：只认两次头顶击球，不认发球，不误报', () => { const r = replay('match.json.gz', 'back'); assert.deepEqual(r.map(x => Math.round(x.t / 1000)), [6, 18]); assert.deepEqual(r.flatMap(x => x.bad), []); });
test('真实远景多人：识别目标跳来跳去不计数', () => assert.equal(replay('crowd.json.gz', 'back').length, 0));
