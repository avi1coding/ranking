/* ===================== Rank It! — game logic ===================== */

/* ---------- state ---------- */
const state = {
  topic: null,        // { name, emoji, options }
  count: null,        // number of ranking slots (3–10)
  pool: [],           // shuffled options for this round
  poolIndex: 0,       // pointer into pool
  current: null,      // current item string
  slots: [],          // slots[i] = item placed at rank i+1 (or null)
};

const WHEEL_COLORS = [
  "#ff5d8f", "#7c5cff", "#38e8c6", "#ffd166", "#ff8c42",
  "#5d9bff", "#c46bff", "#3ddc84", "#ff6b6b", "#46c2ff",
  "#f78fb3", "#9b8cff",
];

/* ---------- helpers ---------- */
const $ = (id) => document.getElementById(id);

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function showScreen(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  $(id).classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* total option count for the stats line */
function totalOptions() {
  return TOPICS.reduce((n, t) => n + t.options.length, 0);
}

/* ============================================================
   WHEEL
   A reusable spinning wheel drawn on a canvas.
   - segments: array of label strings shown on the wheel
   - resolve(targetIndex): lands the pointer on that segment
   - double-click while spinning skips straight to the result
   ============================================================ */
class Wheel {
  constructor(canvas, hintEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.hintEl = hintEl;
    this.segments = [];
    this.angle = 0;          // current rotation (radians)
    this.spinning = false;
    this.locked = false;     // result chosen — ignore further taps until reset
    this.raf = null;
    this.onSpinRequest = null; // called when an idle wheel is tapped
    this.skip = false;
    this._lastTap = -1e9;
    this.size = 380;         // logical drawing size (CSS px); scaled for DPI below

    // crisp rendering on high-DPI phone screens
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.width = this.size * dpr;
    canvas.height = this.size * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Unified tap handler that works for BOTH mouse click and touch tap.
    // Idle → start spin. Spinning → a quick second tap skips to the result.
    const onTap = () => {
      const now = (performance && performance.now) ? performance.now() : 0;
      const isDouble = now - this._lastTap < 350;
      this._lastTap = now;
      if (this.locked) return;
      if (this.spinning) { if (isDouble) this.skip = true; return; }
      if (this.onSpinRequest) this.onSpinRequest();
    };
    canvas.addEventListener("click", onTap);
    // keep desktop double-click as a redundant skip path
    canvas.addEventListener("dblclick", () => { if (this.spinning) this.skip = true; });
  }

  setSegments(segments) {
    this.segments = segments;
    this.draw();
  }

  draw() {
    const { ctx, segments, angle } = this;
    const N = segments.length;
    const S = this.size;
    const cx = S / 2;
    const cy = S / 2;
    const r = cx - 6;
    ctx.clearRect(0, 0, S, S);
    const seg = (Math.PI * 2) / N;

    for (let i = 0; i < N; i++) {
      const start = angle + i * seg;
      const end = start + seg;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, start, end);
      ctx.closePath();
      ctx.fillStyle = WHEEL_COLORS[i % WHEEL_COLORS.length];
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = 2;
      ctx.stroke();

      // label
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(start + seg / 2);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(255,255,255,0.96)";
      ctx.font = `600 ${Math.max(11, Math.min(18, 150 / N + 7))}px Fredoka, sans-serif`;
      let label = segments[i];
      const max = N > 10 ? 12 : 16;
      if (label.length > max) label = label.slice(0, max - 1) + "…";
      ctx.shadowColor = "rgba(0,0,0,0.35)";
      ctx.shadowBlur = 3;
      ctx.fillText(label, r - 14, 0);
      ctx.restore();
    }

    // hub
    ctx.beginPath();
    ctx.arc(cx, cy, 26, 0, Math.PI * 2);
    ctx.fillStyle = "#15163a";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#ffd166";
    ctx.font = "20px serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("🎯", cx, cy + 1);
  }

  /* Land the wheel so that `targetIndex` ends under the top pointer.
     Returns a promise that resolves when the wheel stops (or is skipped). */
  spinTo(targetIndex) {
    return new Promise((resolve) => {
      const N = this.segments.length;
      const seg = (Math.PI * 2) / N;
      // pointer sits at top (-90deg). We want target segment center there.
      const pointer = -Math.PI / 2;
      const targetCenter = targetIndex * seg + seg / 2;
      const turns = 5 + Math.floor(Math.random() * 3); // 5–7 full turns
      // normalize current angle
      const base = this.angle % (Math.PI * 2);
      const finalAngle =
        this.angle - base + turns * Math.PI * 2 + (pointer - targetCenter);

      const startAngle = this.angle;
      const delta = finalAngle - startAngle;
      const duration = 3600;
      let startTime = null;
      this.spinning = true;
      this.skip = false;
      this.canvas.classList.remove("idle");
      if (this.hintEl) this.hintEl.textContent = "Spinning… double-tap to skip!";

      const easeOut = (t) => 1 - Math.pow(1 - t, 3);

      const finish = () => {
        this.spinning = false;
        this.locked = true;
        this.angle = finalAngle;
        this.draw();
        if (this.hintEl) this.hintEl.textContent = "Locked in! 🎯";
        cancelAnimationFrame(this.raf);
        resolve(targetIndex);
      };

      const frame = (now) => {
        if (startTime === null) startTime = now;
        if (this.skip) { finish(); return; }
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / duration);
        this.angle = startAngle + delta * easeOut(t);
        this.draw();
        if (t >= 1) { finish(); return; }
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    });
  }
}

/* ============================================================
   STEP 1 — TOPIC
   ============================================================ */
const topicWheel = new Wheel($("topic-wheel"), $("topic-hint"));
let topicWheelChoices = []; // the topics currently shown on the wheel

function loadTopicWheel() {
  // pick a random sample of topics to show on the wheel
  topicWheelChoices = shuffle(TOPICS).slice(0, 12);
  topicWheel.setSegments(topicWheelChoices.map((t) => t.name));
}

function setTopic(topic) {
  state.topic = topic;
  const el = $("topic-result");
  el.innerHTML = `Topic locked: <span class="pick">${topic.emoji} ${topic.name}</span>`;
  el.classList.add("show");
  $("topic-error").textContent = "";
  // auto-advance to the number step
  setTimeout(() => showScreen("screen-number"), 1100);
}

async function spinTopic() {
  const target = Math.floor(Math.random() * topicWheelChoices.length);
  await topicWheel.spinTo(target);
  setTopic(topicWheelChoices[target]);
}

function useTypedTopic() {
  const val = $("topic-input").value.trim().toLowerCase();
  if (!val) { $("topic-error").textContent = "Type a topic first."; return; }
  const found = TOPICS.find((t) => t.name.toLowerCase() === val);
  if (!found) {
    $("topic-error").textContent = "Pick a topic from the list (start typing to see options).";
    return;
  }
  topicWheel.locked = true;
  setTopic(found);
}

/* ============================================================
   STEP 2 — NUMBER (3–10)
   ============================================================ */
const numberWheel = new Wheel($("number-wheel"), $("number-hint"));
const NUMBERS = [3, 4, 5, 6, 7, 8, 9, 10];
numberWheel.setSegments(NUMBERS.map(String));

function setCount(n) {
  state.count = n;
  const el = $("number-result");
  el.innerHTML = `Ranking <span class="pick">${n} things</span> — slots 1 to ${n}!`;
  el.classList.add("show");
  $("number-error").textContent = "";
  // auto-advance into the ranking game
  setTimeout(startRanking, 1100);
}

async function spinNumber() {
  const target = Math.floor(Math.random() * NUMBERS.length);
  await numberWheel.spinTo(target);
  setCount(NUMBERS[target]);
}

function useTypedNumber() {
  const n = parseInt($("number-input").value, 10);
  if (isNaN(n) || n < 3 || n > 10) {
    $("number-error").textContent = "Enter a number between 3 and 10.";
    return;
  }
  numberWheel.locked = true;
  setCount(n);
}

/* ============================================================
   STEP 3 — RANKING
   ============================================================ */
function startRanking() {
  state.pool = shuffle(state.topic.options);
  state.poolIndex = 0;
  state.slots = new Array(state.count).fill(null);

  $("rank-topic-title").textContent = `${state.topic.emoji} ${state.topic.name}`;
  buildLadder();
  nextItem();
  showScreen("screen-rank");
}

function filledCount() {
  return state.slots.filter(Boolean).length;
}

function nextItem() {
  if (filledCount() >= state.count) { finishGame(); return; }
  state.current = state.pool[state.poolIndex % state.pool.length];
  state.poolIndex++;

  $("item-emoji").textContent = state.topic.emoji;
  $("item-text").textContent = state.current;
  const card = $("item-card");
  card.classList.remove("flip"); void card.offsetWidth; card.classList.add("flip");

  setItemMedia(state.current);
  $("rank-progress").textContent = `Item ${filledCount() + 1} of ${state.count}`;
}

/* ---------- per-item images (Wikipedia, with emoji fallback) ---------- */
const imgCache = new Map();   // term -> url string | null
let mediaToken = 0;           // guards against late fetches overwriting newer items

function isAgeTopic() {
  return state.topic && /^Best Age to/.test(state.topic.name);
}

function setItemMedia(term) {
  const token = ++mediaToken;
  const img = $("item-img");
  const emoji = $("item-emoji");
  const media = $("item-media");

  // reset to emoji placeholder
  img.classList.remove("show");
  img.removeAttribute("src");
  emoji.style.display = "";
  media.classList.remove("loading");

  // ages don't need a photo
  if (isAgeTopic()) return;

  const apply = (url) => {
    if (token !== mediaToken) return;       // a newer item is on screen
    media.classList.remove("loading");
    if (!url) return;                        // no image → keep emoji
    img.onload = () => {
      if (token !== mediaToken) return;
      emoji.style.display = "none";
      img.classList.add("show");
    };
    img.onerror = () => {};                  // keep emoji on broken image
    img.src = url;
  };

  const cacheKey = state.topic.name + "::" + term;
  if (imgCache.has(cacheKey)) { apply(imgCache.get(cacheKey)); return; }

  media.classList.add("loading");
  fetchWikiImage(term, state.topic.name)
    .then((url) => { imgCache.set(cacheKey, url); apply(url); })
    .catch(() => { imgCache.set(cacheKey, null); apply(null); });
}

/* topic-specific context word appended to the search to improve
   relevance and the odds the top article actually has an image */
const SEARCH_CONTEXT = {
  "Colors": "color", "Foods": "food", "Desserts": "dessert", "Snacks": "snack food",
  "Candy": "candy", "Drinks": "drink", "Coffee Drinks": "coffee drink", "Fruits": "fruit",
  "Vegetables": "vegetable", "Breakfast Foods": "breakfast food", "Fast Food Items": "fast food",
  "Ice Cream Flavors": "ice cream", "Instruments": "musical instrument", "Sports": "sport",
  "Hobbies": "hobby", "Superpowers": "superpower", "Tools": "tool", "Holidays": "holiday",
  "Board Games": "game", "Clothing": "clothing", "Jobs": "occupation",
  "School Subjects": "subject", "Kitchen Gadgets": "kitchen", "Furniture": "furniture",
};

async function wikiSearchThumb(query) {
  const api =
    "https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=" +
    encodeURIComponent(query) +
    "&gsrlimit=1&prop=pageimages&piprop=thumbnail&pithumbsize=500&format=json&origin=*";
  const res = await fetch(api);
  if (!res.ok) return null;
  const data = await res.json();
  const pages = data && data.query && data.query.pages;
  if (!pages) return null;
  const first = Object.values(pages)[0];
  return (first && first.thumbnail && first.thumbnail.source) || null;
}

async function fetchWikiImage(term, topicName) {
  const ctx = SEARCH_CONTEXT[topicName];
  // 1) try a context-qualified search for better relevance + image odds
  if (ctx) {
    const url = await wikiSearchThumb(`${term} ${ctx}`);
    if (url) return url;
  }
  // 2) fall back to the bare term
  return wikiSearchThumb(term);
}

function placeAt(rank) {
  if (state.slots[rank - 1] !== null) return; // taken
  state.slots[rank - 1] = state.current;
  updateLadder(rank);
  nextItem();
}

function buildLadder() {
  const list = $("ladder-list");
  list.innerHTML = "";
  for (let i = 1; i <= state.count; i++) {
    const li = document.createElement("li");
    li.dataset.rank = i;
    li.className = "open";
    li.innerHTML = `<span class="rank-num">${i}</span><span class="slot-content empty">tap to drop here</span>`;
    li.addEventListener("click", () => placeAt(i));
    list.appendChild(li);
  }
}

function updateLadder(rank) {
  const li = $("ladder-list").querySelector(`li[data-rank="${rank}"]`);
  li.classList.remove("open");
  li.classList.add("filled", "just-filled");
  li.querySelector(".slot-content").classList.remove("empty");
  li.querySelector(".slot-content").textContent = state.slots[rank - 1];
  setTimeout(() => li.classList.remove("just-filled"), 500);
}

/* ============================================================
   RESULTS
   ============================================================ */
const MEDALS = ["🥇", "🥈", "🥉"];

function finishGame() {
  const list = $("results-list");
  list.innerHTML = "";
  for (let i = 0; i < state.count; i++) {
    const li = document.createElement("li");
    if (i < 3) li.classList.add("top");
    li.style.animationDelay = `${i * 0.08}s`;
    const medal = MEDALS[i] || "🏅";
    li.innerHTML = `
      <span class="medal">${medal}</span>
      <span class="r-num">#${i + 1}</span>
      <span class="r-text">${state.slots[i]}</span>`;
    list.appendChild(li);
  }
  $("results-title").textContent = `${state.topic.emoji} ${state.topic.name} — Ranked!`;
  $("results-sub").textContent = `Your personal top ${state.count}.`;
  showScreen("screen-results");
}

/* ============================================================
   RESET / RESTART
   ============================================================ */
function restart() {
  state.topic = null; state.count = null;

  topicWheel.locked = false;
  $("topic-wheel").classList.add("idle");
  $("topic-result").classList.remove("show");
  $("topic-result").innerHTML = "";
  $("topic-input").value = "";
  $("topic-error").textContent = "";
  $("topic-hint").textContent = "👆 Tap the wheel to spin · double-tap to skip";

  numberWheel.locked = false;
  $("number-wheel").classList.add("idle");
  numberWheel.draw();
  $("number-result").classList.remove("show");
  $("number-result").innerHTML = "";
  $("number-input").value = "";
  $("number-error").textContent = "";
  $("number-hint").textContent = "👆 Tap the wheel to spin · double-tap to skip";

  loadTopicWheel();
  showScreen("screen-topic");
}

/* ============================================================
   INIT
   ============================================================ */
function init() {
  // stats line
  const total = totalOptions();
  $("stats").textContent =
    `${TOPICS.length} topics · ${total.toLocaleString()} well-known things to rank`;

  // datalist of all topics
  const dl = $("topic-list");
  TOPICS.forEach((t) => {
    const o = document.createElement("option");
    o.value = t.name;
    dl.appendChild(o);
  });

  loadTopicWheel();

  // tap the wheels themselves to spin
  topicWheel.onSpinRequest = spinTopic;
  numberWheel.onSpinRequest = spinNumber;

  // typed shortcuts
  $("use-topic-btn").addEventListener("click", useTypedTopic);
  $("topic-input").addEventListener("keydown", (e) => { if (e.key === "Enter") useTypedTopic(); });
  $("use-number-btn").addEventListener("click", useTypedNumber);
  $("number-input").addEventListener("keydown", (e) => { if (e.key === "Enter") useTypedNumber(); });

  $("restart-btn").addEventListener("click", restart);
}

document.addEventListener("DOMContentLoaded", init);
