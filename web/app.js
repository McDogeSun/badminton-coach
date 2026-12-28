import { SwingEngine, RULES } from './engine.js';
const $ = id => document.getElementById(id), v = $('v'), cv = $('c'), g = cv.getContext('2d');
const byId = Object.fromEntries(RULES.map(r => [r.id, r]));
const engine = new SwingEngine();
let running = false, busy = false, ready = false, muted = false, camera = false, gen = 0, wake;
let count = 0, speeds = [], faults = {}, clean = 0, trail = [], shown = null, pose = null, delegate = '';
let perf = { n: 0, ms: [], lag: [], since: 0, lastSeen: 0 };
const log = window.__log = []; // 自动测试读取

// ---------- 推理线程 ----------
let worker, busySince = 0, restarts = 0;
function spawn() {
  worker?.terminate(); busy = true; busySince = performance.now();
  worker = new Worker('./worker.js', { type: 'module' });
  worker.onerror = e => ready ? restart() : fail('识别引擎启动失败，请换新版 Chrome、Edge 或 Safari 17 以上。' + (e.message || ''));
  worker.onmessage = onWorker;
}
function restart() {
  if (++restarts > 3) return end('识别引擎反复出错，请刷新页面。');
  engine.reset(); setMsg('识别中断，正在恢复'); spawn();
}
setInterval(() => { if (running && busy && performance.now() - busySince > 5000) restart(); }, 1000);
const onWorker = ({ data: d }) => {
  if (d.type === 'fatal') return ready ? restart() : fail('识别引擎启动失败，请换新版 Chrome、Edge 或 Safari 17 以上。' + d.error);
  if (d.type === 'ready') { ready = true; busy = false; if (running) setMsg('可以挥拍了'); delegate = d.delegate; $('start').disabled = false; $('start').textContent = '开始'; return; }
  busy = false;
  if (!running || d.id !== gen) return;
  if (d.error) console.error(d.error);
  onPose(d);
};
function fail(t) { $('err').textContent = t; $('start').textContent = '无法启动'; }

// ---------- 取帧：引擎忙就直接丢，永远只算最新一帧 ----------
const started = new Map();
const nextFrame = fn => v.requestVideoFrameCallback ? v.requestVideoFrameCallback(fn) : requestAnimationFrame(t => fn(t, { mediaTime: v.currentTime }));
async function onFrame(now, meta) {
  if (!running) return;
  nextFrame(onFrame);
  if (busy) return;
  busy = true; busySince = performance.now();
  const id = gen, t = camera ? (meta.captureTime ?? now) : meta.mediaTime * 1000;
  started.set(t, performance.now());
  try { const frame = await createImageBitmap(v); worker.postMessage({ frame, t, id }, [frame]); }
  catch { busy = false; started.delete(t); }
}

function onPose({ lm, t, ms }) {
  const now = performance.now();
  perf.n++; perf.ms.push(ms); perf.lag.push(now - started.get(t)); started.clear();
  pose = lm; if (lm) perf.lastSeen = now;
  const wrist = lm?.[engine.hand === 'right' ? 16 : 15];
  if (wrist && wrist.visibility > 0.4) trail.push({ t, x: wrist.x, y: wrist.y });
  trail = trail.filter(p => p.t > t - 1600);
  window.__rec?.push({ t, lm: lm?.map(p => [p.x, p.y, p.visibility].map(n => +n.toFixed(3))), a: v.videoWidth / v.videoHeight }); // 只在测试时录制
  const ev = engine.push(t, lm, v.videoWidth / v.videoHeight);
  if (ev?.type === 'contact') tick();
  if (ev?.type === 'swing') onSwing(ev, now);
  draw(t);
  if (now - perf.since > 1000) showPerf(now);
}

function onSwing(ev, now) {
  count++; $('count').firstChild.data = count;
  shown = { pts: trail.filter(p => p.t >= ev.from && p.t <= ev.tEnd), hit: ev.t, bad: !!ev.main };
  let text, cls, say;
  if (ev.main) { text = say = byId[ev.main].say; cls = 'bad'; faults[ev.main] = (faults[ev.main] || 0) + 1; }
  else if (ev.edge) { text = '手挥出画面了，往后站一点'; cls = 'note'; say = '往后站一点'; }
  else if (!ev.clear || ev.checked < 2) { text = '这一拍没看清，只计数'; cls = 'note'; }
  else { text = '这拍不错'; say = '好'; cls = 'good'; clean++; }
  setMsg(text, cls);
  const kmh = ev.ball && Math.round(ev.ball / 5) * 5; // 精度有限，取整到 5
  if (kmh) { speeds.push(kmh); if (!ev.main && say) say += `，${kmh}`; }
  showSpeed(kmh);
  $('checks').replaceChildren(...RULES.filter(r => ev.res[r.id]).map(r => {
    const s = document.createElement('span'), bad = ev.res[r.id].bad;
    s.textContent = (bad ? '✗ ' : '✓ ') + r.name; if (bad) s.className = 'x'; return s;
  }));
  if (say) speak(say);
  log.push({ ...ev, text, delay: ev.tEnd - ev.t, at: now });
}
function showSpeed(kmh) {
  const el = $('speed'); el.replaceChildren();
  if (engine.view !== 'side') { if (count) { const s = document.createElement('small'); s.textContent = '球速要用侧面机位'; el.append(s); } return; }
  if (!count) return;
  const s = document.createElement('small');
  s.textContent = '估算球速 km/h' + (speeds.length ? ` · 最快 ${Math.max(...speeds)}` : '');
  el.append(kmh ? `${kmh}` : '—', s);
}
function setMsg(t, cls = 'note') { $('msg').textContent = t.replace('，', '，\u200b'); $('msg').className = cls; }

// ---------- 声音 ----------
let ac, voice;
function initAudio() {
  ac ??= new (window.AudioContext || window.webkitAudioContext)(); ac.resume();
  if (!('speechSynthesis' in window)) return;
  const pick = () => { const z = speechSynthesis.getVoices().filter(x => /^zh[-_](CN|Hans)/i.test(x.lang)); voice = z.find(x => x.localService) || z[0]; };
  pick(); speechSynthesis.onvoiceschanged = pick;
  speak('开始'); // iOS 要求第一次发声在点击里触发，同时预热语音
}
function speak(t) {
  if (muted || !('speechSynthesis' in window)) return;
  if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); // 只说最新一拍
  if (speechSynthesis.paused) speechSynthesis.resume();
  const u = new SpeechSynthesisUtterance(t); u.lang = 'zh-CN'; u.rate = 1.25; if (voice) u.voice = voice;
  speechSynthesis.speak(u);
}
function tick() { // 击球瞬间的短音，比语音先到
  if (muted || !ac) return;
  const o = ac.createOscillator(), a = ac.createGain(), t = ac.currentTime;
  o.frequency.value = 1100; a.gain.setValueAtTime(0.15, t); a.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.connect(a).connect(ac.destination); o.start(t); o.stop(t + 0.07);
}

// ---------- 画面 ----------
function fit() { const d = Math.min(devicePixelRatio || 1, 2); cv.width = innerWidth * d; cv.height = innerHeight * d; }
addEventListener('resize', fit); fit();
function draw(t) {
  const W = cv.width, H = cv.height, k = Math.min(W / v.videoWidth, H / v.videoHeight);
  const w = v.videoWidth * k, h = v.videoHeight * k, ox = (W - w) / 2, oy = (H - h) / 2, u = Math.max(2, h / 240);
  const X = p => ox + p.x * w, Y = p => oy + p.y * h;
  g.clearRect(0, 0, W, H); g.lineCap = g.lineJoin = 'round';
  const line = (pts, color, width) => { if (pts.length < 2) return; g.strokeStyle = color; g.lineWidth = width; g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(X(p), Y(p)) : g.moveTo(X(p), Y(p))); g.stroke(); };
  if (pose) {
    const R = engine.hand === 'right', L = i => pose[i];
    line([L(11), L(12), L(24), L(23), L(11)], '#ffffff66', u);
    line((R ? [12, 14, 16] : [11, 13, 15]).map(L), '#ffffff', u * 1.6);
  }
  if (shown) { // 上一拍的完整轨迹留在画面上，直到下一拍
    line(shown.pts, '#0d1512aa', u * 4); line(shown.pts, shown.bad ? '#ff8a5c' : '#b9f24a', u * 2.2);
    const p = shown.pts.reduce((m, q) => !m || Math.abs(q.t - shown.hit) < Math.abs(m.t - shown.hit) ? q : m, null);
    if (p) { g.fillStyle = '#fff'; g.beginPath(); g.arc(X(p), Y(p), u * 4, 0, 7); g.fill(); }
  }
  line(trail.filter(p => p.t > t - 400), '#ffffffcc', u * 1.6);
}
function showPerf(now) {
  const m = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0, fps = perf.n * 1000 / (now - perf.since);
  $('perf').textContent = `${fps.toFixed(0)} 帧/秒 · 识别 ${m(perf.lag).toFixed(0)} 毫秒${delegate === 'CPU' ? ' · CPU' : ''}`;
  (window.__perf ??= []).push({ fps, ms: m(perf.ms), lag: m(perf.lag) });
  if (camera && now - perf.lastSeen > 2500) setMsg('没看到人，退后到全身入镜');
  else if (engine.tooSmall && pose) setMsg('人太小，走近一点');
  else if (/没看到人|人太小/.test($('msg').textContent)) setMsg('可以挥拍了');
  perf = { n: 0, ms: [], lag: [], since: now, lastSeen: perf.lastSeen };
}

// ---------- 开始与结束 ----------
const val = n => document.querySelector(`input[name=${n}]:checked`).value;
// 尽量用最广的视角。手机：换到超广角镜头或 0.5 倍；USB 摄像头：变焦退到最小。
// 1080P 60 帧：EMEET PIXY 在这个模式下固定为最广的 73 度。
async function openWidest() {
  const want = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } };
  const open = video => navigator.mediaDevices.getUserMedia({ audio: false, video });
  let stream = await open({ ...want, facingMode: val('cam') }).catch(e => {
    if (e.name === 'NotAllowedError' || e.name === 'NotFoundError' || e.name === 'NotReadableError') throw e;
    return open({ facingMode: val('cam') }).catch(() => open(true));
  });
  if (val('cam') === 'environment') {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    const wide = cams.find(d => /ultra.?wide|超广角/i.test(d.label) && !/front|前置/i.test(d.label));
    if (wide && wide.deviceId !== stream.getVideoTracks()[0].getSettings().deviceId) {
      stream.getTracks().forEach(t => t.stop()); // 手机同时只能开一个镜头
      stream = await open({ ...want, deviceId: { exact: wide.deviceId } }).catch(() => open({ ...want, facingMode: 'environment' }));
    }
  }
  const track = stream.getVideoTracks()[0], z = track.getCapabilities?.().zoom;
  if (z && track.getSettings().zoom > z.min) await track.applyConstraints({ advanced: [{ zoom: z.min }] }).catch(e => console.warn('变焦设置失败', e));
  return stream;
}

let starting = false;
async function begin(file) {
  if (starting || running) return;
  starting = true;
  $('err').textContent = ''; initAudio(); camera = !file;
  try {
    if (file) { v.srcObject = null; v.src = URL.createObjectURL(file); }
    else {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('浏览器不允许使用摄像头，请用 https 或 localhost 打开');
      const stream = await openWidest();
      v.removeAttribute('src'); v.srcObject = stream;
      stream.getVideoTracks()[0].onended = () => running && end('摄像头断开了');
    }
    if (camera) $('err').textContent = '正在打开摄像头…';
    const permTip = /Windows/i.test(navigator.userAgent)
      ? '摄像头 8 秒没有画面。请到 Windows「设置 → 隐私和安全性 → 摄像头」打开桌面应用权限，关掉微信、腾讯会议、系统相机等正在用摄像头的软件后再重试。'
      : '摄像头 8 秒没有画面。请到「系统设置 → 隐私与安全性 → 摄像头」打开浏览器的开关，关掉其他正在用摄像头的软件，再重启浏览器。';
    await Promise.race([v.play(), new Promise((_, no) => setTimeout(() => no(new Error(permTip)), 8000))]);
    $('err').textContent = '';
  } catch (e) {
    release();
    $('err').textContent = e.name === 'NotAllowedError'
      ? '没有摄像头权限。请在浏览器地址栏里允许后再点开始。'
      : e.name === 'NotFoundError'
        ? '这台设备没有检测到摄像头。'
        : (e.name === 'NotReadableError' || e.name === 'AbortError')
          ? '摄像头正被其他软件占用（如微信、腾讯会议、系统相机等），请先关掉它们再重试。'
          : '打不开画面：' + e.message;
    return;
  } finally { starting = false; }
  const flip = camera && val('cam') === 'user';
  v.className = cv.className = flip ? 'mirror' : '';
  const cm = Math.min(220, Math.max(100, +$('height').value || 170));
  $('height').value = cm; try { localStorage.height = cm; } catch {}
  engine.set({ hand: val('hand'), view: val('view'), height: cm / 100 });
  gen++; count = clean = 0; speeds = []; showSpeed(); faults = {}; trail = []; shown = pose = null; log.length = 0;
  perf = { n: 0, ms: [], lag: [], since: performance.now(), lastSeen: performance.now() };
  $('count').firstChild.data = 0; $('checks').replaceChildren(); setMsg('可以挥拍了');
  $('setup').hidden = true; $('hud').hidden = false; running = true; fit();
  nextFrame(onFrame);
  navigator.wakeLock?.request('screen').then(w => wake = w, () => {});
}
function release() {
  v.pause(); v.srcObject?.getTracks().forEach(t => t.stop()); v.srcObject = null;
  if (v.src) { URL.revokeObjectURL(v.src); v.removeAttribute('src'); }
}
v.onended = async () => { // 录像放完：等最后一帧算完，结算最后一拍，结果留在屏幕上
  for (let i = 0; busy && i < 20; i++) await new Promise(r => setTimeout(r, 25));
  const ev = running && engine.flush(); if (ev) { onSwing(ev, performance.now()); draw(ev.tEnd); }
};
function end(note) {
  running = false; release();
  wake?.release(); $('hud').hidden = true; $('setup').hidden = false;
  const top = Object.entries(faults).sort((a, b) => b[1] - a[1])[0];
  if (count) $('intro').textContent = `刚才挥了 ${count} 拍，${clean} 拍没发现问题。` + (top ? `最常见的问题是「${byId[top[0]].name}」，出现 ${top[1]} 次：${byId[top[0]].say}。` : '')
    + (speeds.length ? `估算球速平均 ${Math.round(speeds.reduce((a, b) => a + b) / speeds.length)}，最快 ${Math.max(...speeds)} km/h。` : '');
  $('err').textContent = typeof note === 'string' ? note : '';
}
spawn();
try { if (localStorage.height) $('height').value = localStorage.height; } catch {}
$('start').onclick = () => begin();
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f && ready) begin(f); };
$('stop').onclick = () => end();
$('mute').onclick = () => { muted = !muted; $('mute').textContent = muted ? '开声音' : '静音'; if (muted) speechSynthesis?.cancel(); };
$('aboutBtn').onclick = () => $('about').showModal();
$('aboutClose').onclick = () => $('about').close();
$('about').onclick = e => { if (e.target === $('about')) $('about').close(); };
document.addEventListener('visibilitychange', () => {
  if (!running) return; engine.reset(); trail = [];
  if (!document.hidden) { v.play(); navigator.wakeLock?.request('screen').then(w => wake = w, () => {}); }
});
