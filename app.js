const MEDIAPIPE_VERSION = '1.0.1';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
const video = document.querySelector('#video');
const canvas = document.querySelector('#canvas');
const ctx = canvas.getContext('2d');
const statusEl = document.querySelector('#status');
const startBtn = document.querySelector('#startBtn');
const stopBtn = document.querySelector('#stopBtn');
const JOINTS = { left: [11, 13, 15], right: [12, 14, 16] };
const HIPS = { left: 23, right: 24 };
const KNEES = { left: 25, right: 26 };
const ANKLES = { left: 27, right: 28 };
const COLORS = { left: '#f5c76b', right: '#80a0ff' };
const POSE_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,7],[0,4],[4,5],[5,6],[6,8],[9,10],
  [7,11],[8,12],[11,12],[11,13],[13,15],[15,17],[15,19],[15,21],[17,19],
  [12,14],[14,16],[16,18],[16,20],[16,22],[18,20],[11,23],[12,24],[23,24],
  [23,25],[25,27],[27,29],[27,31],[29,31],[24,26],[26,28],[28,30],[28,32],[30,32],
];
const state = Object.fromEntries(Object.keys(JOINTS).map((side) => [side, {
  reps: 0, stage: 'Belum mulai', straightFrames: 0, bentFrames: 0,
  angles: { lift: null, elbow: null, knee: null },
  history: { lift: [], elbow: [], knee: [] },
  missing: { lift: 0, elbow: 0, knee: 0 },
}]));
let landmarker, stream, animationId, lastVideoTime = -1, running = false;
let smoothImage = {};

function angle3d(a, b, c) {
  const v1 = [a.x-b.x, a.y-b.y, a.z-b.z];
  const v2 = [c.x-b.x, c.y-b.y, c.z-b.z];
  const dot = v1.reduce((sum, v, i) => sum + v*v2[i], 0);
  const magnitude = Math.hypot(...v1) * Math.hypot(...v2);
  if (!magnitude) return null;
  return Math.acos(Math.max(-1, Math.min(1, dot / magnitude))) * 180 / Math.PI;
}

async function withTimeout(promise, milliseconds, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function filteredValue(value, previous, history) {
  // Median tiga frame membuang lonjakan tunggal; EMA ringan menahan jitter.
  history.push(value);
  if (history.length > 3) history.shift();
  const ordered = [...history].sort((a, b) => a - b);
  const median = ordered[Math.floor(ordered.length / 2)];
  if (previous == null) return median;
  return previous * 0.78 + median * 0.22;
}

function smoothLandmarks(landmarks) {
  return landmarks.map((point, index) => {
    const previous = smoothImage[index];
    const visibility = point.visibility ?? 0;
    if (!previous) {
      smoothImage[index] = { x: point.x, y: point.y, z: point.z, visibility };
    } else if (visibility >= 0.05) {
      const movement = Math.hypot(point.x - previous.x, point.y - previous.y);
      const alpha = 0.25 + Math.min(0.5, movement * 6);
      smoothImage[index] = {
        x: previous.x * (1-alpha) + point.x * alpha,
        y: previous.y * (1-alpha) + point.y * alpha,
        z: previous.z * (1-alpha) + point.z * alpha,
        visibility,
      };
    }
    const filtered = smoothImage[index];
    return { ...filtered, visibility };
  });
}

function drawPose(landmarks) {
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!landmarks) return;
  const line = (a, b, color) => {
    if ((a.visibility ?? 0) < 0.25 || (b.visibility ?? 0) < 0.25) return;
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(3, w / 180); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(a.x*w, a.y*h); ctx.lineTo(b.x*w, b.y*h); ctx.stroke();
  };
  const leftBody = new Set([11,13,15,17,19,21,23,25,27,29,31]);
  const rightBody = new Set([12,14,16,18,20,22,24,26,28,30,32]);
  const connectionColor = (a, b) => {
    if (leftBody.has(a) && leftBody.has(b)) return COLORS.left;
    if (rightBody.has(a) && rightBody.has(b)) return COLORS.right;
    return '#56c4a0';
  };
  for (const [a, b] of POSE_CONNECTIONS) line(landmarks[a], landmarks[b], connectionColor(a, b));
  let visibleCount = 0;
  for (let i = 0; i < landmarks.length; i++) {
    const p = landmarks[i];
    if ((p.visibility ?? 0) < 0.25) continue;
    visibleCount += 1;
    ctx.fillStyle = leftBody.has(i) ? COLORS.left : rightBody.has(i) ? COLORS.right : '#56c4a0';
    if (p.visibility < 0.45) ctx.fillStyle = '#ff7777';
    ctx.beginPath(); ctx.arc(p.x*w, p.y*h, Math.max(4, w/135), 0, Math.PI*2); ctx.fill();
  }
  return visibleCount;
}

function sideNote(side) {
  const s = state[side];
  const liftReady = s.missing.lift === 0 && s.angles.lift != null;
  const elbowReady = s.missing.elbow === 0 && s.angles.elbow != null;
  const kneeReady = s.missing.knee === 0 && s.angles.knee != null;
  if (!liftReady && !elbowReady && !kneeReady) return 'Titik tubuh belum cukup jelas';
  if (!liftReady) return 'Pastikan pinggul, bahu, dan siku terlihat';
  if (!elbowReady) return 'Titik siku/pergelangan kurang jelas';
  if (!kneeReady) return 'Pastikan lutut dan pergelangan kaki terlihat';
  return `Terpantau · repetisi tekuk ${s.reps}`;
}

function updateSideUI(side) {
  const title = side === 'left' ? 'Left' : 'Right';
  const s = state[side];
  const lift = s.angles.lift, elbow = s.angles.elbow, knee = s.angles.knee;
  document.querySelector(`#lift${title}`).textContent = lift == null ? '—' : String(Math.round(lift));
  document.querySelector(`#elbow${title}`).textContent = elbow == null ? '—' : String(Math.round(elbow));
  document.querySelector(`#knee${title}`).textContent = knee == null ? '—' : String(Math.round(knee));
  document.querySelector(`#note${title}`).textContent = sideNote(side);
  document.querySelector(`#reps${title}`).textContent = String(s.reps);
  document.querySelector(`#stage${title}`).textContent = s.stage;
}

function updateMetrics(result) {
  const imagePose = result.landmarks?.[0];
  const worldPose = result.worldLandmarks?.[0];
  if (!imagePose || !worldPose) {
    for (const side of Object.keys(JOINTS)) {
      const s = state[side];
      for (const motion of ['lift', 'elbow', 'knee']) {
        s.missing[motion] += 1;
        if (s.missing[motion] > 8) { s.angles[motion] = null; s.history[motion] = []; }
      }
      updateSideUI(side);
    }
    document.querySelector('#poseBadge').textContent = 'POSISIKAN TUBUH DI KAMERA';
    return null;
  }

  const points = smoothLandmarks(imagePose);
  const visibleCount = drawPose(points);
  for (const side of Object.keys(JOINTS)) {
    const [shoulder, elbow, wrist] = JOINTS[side];
    const hip = HIPS[side];
    const knee = KNEES[side], ankle = ANKLES[side];
    const measures = {
      lift: { ids: [hip, shoulder, elbow], angle: angle3d(worldPose[hip], worldPose[shoulder], worldPose[elbow]) },
      elbow: { ids: [shoulder, elbow, wrist], angle: angle3d(worldPose[shoulder], worldPose[elbow], worldPose[wrist]) },
      knee: { ids: [hip, knee, ankle], angle: angle3d(worldPose[hip], worldPose[knee], worldPose[ankle]) },
    };
    const s = state[side];
    for (const [motion, measure] of Object.entries(measures)) {
      const confidence = Math.min(...measure.ids.map((id) => imagePose[id].visibility ?? 0));
      if (confidence < 0.45 || measure.angle == null) {
        s.missing[motion] += 1;
        if (s.missing[motion] > 8) { s.angles[motion] = null; s.history[motion] = []; }
        continue;
      }
      s.missing[motion] = 0;
      s.angles[motion] = filteredValue(measure.angle, s.angles[motion], s.history[motion]);
    }

    // Repetisi curl hanya dihitung bila tekuk siku terlihat jelas dan bertahan beberapa frame.
    const elbowConfidence = Math.min(...[shoulder, elbow, wrist].map((id) => imagePose[id].visibility ?? 0));
    const elbowAngle = s.angles.elbow;
    if (elbowConfidence >= 0.45 && elbowAngle != null) {
      if (elbowAngle > 155) {
        s.straightFrames += 1; s.bentFrames = 0;
        if (s.straightFrames >= 3) s.stage = 'Lurus';
      } else if (elbowAngle < 65) {
        s.bentFrames += 1; s.straightFrames = 0;
        if (s.bentFrames >= 3 && s.stage === 'Lurus') { s.stage = 'Menekuk'; s.reps += 1; }
      } else { s.straightFrames = 0; s.bentFrames = 0; }
    }
    updateSideUI(side);
  }
  document.querySelector('#poseBadge').textContent = `TUBUH TERLACAK · ${visibleCount}/33 TITIK`;
  return points;
}

function render() {
  if (!running) return;
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const result = landmarker.detectForVideo(video, performance.now());
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    updateMetrics(result);
  }
  animationId = requestAnimationFrame(render);
}

async function start() {
  startBtn.disabled = true;
  statusEl.textContent = 'Meminta izin kamera…';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Kamera perlu localhost atau HTTPS di browser terbaru.');
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = stream;
    await video.play();
    document.querySelector('#placeholder').hidden = true;
    document.querySelector('#liveDot').classList.add('on');

    statusEl.textContent = `Mengunduh library MediaPipe ${MEDIAPIPE_VERSION}…`;
    let visionApi;
    try {
      visionApi = await withTimeout(
        import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`),
        30000,
        'Library MediaPipe timeout. Periksa koneksi internet atau akses CDN.',
      );
    } catch (firstImportError) {
      try {
        visionApi = await withTimeout(
          import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`),
          30000,
          'Library MediaPipe timeout. Periksa koneksi internet atau akses CDN.',
        );
      } catch {
        throw new Error(`Library MediaPipe ${MEDIAPIPE_VERSION} gagal dimuat dari CDN. Periksa koneksi internet atau CDN diblokir. Detail: ${firstImportError.message}`);
      }
    }
    const api = visionApi.default ?? visionApi;
    const FilesetResolver = visionApi.FilesetResolver ?? api.FilesetResolver;
    const PoseLandmarker = visionApi.PoseLandmarker ?? api.PoseLandmarker;
    if (!FilesetResolver || !PoseLandmarker) throw new Error('Library termuat, tetapi API PoseLandmarker tidak ditemukan.');
    statusEl.textContent = 'Menyiapkan runtime MediaPipe…';
    const vision = await withTimeout(
      FilesetResolver.forVisionTasks(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`),
      30000,
      'Runtime MediaPipe timeout. Periksa koneksi internet atau akses CDN.',
    );
    const options = { baseOptions: { modelAssetPath: MODEL_URL }, runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.35, minPosePresenceConfidence: 0.35, minTrackingConfidence: 0.4 };
    statusEl.textContent = 'Mengunduh model Pose Landmarker Full…';
    try {
      landmarker = await withTimeout(
        PoseLandmarker.createFromOptions(vision, { ...options, baseOptions: { ...options.baseOptions, delegate: 'GPU' } }),
        60000,
        'Model pose timeout. Periksa koneksi ke Google Storage.',
      );
    } catch {
      landmarker = await withTimeout(
        PoseLandmarker.createFromOptions(vision, options),
        60000,
        'Model pose gagal dimuat. Periksa internet/perangkat lalu coba lagi.',
      );
    }
    statusEl.textContent = `Kamera aktif · MediaPipe ${MEDIAPIPE_VERSION} · pelacakan seluruh tubuh`;
    startBtn.textContent = 'Kamera aktif'; stopBtn.disabled = false; running = true; render();
  } catch (error) {
    statusEl.textContent = error.name === 'NotAllowedError' ? 'Izin kamera ditolak. Izinkan akses lalu coba lagi.' : `Tidak dapat memulai: ${error.message}`;
    startBtn.disabled = false;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null; video.srcObject = null;
    document.querySelector('#placeholder').hidden = false;
    document.querySelector('#liveDot').classList.remove('on');
  }
}

function stop() {
  running = false; cancelAnimationFrame(animationId);
  if (stream) stream.getTracks().forEach((track) => track.stop());
  stream = null; video.srcObject = null; ctx.clearRect(0,0,canvas.width,canvas.height);
  smoothImage = {};
  document.querySelector('#placeholder').hidden = false;
  document.querySelector('#liveDot').classList.remove('on');
  document.querySelector('#poseBadge').textContent = 'MENUNGGU POSE';
  statusEl.textContent = 'Kamera dihentikan'; startBtn.disabled = false; startBtn.textContent = 'Mulai kamera'; stopBtn.disabled = true;
  for (const side of Object.keys(JOINTS)) {
    state[side] = { reps: 0, stage: 'Belum mulai', straightFrames: 0, bentFrames: 0, angles: { lift: null, elbow: null, knee: null }, history: { lift: [], elbow: [], knee: [] }, missing: { lift: 0, elbow: 0, knee: 0 } };
    updateSideUI(side);
  }
}

startBtn.addEventListener('click', start);
stopBtn.addEventListener('click', stop);
document.querySelector('#resetBtn').addEventListener('click', () => {
  for (const side of Object.keys(JOINTS)) {
    state[side].reps = 0; state[side].stage = 'Belum mulai';
    state[side].straightFrames = 0; state[side].bentFrames = 0;
    updateSideUI(side);
  }
});
window.addEventListener('pagehide', stop);
