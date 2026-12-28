// 挥拍识别与规则引擎。纯计算，不碰 DOM，浏览器和 Node 都能跑。
// 坐标约定：x 乘以画面宽高比，y 向上为正；长度都除以躯干长度 L。
export const CFG = {
  visMin: 0.5, accelV: 3.5, peakV: 5, maxV: 30, minHigh: 0.5,
  minTorso: 0.09, confirmMs: 60, followMs: 430, cooldownMs: 250, lostMs: 200,
  reach: 0.70, elbow: -0.30, free: -0.35, turn: 0.72, feet: 0.15,
  behind: -0.15, follow: 0.45, cross: -0.05,
  // 球速推算：手腕峰值速度 × ballRatio。比值来自 King 等 2020（18 名男选手跳杀：手腕 14.2 m/s，球 89.6 m/s）。
  // torsoRatio 是肩中到髋中占身高的比例（人体测量学通用值）。有测速数据后改 ballRatio 即可校准。
  ballRatio: 89.6 / 14.2, torsoRatio: 0.288,
};
// 按「先改哪个收益最大」排序；同时出现多个问题时只说第一个。
export const RULES = [
  { id: 'reach',  name: '击球高度', say: '手臂伸直，抢高点' },
  { id: 'elbow',  name: '架拍抬肘', say: '架拍时，把肘抬起来' },
  { id: 'turn',   name: '侧身转肩', say: '先侧身，再挥拍' },
  { id: 'behind', name: '击球位置', say: '在身体前上方击球' },
  { id: 'free',   name: '另一只手', say: '另一只手也抬起来' },
  { id: 'feet',   name: '前后站位', say: '持拍脚往后站' },
  { id: 'follow', name: '随挥收拍', say: '顺势收拍，不要急停' },
];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const clamp01 = x => Math.max(0, Math.min(1, x));
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const max = (a, f) => a.reduce((m, s) => Math.max(m, f(s)), -Infinity);
const min = (a, f) => a.reduce((m, s) => Math.min(m, f(s)), Infinity);
function angle(a, b, c) {
  const u = { x: a.x - b.x, y: a.y - b.y }, v = { x: c.x - b.x, y: c.y - b.y };
  return Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y) || 1e-9)))) * 180 / Math.PI;
}

export class SwingEngine {
  constructor(opt = {}) { this.hand = opt.hand || 'right'; this.view = opt.view || 'side'; this.height = opt.height || 1.7; this.reset(); }
  set(opt) { Object.assign(this, opt); this.reset(); }
  reset() { this.buf = []; this.state = 'idle'; this.best = null; this.coolUntil = -1; this.lastSeen = -1; }

  // t: 毫秒；lm: 33 个归一化关键点，没有人时传 null。返回 null 或 {type:'contact'|'swing', ...}
  push(t, lm, aspect = 16 / 9) {
    const last = this.buf[this.buf.length - 1];
    if (last && t <= last.t) return null;
    if (last && t - (lm ? last.t : this.lastSeen) > (lm ? 1000 : CFG.lostMs)) { this.reset(); if (!lm) return null; }
    if (!lm) { // 整个人丢了也要留下记录，否则断档会被当成「看清了」
      if (!last) return null;
      const s = { ...last, t, ok: false, v: 0 }; this.buf.push(s); return this.step(s);
    }

    let s = this.sample(t, lm, aspect);
    // 躯干在一两帧内瞬移：识别目标换成了别人，旧数据全部作废
    if (last && t - last.t < 150 && dist(mid(s.S, s.oS), mid(last.S, last.oS)) > 0.8 * last.L) { this.reset(); s = this.sample(t, lm, aspect); }
    this.buf.push(s);
    while (this.buf.length && this.buf[0].t < t - 2500) this.buf.shift();
    if (s.ok) this.lastSeen = t;
    else if (this.lastSeen >= 0 && t - this.lastSeen > CFG.lostMs) { this.state = 'idle'; this.best = null; }
    return this.step(s);
  }

  sample(t, lm, aspect) {
    const p = i => ({ x: lm[i].x * aspect, y: 1 - lm[i].y, v: lm[i].visibility ?? 1 });
    const R = this.hand === 'right';
    const [S, E, W, H, A] = (R ? [12, 14, 16, 24, 28] : [11, 13, 15, 23, 27]).map(p);
    const [oS, oE, oW, oH, oA] = (R ? [11, 13, 15, 23, 27] : [12, 14, 16, 24, 28]).map(p);
    const Sm = mid(S, oS), Hm = mid(H, oH);
    // 挥拍期间锁定躯干长度，避免转身时尺子跟着变
    const torso = dist(Sm, Hm);
    const recent = this.buf.filter(b => b.t > t - 500).map(b => b.torso); recent.push(torso);
    const L = this.state === 'idle' || !this.L ? (this.L = Math.max(0.03, median(recent))) : this.L;
    const s = {
      t, S, E, W, oS, oW, Hm, A, oA, torso, L,
      px: (W.x - Sm.x) / L, py: (W.y - Sm.y) / L,
      h: (W.y - S.y) / L, e: (E.y - S.y) / L, r: dist(W, S) / L,
      th: angle(S, E, W), v: 0, vy: 0,
      ok: Math.min(S.v, E.v, W.v) >= CFG.visMin,
      edge: W.y > 0.97 || W.x < 0.01 * aspect || W.x > 0.99 * aspect,
    };
    if (s.ok) {
      const prev = this.buf.filter(b => b.ok && b.t >= t - 120).slice(-2);
      const sp = b => Math.hypot(s.px - b.px, s.py - b.py) / ((t - b.t) / 1000);
      if (prev.length) {
        const p1 = prev[prev.length - 1];
        s.v = prev.length > 1 ? 0.65 * sp(p1) + 0.35 * sp(prev[0]) : sp(p1);
        s.vy = (s.py - p1.py) / ((t - p1.t) / 1000);
        if (s.v > CFG.maxV) { s.ok = false; s.v = 0; } // 单点跳变，当作丢点
      }
    }
    return s;
  }

  score(s) {
    return 0.45 * clamp01((s.v - 3) / 7) + 0.30 * clamp01((s.h - 0.2) / 0.9) +
           0.15 * clamp01((s.r - 0.5) / 0.6) + 0.10 * clamp01((s.th - 90) / 70);
  }

  step(s) {
    if (s.t < this.coolUntil) return null;
    this.tooSmall = s.L < CFG.minTorso;
    if (this.tooSmall) { this.state = 'idle'; this.best = null; return null; } // 人太小，关节抖动会伪装成挥拍
    if (this.state === 'idle') {
      const n = this.buf.filter(b => b.ok).slice(-3);
      if (s.ok && s.h > -0.1 && n.filter(b => b.v > CFG.accelV).length >= 2) {
        this.state = 'swing'; this.t0 = s.t; this.best = null; this.announced = false;
      } else return null;
    }
    // 取窗口内最像击球的一帧；举拍动作会先被当成候选，随后被真正的挥拍覆盖
    if (s.ok && s.h >= CFG.minHigh && s.v >= CFG.accelV) {
      const sc = this.score(s);
      if (!this.best || sc > this.best.sc) { this.best = { sc, s }; }
    }
    if (!this.best) { if (s.t - this.t0 > 500) this.state = 'idle'; return null; }

    const dt = s.t - this.best.s.t;
    if ((s.ok && s.h < -0.75) || dt >= CFG.followMs) return this.finish(s.t);
    if (!this.announced && dt >= CFG.confirmMs && this.isReal(0.25)) { this.announced = true; return { type: 'contact', t: this.best.s.t }; }
    return null;
  }

  // 是不是一次头顶击球：从肩部以上发力、手臂有伸展、速度够、之后有下挥
  isReal(minDrop) {
    const c = this.best.s, ok = this.buf.filter(b => b.ok);
    const before = ok.filter(b => b.t < c.t && b.t > c.t - 600);
    // 手腕刚从髋部高度撩上来的是发球或挑球
    if (before.some(b => b.t > c.t - 220 && b.h < -0.6)) return false;
    return c.h - min(ok.filter(b => b.t > c.t), b => b.h) >= minDrop &&
      max(ok.filter(b => Math.abs(b.t - c.t) < 200), b => b.v) >= CFG.peakV &&
      (c.th - min(before, b => b.th) >= 25 || c.r - min(before, b => b.r) >= 0.25);
  }
  finish(t) {
    const c = this.best.s, real = this.isReal(0.4);
    this.state = 'idle'; this.best = null;
    if (!real) return null;
    this.coolUntil = t + CFG.cooldownMs;
    return this.judge(c, t);
  }
  // 录像放完时，用已有数据结算最后一拍
  flush() { return this.best ? this.finish(this.buf[this.buf.length - 1].t) : null; }

  judge(c, tEnd) {
    const all = this.buf, L = c.L, ok = all.filter(b => b.ok);
    const win = (a, b, src = ok) => src.filter(s => s.t >= a && s.t <= b);
    const back = win(c.t - 450, c.t - 60);
    const tDrop = back.length ? back.reduce((m, s) => s.th < m.th ? s : m).t : c.t - 120;
    const prep = win(c.t - 1000, tDrop).filter(s => s.h > -0.3);
    const follow = win(c.t + 50, tEnd), hit = win(c.t - 70, c.t + 70);
    const steps = all.filter(s => s.t >= tDrop && s.t <= tEnd);
    const gaps = steps.slice(1).map((s, i) => s.t - steps[i].t), dtMed = median(gaps);

    // 识别质量：击球前后有效帧比例，以及最大断档
    const core = win(c.t - 200, c.t + 200, all), good = core.filter(s => s.ok);
    const marks = [Math.max(c.t - 200, all[0].t), ...good.map(s => s.t), Math.min(c.t + 200, tEnd)];
    const hole = max(marks.slice(1).map((m, i) => m - marks[i]), m => m);
    const quality = core.length ? good.length / core.length : 0;
    const clear = quality >= 0.6 && hole <= 110 && dtMed <= 60;

    const res = {}, put = (id, value, bad) => { if (Number.isFinite(value)) res[id] = { value, bad }; };
    const edge = win(c.t - 100, c.t + 100, all).some(s => s.edge);
    if (clear) {
      const arm = win(c.t - 1000, tEnd);
      const Larm = max(arm, s => dist(s.S, s.E)) + max(arm, s => dist(s.E, s.W));
      if (!edge) { const v = max(hit, s => (s.W.y - s.S.y) / Larm); put('reach', v, v < CFG.reach); }

      const held = prep.length > 2 && prep[prep.length - 1].t - prep[0].t >= 150;
      if (held) {
        // 职业选手引拍时肘也会先沉再抬，所以一直看到击球前 100 毫秒
        const e = max(win(c.t - 1000, Math.max(tDrop, c.t - 100)), s => s.e); put('elbow', e, e < CFG.elbow);
        const fr = prep.filter(s => s.oW.v > 0.6);
        if (fr.length >= 3) { const v = max(fr, s => (s.oW.y - s.oS.y) / L); put('free', v, v < CFG.free); }
      }
      if (this.view !== 'side') {
        const w = s => Math.abs(s.S.x - s.oS.x);
        const den = max(win(tDrop, tEnd), w);
        if (held && den >= 0.65 * L) { const v = min(prep, w) / den; put('turn', v, v > CFG.turn); }
      } else {
        const a = ok.find(s => s.t >= tDrop), b = follow[follow.length - 1];
        const dx = a && b ? b.px - a.px : 0;
        if (Math.abs(dx) >= 0.3) {
          const net = Math.sign(dx);
          // 用手腕最高的一帧，不用打分帧：后者偏向速度峰值，会早几帧，把正常击球误判成偏后
          const top = win(c.t - 120, c.t + 120).reduce((m, s) => s.h > m.h ? s : m, c);
          const x = net * (top.W.x - top.S.x) / L;
          put('behind', x, x < CFG.behind);
          const ft = prep.filter(s => Math.min(s.A.v, s.oA.v) > 0.7 && Math.min(s.A.y, s.oA.y) > 0.03);
          if (held && ft.length >= 3) { const v = median(ft.map(s => net * (s.oA.x - s.A.x) / L)); put('feet', v, v < CFG.feet); }
        }
      }
      // 看到了收拍后段才判；丢点时不判
      if (follow.length >= 3 && tEnd - follow[follow.length - 1].t < 80) {
        const low = min(follow, s => (s.W.y - s.Hm.y) / L);
        let bad = low > CFG.follow;
        if (this.view === 'front' && !bad) {
          const f = follow[follow.length - 1], side = Math.sign(f.oS.x - f.S.x);
          bad = Math.abs(f.oS.x - f.S.x) > 0.4 * L && max(follow, s => side * s.px) < CFG.cross;
        }
        put('follow', low, bad);
      }
    }
    // 跨 45 毫秒以上取位移，单帧抖动不会变成假高速。正前、正后机位看不到向前的速度，不估。
    let wrist = 0;
    if (clear && this.view === 'side') {
      const w = win(c.t - 150, c.t + 120);
      for (let i = 0; i < w.length; i++) {
        const j = w.findIndex((s, k) => k > i && s.t - w[i].t >= 45);
        if (j > 0 && w[j].t - w[i].t <= 90) wrist = Math.max(wrist, Math.hypot(w[j].px - w[i].px, w[j].py - w[i].py) / ((w[j].t - w[i].t) / 1000));
      }
    }
    const ball = wrist ? wrist * CFG.torsoRatio * this.height * CFG.ballRatio * 3.6 : null; // km/h
    const bad = RULES.filter(r => res[r.id]?.bad).map(r => r.id);
    return {
      type: 'swing', t: c.t, tEnd, ball, clear, quality, edge, res, bad, main: bad[0] || null,
      checked: Object.keys(res).length, peak: max(win(c.t - 200, c.t + 150), s => s.v),
      from: Math.max(c.t - 500, prep.length ? tDrop - 150 : 0),
    };
  }
}
