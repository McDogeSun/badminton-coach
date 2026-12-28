import { FilesetResolver, PoseLandmarker } from './vendor/vision_bundle.mjs';
let pose, canvas;
async function init() {
  const files = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', import.meta.url).href, true);
  const make = delegate => {
    canvas = new OffscreenCanvas(1, 1);
    return PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: new URL('./models/pose_landmarker_lite.task', import.meta.url).href, delegate },
      canvas, runningMode: 'VIDEO', numPoses: 1,
    });
  };
  // 预热：第一次推理要编译着色器，不能让用户的第一拍去等
  const warm = () => { const c = new OffscreenCanvas(640, 360); c.getContext('2d').fillRect(0, 0, 640, 360);
    for (let i = 1; i <= 4; i++) pose.detectForVideo(c, i); };
  let delegate = 'GPU';
  try { pose = await make('GPU'); warm(); }
  catch (e) { console.warn('GPU 不可用，改用 CPU', e); delegate = 'CPU'; pose = await make('CPU'); warm(); }
  postMessage({ type: 'ready', delegate });
}
let last = 10;
onmessage = ({ data }) => {
  const { frame, t, id } = data, t0 = performance.now();
  let lm = null, error;
  // 推理时间戳必须递增；换视频源后 t 可能归零，所以单独维护
  try { last = Math.max(last + 1, Math.round(performance.now())); lm = pose.detectForVideo(frame, last).landmarks[0] || null; }
  catch (e) { error = String(e); }
  frame.close();
  postMessage({ type: 'pose', lm, t, id, ms: performance.now() - t0, error });
};
init().catch(e => postMessage({ type: 'fatal', error: String(e) }));
