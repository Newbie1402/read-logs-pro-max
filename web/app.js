'use strict';
/* Log Viewer — frontend vanila JS, virtualized list, JSON hover panel */

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const p2 = (n) => String(n).padStart(2, '0');

function fmtBytes(n) {
  if (n == null) return '?';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(1)) + ' ' + u[i];
}

async function api(path, opts) {
  const r = await fetch(path, opts);
  let body = null;
  try { body = await r.json(); } catch (_) { /* empty */ }
  if (r.status === 401 && body && body.auth === 'required') {
    showGate();
    throw new Error('Cần đăng nhập');
  }
  if (!r.ok) throw Object.assign(new Error((body && body.error) || `HTTP ${r.status}`), { status: r.status });
  return body;
}

// màn hình khóa truy cập (VPS mode)
function showGate() {
  $('gate').classList.remove('hidden');
  $('gt-pass').focus();
}

async function gateLogin() {
  const msg = $('gt-msg');
  msg.className = 'msg spin';
  msg.textContent = 'Đang kiểm tra…';
  try {
    const r = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('gt-pass').value }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    location.reload();
  } catch (err) {
    msg.className = 'msg';
    msg.textContent = err.message;
  }
}

let toastTimer = 0;
function toast(msg, isErr) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('err', !!isErr);
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), isErr ? 6000 : 2600);
}

// màn hình chờ khi mở log: xoay tới khi fn xong, bấm Hủy (hoặc Esc) thì ngắt request
let busyCtl = null;
async function withBusy(title, detail, fn) {
  if (busyCtl) return;
  const ctl = busyCtl = new AbortController();
  const back = document.activeElement;
  $('busy-title').textContent = title;
  $('busy-detail').textContent = detail;
  $('busy').classList.remove('hidden');
  $('busy-cancel').focus();
  try { await fn(ctl.signal); }
  finally {
    busyCtl = null;
    $('busy').classList.add('hidden');
    if (back) back.focus();
  }
}

// ---------- state ----------
const B = 40; // entries / block: khoảng 1 màn hình, khối lớn hơn làm Firefox phình RAM khi cuộn
const S = {
  cfg: null,
  scanFiles: [],
  scanBucket: '',    // bucket của kết quả quét đang có
  ranges: {},        // sessionId -> khoảng ngày giờ đã quét của phiên đó
  buckets: [],
  scanFromHour: null,
  scanToHour: null,
  jobTimer: 0,
  tabs: { minio: null, live: null }, // phiên + vị trí đang xem của từng nguồn log
  session: null,     // {id,total,files,fileCount,totalBytes}
  entries: new Map(), // globalIdx -> entry (chế độ all)
  fetching: new Set(),
  blocks: new Map(),  // blockIdx -> {el, filled}
  heights: [],
  offsets: [],
  offsetsDirty: true,
  maxW: 0,
  wrap: true,
  localTime: true,
  mode: 'all',       // all | filter
  filterIds: null,   // số thứ tự các dòng khớp; nội dung chỉ tải quanh chỗ đang xem
  filterLabel: '',
  level: '',
  q: '',             // từ khóa đang lọc (để highlight)
  jview: null,       // null = tự chọn (bảng cho object phẳng, json cho lồng nhau)
  panelDismissed: false,
  pinned: null,      // đoạn JSON đang ghim ở khung bên phải
  jsonEl: null,      // đoạn JSON đang hiện ở khung bên phải
  currentJson: '',
  trace: null,       // {id, orig, rows} của khung ghép cặp
  modalJson: '',     // JSON trong popup
  pendingJump: null,
  cmpFirst: null,    // JSON đã chọn làm bên trái, chờ chọn dòng thứ hai
  colw: null,        // {ln,ts,lv,th,lg}
  scaleK: 1,         // hệ số co chiều cao khi quá ~20M px (tránh giới hạn trình duyệt)
  segStart: 0,       // đoạn đang xem — viewport chia nhỏ session thành các đoạn SEG entry
  openedAt: 0,       // lúc mở phiên đang xem
  searchSeq: 0,      // chỉ nhận kết quả của lần tìm mới nhất
  scanning: false,
  scanRange: null,
  conn: { state: 'busy', text: 'Đang kết nối MinIO…' },
  fs: 12,            // cỡ chữ vùng log (px)
  unseen: 0,         // số dòng realtime về trong lúc tạm dừng
  freshFrom: 0,      // dòng từ đây trở đi là vừa về
  freshUntil: 0,
  bucketsAsked: false,
  segLock: 0,        // chống nhảy đoạn liên tục
};
const SEG = 300000; // số entry tối đa mỗi đoạn (giữ chiều cao scroll < ~14M px, an toàn mọi trình duyệt)

// ---------- cỡ chữ vùng log + JSON ----------
function setFontSize(n) {
  n = Math.min(16, Math.max(11, n || 12));
  const ratio = n / S.fs, vp = $('viewport'), top = vp.scrollTop;
  const edge = vp.getBoundingClientRect().top;
  // dòng đang ở mép trên: giữ nguyên chỗ sau khi đổi cỡ
  const anchor = [...document.querySelectorAll('#viewport .entry')].find((e) => e.getBoundingClientRect().bottom > edge);
  const y = anchor && anchor.getBoundingClientRect().top;
  S.fs = n;
  document.documentElement.style.setProperty('--log-fs', n + 'px');
  applyColW();
  $('fs-val').textContent = n + 'px';
  $('btn-fs-down').disabled = n === 11;
  $('btn-fs-up').disabled = n === 16;
  localStorage.setItem('lv-fs', n);
  if (ratio === 1 || !S.session) return;
  // co giãn chiều cao đã biết theo cùng tỉ lệ, rồi đo lại phần đang hiện
  S.heights = S.heights.map((h) => h * ratio);
  S.offsetsDirty = true;
  S.maxW = 0;
  $('spacer').style.width = '';
  ensureOffsets();
  vp.scrollTop = top * ratio;
  for (const [i, blk] of S.blocks) if (blk.filled) measure(blk, i);
  render();
  if (anchor && anchor.isConnected && !following()) vp.scrollTop += anchor.getBoundingClientRect().top - y;
}

// ---------- độ rộng cột ----------
const COL_MIN = { ln: 34, ts: 80, lv: 46, th: 56, lg: 56 };
const COL_MAX = { ln: 140, ts: 320, lv: 120, th: 600, lg: 800 };

function loadColW() {
  try {
    const w = JSON.parse(localStorage.getItem('lv-colw') || 'null');
    if (w && ['ln', 'ts', 'lv', 'th', 'lg'].every((k) => typeof w[k] === 'number')) { w.lv = Math.max(w.lv, COL_MIN.lv); return w; }
  } catch (_) { /* ignore */ }
  return null;
}

function applyColW() {
  const w = S.colw;
  const root = document.documentElement.style;
  // S.colw là bề rộng ở cỡ chữ 12px, cột nở theo cỡ chữ đang chọn
  for (const k of Object.keys(COL_MIN)) root.setProperty('--c-' + k, w[k] * S.fs / 12 + 'px');
}

function initColumns() {
  S.colw = loadColW() || { ln: 48, ts: 128, lv: 50, th: 180, lg: 220 };
  setFontSize(+localStorage.getItem('lv-fs')); // gồm cả applyColW
  document.querySelectorAll('#loghead .grip').forEach((grip) => {
    grip.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const col = grip.dataset.col;
      const startX = e.clientX;
      const startW = S.colw[col];
      grip.classList.add('drag');
      document.body.classList.add('col-drag');
      const onMove = (ev) => {
        const nw = Math.max(COL_MIN[col], Math.min(COL_MAX[col], startW + (ev.clientX - startX) * 12 / S.fs));
        if (nw !== S.colw[col]) {
          S.colw[col] = nw;
          applyColW();
        }
      };
      const onUp = () => {
        grip.classList.remove('drag');
        document.body.classList.remove('col-drag');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        localStorage.setItem('lv-colw', JSON.stringify(S.colw));
        resetViewData(true); // đo lại chiều cao các block
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });
}

function total() { return S.mode === 'filter' ? (S.filterIds ? S.filterIds.length : 0) : (S.session ? S.session.total : 0); }
// số entry của ĐOẠN đang xem (chế độ all) — không phải toàn bộ session
function viewTotal() {
  if (S.mode === 'filter') return S.filterIds ? S.filterIds.length : 0;
  const t = S.session ? S.session.total : 0;
  return Math.max(0, Math.min(t - S.segStart, SEG));
}
function nBlocks() { return Math.ceil(viewTotal() / B); }
function entryAt(pos) { return S.entries.get(origIdx(pos)); }
function origIdx(pos) { return S.mode === 'filter' ? S.filterIds[pos] : pos; }

// ---------- virtualized list ----------
// chiều cao ƯỚC LƯỢNG CỦA 1 BLOCK (B entries) — dùng trước khi đo thật
function estimateBlockH() { return (S.wrap ? 30 : 21) * B * S.fs / 12; }

function resetViewData(keepScroll) {
  for (const [, blk] of S.blocks) blk.el.remove();
  S.blocks.clear();
  S.entries.clear();
  S.fetching.clear();
  S.heights = new Array(nBlocks()).fill(estimateBlockH());
  S.offsets = [];
  S.offsetsDirty = true;
  S.maxW = 0;
  if (!keepScroll) { $('viewport').scrollTop = 0; S.unseen = 0; renderUnseen(); }
  $('spacer').style.width = '';
  scheduleRender();
}

function ensureOffsets() {
  if (!S.offsetsDirty) return;
  const n = nBlocks();
  const off = new Array(n + 1);
  off[0] = 0;
  for (let i = 0; i < n; i++) off[i + 1] = off[i] + (S.heights[i] || estimateBlockH());
  S.offsets = off;
  S.offsetsDirty = false;
  // trình duyệt giới hạn chiều cao phần tử ~33.5M px — nếu vượt thì co tỉ lệ
  // lại (scrollbar vẫn linear, vị trí dòng được quy đổi khi cuộn/nhảy)
  S.scaleK = off[n] > 20e6 ? 20e6 / off[n] : 1;
  $('spacer').style.height = Math.round(off[n] * S.scaleK) + 'px';
}

function visibleBlocks() {
  const vp = $('viewport');
  const k = S.scaleK || 1;
  const y0 = vp.scrollTop / k, y1 = (vp.scrollTop + vp.clientHeight) / k;
  ensureOffsets();
  let lo = 0, hi = nBlocks() - 1, b0 = 0, b1 = -1;
  // binary search block chứa y0
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (S.offsets[m + 1] > y0) { b0 = m; hi = m - 1; } else lo = m + 1;
  }
  lo = b0; hi = nBlocks() - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (S.offsets[m] < y1) { b1 = m; lo = m + 1; } else hi = m - 1;
  }
  return [b0, Math.max(b1, b0)];
}

let raf = 0;
function scheduleRender() {
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); });
}

// header cột cuộn ngang theo viewport
function syncLogHead() {
  const vp = $('viewport');
  const lh = $('loghead');
  const x = vp.scrollLeft > 0 ? -vp.scrollLeft : 0;
  lh.style.transform = 'translateX(' + x + 'px)';
}

// vùng log đang trống thì nói rõ: đang tải, chưa có log, hay không có dòng khớp
function updatePane() {
  const s = S.session;
  let text = '', busy = true;
  if (s && S.mode === 'filter') {
    busy = false;
    if (viewTotal()) {
      if (!S.entries.size) { busy = true; text = 'Đang đọc log…'; }
    } else text = s.live ? 'Chưa có dòng nào khớp bộ lọc. Dòng mới khớp sẽ tự hiện ra.' : 'Không có dòng nào khớp bộ lọc.';
  } else if (s && s.total) {
    if (!S.entries.size) text = 'Đang đọc log…';
  } else if (s && s.live) {
    if (s.live.status.startsWith('lỗi')) text = 'Dozzle ' + s.live.status;
    else text = Date.now() - S.openedAt > 15000 ? 'Container chưa có log mới. Đang chờ…' : 'Đang lấy log từ Dozzle…';
  } else if (s) {
    busy = false;
    text = 'File này không có dòng log nào.';
  }
  const p = $('pane-msg');
  p.classList.toggle('hidden', !text);
  p.classList.toggle('busy', busy);
  if (p.textContent !== text) p.textContent = text;
}

function render() {
  if (!S.session && S.mode !== 'filter') return;
  updatePane();
  const n = nBlocks();
  ensureOffsets();
  if (n === 0) return;
  syncLogHead();
  const [v0, v1] = visibleBlocks();
  const a = Math.max(0, v0 - 1), b = Math.min(n - 1, v1 + 1);

  for (const [i, blk] of S.blocks) {
    if (i < a || i > b) { blk.el.remove(); S.blocks.delete(i); }
  }
  for (let i = a; i <= b; i++) {
    let blk = S.blocks.get(i);
    if (!blk) {
      const el = document.createElement('div');
      el.className = 'blk';
      $('blocks').appendChild(el);
      blk = { el, filled: false };
      S.blocks.set(i, blk);
    }
    // cập nhật vị trí mỗi lần render (heights có thể đã đổi)
    blk.el.style.top = S.offsets[i] + 'px';
    if (!blk.filled) fillBlock(i, blk);
  }
  handlePendingJump();
  // live + đang bám đáy: giữ dòng cuối luôn trong tầm nhìn khi block được đo lại/nối thêm
  if (following() && !S.pendingJump) {
    const vp = $('viewport');
    const bottom = vp.scrollHeight - vp.clientHeight;
    if (vp.scrollTop < bottom - 1) vp.scrollTop = bottom;
  }
}

function selectEntry(el, announce = true) {
  if (!el) return;
  document.querySelectorAll('#viewport .entry.sel').forEach((x) => x.classList.remove('sel'));
  el.classList.add('sel');
  const selectedPos = Number(el.dataset.orig);
  if (announce && Number.isFinite(selectedPos)) {
    $('jump-status').textContent = 'Đang xem dòng #' + (selectedPos + 1).toLocaleString('vi-VN');
  }
}

function fillBlock(i, blk) {
  // filter mode: từ đầu danh sách kết quả; all mode: offset theo đoạn đang xem
  const base = S.mode === 'filter' ? 0 : S.segStart;
  const from = base + i * B;
  const count = Math.min(B, viewTotal() - i * B);
  if (count <= 0) return;
  const missing = [];
  for (let k = from; k < from + count; k++) if (!entryAt(k)) missing.push(origIdx(k));
  if (missing.length) { fetchRows(missing); return; }
  const frag = document.createDocumentFragment();
  for (let k = 0; k < count; k++) {
    const pos = from + k;
    const e = entryAt(pos);
    if (!e) break;
    const row = buildEntryEl(e, pos, origIdx(pos));
    if (e.i >= S.freshFrom && Date.now() < S.freshUntil) row.classList.add('fresh');
    frag.appendChild(row);
  }
  blk.el.textContent = '';
  blk.el.appendChild(frag);
  blk.filled = true;
  requestAnimationFrame(() => measure(blk, i));
}

function measure(blk, i) {
  if (!blk.el.isConnected) return;
  const h = blk.el.offsetHeight;
  if (h > 0 && Math.abs((S.heights[i] || 0) - h) > 0.5) {
    S.heights[i] = h;
    S.offsetsDirty = true;
    scheduleRender();
  }
  if (!S.wrap) {
    const w = blk.el.offsetWidth;
    if (w > S.maxW) {
      S.maxW = Math.min(w + 24, 60000);
      $('spacer').style.width = S.maxW + 'px';
    }
  }
}

// tải nội dung các dòng còn thiếu của 1 block (live chỉ thiếu vài dòng cuối)
function fetchRows(ids) {
  // ids tăng dần: liền nhau thì chỉ cần from + count
  const run = ids[ids.length - 1] - ids[0] === ids.length - 1;
  const path = `/api/session/${S.session.id}/entries?` + (run ? `from=${ids[0]}&count=${ids.length}` : `ids=${ids.join(',')}`);
  if (S.fetching.has(path)) return;
  S.fetching.add(path);
  const sid = S.session.id;
  api(path)
    .then((r) => {
      if (!S.session || S.session.id !== sid) return; // đã chuyển sang phiên khác
      for (const e of r.entries) S.entries.set(e.i, e);
      if (S.entries.size > 2000) trimEntries();
    })
    .catch((err) => {
      toast('Lỗi đọc log: ' + err.message, true);
      return new Promise((r) => setTimeout(r, 2000)); // chờ rồi mới thử lại, không gọi dồn dập
    })
    .finally(() => {
      S.fetching.delete(path);
      scheduleRender();
    });
}

// chỉ giữ nội dung các dòng đang có trên trang, cuộn lại thì tải lại từ server local
function trimEntries() {
  const keep = new Set();
  const base = S.mode === 'filter' ? 0 : S.segStart;
  for (const i of S.blocks.keys()) {
    for (let k = 0; k < B; k++) keep.add(origIdx(base + i * B + k));
  }
  for (const key of S.entries.keys()) if (!keep.has(key)) S.entries.delete(key);
}

function handlePendingJump() {
  const pj = S.pendingJump;
  if (!pj) return;
  if (Date.now() > pj.until) { S.pendingJump = null; return; }
  if (!S.session || pj.pos < 0 || pj.pos >= S.session.total) {
    S.pendingJump = null;
    return;
  }
  const b = Math.floor((pj.pos - S.segStart) / B);
  if (b < 0 || b >= nBlocks()) return;
  const blk = S.blocks.get(b);
  if (blk && blk.filled) {
    const el = blk.el.querySelector(`[data-pos="${pj.pos}"]`);
    if (el) {
      const vp = $('viewport');
      const top = (blk.el.offsetTop + el.offsetTop) * (S.scaleK || 1);
      const target = top - Math.max(12, vp.clientHeight * 0.34);
      if (Math.abs(vp.scrollTop - target) > 1) {
        vp.scrollTop = Math.max(0, target);
      }
      selectEntry(el);
      el.classList.add('flash', 'jump-target');
      if (pj.lastTop == null || Math.abs(pj.lastTop - top) > 1) {
        pj.lastTop = top;
        pj.stableFrames = 0;
      } else {
        pj.stableFrames = (pj.stableFrames || 0) + 1;
      }
      if (pj.stableFrames >= 2) {
        setTimeout(() => el.classList.remove('flash', 'jump-target'), 1800);
        $('jump-status').textContent = 'Đã mở dòng #' + (pj.pos + 1).toLocaleString('vi-VN');
        S.pendingJump = null;
      } else {
        requestAnimationFrame(() => {
          if (S.pendingJump === pj) scheduleRender();
        });
      }
      return;
    }
  }
  // block chưa sẵn sàng: giữ viewport bám gần target trong lúc chờ fetch
  ensureOffsets();
  const target = S.offsets[b] * (S.scaleK || 1);
  const vp = $('viewport');
  if (Math.abs(vp.scrollTop - target) > 300) vp.scrollTop = Math.max(0, target - 4);
}

function setSegment(start) {
  start = Math.max(0, start);
  if (start === S.segStart) return;
  S.segStart = start;
  for (const [, blk] of S.blocks) blk.el.remove();
  S.blocks.clear();
  S.fetching.clear();
  S.heights = new Array(nBlocks()).fill(estimateBlockH());
  S.offsets = [];
  S.offsetsDirty = true;
  $('viewport').scrollTop = 0;
  S.segLock = Date.now() + 500;
  updateSessInfo();
  scheduleRender();
}

function gotoPos(pos) {
  setFollow(false);
  pos = Number(pos);
  if (!Number.isSafeInteger(pos) || pos < 0 || !S.session || pos >= S.session.total) {
    toast('Số dòng không nằm trong log hiện tại', true);
    return;
  }
  const fromSearch = S.mode === 'filter';
  if (fromSearch) setMode('all');
  // pos nằm ngoài đoạn đang xem → chuyển đoạn trước
  if (pos < S.segStart || pos >= S.segStart + SEG) {
    setSegment(Math.floor(pos / SEG) * SEG);
  }
  const b = Math.floor((pos - S.segStart) / B);
  ensureOffsets();
  $('viewport').scrollTop = Math.max(0, S.offsets[b] * (S.scaleK || 1) - 12);
  S.pendingJump = { pos, until: Date.now() + 8000, stableFrames: 0, lastTop: null };
  $('jump-status').textContent = fromSearch
    ? 'Đang mở dòng #' + (pos + 1).toLocaleString('vi-VN') + ' trong log tổng…'
    : 'Đang tới dòng #' + (pos + 1).toLocaleString('vi-VN') + '…';
  scheduleRender();
}

// cuộn chạm mép đoạn → tự nạp đoạn kế tiếp (cảm giác cuộn liền mạch)
function checkSegSwitch() {
  if (S.mode !== 'all' || !S.session || S.pendingJump) return;
  if (Date.now() < S.segLock) return;
  const vp = $('viewport');
  const t = S.session.total;
  if (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 260) {
    if (S.segStart + SEG < t) setSegment(S.segStart + SEG);
  } else if (vp.scrollTop <= 260 && S.segStart > 0) {
    const newStart = Math.max(0, S.segStart - SEG);
    setSegment(newStart);
    // đặt gần đáy đoạn mới để tiếp tục cuộn lên được liền
    ensureOffsets();
    requestAnimationFrame(() => {
      ensureOffsets();
      $('viewport').scrollTop = Math.max(0, (S.offsets[nBlocks()] || 0) - $('viewport').clientHeight - 40);
      S.segLock = Date.now() + 400;
    });
  }
}

// ---------- render 1 entry ----------
function fmtTs(ts) {
  if (S.localTime) {
    const d = new Date(ts);
    if (isNaN(d)) return ['', ts];
    return [
      p2(d.getDate()) + '/' + p2(d.getMonth() + 1),
      p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0'),
    ];
  }
  return [ts.slice(8, 10) + '/' + ts.slice(5, 7), ts.slice(11, 23)];
}

function span(cls, text, title) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  if (title) s.title = title;
  return s;
}

const ICON_EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_CMP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/></svg>';

function actBtn(act, title, icon) {
  const b = document.createElement('button');
  b.dataset.act = act;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = icon;
  return b;
}

function buildEntryEl(e, pos, orig, goto = S.mode === 'filter') {
  const d = document.createElement('div');
  d.className = 'entry lv-' + (e.lv || 'NONE');
  d.dataset.pos = pos;
  d.dataset.orig = orig;
  if (S.mode === 'filter') {
    d.classList.add('search-hit');
  }
  const chunks = jsonChunks(e.m);
  const act = span('c-act', '');
  if (goto) act.appendChild(actBtn('goto', 'Xem dòng này trong log tổng', ICON_EYE));
  if (chunks.length) act.appendChild(actBtn('cmp', 'So sánh JSON của dòng này với dòng khác', ICON_CMP));
  d.appendChild(act);
  d.appendChild(span('c-ln', String((orig != null ? orig : pos) + 1), 'Bấm để copy nguyên dòng log'));
  if (e.ts) {
    const ts = document.createElement('span');
    ts.className = 'c-ts';
    const [da, ti] = fmtTs(e.ts);
    ts.appendChild(span('ts-d', da));
    ts.appendChild(span('ts-t', ' ' + ti));
    ts.title = e.ts + (S.localTime ? ' (UTC — hiển thị theo giờ máy)' : ' (UTC)');
    d.appendChild(ts);
  } else {
    d.appendChild(span('c-ts', ''));
  }
  d.appendChild(span('c-lv lv-' + (e.lv || 'NONE'), e.lv || '···'));
  d.appendChild(span('c-th', e.th || '', e.th || ''));
  d.appendChild(span('c-lg', e.lg || '', e.lg || ''));
  const msg = document.createElement('span');
  msg.className = 'c-msg';
  fillMsg(msg, e.m || '', chunks);
  d.appendChild(msg);
  return d;
}

// ---------- JSON detect & panel ----------
function extractBalanced(text, p) {
  const open = text[p];
  const close = open === '{' ? '}' : ']';
  let depth = 0, inStr = false, escCh = false;
  for (let i = p; i < text.length && i - p < 200000; i++) {
    const ch = text[i];
    if (inStr) {
      if (escCh) escCh = false;
      else if (ch === '\\') escCh = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) { depth--; if (depth === 0) return text.slice(p, i + 1); }
  }
  return null;
}

function jsonChunks(text) {
  if (!text || text.length > 50000) return [];
  const out = [];
  let i = 0;
  while (i < text.length && out.length < 3) {
    const ch = text[i];
    if (ch === '{' || ch === '[') {
      const s = extractBalanced(text, i);
      if (s && s.length > 2 && isJson(s)) { out.push({ start: i, text: s }); i += s.length; continue; }
    }
    i++;
  }
  return out;
}

function isJson(s) {
  try {
    const v = JSON.parse(s);
    return v !== null && typeof v === 'object' && Object.keys(v).length > 0;
  } catch (_) { return false; }
}

// [7atLjfptfgabE0CtUJ3YUUluKNyeGeda] ở đầu nội dung, hoặc trong tiêu đề dưới vạch kẻ: "═════\n  RESPONSE   [id] — 991 ms"
const TRACE_RE = /^(\s*[═━─=-]{5,}\s*[^\[\]{}\n]*)?\[([\w-]{16,64})\]/;

function fillMsg(el, text, chunks) {
  const q = (S.mode === 'filter' && S.q) ? S.q : '';
  let pos = 0;
  const trace = TRACE_RE.exec(text);
  const at = trace ? (trace[1] || '').length : 0;
  if (trace && !(chunks[0] && chunks[0].start === at)) {
    if (at) appendHighlighted(el, text.slice(0, at), q);
    const sp = span('trace', '', 'Bấm để xem cặp request / response cùng traceId');
    sp.dataset.trace = trace[2];
    appendHighlighted(sp, trace[0].slice(at), q);
    el.appendChild(sp);
    pos = trace[0].length;
  }
  for (const c of chunks) {
    if (c.start > pos) appendHighlighted(el, text.slice(pos, c.start), q);
    const sp = document.createElement('span');
    sp.className = 'jch';
    sp.textContent = c.text;
    sp.title = 'Bấm để mở popup JSON · rê chuột để xem nhanh bên phải';
    el.appendChild(sp);
    pos = c.start + c.text.length;
  }
  if (pos < text.length) appendHighlighted(el, text.slice(pos), q);
}

// tô nổi từ khóa tìm kiếm trong đoạn text thường
function appendHighlighted(parent, text, q) {
  if (!q) { parent.appendChild(document.createTextNode(text)); return; }
  const lower = text.toLowerCase(), ql = q.toLowerCase();
  let i = 0;
  for (;;) {
    const j = lower.indexOf(ql, i);
    if (j < 0) {
      if (i < text.length) parent.appendChild(document.createTextNode(text.slice(i)));
      break;
    }
    if (j > i) parent.appendChild(document.createTextNode(text.slice(i, j)));
    const mk = document.createElement('mark');
    mk.textContent = text.slice(j, j + q.length);
    parent.appendChild(mk);
    i = j + q.length;
  }
}

function colorJson(s) {
  let out = '', i = 0;
  const push = (cls, txt) => { out += cls ? `<span class="${cls}">${esc(txt)}</span>` : esc(txt); };
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === '\\') j += 2;
        else if (s[j] === '"') break;
        else j++;
      }
      const tok = s.slice(i, Math.min(j + 1, s.length));
      let k = j + 1;
      while (k < s.length && (s[k] === ' ' || s[k] === '\n' || s[k] === '\t')) k++;
      push(s[k] === ':' ? 'jk' : /^"-?\d+(\.\d+)?"$/.test(tok) ? 'js jnum' : 'js', tok); // số ghi dạng chuỗi vẫn bấm để tính được
      i = j + 1;
    } else if (ch >= '0' && ch <= '9' || (ch === '-' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
      let j = i + 1;
      while (j < s.length && /[-+.0-9eE]/.test(s[j])) j++;
      push('jn', plainNum(s.slice(i, j)));
      i = j;
    } else if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      let j = i;
      while (j < s.length && /[a-zA-Z]/.test(s[j])) j++;
      const w = s.slice(i, j);
      push(/^(true|false|null)$/.test(w) ? 'jb' : '', w);
      i = j;
    } else { push('', ch); i++; }
  }
  return out;
}

function isScalar(v) { return v === null || ['string', 'number', 'boolean'].includes(typeof v); }

// chế độ xem phù hợp: bảng cho object phẳng/mảng phẳng, json cho cấu trúc lồng nhau
function autoJsonView(text) {
  try {
    const v = JSON.parse(text);
    if (Array.isArray(v)) return v.every(isScalar) ? 'table' : 'json';
    if (v && typeof v === 'object') return Object.values(v).every(isScalar) ? 'table' : 'json';
  } catch (_) { /* ignore */ }
  return 'json';
}

function currentJsonView(text) { return S.jview || autoJsonView(text); }

function setSegState(segEl, view) {
  segEl.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === view));
}

function renderJsonInto(el, text) {
  el.innerHTML = renderJsonBody(text, currentJsonView(text));
  const p = el.id === 'jm-body' ? 'jm' : 'jp'; // giữ từ đang tìm khi đổi JSON / đổi kiểu xem
  findIn(p);
  if ($(p + '-q').value.trim()) stepFind(p, 1);
}

function renderJsonBody(text, view) {
  let v;
  try { v = parseJsonRaw(text); } catch (_) { return esc(text); }
  if (view === 'table' && /^\s*[[{]/.test(text)) return jsonTable(v);
  return jsonTree(v);
}

// hover: chỉ cập nhật panel khi panel đang mở (hoặc chưa từng bị tắt)
function hoverJson(text, el) {
  if (S.pinned || S.panelDismissed) return;
  showJson(text, el);
}

function showJson(text, el) {
  S.currentJson = text;
  S.jsonEl = el;
  const panel = $('json-panel');
  panel.classList.remove('hidden');
  S.panelDismissed = false;
  $('jp-size').textContent = fmtBytes(text.length) + ' · ' + text.length + ' ký tự';
  setSegState($('jp-seg'), currentJsonView(text));
  renderJsonInto($('jp-body'), text);
}

// click vào đoạn JSON → popup modal
function openJsonModal(text) {
  $('jmodal').classList.remove('hidden', 'fmt');
  $('jm-title').textContent = 'JSON';
  showModalJson(text);
}

// JSON Formatter: cùng popup đó, thêm ô dán bên trái
function openFormatter() {
  $('jmodal').classList.remove('hidden');
  $('jmodal').classList.add('fmt');
  $('jm-title').textContent = 'JSON Formatter';
  renderFormatter();
  $('jm-in').focus();
  $('jm-in').select(); // dán đè luôn lên JSON lần trước
}

function renderFormatter() {
  const text = $('jm-in').value.trim();
  if (!text) { showModalJson('', 'Dán JSON vào ô bên cạnh để xem'); return; }
  try { showModalJson(JSON.stringify(parseJsonRaw(text), null, 2)); }
  catch (err) {
    showModalJson('', 'JSON không hợp lệ: ' + err.message);
    S.jsonFix = fixJson(text);
    $('jm-fix').classList.toggle('hidden', !S.jsonFix);
    if (S.jsonFix) $('jm-fix').title = 'Sẽ ' + S.jsonFix.notes.join(', ');
  }
}

function applyJsonFix() {
  const { text, notes } = S.jsonFix, box = $('jm-in');
  box.focus();
  box.select();
  // execCommand để Ctrl/Cmd+Z trả lại được bản gốc; nó tự phát sự kiện input
  if (!document.execCommand('insertText', false, text)) { box.value = text; renderFormatter(); }
  toast('Đã ' + notes.join(', '));
}

function showModalJson(text, msg) {
  S.modalJson = text;
  $('jm-fix').classList.add('hidden');
  $('jm-copy').disabled = $('jm-file').disabled = !text;
  $('jm-size').textContent = msg || fmtBytes(text.length) + ' · ' + text.length + ' ký tự';
  setSegState($('jm-seg'), currentJsonView(text));
  renderJsonInto($('jm-body'), text);
}

function closeJsonModal() { $('jmodal').classList.add('hidden'); }

// ---------- ghép cặp request / response theo traceId ----------
function openTrace(id, orig) {
  S.trace = { id, orig, rows: new Map() };
  $('tr-id').textContent = id;
  $('tr-body').innerHTML = '';
  $('modal-trace').classList.remove('hidden');
  loadTrace();
}

async function loadTrace() {
  const t = S.trace, msg = $('tr-msg'), live = S.session.live;
  msg.textContent = 'Đang tìm…';
  msg.classList.add('spin');
  try {
    const base = `/api/session/${S.session.id}`;
    const r = await api(`${base}/search?q=${encodeURIComponent(JSON.stringify(t.id))}&max=200`);
    const { entries } = r.ids.length ? await api(`${base}/entries?ids=${r.ids.join(',')}`) : { entries: [] };
    if (S.trace !== t) return; // đã bấm traceId khác
    t.rows = new Map(entries.map((e) => [e.i, e]));
    $('tr-body').replaceChildren(...entries.map((e) => buildEntryEl(e, e.i, e.i, true)));
    const cur = $('tr-body').querySelector(`[data-orig="${t.orig}"]`);
    if (cur) { cur.classList.add('sel'); cur.scrollIntoView({ block: 'nearest' }); }
    const ms = entries.length > 1 ? new Date(entries[entries.length - 1].ts) - new Date(entries[0].ts) : NaN;
    msg.textContent = entries.length > 1
      ? `${r.total} dòng${r.truncated ? ', hiện 200 dòng đầu' : ''}${ms >= 0 ? ` · từ dòng đầu tới dòng cuối ${ms.toLocaleString('vi-VN')} ms` : ''}`
      : live ? 'Chưa có dòng nào khác, có thì sẽ tự hiện ra' : 'Không có dòng nào khác trong khoảng log đang mở';
  } catch (err) {
    if (S.trace === t) msg.textContent = 'Tìm lỗi: ' + err.message;
  } finally {
    if (S.trace === t) msg.classList.remove('spin');
  }
}

// ---------- so sánh 2 JSON ----------
// lần bấm đầu giữ lại bên trái, lần thứ hai mở khung so sánh
function pickCompare(text) {
  if (S.cmpFirst == null) {
    setCmpFirst(text);
    toast('Đã chọn JSON thứ nhất — bấm nút so sánh ở dòng thứ hai');
    return;
  }
  openCompare(S.cmpFirst, text);
}

function setCmpFirst(text) {
  S.cmpFirst = text;
  $('btn-compare').textContent = text == null ? 'So sánh JSON' : 'Đã chọn 1/2';
  $('btn-compare').classList.toggle('on', text != null);
}

function openCompare(a, b) {
  setCmpFirst(null);
  const pretty = (t) => { try { return JSON.stringify(parseJsonExact(t), null, 2); } catch (_) { return t; } };
  $('cmp-q').value = '';
  if (a != null) { $('cmp-a').value = pretty(a); $('cmp-b').value = b ? pretty(b) : ''; }
  $('modal-compare').classList.remove('hidden');
  renderCompare();
  const first = $('cmp-out').querySelector('.chg, .del, .add');
  if (first) first.scrollIntoView({ block: 'center' });
}

function renderCompare() {
  const out = $('cmp-out'), msg = $('cmp-msg');
  out.innerHTML = '';
  findIn('cmp'); // xóa số đếm cũ nếu JSON không hợp lệ
  const vals = [];
  for (const [id, name] of [['cmp-a', 'bên trái'], ['cmp-b', 'bên phải']]) {
    const t = $(id).value.trim();
    if (!t) { msg.textContent = 'Cần đủ 2 JSON để so sánh'; return; }
    try { vals.push(parseJsonExact(t)); }
    catch (err) { msg.textContent = `JSON ${name} không hợp lệ: ${err.message}`; return; }
  }
  const rows = diffJson(vals[0], vals[1]);
  const n = rows.filter((r) => r[2]).length;
  msg.textContent = n ? `${n} dòng khác nhau · vàng: khác giá trị · đỏ: chỉ có bên trái · xanh: chỉ có bên phải` : 'Hai JSON giống nhau';
  out.innerHTML = '<table>' + rows.map(([l, r, k]) =>
    `<tr class="${k}"><td>${colorJson(l || '')}</td><td>${colorJson(r || '')}</td></tr>`).join('') + '</table>';
  findIn('cmp');
}

// ---------- tìm trong JSON: khung bên phải (jp), popup (jm), khung so sánh (cmp) ----------
const FIND_BODY = { jp: 'jp-body', jm: 'jm-body', cmp: 'cmp-out' };

function initFind(box) {
  const p = box.dataset.find;
  box.innerHTML = `<button id="${p}-find" title="Tìm trong JSON (Ctrl/Cmd+F)" aria-label="Tìm trong JSON"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-5-5"/></svg></button>
    <input id="${p}-q" aria-label="Từ cần tìm trong JSON" placeholder="Tìm trường, vd: total" title="Enter: chỗ tiếp theo · Shift+Enter: chỗ trước" spellcheck="false">
    <span id="${p}-n" class="muted small" role="status"></span>
    <button id="${p}-prev" title="Chỗ trước (Shift+Enter)" aria-label="Chỗ trước">↑</button>
    <button id="${p}-next" title="Chỗ tiếp theo (Enter)" aria-label="Chỗ tiếp theo">↓</button>`;
  $(p + '-q').addEventListener('input', () => {
    // đang tìm trong khung bên phải thì tự ghim, rê chuột qua log không làm mất JSON
    if (p === 'jp' && $('jp-q').value.trim() && S.currentJson) setPin(true);
    findIn(p);
    stepFind(p, 1);
  });
  $(p + '-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') stepFind(p, e.shiftKey ? -1 : 1); });
  $(p + '-find').addEventListener('click', () => $(p + '-q').focus());
  $(p + '-prev').addEventListener('click', () => stepFind(p, -1));
  $(p + '-next').addEventListener('click', () => stepFind(p, 1));
}

// đánh dấu các dòng có chứa từ cần tìm (không phân biệt hoa thường)
function findIn(p) {
  const q = $(p + '-q').value.trim().toLowerCase();
  const body = $(FIND_BODY[p]);
  body.querySelectorAll('.cur').forEach((el) => el.classList.remove('cur'));
  // ô chứa bảng con thì bỏ qua, chỉ đánh dấu ô trong cùng
  body.querySelectorAll('td:not(:has(table)), th.k, summary, .jl').forEach((el) =>
    el.classList.toggle('hit', q !== '' && el.textContent.toLowerCase().includes(q)));
  stepFind(p, 0);
}

// step: 1 = chỗ tiếp theo, -1 = chỗ trước, 0 = chỉ cập nhật số đếm
function stepFind(p, step) {
  const hits = [...$(FIND_BODY[p]).querySelectorAll('tr:not(.g):has(> td.hit), tr.g > .hit, summary.hit, .jl.hit')];
  let i = hits.findIndex((el) => el.classList.contains('cur'));
  if (step && hits.length) {
    if (i >= 0) hits[i].classList.remove('cur');
    i = i < 0 ? (step > 0 ? 0 : hits.length - 1) : (i + step + hits.length) % hits.length;
    hits[i].classList.add('cur');
    for (let d = hits[i].closest('details'); d; d = d.parentElement.closest('details')) d.open = true; // mục đang đóng
    hits[i].scrollIntoView({ block: 'center' });
  }
  $(p + '-n').textContent = $(p + '-q').value.trim() ? `${i + 1}/${hits.length}` : '';
}

// ghim: giữ nguyên JSON trong khung bên phải khi rê chuột qua đoạn khác
function setPin(on) {
  if (S.pinned) S.pinned.classList.remove('jch-pinned');
  S.pinned = on ? S.jsonEl : null;
  if (S.pinned) S.pinned.classList.add('jch-pinned');
  $('jp-pin').textContent = on ? 'Bỏ ghim' : 'Ghim';
  $('jp-pin').classList.toggle('on', on);
  $('jp-pin').setAttribute('aria-pressed', on);
}

// ---------- session / mode ----------
function setMode(mode) {
  if (S.mode === mode) return;
  S.mode = mode;
  $('viewport').classList.toggle('is-filter', mode === 'filter');
  if (mode === 'all') {
    $('filter-bar').classList.add('hidden');
    S.segStart = 0;
  }
  else if (S.filterLabel) $('filter-bar').classList.remove('hidden');
  resetViewData();
}

function applyWrap() {
  const vp = $('viewport');
  vp.classList.toggle('nowrap', !S.wrap);
  vp.classList.toggle('wrap', S.wrap);
  $('btn-wrap').setAttribute('aria-pressed', S.wrap);
  localStorage.setItem('lv-wrap', S.wrap ? '1' : '0');
  resetViewData(true);
}

function applyMeta(on) {
  $('viewer').classList.toggle('no-meta', !on);
  $('btn-meta').setAttribute('aria-pressed', on);
  localStorage.setItem('lv-meta', on ? '1' : '0');
  resetViewData(true);
}

function applyTz() {
  $('btn-tz').setAttribute('aria-pressed', !S.localTime);
  localStorage.setItem('lv-tz', S.localTime ? '1' : '0');
  for (const [, blk] of S.blocks) blk.filled = false;
  resetViewData(true);
}

// CPU / RAM của container đang xem realtime (cộng mọi replica); vạch dưới ô dài dần theo giới hạn
function renderStats() {
  const st = S.session && S.session.live && S.session.live.stats;
  $('stats').classList.toggle('hidden', !st);
  if (!st) return;
  const put = (id, text, max, pct) => {
    $(id).innerHTML = text + (max ? `<i> / ${max}</i>` : ''); // màn hình hẹp ẩn phần giới hạn, rê chuột vẫn thấy
    $(id).title = $(id).textContent;
    $(id).style.setProperty('--pct', Math.min(100, pct || 0) + '%');
    $(id).classList.toggle('warm', pct >= 80 && pct < 90);
    $(id).classList.toggle('hot', pct >= 90);
  };
  // Docker tính 100% cho mỗi core
  put('st-cpu', `CPU ${st.cpu.toFixed(1)}%`, st.cpuLimit && +st.cpuLimit.toFixed(1) + ' core', st.cpuLimit ? st.cpu / st.cpuLimit : st.cpu);
  put('st-mem', `RAM ${fmtBytes(st.memoryUsage)}`, st.memoryLimit && fmtBytes(st.memoryLimit), st.memoryLimit ? st.memoryUsage / st.memoryLimit * 100 : 0);
}

function updateSessInfo() {
  const s = S.session;
  renderStats();
  renderConn();
  const ver = s && s.live && s.live.version;
  $('live-ver').classList.toggle('hidden', !ver);
  if (ver && $('live-ver').textContent !== ver) $('live-ver').textContent = ver;
  if (ver) $('live-ver').title = s.live.image;
  updatePane();
  if (!s) { $('sess-info').textContent = ''; return; }
  if (s.live) {
    $('btn-follow').classList.toggle('stale', s.live.status.startsWith('lỗi')); // mất luồng thì không nháy như đang chạy
    $('sess-info').textContent = `LIVE · ${s.live.container} · ${s.live.status} · ${s.total.toLocaleString('vi-VN')} dòng (${fmtBytes(s.totalBytes)})`;
    return;
  }
  const dates = [...new Set((s.files || []).map((f) => f.date))].filter((d) => d !== 'imported');
  const seg = (S.mode === 'all' && s.total > SEG)
    ? ` · đang xem ${ (S.segStart + 1).toLocaleString('vi-VN') }–${ Math.min(S.segStart + SEG, s.total).toLocaleString('vi-VN') }`
    : '';
  $('sess-info').textContent =
    `${s.total.toLocaleString('vi-VN')} dòng log · ${s.fileCount} file (${fmtBytes(s.totalBytes)})` +
    (dates.length ? ` · ${dates[0]}${dates.length > 1 ? ' → ' + dates[dates.length - 1] : ''}` : ' · file import local') +
    seg;
}

async function openSession(id) {
  const info = await api(`/api/session/${id}/info`);
  saveView();
  const kind = kindOf(info);
  const old = S.tabs[kind];
  if (old && old.id !== id) {
    api(`/api/session/${old.id}`, { method: 'DELETE' }).catch(() => {}); // trả RAM, file cache vẫn còn
    S.tabs[kind] = null;
  }
  S.tabs[kind] = S.tabs[kind] || { id };
  S.session = info;
  S.openedAt = Date.now();
  S.searchSeq++;
  S.pendingJump = null;
  S.mode = 'all';
  $('viewport').classList.remove('is-filter');
  S.segStart = 0;
  S.filterIds = null;
  S.level = '';
  S.q = '';
  $('search').value = '';
  $('jump-status').textContent = '';
  updateLevelChips('');
  $('viewer').classList.remove('hidden');
  $('picker').classList.add('hidden');
  $('filter-bar').classList.add('hidden');
  updateSessInfo();
  resetViewData();
  location.hash = 'session=' + id;
  clearInterval(S.liveTimer);
  $('btn-follow').classList.toggle('hidden', !info.live);
  $('btn-end').classList.toggle('hidden', !!info.live); // log realtime: nút Tự kéo đã kiêm việc về cuối
  if (info.live) { S.liveTimer = setInterval(livePoll, 2000); fastPoll(); }
  setFollow(!!info.live);
  syncTabs();
}

// ---------- chuyển nhanh MinIO / Realtime ----------
function kindOf(info) { return info.live ? 'live' : 'minio'; }

function syncTabs() {
  for (const k of ['minio', 'live']) {
    const on = !!S.session && kindOf(S.session) === k;
    $('tab-' + k).setAttribute('aria-current', on);
    $('tab-' + k).classList.toggle('open', !on && !!S.tabs[k]); // chấm: đang có log mở sẵn
  }
  syncSvc();
  renderStats();
  renderConn();
}

// nhớ bộ lọc + vị trí cuộn của phiên đang xem
function saveView() {
  if (!S.session) return;
  S.tabs[kindOf(S.session)] = {
    id: S.session.id, q: $('search').value, level: S.level, mode: S.mode,
    seg: S.segStart, heights: S.heights, top: $('viewport').scrollTop, follow: S.follow,
  };
}

async function restoreView(v) {
  if (v.top == null) return;
  $('search').value = v.q;
  S.level = v.level;
  updateLevelChips(v.level);
  if (v.mode === 'filter') await doSearch();
  if (!S.session || S.session.id !== v.id) return;
  if (v.follow) return; // realtime đang tự kéo: cứ bám cuối
  setFollow(false);
  if (S.mode === 'all') setSegment(v.seg);
  S.heights = S.heights.map((h, i) => v.heights[i] || h);
  S.offsetsDirty = true;
  ensureOffsets();
  $('viewport').scrollTop = v.top;
  scheduleRender();
}

async function switchTab(kind) {
  if (S.session && kindOf(S.session) === kind) return;
  const v = S.tabs[kind];
  if (v) {
    try {
      await openSession(v.id);
      await restoreView(v);
      return;
    } catch (_) {
      S.tabs[kind] = null; // server đã đóng phiên này
      syncTabs();
    }
  }
  if (kind === 'live' && S.session && $('live-ct').value) { startLive(); return; }
  backToPicker();
  $(kind === 'live' ? 'live-ct' : 'd-from').focus();
}

// server tự đóng luồng realtime nếu 2 phút không ai hỏi → giữ nhịp khi đang ở tab khác
setInterval(() => {
  const v = S.tabs.live;
  if (v && !(S.session && S.session.id === v.id)) {
    api(`/api/session/${v.id}/info`).catch((err) => { if (err.status === 404 && S.tabs.live === v) { S.tabs.live = null; syncTabs(); } });
  }
}, 30000);

function gotoEnd() {
  if (S.session && S.session.live) {
    if (S.mode === 'all' && S.session.total - S.segStart > SEG) setSegment(Math.floor((S.session.total - 1) / SEG) * SEG);
    setFollow(true);
    return;
  }
  const last = total() - 1;
  if (last >= 0) gotoPos(last);
}

// ---------- tự kéo theo log mới (như Dozzle) ----------
function following() { return S.follow && S.session && S.session.live; }

function setFollow(on) {
  S.follow = on;
  const b = $('btn-follow');
  b.classList.toggle('on', on);
  b.textContent = on ? 'LIVE' : 'Tạm dừng';
  b.title = on ? 'Đang bám theo log mới nhất, cuộn lên để tạm dừng' : 'Bấm để về dòng mới nhất và tiếp tục LIVE';
  if (on) S.unseen = 0;
  renderUnseen();
  if (on) scheduleRender();
}

// nút nổi khi đang tạm dừng: số dòng đã về mà chưa xem
function renderUnseen() {
  const b = $('btn-new');
  b.classList.toggle('hidden', !(S.session && S.session.live) || S.follow);
  b.textContent = S.unseen ? `↓ ${S.unseen.toLocaleString('vi-VN')} dòng mới` : '↓';
}

// log mới về: đang tạm dừng thì đếm, đang LIVE thì đánh dấu để nháy (về dồn dập thì thôi cho đỡ rối)
function noteNewRows(added, firstId) {
  if (added <= 0) return;
  if (!S.follow) { S.unseen += added; renderUnseen(); }
  else if (firstId && added <= B) { S.freshFrom = firstId; S.freshUntil = Date.now() + 1500; }
}

// ---------- realtime (Dozzle) ----------
// view: bộ lọc cần giữ; reconnect: mở lại luồng đã bị server đóng
async function startLive(name = $('live-ct').value, view = null, reconnect = false) {
  const minutes = Number($('live-min').value) || 90;
  await withBusy(reconnect ? 'Đang nối lại log realtime…' : 'Đang mở log realtime…', `${name} · lấy lùi ${minutes} phút`, async (signal) => {
    try {
      const r = await api('/api/live/start', { method: 'POST', body: JSON.stringify({ container: name, minutes }), signal });
      signal.throwIfAborted();
      await openSession(r.sessionId);
      if (view) await restoreView({ ...view, id: r.sessionId, follow: true });
    } catch (err) {
      if (err.name !== 'AbortError') toast('Không mở được log realtime: ' + err.message, true);
      if (reconnect) { backToPicker(); S.tabs.live = null; syncTabs(); } // luồng cũ không còn gì để xem
    }
  });
}

// vừa mở: hỏi dày hơn để dòng đầu tiên hiện ra ngay
function fastPoll() {
  clearTimeout(S.fastTimer);
  if (S.session && S.session.live && !S.session.total && Date.now() - S.openedAt < 15000) S.fastTimer = setTimeout(livePoll, 400);
}

async function loadLiveContainers(quiet) {
  const sel = $('live-ct');
  const btn = $('btn-live-scan');
  btn.disabled = true;
  if (!sel.value) sel.innerHTML = '<option value="">Đang quét container…</option>';
  try {
    const r = await api('/api/live/containers');
    const keep = sel.value || r.current;
    sel.innerHTML = r.containers.length
      ? r.containers.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')
      : '<option value="">(không có container nào đang chạy)</option>';
    if (r.containers.includes(keep)) sel.value = keep;
    syncSvc();
    if (!quiet) toast(`Tìm thấy ${r.containers.length} container`);
  } catch (err) {
    if (!sel.value) sel.innerHTML = '<option value="">Chưa lấy được, bấm Quét container</option>';
    if (!quiet) toast(err.message, true);
  } finally {
    btn.disabled = false;
  }
}

// hỏi server mỗi 2s: file live lớn thêm → nối dòng mới vào view (và chạy lại bộ lọc nếu đang lọc)
async function livePoll() {
  if (!S.session || !S.session.live || S.livePolling) return;
  S.livePolling = true;
  const prev = S.session;
  try {
    const info = await api(`/api/session/${S.session.id}/info`);
    if (!S.session || info.id !== S.session.id) return;
    const oldTotal = S.session.total;
    const oldN = nBlocks();
    S.session = info;
    updateSessInfo();
    if (info.total === oldTotal) return;
    if (S.trace && S.trace.rows.size < 2 && !$('modal-trace').classList.contains('hidden')) loadTrace(); // response vừa về
    S.entries.delete(oldTotal - 1); // dòng cuối cũ có thể chưa ghi xong (stack trace)
    if (S.mode === 'filter') {
      // chỉ tìm phần mới (từ dòng cuối cũ — có thể chưa ghi xong) rồi nối vào kết quả đang có
      const q = $('search').value.trim();
      const from = Math.max(0, oldTotal - 1);
      const list = S.filterIds, before = list.length;
      const r = await api(`/api/session/${info.id}/search?q=${encodeURIComponent(q)}&level=${encodeURIComponent(S.level)}&max=100000&from=${from}`);
      if (S.mode !== 'filter' || S.filterIds !== list) return; // người dùng đã tìm cái khác
      let keep = list.length;
      while (keep > 0 && list[keep - 1] >= from) keep--;
      if (keep < list.length) {
        const lastBlk = S.blocks.get(Math.floor(keep / B));
        if (lastBlk) lastBlk.filled = false;
      }
      list.length = keep;
      for (const i of r.ids) list.push(i);
      noteNewRows(list.length - before, oldTotal);
      S.filterLabel = filterLabel({ total: keep + r.total, truncated: r.truncated }, q, S.level);
      $('filter-text').textContent = S.filterLabel;
    } else {
      noteNewRows(info.total - oldTotal, oldTotal);
      if (following() && info.total - S.segStart > SEG) { setSegment(Math.floor((info.total - 1) / SEG) * SEG); return; }
    }
    for (let i = S.heights.length; i < nBlocks(); i++) S.heights[i] = estimateBlockH();
    const lastBlk = S.blocks.get(Math.max(0, oldN - 1));
    if (lastBlk) lastBlk.filled = false;
    S.offsetsDirty = true;
    scheduleRender();
  } catch (err) {
    if (!S.session || S.session.id !== prev.id) return;
    if (err.status === 404) { // server đã đóng luồng (máy ngủ lâu, app khởi động lại) → tự mở lại, giữ bộ lọc
      clearInterval(S.liveTimer);
      saveView();
      startLive(prev.live.container, S.tabs.live, true);
      return;
    }
    S.session = prev; // chưa nối được phần mới: lần sau hỏi lại từ đúng chỗ này
    $('sess-info').textContent = `LIVE · ${prev.live.container} · mất kết nối, đang tự thử lại…`;
    $('btn-follow').classList.add('stale');
  } finally {
    S.livePolling = false;
    fastPoll();
  }
}

function filterLabel(r, q, level) {
  return `${r.total.toLocaleString('vi-VN')} kết quả` +
    (q ? ` cho "${q}"` : '') + (level ? ` · level=${level}` : '') +
    (r.truncated ? ' — chỉ hiển thị phần đầu (thu hẹp tìm kiếm để xem đủ)' : '');
}

function backToPicker() {
  clearInterval(S.liveTimer);
  saveView();
  S.session = null;
  syncTabs();
  $('viewer').classList.add('hidden');
  $('picker').classList.remove('hidden');
  location.hash = '';
}

// ---------- scan & load ----------
// signal: đang chạy trong màn hình chờ, lỗi để nơi gọi xử lý
async function doScan(signal) {
  const from = $('d-from').value, to = $('d-to').value;
  if (S.scanning) return;
  if (!from || !to) { toast('Chọn ngày Từ / Đến trước'); return; }
  if (from > to) { toast('Ngày Từ phải trước hoặc bằng ngày Đến', true); return; }
  const summary = $('scan-summary');
  S.scanning = true;
  S.scanFiles = [];
  $('btn-load').disabled = true;
  document.querySelectorAll('#btn-scan, .quick').forEach((b) => { b.disabled = true; });
  summary.classList.add('spin');
  summary.textContent = 'Đang quét bucket…';
  try {
    const body = { from, to, fromHour: S.scanFromHour, toHour: S.scanToHour };
    const r = await api('/api/scan', { method: 'POST', body: JSON.stringify(body), signal });
    if ($('d-from').value !== from || $('d-to').value !== to) { // đổi ngày trong lúc đang quét
      summary.innerHTML = 'Đã đổi ngày, bấm <b>Quét</b> để tìm lại.';
      return;
    }
    S.scanFiles = r.files;
    S.scanRange = body;
    const cached = r.files.filter((f) => f.cached).length;
    summary.innerHTML = r.count
      ? `Tìm thấy <b>${r.count}</b> file log · tổng <b>${fmtBytes(r.totalSize)}</b>` +
        (cached ? ` · <b>${cached}</b> file đã có trong cache (miễn tải lại)` : '') +
        ' — bấm <b>Tải &amp; mở logs</b>'
      : 'Không có file log nào trong khoảng này.';
    $('btn-load').disabled = r.count === 0;
    return r.count;
  } catch (err) {
    summary.textContent = '';
    if (signal) throw err;
    toast('Quét lỗi: ' + err.message, true);
  } finally {
    S.scanning = false;
    summary.classList.remove('spin');
    document.querySelectorAll('#btn-scan, .quick').forEach((b) => { b.disabled = false; });
  }
}

function setQuick(q) {
  const now = new Date();
  const localDate = (x) => `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`;
  S.scanFromHour = null;
  S.scanToHour = null;
  if (q === '24h') {
    const s = new Date(now.getTime() - 86400000);
    $('d-from').value = localDate(s);
    $('d-to').value = localDate(now);
    S.scanFromHour = s.getHours();
    S.scanToHour = now.getHours();
  } else if (q === '7d') {
    $('d-from').value = localDate(new Date(now.getTime() - 6 * 86400000));
    $('d-to').value = localDate(now);
  } else {
    $('d-from').value = localDate(new Date(now.getTime() - 29 * 86400000));
    $('d-to').value = localDate(now);
  }
  doScan();
}

async function startJob() {
  const range = S.scanRange;
  const body = { files: S.scanFiles.map((f) => ({ key: f.key, date: f.date, hour: f.hour, size: f.size })) };
  const { jobId } = await api('/api/load', { method: 'POST', body: JSON.stringify(body) });
  return { jobId, range };
}

function jobText(j) {
  return (j.phase === 'index' ? 'Đang đánh chỉ mục…' : `Đang tải & giải nén ${j.done}/${j.total}`) +
    ` · ${fmtBytes(j.bytesDone)}/${fmtBytes(j.bytesTotal)}`;
}

async function doLoad() {
  if (!S.scanFiles.length) return;
  $('btn-load').disabled = true; // bấm hai lần không tạo hai lượt tải
  try {
    const r = await startJob();
    pollJob(r.jobId, r.range);
  } catch (err) {
    $('btn-load').disabled = false;
    toast('Tải lỗi: ' + err.message, true);
  }
}

function pollJob(id, range) {
  S.currentJobId = id;
  $('progress').classList.remove('hidden');
  $('pbar-errors').classList.add('hidden');
  $('pbar-fill').style.width = '0%';
  $('pbar-text').textContent = 'Đang bắt đầu tải…';
  clearInterval(S.jobTimer);
  S.jobTimer = setInterval(async () => {
    let j;
    try { j = await api('/api/job/' + id); } catch (err) {
      if (err.status !== 404) return; // mạng chập chờn: lần sau hỏi lại
      j = { status: 'error', errors: ['App đã khởi động lại, hãy tải lại'] };
    }
    const pct = j.bytesTotal > 0 ? Math.round((j.bytesDone / j.bytesTotal) * 100) : (j.done / Math.max(1, j.total)) * 100;
    $('pbar-fill').style.width = Math.min(100, pct) + '%';
    const cur = j.current ? j.current.split('/').pop() : '';
    $('pbar-text').textContent = jobText(j) + (cur ? ` · ${cur}` : '');
    if (j.errors && j.errors.length) {
      $('pbar-errors').classList.remove('hidden');
      $('pbar-error-list').textContent = j.errors.join('\n');
    }
    if (j.status !== 'running') {
      clearInterval(S.jobTimer);
      $('btn-load').disabled = !S.scanFiles.length;
      if (j.status === 'done') {
        S.ranges[j.sessionId] = range;
        $('pbar-text').textContent = 'Xong!';
        setTimeout(() => $('progress').classList.add('hidden'), 800);
        if (S.session) { // đang xem log khác: không giật màn hình, chỉ báo
          S.tabs.minio = { id: j.sessionId };
          syncTabs();
          toast('Đã tải xong — bấm tab Log theo ngày để xem');
        } else openSession(j.sessionId).catch((e) => toast(e.message, true));
      } else if (j.status === 'canceled') {
        toast('Đã hủy tải');
        $('progress').classList.add('hidden');
      } else {
        toast('Tải gặp lỗi — xem chi tiết bên dưới', true);
      }
    }
  }, 700);
}

// ---------- search / filter ----------
async function doSearch() {
  if (!S.session) return;
  const q = $('search').value.trim();
  const level = S.level;
  if (!q && !level) { clearFilter(); return; }
  const fb = $('filter-bar');
  fb.classList.remove('hidden');
  const seq = ++S.searchSeq;
  $('filter-text').textContent = 'Đang tìm…';
  $('filter-text').classList.add('spin');
  try {
    const r = await api(`/api/session/${S.session.id}/search?q=${encodeURIComponent(q)}&level=${encodeURIComponent(level)}&max=100000`);
    if (seq !== S.searchSeq) return; // đã tìm cái khác, bỏ lọc hoặc chuyển phiên
    S.mode = 'filter';
    $('viewport').classList.add('is-filter');
    S.filterIds = r.ids;
    S.q = searchHighlightTerm(q);
    S.filterLabel = filterLabel(r, q, level);
    $('filter-text').textContent = S.filterLabel;
    $('jump-status').textContent = '';
    resetViewData();
  } catch (err) {
    if (seq !== S.searchSeq) return;
    $('filter-text').textContent = S.mode === 'filter' ? S.filterLabel : '';
    fb.classList.toggle('hidden', S.mode !== 'filter');
    toast('Tìm kiếm lỗi: ' + err.message, true);
  } finally {
    if (seq === S.searchSeq) $('filter-text').classList.remove('spin');
  }
}

function exportFilteredLogs() {
  if (S.mode !== 'filter' || !S.session) return;
  const params = new URLSearchParams({ q: $('search').value.trim(), level: S.level });
  window.location.href = `/api/session/${encodeURIComponent(S.session.id)}/export?${params}`;
}

function addAdvancedRow(value = '', join = 'AND') {
  const row = document.createElement('div');
  row.className = 'advanced-row';
  row.innerHTML = `<input class="advanced-value" placeholder="Từ khóa hoặc cụm từ…" value="${esc(value)}" spellcheck="false">
    <select class="advanced-join" aria-label="Toán tử"><option value="AND">AND</option><option value="OR">OR</option><option value="NOT">IS NOT</option></select>
    <button class="remove-condition" title="Xóa điều kiện" aria-label="Xóa điều kiện">×</button>`;
  row.querySelector('.advanced-join').value = join;
  row.querySelector('.remove-condition').addEventListener('click', () => {
    if (document.querySelectorAll('.advanced-row').length > 1) row.remove();
    else row.querySelector('.advanced-value').value = '';
  });
  $('advanced-rows').appendChild(row);
}

function applyAdvancedSearch() {
  const q = joinConditions([...document.querySelectorAll('.advanced-row')].map((row) =>
    [row.querySelector('.advanced-value').value.trim(), row.querySelector('.advanced-join').value]));
  if (!q) return;
  $('search').value = q;
  doSearch();
}

function clearFilter() {
  S.searchSeq++;
  $('filter-text').classList.remove('spin');
  S.mode = 'all';
  $('viewport').classList.remove('is-filter');
  S.filterIds = null;
  S.level = '';
  S.q = '';
  S.segStart = 0;
  updateLevelChips('');
  $('filter-bar').classList.add('hidden');
  $('search').value = '';
  $('jump-status').textContent = '';
  resetViewData();
}

function updateLevelChips(value) {
  const active = new Set(value.split(',').filter(Boolean));
  document.querySelectorAll('#level-chips button').forEach((b) => {
    const level = b.dataset.level;
    b.classList.toggle('on', level === '' ? active.size === 0 : active.has(level));
    b.classList.toggle('excluded', level !== '' && active.has('-' + level));
  });
}

function toggleLevel(level, exclude) {
  const values = new Set(S.level.split(',').filter(Boolean));
  const wasSelected = values.has(level);
  values.delete(level);
  values.delete('-' + level);
  if (exclude) values.add('-' + level);
  else if (!wasSelected) values.add(level);
  S.level = [...values].join(',');
}

function searchHighlightTerm(query) {
  const tokens = query.match(/"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|\S+/g) || [];
  const structured = tokens.some((token) => token.startsWith('-') || /^(AND|OR)$/i.test(token) || /^(level|lv|thread|th|logger|log):/i.test(token));
  if (!structured) return query;
  for (const token of tokens) {
    if (/^(AND|OR)$/i.test(token) || token.startsWith('-') || /^(level|lv|thread|th|logger|log):/i.test(token)) continue;
    return token.replace(/^(["'])(.*)\1$/, '$2');
  }
  return '';
}

// ---------- cache modal ----------
async function openCache() {
  $('modal-cache').classList.remove('hidden');
  await refreshCache();
}

async function refreshCache() {
  const st = await api('/api/cache');
  $('cache-summary').innerHTML =
    `Tổng dung lượng: <b>${fmtBytes(st.totalBytes)}</b> · thư mục: <code>${esc(st.root)}</code>` +
    (st.archBytes > 0 ? ` · file .tar.gz giữ lại: ${fmtBytes(st.archBytes)}` : '') +
    `<br>Tự dọn cache cũ hơn <b>${S.cfg.autoCleanDays || 0}</b> ngày khi mở app${S.cfg.autoCleanDays ? '' : ' (đang tắt)'}`;
  const rows = [...(st.extracted || []), ...(st.imported || [])];
  let h = '';
  if (rows.length) {
    h = '<table><tr><th>Ngày</th><th class="num">File</th><th class="num">Dung lượng</th><th></th></tr>';
    for (const d of rows) {
      h += `<tr><td>${esc(d.date)}</td><td class="num">${d.files}</td><td class="num">${fmtBytes(d.bytes)}</td>` +
        `<td><button class="small danger" data-deldate="${esc(d.date)}">Xóa</button></td></tr>`;
    }
    h += '</table>';
  } else {
    h = '<p class="muted">Cache trống — chưa có gì được tải về.</p>';
  }
  $('cache-table').innerHTML = h;
  $('cache-table').querySelectorAll('[data-deldate]').forEach((btn) => {
    btn.onclick = async () => {
      await api('/api/cache/delete', { method: 'POST', body: JSON.stringify({ date: btn.dataset.deldate }) });
      toast('Đã xóa cache ngày ' + btn.dataset.deldate);
      refreshCache();
    };
  });
}

// ---------- settings ----------
async function openSettings() {
  const st = await api('/api/state');
  S.cfg = st.config;
  $('st-url').value = S.cfg.consoleUrl || '';
  $('st-login').value = S.cfg.loginUrl || '';
  $('st-user').value = S.cfg.username || '';
  $('st-pass').value = '';
  $('st-bucket').value = S.cfg.bucket || '';
  $('st-cachedir').value = S.cfg.cacheDir || '';
  $('st-keep').checked = !!S.cfg.keepArchives;
  $('st-cleandays').value = S.cfg.autoCleanDays != null ? S.cfg.autoCleanDays : 14;
  $('st-dz-url').value = S.cfg.dozzleUrl || '';
  $('st-dz-user').value = S.cfg.dozzleUser || '';
  $('st-dz-pass').value = '';
  $('st-msg').textContent = '';
  $('st-envpath').textContent = 'File cấu hình: ' + (S.cfg.envPath || '.env');
  $('modal-settings').classList.remove('hidden');
}

async function saveSettings() {
  const msg = $('st-msg');
  msg.className = 'msg spin';
  msg.textContent = 'Đang lưu…';
  try {
    const cfgBody = {
      consoleUrl: $('st-url').value.trim(),
      loginUrl: $('st-login').value.trim(),
      username: $('st-user').value.trim(),
      password: $('st-pass').value.trim(),
      bucket: $('st-bucket').value.trim(),
    };
    if (!cfgBody.password) delete cfgBody.password;
    const r = await api('/api/config', { method: 'POST', body: JSON.stringify(cfgBody) });
    S.cfg = r.config;
    fillBucketDatalist('st-buckets', r.buckets || []);
    updateBucketBadge();
    await api('/api/settings', {
      method: 'POST',
      body: JSON.stringify({
        cacheDir: $('st-cachedir').value.trim(),
        keepArchives: $('st-keep').checked ? 'true' : 'false',
        autoCleanDays: $('st-cleandays').value.trim() || '0',
        dozzleUrl: $('st-dz-url').value.trim(),
        dozzleUser: $('st-dz-user').value.trim(),
        dozzlePass: $('st-dz-pass').value.trim(),
      }),
    });
    msg.className = 'msg ok';
    msg.textContent = 'Đã lưu!';
    const st = await api('/api/state');
    S.cfg = st.config;
    updateBucketBadge();
    updateLiveHint();
    if (S.cfg.dozzleUrl) loadLiveContainers(true);
    setTimeout(() => { $('modal-settings').classList.add('hidden'); }, 700);
  } catch (err) {
    msg.className = 'msg';
    msg.textContent = err.message;
  }
}

async function testConn() {
  const msg = $('st-msg');
  msg.className = 'msg spin';
  msg.textContent = 'Đang đăng nhập vào MinIO Console…';
  try {
    // lưu tạm các giá trị trên form để backend dùng khi test
    const cfgBody = {
      consoleUrl: $('st-url').value.trim(),
      loginUrl: $('st-login').value.trim(),
      username: $('st-user').value.trim(),
      password: $('st-pass').value.trim(),
      bucket: $('st-bucket').value.trim(),
    };
    if (!cfgBody.password) delete cfgBody.password;
    if (cfgBody.consoleUrl || cfgBody.loginUrl) {
      await api('/api/config', { method: 'POST', body: JSON.stringify(cfgBody) });
    }
    const r = await api('/api/test', { method: 'POST' });
    fillBucketDatalist('st-buckets', r.buckets || []);
    if (!r.bucket && r.buckets && r.buckets.length === 1) $('st-bucket').value = r.buckets[0];
    msg.className = 'msg ok';
    let m;
    if (r.mode === 'console') {
      m = `OK! Kết nối qua MinIO Console: ${r.endpoint} (S3 API không public)`;
    } else {
      m = `OK! S3 API: ${r.endpoint}`;
    }
    if (r.buckets) m += ` · ${r.buckets.length} bucket`;
    if (r.dates != null) m += ` · bucket có ${r.dates} ngày`;
    msg.textContent = m;
  } catch (err) {
    msg.className = 'msg';
    msg.textContent = err.message;
  }
}

// ---------- bucket helpers ----------
function parseBucketFromUrl(u) {
  if (!u) return '';
  let m = u.match(/\/browser\/([^\/?#]+)/i);
  if (m) return decodeURIComponent(m[1]);
  m = u.match(/\/buckets\/([^\/?#]+)/i);
  if (m) return decodeURIComponent(m[1]);
  return '';
}

function fillBucketDatalist(id, buckets) {
  if (buckets && buckets.length) { S.buckets = buckets; syncSvc(); }
  const dl = $(id);
  if (!dl) return;
  dl.innerHTML = '';
  for (const b of buckets || []) {
    const o = document.createElement('option');
    o.value = b;
    dl.appendChild(o);
  }
}

// sau khi lưu cấu hình thành công: gợi ý bucket nếu chưa chọn
async function afterConfigSaved(r) {
  const buckets = r.buckets || [];
  fillBucketDatalist('su-buckets', buckets);
  fillBucketDatalist('st-buckets', buckets);
  updateBucketBadge();
  if (!S.cfg.bucket && buckets.length === 1) {
    try {
      const r2 = await api('/api/config', { method: 'POST', body: JSON.stringify({ bucket: buckets[0] }) });
      S.cfg = r2.config;
      updateBucketBadge();
      toast('Đã chọn bucket: ' + buckets[0]);
    } catch (_) { /* bỏ qua */ }
  } else if (!S.cfg.bucket && buckets.length > 1) {
    toast('Đăng nhập OK — còn ' + buckets.length + ' bucket, hãy chọn 1 bucket trong Cài đặt');
    openSettings();
  }
}

function updateLiveHint() {
  $('live-hint').classList.toggle('hidden', !!S.cfg.dozzleUrl);
}

function updateBucketBadge() {
  if (S.scanBucket !== S.cfg.bucket) { // danh sách file đã quét là của bucket cũ
    S.scanBucket = S.cfg.bucket;
    resetScan('Bấm <b>Quét</b> để xem có bao nhiêu file log trong khoảng này.');
  }
  syncSvc();
}

function resetScan(html) {
  S.scanFiles = [];
  $('btn-load').disabled = true;
  if (!S.scanning) $('scan-summary').innerHTML = html;
}

// ---------- đổi nhanh service: bucket (MinIO) hoặc container (Dozzle) ----------
// server gắn bucket vào key: 2026-12-29/<bucket>@file.tar.gz; file mở từ máy thì không có
function sessionBucket(s) {
  const f = s.files && s.files[0];
  if (!f || f.date === 'imported') return '';
  const name = f.key.split('/').pop();
  return name.slice(0, Math.max(0, name.indexOf('@')));
}

// ô chọn luôn nói đúng log đang xem là của service nào
function syncSvc() {
  const s = S.session, sel = $('svc');
  const cur = s && s.live ? s.live.container : s ? sessionBucket(s) : (S.cfg && S.cfg.bucket) || '';
  const list = s && s.live ? [...$('live-ct').options].map((o) => o.value).filter(Boolean) : S.buckets;
  const all = cur && !list.includes(cur) ? [cur, ...list] : list;
  const html = (cur ? '' : `<option value="">${s ? 'File trên máy' : 'Chọn bucket'}</option>`) +
    all.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
  sel.value = cur;
  sel.title = s && s.live ? 'Đổi sang container khác (Dozzle)' : 'Đổi sang bucket khác (MinIO)';
  sel.setAttribute('aria-label', sel.title);
  sel.classList.toggle('hidden', !all.length);
}

async function switchService(name) {
  if (!name) return;
  if (S.session && S.session.live) {
    saveView();
    $('live-ct').value = name;
    await startLive(name, S.tabs.live);
    if (S.session && S.session.live) $('live-ct').value = S.session.live.container;
  } else await switchBucket(name);
  syncSvc(); // hủy hoặc lỗi thì trả ô chọn về service đang xem
}

// chuyển bucket, nếu đang xem log thì mở luôn cùng khoảng ngày + bộ lọc ở bucket mới
async function switchBucket(bucket) {
  const s = S.session, old = S.cfg.bucket;
  let range = null;
  if (s && sessionBucket(s)) {
    const dates = s.files.map((f) => f.date).sort();
    range = S.ranges[s.id] || { from: dates[0], to: dates[dates.length - 1], fromHour: null, toHour: null };
  }
  saveView();
  const view = s && S.tabs.minio;
  await withBusy('Đang chuyển service…', bucket, async (signal) => {
    const connect = (b, sig) => api('/api/config', { method: 'POST', body: JSON.stringify({ bucket: b }), signal: sig });
    try {
      if (bucket !== old) await connect(bucket, signal);
      S.cfg.bucket = bucket;
      updateBucketBadge();
      if (!range) {
        if (s) backToPicker();
        toast('Đã chuyển sang ' + bucket);
        return;
      }
      $('d-from').value = range.from;
      $('d-to').value = range.to;
      S.scanFromHour = range.fromHour;
      S.scanToHour = range.toHour;
      $('busy-detail').textContent = `${bucket} · đang quét file log`;
      if (!await doScan(signal)) throw new Error(`không có log trong khoảng ${range.from} → ${range.to}`);
      const j = await loadScanned(signal, (t) => { $('busy-detail').textContent = `${bucket} · ${t}`; });
      await openSession(j.sessionId);
      await restoreView({ ...view, id: j.sessionId, seg: 0, heights: [], top: 0 });
      if (j.errors && j.errors.length) toast(`${j.errors.length} file không tải được: ${j.errors[0]}`, true);
    } catch (err) {
      if (err.name !== 'AbortError') toast(`Không chuyển được sang ${bucket}: ${err.message}`, true);
      // hủy hoặc lỗi: giữ log đang xem và nối lại bucket cũ
      if (bucket !== old) {
        S.cfg.bucket = old;
        updateBucketBadge();
        await connect(old).catch(() => {});
      }
    }
  });
}

// tải các file vừa quét và chờ xong; bấm Hủy thì dừng cả phía server
async function loadScanned(signal, onText) {
  const { jobId, range } = await startJob();
  for (;;) {
    await new Promise((r) => setTimeout(r, 400));
    if (signal.aborted) {
      api(`/api/job/${jobId}/cancel`, { method: 'POST' }).catch(() => {});
      signal.throwIfAborted();
    }
    const j = await api('/api/job/' + jobId);
    if (j.status === 'done') { S.ranges[j.sessionId] = range; return j; }
    if (j.status !== 'running') throw new Error((j.errors && j.errors[0]) || 'tải log bị dừng');
    onText(jobText(j));
  }
}

// ---------- setup screen ----------
async function saveSetup() {
  const msg = $('su-msg');
  msg.className = 'msg spin';
  msg.textContent = 'Đang lưu & đăng nhập…';
  try {
    const r = await api('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        consoleUrl: $('su-url').value.trim(),
        loginUrl: $('su-login').value.trim(),
        username: $('su-user').value.trim(),
        password: $('su-pass').value.trim(),
        bucket: $('su-bucket').value.trim(),
      }),
    });
    msg.className = 'msg ok';
    msg.textContent = 'Đăng nhập OK!';
    S.cfg = r.config;
    if (r.mode === 'console') toast('Kết nối qua MinIO Console (S3 API không public)');
    await afterConfigSaved(r);
    setTimeout(() => $('setup').classList.add('hidden'), 500);
  } catch (err) {
    msg.className = 'msg';
    msg.textContent = err.message;
  }
}

// ---------- tính nhanh: bấm số trong JSON ----------
let calcOp = '+';

function renderCalc() {
  const v = calc($('calc-q').value);
  $('calc-r').textContent = v == null ? '= …' : '= ' + v.toLocaleString('vi-VN', { maximumFractionDigits: 10 });
  $('calc-copy').disabled = v == null;
}

function onNumClick(e) {
  const el = e.target.closest('.jn, .jnum');
  if (!el || !getSelection().isCollapsed) return; // đang bôi đen để copy
  const box = el.closest('.jmodal-card, #json-panel');
  if (box.id === 'json-panel') setPin(true); // rê chuột qua log không làm mất JSON đang tính
  box.append($('calc'));
  $('calc').classList.remove('hidden');
  const q = $('calc-q');
  q.value = calcAppend(q.value, calcOp, el.textContent.replace(/"/g, ''));
  q.scrollLeft = q.scrollWidth;
  renderCalc();
}

// trỏ vào thanh dọc nào thì sáng thanh đó, trỏ vào chữ thì sáng thanh của khối trong cùng; bấm vào thanh để giữ sáng, bấm lại để tắt
// không dùng :has(:hover) vì JSON vài chục nghìn dòng bị khựng
function initJsonGuide(body) {
  let act = null;
  const light = (el) => {
    if (el === act) return;
    if (act) act.classList.remove('act');
    act = el;
    if (act) act.classList.add('act');
  };
  body.addEventListener('mouseover', (e) => light(e.target.closest('details[data-n][open]')));
  body.addEventListener('mouseleave', () => light(null));
  body.addEventListener('click', (e) => {
    if (!e.target.matches('details[data-n]')) return; // thanh là ::after nên target là chính details, bấm chữ thì là phần tử con
    const old = body.querySelector('.pin');
    if (old) old.classList.remove('pin');
    if (old !== e.target) e.target.classList.add('pin');
  });
}

function initCalc() {
  for (const id of ['jp-body', 'jm-body', 'cmp-out']) $(id).addEventListener('click', onNumClick);
  for (const id of ['jp-body', 'jm-body']) initJsonGuide($(id));
  $('calc-q').addEventListener('input', renderCalc);
  $('calc-op').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    calcOp = b.dataset.v;
    setSegState($('calc-op'), calcOp);
  }));
  $('calc-copy').addEventListener('click', () => copyJson(String(calc($('calc-q').value)), $('calc-copy')));
  $('calc-close').addEventListener('click', () => {
    $('calc-q').value = '';
    calcOp = '+';
    setSegState($('calc-op'), calcOp);
    $('calc').classList.add('hidden');
  });
}

// báo ngay trên nút vừa bấm, 1,5 giây sau trả lại chữ cũ
function flashDone(btn) {
  clearTimeout(btn.doneTimer);
  btn.dataset.label ||= btn.textContent;
  btn.textContent = '✓ Đã copy';
  btn.classList.add('done');
  btn.doneTimer = setTimeout(() => { btn.textContent = btn.dataset.label; btn.classList.remove('done'); }, 1500);
}

async function copyJson(text, btn) {
  try { await navigator.clipboard.writeText(text); flashDone(btn); }
  catch (_) { toast('Không copy được', true); }
}

// gói JSON thành file .json trong clipboard để dán vào khung chat; server ở máy khác thì tải file về
async function copyJsonFile(text, btn) {
  if (!text) return;
  btn.disabled = true;
  try {
    const r = await api('/api/copy-file', { method: 'POST', body: JSON.stringify({ json: text }) });
    if (r.copied) { flashDone(btn); toast(`Đã copy ${r.name}, dán vào khung chat để gửi`); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([r.text], { type: 'application/json' }));
    a.download = r.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Không đặt được file vào clipboard, đã tải ${r.name} về máy`);
  } catch (err) {
    toast('Copy file lỗi: ' + err.message, true);
  } finally {
    btn.disabled = false;
  }
}

async function quitApp() {
  if (!confirm('Đóng Log Viewer và server local?')) return;
  const btn = $('btn-quit');
  btn.disabled = true;
  btn.textContent = 'Đang thoát…';
  try {
    await api('/api/shutdown', { method: 'POST' });
    toast('Log Viewer đã đóng');
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Thoát';
    toast('Không thể thoát app: ' + err.message, true);
  }
}

// ---------- events ----------
function wire() {
  document.querySelectorAll('.find-box').forEach(initFind);
  initCalc();
  // picker
  document.querySelectorAll('.quick').forEach((b) => b.addEventListener('click', () => setQuick(b.dataset.q)));
  $('btn-scan').addEventListener('click', () => doScan());
  // sửa ngày bằng tay: bỏ khoảng giờ của "24 giờ" và kết quả quét cũ
  for (const id of ['d-from', 'd-to']) $(id).addEventListener('change', () => {
    S.scanFromHour = S.scanToHour = null;
    resetScan('Đã đổi ngày, bấm <b>Quét</b> để tìm lại.');
  });
  $('btn-load').addEventListener('click', doLoad);
  $('btn-cancel').addEventListener('click', () => {
    if (S.currentJobId) api(`/api/job/${S.currentJobId}/cancel`, { method: 'POST' }).catch(() => {});
  });

  // viewer toolbar
  $('btn-back').addEventListener('click', backToPicker);
  $('tab-minio').addEventListener('click', () => switchTab('minio'));
  $('tab-live').addEventListener('click', () => switchTab('live'));
  $('svc').addEventListener('change', () => switchService($('svc').value));
  $('live-setup').addEventListener('click', openSettings);
  $('btn-end').addEventListener('click', gotoEnd);
  $('btn-live').addEventListener('click', () => startLive());
  $('busy-cancel').addEventListener('click', () => { if (busyCtl) busyCtl.abort(); });
  $('btn-live-scan').addEventListener('click', () => loadLiveContainers(false));
  $('btn-wrap').addEventListener('click', () => { S.wrap = !S.wrap; applyWrap(); });
  $('btn-meta').addEventListener('click', () => applyMeta($('viewer').classList.contains('no-meta')));
  $('btn-tz').addEventListener('click', () => { S.localTime = !S.localTime; applyTz(); });
  $('btn-clear-filter').addEventListener('click', clearFilter);
  $('btn-export-filter').addEventListener('click', exportFilteredLogs);
  $('btn-advanced').addEventListener('click', () => {
    $('advanced-filter').classList.toggle('hidden');
    if (!$('advanced-rows').children.length) addAdvancedRow();
  });
  $('btn-add-condition').addEventListener('click', () => addAdvancedRow());
  $('btn-apply-advanced').addEventListener('click', applyAdvancedSearch);
  $('btn-close-advanced').addEventListener('click', () => $('advanced-filter').classList.add('hidden'));
  $('search').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
  document.querySelectorAll('#level-chips button').forEach((b) => {
    b.addEventListener('click', (e) => {
      if (!b.dataset.level) S.level = '';
      else toggleLevel(b.dataset.level, e.shiftKey);
      updateLevelChips(S.level);
      if (!S.session) return;
      if (!S.level && !$('search').value.trim()) { clearFilter(); return; }
      doSearch();
    });
  });

  // viewport
  const vp = $('viewport');
  vp.addEventListener('scroll', () => {
    syncLogHead(); scheduleRender(); checkSegSwitch();
    // người dùng tự cuộn về đáy → bật lại tự kéo
    if (S.session && S.session.live && !S.follow && vp.scrollHeight - vp.scrollTop - vp.clientHeight <= 4) setFollow(true);
  });
  // chỉ thao tác cuộn LÊN của người dùng mới dừng tự kéo (cuộn do code không tính)
  vp.addEventListener('wheel', (e) => { if (e.deltaY < 0 && S.follow) setFollow(false); }, { passive: true });
  vp.addEventListener('touchmove', () => { if (S.follow) setFollow(false); }, { passive: true });
  vp.addEventListener('pointerdown', (e) => { if (e.target === vp && S.follow) setFollow(false); }); // kéo thanh cuộn
  vp.addEventListener('keydown', (e) => {
    if (S.follow && ['ArrowUp', 'PageUp', 'Home'].includes(e.key)) setFollow(false);
  });
  $('btn-follow').addEventListener('click', () => gotoEnd());
  $('btn-new').addEventListener('click', gotoEnd);
  // vùng log đổi kích thước (cửa sổ, đóng/mở khung JSON): chữ xuống dòng khác đi nên phải đo lại chiều cao
  new ResizeObserver(() => {
    for (const [i, blk] of S.blocks) if (blk.filled) measure(blk, i);
    scheduleRender();
  }).observe(vp);
  vp.addEventListener('mouseover', (e) => {
    const ch = e.target.closest && e.target.closest('.jch');
    if (ch) hoverJson(ch.textContent, ch);
  });
  const onLogClick = async (e) => {
    const btn = e.target.closest('.c-act button');
    if (btn) {
      const row = btn.closest('.entry');
      if (btn.dataset.act === 'goto') { $('modal-trace').classList.add('hidden'); gotoPos(+row.dataset.orig); }
      else {
        // dòng có nhiều đoạn JSON: lấy đoạn dài nhất
        const texts = [...row.querySelectorAll('.jch')].map((x) => x.textContent);
        pickCompare(texts.reduce((a, b) => (b.length > a.length ? b : a)));
      }
      return;
    }
    const tr = e.target.closest('.trace');
    if (tr) {
      if (getSelection().isCollapsed && vp.contains(tr)) openTrace(tr.dataset.trace, +tr.closest('.entry').dataset.orig);
      return;
    }
    const jch = e.target.closest && e.target.closest('.jch');
    if (jch) {
      if (!getSelection().isCollapsed) return; // đang bôi đen để copy, không bật popup
      // click = mở popup JSON (chủ động, không tự bật/tắt theo chuột)
      openJsonModal(jch.textContent);
      return;
    }
    const ln = e.target.closest && e.target.closest('.c-ln');
    if (ln) {
      const entry = ln.closest('.entry');
      const eData = vp.contains(entry) ? entryAt(+entry.dataset.pos) : S.trace.rows.get(+entry.dataset.orig);
      const raw = eData ? (eData.raw || eData.m) : '';
      try { await navigator.clipboard.writeText(raw); toast('Đã copy dòng #' + (+entry.dataset.orig + 1)); }
      catch (_) { toast('Không copy được (trình duyệt chặn clipboard)', true); }
      return;
    }
    const entry = e.target.closest && e.target.closest('.entry');
    if (entry && vp.contains(entry)) selectEntry(entry);
  };
  vp.addEventListener('click', onLogClick);
  $('tr-body').addEventListener('click', onLogClick);

  // json panel
  $('jp-close').addEventListener('click', () => {
    setPin(false);
    $('json-panel').classList.add('hidden');
    S.panelDismissed = true; // tắt rồi thì hover không tự bật lại
  });
  $('jp-pin').addEventListener('click', () => { if (S.currentJson) setPin(!S.pinned); });
  $('jp-copy').addEventListener('click', () => copyJson(S.currentJson, $('jp-copy')));
  $('jp-file').addEventListener('click', () => copyJsonFile(S.currentJson, $('jp-file')));
  $('jp-seg').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      S.jview = b.dataset.v;
      localStorage.setItem('lv-jview', S.jview);
      setSegState($('jp-seg'), S.jview);
      renderJsonInto($('jp-body'), S.currentJson);
    });
  });

  // so sánh JSON
  $('btn-compare').addEventListener('click', () => openCompare(S.cmpFirst));
  $('cmp-a').addEventListener('input', renderCompare);
  $('cmp-b').addEventListener('input', renderCompare);

  // popup JSON
  $('btn-format').addEventListener('click', openFormatter);
  $('jm-in').addEventListener('input', renderFormatter);
  $('jm-fix').addEventListener('click', applyJsonFix);
  $('jm-close').addEventListener('click', closeJsonModal);
  $('jm-copy').addEventListener('click', () => copyJson(S.modalJson, $('jm-copy')));
  $('jm-file').addEventListener('click', () => copyJsonFile(S.modalJson, $('jm-file')));
  $('jm-seg').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      S.jview = b.dataset.v;
      localStorage.setItem('lv-jview', S.jview);
      setSegState($('jm-seg'), S.jview);
      setSegState($('jp-seg'), S.jview);
      renderJsonInto($('jm-body'), S.modalJson);
      renderJsonInto($('jp-body'), S.currentJson);
    });
  });
  $('jmodal').addEventListener('click', (e) => { if (e.target === $('jmodal')) closeJsonModal(); });

  // bật/tắt khung JSON
  $('btn-json').addEventListener('click', () => {
    const panel = $('json-panel');
    if (panel.classList.contains('hidden')) {
      panel.classList.remove('hidden');
      S.panelDismissed = false;
      if (S.currentJson) renderJsonInto($('jp-body'), S.currentJson);
    } else {
      panel.classList.add('hidden');
      S.panelDismissed = true;
    }
    syncJsonSwitch();
  });

  // menu Hiển thị: bấm ra ngoài thì đóng
  const menu = $('view-menu');
  const syncJsonSwitch = () => $('btn-json').setAttribute('aria-pressed', !$('json-panel').classList.contains('hidden'));
  menu.addEventListener('toggle', syncJsonSwitch);
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.open = false; });

  $('btn-fs-down').addEventListener('click', () => setFontSize(S.fs - 1));
  $('btn-fs-up').addEventListener('click', () => setFontSize(S.fs + 1));
  $('theme').value = document.documentElement.dataset.theme;
  $('theme').addEventListener('change', () => {
    document.documentElement.dataset.theme = $('theme').value;
    localStorage.setItem('lv-theme', $('theme').value);
  });

  // nhảy tới dòng
  $('jump-line').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const n = parseInt(e.target.value, 10);
    if (n >= 1 && S.session) gotoPos(n - 1);
    else if (n >= 1) toast('Chưa mở logs');
    $('view-menu').open = false;
  });

  // header
  $('btn-settings').addEventListener('click', openSettings);
  $('btn-quit').addEventListener('click', quitApp);
  $('btn-cache').addEventListener('click', openCache);
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', async () => {
    const f = $('file-input').files[0];
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    await withBusy('Đang giải nén…', `${f.name} · ${fmtBytes(f.size)}`, async (signal) => {
      try {
        const j = await api('/api/import-upload', { method: 'POST', body: fd, signal });
        signal.throwIfAborted();
        await openSession(j.sessionId);
        toast('Đã mở ' + f.name);
      } catch (err) {
        if (err.name !== 'AbortError') toast('Mở file lỗi: ' + err.message, true);
      }
    });
    $('file-input').value = '';
  });

  // modals
  document.querySelectorAll('[data-close]').forEach((b) =>
    b.addEventListener('click', () => $(b.dataset.close).classList.add('hidden')));
  document.querySelectorAll('.overlay').forEach((o) =>
    o.addEventListener('click', (e) => { if (e.target === o && o.id !== 'gate') o.classList.add('hidden'); }));
  // khóa truy cập VPS
  $('gt-go').addEventListener('click', gateLogin);
  $('gt-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') gateLogin(); });

  $('st-save').addEventListener('click', saveSettings);
  $('st-test').addEventListener('click', testConn);
  $('su-save').addEventListener('click', saveSetup);

  // nút lấy danh sách bucket (dùng thông tin đang nhập trên form)
  $('st-buckets-btn').addEventListener('click', async () => {
    const btn = $('st-buckets-btn');
    btn.disabled = true;
    try {
      const cfgBody = {
        consoleUrl: $('st-url').value.trim(),
        loginUrl: $('st-login').value.trim(),
        username: $('st-user').value.trim(),
        password: $('st-pass').value.trim(),
      };
      if (!cfgBody.password) delete cfgBody.password;
      if (cfgBody.consoleUrl || cfgBody.loginUrl) {
        const r0 = await api('/api/config', { method: 'POST', body: JSON.stringify(cfgBody) });
        S.cfg = r0.config;
      }
      const r = await api('/api/buckets');
      fillBucketDatalist('st-buckets', r.buckets || []);
      if (!r.current && r.buckets && r.buckets.length) $('st-bucket').value = r.buckets[0];
      toast(`Có ${r.buckets.length} bucket — chọn 1 trong ô Bucket`);
    } catch (err) {
      toast(err.message, true);
    }
    btn.disabled = false;
  });

  // nút mở dialog chọn thư mục cache của máy
  $('st-pick').addEventListener('click', async () => {
    const btn = $('st-pick');
    btn.disabled = true;
    btn.textContent = 'Đang mở…';
    try {
      const r = await api('/api/pick-folder', { method: 'POST' });
      if (r.path) $('st-cachedir').value = r.path;
    } catch (err) {
      toast(err.message, true);
    }
    btn.disabled = false;
    btn.textContent = 'Chọn thư mục...';
  });

  // dán link /browser/<bucket> vào ô URL → tự điền bucket
  for (const [urlId, bucketId] of [['su-url', 'su-bucket'], ['st-url', 'st-bucket']]) {
    $(urlId).addEventListener('change', () => {
      const b = parseBucketFromUrl($(urlId).value);
      if (b && !$(bucketId).value) $(bucketId).value = b;
    });
  }
  $('cache-open').addEventListener('click', () => api('/api/cache/open', { method: 'POST' }).catch((e) => toast(e.message, true)));
  $('cache-clear').addEventListener('click', async () => {
    if (!confirm('Xóa TOÀN BỘ cache log đã tải? (file gốc trên MinIO không bị ảnh hưởng)')) return;
    await api('/api/cache/delete', { method: 'POST', body: JSON.stringify({ all: true }) });
    toast('Đã xóa toàn bộ cache');
    refreshCache();
  });

  // keyboard
  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.code === 'KeyZ') { e.preventDefault(); S.wrap = !S.wrap; applyWrap(); }
    if (e.altKey && ['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract'].includes(e.code)) {
      e.preventDefault();
      setFontSize(S.fs + (e.code === 'Equal' || e.code === 'NumpadAdd' ? 1 : -1));
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF' && !$('viewer').classList.contains('hidden')) {
      const open = (id) => !$(id).classList.contains('hidden');
      if (open('modal-trace') && !open('jmodal') && !open('modal-compare')) return; // khung này dùng tìm kiếm của trình duyệt
      e.preventDefault();
      const box = open('modal-compare') ? $('cmp-q')
        : open('jmodal') ? $('jm-q')
        : $('json-panel').contains(document.activeElement) ? $('jp-q') : $('search');
      box.focus();
      box.select();
    }
    if (e.key === 'Escape') {
      if (busyCtl) { busyCtl.abort(); return; }
      $('view-menu').open = false;
      // khung chồng nhau (JSON mở từ khung ghép cặp): mỗi lần Esc đóng khung trên cùng
      const top = [...document.querySelectorAll('.overlay:not(.hidden, #setup, #gate)')].pop();
      if (top) top.classList.add('hidden');
      else setPin(false);
    }
  });
}

// ---------- trạng thái kết nối: MinIO, hoặc Dozzle khi đang xem realtime ----------
function setConn(state, text, detail) {
  S.conn = { state, text, detail };
  renderConn();
  document.querySelectorAll('#btn-scan, .quick').forEach((b) => { b.disabled = state === 'busy' || S.scanning; });
}

function renderConn() {
  let { state, text, detail } = S.conn;
  const live = S.session && S.session.live;
  if (live && !S.appDown) {
    detail = live.status;
    if (detail.startsWith('lỗi:')) { state = 'err'; text = 'Dozzle lỗi — đang tự thử lại'; }
    else if (detail.startsWith('đang kết nối')) { state = 'busy'; text = 'Đang kết nối Dozzle…'; }
    else { state = 'ok'; text = 'Đã kết nối Dozzle'; }
  }
  const c = $('conn');
  c.className = 'conn ' + state;
  if (c.textContent !== text) c.textContent = text;
  c.title = detail || '';
}

async function pollConn() {
  let ready = false;
  try {
    const st = await api('/api/state');
    ready = st.clientReady;
    S.appDown = false;
    if (ready) {
      setConn('ok', 'Đã kết nối MinIO');
      if (!S.bucketsAsked) {
        S.bucketsAsked = true;
        api('/api/buckets').then((r) => fillBucketDatalist('st-buckets', r.buckets)).catch(() => { S.bucketsAsked = false; });
      }
    }
    else if (st.connecting) setConn('busy', 'Đang kết nối MinIO…');
    else if (!st.configured) setConn('err', 'Chưa cấu hình MinIO');
    else setConn('err', 'Không kết nối được MinIO — đang tự thử lại', st.connError);
  } catch (err) {
    if (!$('gate').classList.contains('hidden')) return; // đăng nhập xong trang tự tải lại
    S.appDown = true;
    setConn('err', 'Mất kết nối với app', err.message);
  }
  setTimeout(pollConn, ready ? 10000 : 1500);
}

// ---------- báo cho app biết tab còn mở (macOS: đóng tab cuối là thoát app) ----------
async function keepAlive() {
  for (;;) {
    try {
      const r = await fetch('/api/alive');
      if (r.status !== 200) return; // app không dùng tính năng này
      await r.text(); // treo ở đây tới khi tab đóng hoặc app tắt
    } catch (_) { /* app vừa tắt hoặc khởi động lại */ }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
}

// ---------- boot ----------
async function boot() {
  S.wrap = localStorage.getItem('lv-wrap') !== '0';
  S.localTime = localStorage.getItem('lv-tz') !== '0';
  const jv = localStorage.getItem('lv-jview');
  S.jview = (jv === 'table' || jv === 'json') ? jv : null;
  applyWrap();
  applyMeta(localStorage.getItem('lv-meta') === '1');
  applyTz();
  initColumns();
  wire();
  pollConn();
  // nhiều tab chỉ cần 1 tab giữ kết nối: trình duyệt giới hạn 6 kết nối mỗi địa chỉ
  if (navigator.locks) navigator.locks.request('lv-alive', keepAlive);
  else keepAlive();

  const today = new Date();
  const ld = `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`;
  $('d-from').value = ld;
  $('d-to').value = ld;

  try {
    const st = await api('/api/state');
    S.cfg = st.config;
    updateBucketBadge();
    // điền sẵn form setup
    $('su-url').value = S.cfg.consoleUrl || '';
    $('su-login').value = S.cfg.loginUrl || '';
    $('su-user').value = S.cfg.username || '';
    $('su-bucket').value = S.cfg.bucket || '';
    updateLiveHint();
    if (S.cfg.dozzleUrl) loadLiveContainers(true); // tự quét sẵn khi mở app
  } catch (err) {
    toast('Không nói chuyện được với server: ' + err.message, true);
  }

  // mở lại session qua #session=... (dùng khi debug/test)
  const m = location.hash.match(/session=([\w-]+)/);
  if (m) {
    openSession(m[1]).catch(() => { toast('Session cũ đã hết hạn', true); location.hash = ''; });
    return; // đang mở session thì không hiện màn hình setup đè lên
  }

  if (S.cfg) {
    if (!S.cfg.consoleUrl && !S.cfg.loginUrl && !S.cfg.username) {
      $('setup').classList.remove('hidden'); // chưa có cấu hình nào
    } else if (!S.cfg.bucket) {
      // đã đăng nhập được nhưng chưa chọn bucket
      openSettings().catch(() => {});
      toast('Hãy chọn bucket chứa log');
    }
  }
}

boot();
