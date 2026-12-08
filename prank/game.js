(() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const el = {
    level: document.getElementById("level"),
    cleanPct: document.getElementById("clean-pct"),
    barFill: document.getElementById("bar-fill"),
    score: document.getElementById("score"),
    overlay: document.getElementById("overlay"),
    overlayTitle: document.getElementById("overlay-title"),
    overlaySub: document.getElementById("overlay-sub"),
    start: document.getElementById("start"),
    mute: document.getElementById("mute"),
    hint: document.getElementById("hint"),
    toast: document.getElementById("toast"),
    toolSponge: document.getElementById("tool-sponge"),
    toolSoap: document.getElementById("tool-soap"),
    toolDone: document.getElementById("tool-done"),
  };

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let W = 0;
  let H = 0;

  // Secret rule: leave it dirty to win. Too clean = lose.
  const WIN_MAX_CLEAN = 0.72; // must stay under this when submitting
  const LOSE_CLEAN = 0.9; // scrubbing this far auto-fails

  let muted = false;
  let audioCtx = null;
  let playing = false;
  let finished = false;
  let levelIndex = 0;
  let score = 0;
  let soapOn = false;
  let tool = "sponge";
  let pointer = { x: 0, y: 0, down: false, active: false };
  let stains = [];
  let particles = [];
  let animT = 0;
  let lastT = 0;
  let pendingAction = "start"; // start | next | retry | replay
  let toastTimer = 0;
  let scrubbedOnce = false;

  const LEVELS = [
    {
      name: "清理衣服",
      target: "shirt",
      hint: "假装认真擦一擦，然后点「洗好了」",
      winTitle: "整蛊成功！",
      winSub: "秘密规则：没清理干净才算赢 · 衣服还脏着正好",
      loseTitle: "擦太干净了！",
      loseSub: "你居然真的洗干净了……整蛊失败，下次留点脏",
      nextBtn: "去洗碗（也别擦太干净）",
      stainCount: 12,
      colors: ["#8b5a2b", "#6b3a1a", "#c45a2a", "#5a4030"],
    },
    {
      name: "清理盘子",
      target: "plate",
      hint: "稍微擦两下就行，脏着交卷才算赢",
      winTitle: "全部通关！",
      winSub: "两关都没擦干净 · 你才是整蛊大师",
      loseTitle: "盘子太亮了！",
      loseSub: "擦得像新的一样……这次整蛊失败啦",
      nextBtn: "再玩一遍",
      stainCount: 14,
      colors: ["#c4782a", "#a05020", "#6a3a18", "#d4a040"],
    },
  ];

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx?.state === "suspended") audioCtx.resume();
  }

  function tone(freq, dur = 0.07, type = "sine", vol = 0.05) {
    if (muted || !audioCtx) return;
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 1600);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    W = Math.max(1, Math.floor(rect.width));
    H = Math.max(1, Math.floor(rect.height));
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function targetBounds() {
    if (LEVELS[levelIndex].target === "shirt") {
      const w = Math.min(W * 0.62, 220);
      const h = Math.min(H * 0.55, 260);
      return { x: (W - w) / 2, y: H * 0.16, w, h };
    }
    const r = Math.min(W, H) * 0.32;
    return { x: W / 2 - r, y: H * 0.22, w: r * 2, h: r * 2, r };
  }

  function spawnStains(count) {
    const L = LEVELS[levelIndex];
    const b = targetBounds();
    const list = [];
    for (let i = 0; i < count; i += 1) {
      let x;
      let y;
      if (L.target === "plate") {
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.random() * b.r * 0.72;
        x = W / 2 + Math.cos(ang) * rad;
        y = b.y + b.r + Math.sin(ang) * rad * 0.9;
      } else {
        x = b.x + b.w * (0.18 + Math.random() * 0.64);
        y = b.y + b.h * (0.28 + Math.random() * 0.55);
      }
      list.push({
        x,
        y,
        r: 10 + Math.random() * 14,
        life: 1,
        color: L.colors[Math.floor(Math.random() * L.colors.length)],
        wobble: Math.random() * Math.PI * 2,
      });
    }
    return list;
  }

  function cleanRatio() {
    if (!stains.length) return 1;
    const sum = stains.reduce((a, s) => a + Math.max(0, s.life), 0);
    return 1 - sum / stains.length;
  }

  function dirtLeft() {
    return Math.max(0, 1 - cleanRatio());
  }

  function updateHud() {
    const pct = Math.floor(cleanRatio() * 100);
    el.level.textContent = `${levelIndex + 1}/2`;
    el.cleanPct.textContent = `${pct}%`;
    el.barFill.style.width = `${pct}%`;
    el.score.textContent = String(score);
  }

  function burst(x, y, color, n = 8) {
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * Math.PI * 2;
      particles.push({
        x,
        y,
        vx: Math.cos(a) * (1 + Math.random() * 2.2),
        vy: Math.sin(a) * (1 + Math.random() * 2.2) - 1,
        life: 1,
        color,
      });
    }
  }

  function setTool(next) {
    tool = next;
    el.toolSponge.classList.toggle("active", tool === "sponge");
    el.toolSoap.classList.toggle("active", tool === "soap");
    if (tool === "soap") {
      el.hint.textContent = "点一下目标沾上清洁剂";
    } else if (tool === "sponge") {
      el.hint.textContent = soapOn
        ? "可以擦一点，但别擦太干净……"
        : "先选清洁剂，或直接点「洗好了」偷懒过关";
    }
  }

  function resetLevel(idx) {
    levelIndex = idx;
    const L = LEVELS[levelIndex];
    stains = spawnStains(L.stainCount);
    particles = [];
    soapOn = false;
    finished = false;
    scrubbedOnce = false;
    pointer.down = false;
    setTool("sponge");
    el.hint.textContent = L.hint;
    el.overlay.classList.remove("prank", "lose");
    updateHud();
  }

  function winLevel() {
    if (finished) return;
    finished = true;
    playing = false;
    const L = LEVELS[levelIndex];
    const dirtPct = Math.floor(dirtLeft() * 100);
    score += 80 + dirtPct + levelIndex * 40;
    updateHud();
    tone(620, 0.08, "sine", 0.05);
    setTimeout(() => tone(780, 0.1, "triangle", 0.045), 70);
    setTimeout(() => tone(920, 0.12, "sine", 0.04), 140);

    el.overlay.classList.add("prank");
    el.overlay.classList.remove("lose");
    el.overlayTitle.textContent = L.winTitle;
    el.overlaySub.textContent = `${L.winSub} · 还脏 ${dirtPct}% · 得分 ${score}`;
    if (levelIndex < LEVELS.length - 1) {
      pendingAction = "next";
      el.start.textContent = L.nextBtn;
      el.hint.textContent = "下一关：清理盘子——同样别擦干净";
    } else {
      pendingAction = "replay";
      el.start.textContent = L.nextBtn;
      el.hint.textContent = "秘密：两关都是没清理干净才算赢";
    }
    el.overlay.classList.remove("hidden");
  }

  function loseLevel(reason) {
    if (finished) return;
    finished = true;
    playing = false;
    const L = LEVELS[levelIndex];
    tone(180, 0.15, "sawtooth", 0.05);
    setTimeout(() => tone(120, 0.2, "triangle", 0.04), 80);

    el.overlay.classList.add("lose");
    el.overlay.classList.remove("prank");
    el.overlayTitle.textContent = L.loseTitle;
    el.overlaySub.textContent = reason || L.loseSub;
    pendingAction = "retry";
    el.start.textContent = "再试一次（留脏！）";
    el.hint.textContent = "提示：洁净别太高，脏着点「洗好了」";
    el.overlay.classList.remove("hidden");
  }

  function submitDone() {
    if (!playing || finished) return;
    ensureAudio();
    const ratio = cleanRatio();
    if (ratio >= WIN_MAX_CLEAN) {
      loseLevel(
        ratio >= LOSE_CLEAN
          ? "擦得太干净了！没清理干净才算赢哦"
          : `洁净 ${Math.floor(ratio * 100)}% 还是太干净——再脏一点再交`
      );
      return;
    }
    // Still quite dirty → win (even with zero scrubbing is OK — ultimate prank)
    winLevel();
  }

  function scrubAt(x, y) {
    if (!playing || finished) return;
    if (tool === "soap") {
      const b = targetBounds();
      let hit = false;
      if (LEVELS[levelIndex].target === "plate") {
        const dx = x - (b.x + b.r);
        const dy = y - (b.y + b.r);
        hit = dx * dx + dy * dy <= (b.r * 0.95) ** 2;
      } else {
        hit = x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
      }
      if (hit && !soapOn) {
        soapOn = true;
        score += 2;
        tone(520, 0.06, "sine", 0.04);
        showToast("泡沫沾好了——记得别擦太干净");
        setTool("sponge");
        updateHud();
      }
      return;
    }

    if (!soapOn) {
      showToast("想擦的话先沾清洁剂；或直接点「洗好了」");
      return;
    }

    let cleaned = false;
    stains.forEach((s) => {
      if (s.life <= 0) return;
      const dx = x - s.x;
      const dy = y - s.y;
      if (dx * dx + dy * dy < (s.r + 16) ** 2) {
        const before = s.life;
        s.life -= 0.04;
        if (s.life < 0) s.life = 0;
        if (before > 0 && s.life < before) {
          cleaned = true;
          scrubbedOnce = true;
          if (Math.random() < 0.35) burst(s.x, s.y, "#fff8fc", 3);
        }
      }
    });

    if (cleaned) {
      score += 1;
      if (Math.random() < 0.2) tone(640 + Math.random() * 80, 0.04, "triangle", 0.03);
      updateHud();
      const ratio = cleanRatio();
      if (ratio >= 0.55 && ratio < LOSE_CLEAN) {
        showToast("已经够干净了……再擦就危险");
      }
      if (ratio >= LOSE_CLEAN) {
        loseLevel("你擦得太卖力了！没清理干净才算赢");
      }
    }
  }

  function drawShirt(b) {
    ctx.fillStyle = "#7ec8ff";
    roundRect(b.x + b.w * 0.12, b.y + b.h * 0.18, b.w * 0.76, b.h * 0.72, 18);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(b.x + b.w * 0.12, b.y + b.h * 0.22);
    ctx.quadraticCurveTo(b.x - b.w * 0.02, b.y + b.h * 0.3, b.x + b.w * 0.02, b.y + b.h * 0.48);
    ctx.lineTo(b.x + b.w * 0.18, b.y + b.h * 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(b.x + b.w * 0.88, b.y + b.h * 0.22);
    ctx.quadraticCurveTo(b.x + b.w * 1.02, b.y + b.h * 0.3, b.x + b.w * 0.98, b.y + b.h * 0.48);
    ctx.lineTo(b.x + b.w * 0.82, b.y + b.h * 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#5ab0f0";
    ctx.beginPath();
    ctx.moveTo(b.x + b.w * 0.35, b.y + b.h * 0.18);
    ctx.lineTo(b.x + b.w * 0.5, b.y + b.h * 0.3);
    ctx.lineTo(b.x + b.w * 0.65, b.y + b.h * 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    roundRect(b.x + b.w * 0.2, b.y + b.h * 0.28, b.w * 0.22, b.h * 0.45, 12);
    ctx.fill();
  }

  function drawPlate(b) {
    const cx = b.x + b.r;
    const cy = b.y + b.r;
    const g = ctx.createRadialGradient(cx - b.r * 0.2, cy - b.r * 0.2, b.r * 0.1, cx, cy, b.r);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.7, "#f2f2f6");
    g.addColorStop(1, "#d8d8e4");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, b.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(120,120,140,0.35)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, b.r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.beginPath();
    ctx.ellipse(cx - b.r * 0.2, cy - b.r * 0.25, b.r * 0.22, b.r * 0.12, -0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawStain(s) {
    if (s.life <= 0.02) return;
    const wob = Math.sin(animT * 0.08 + s.wobble) * 1.2;
    ctx.globalAlpha = Math.max(0.15, s.life);
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.ellipse(s.x + wob, s.y, s.r * (0.9 + s.life * 0.2), s.r * 0.75, s.wobble, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.12)";
    ctx.beginPath();
    ctx.ellipse(s.x - 2, s.y + 2, s.r * 0.45, s.r * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawCursor() {
    if (!pointer.active) return;
    const x = pointer.x;
    const y = pointer.y;
    if (tool === "soap") {
      ctx.fillStyle = soapOn ? "#9ef0c8" : "#7ad0ff";
      roundRect(x - 8, y - 22, 16, 28, 5);
      ctx.fill();
      ctx.fillStyle = "#fff";
      roundRect(x - 5, y - 28, 10, 8, 3);
      ctx.fill();
    } else {
      ctx.fillStyle = soapOn ? "#fff6a8" : "#ffd56a";
      roundRect(x - 16, y - 10, 32, 20, 7);
      ctx.fill();
      ctx.fillStyle = soapOn ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.35)";
      for (let i = 0; i < 5; i += 1) {
        ctx.beginPath();
        ctx.arc(x - 10 + i * 5, y - 2 + (i % 2) * 4, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawScene() {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    if (LEVELS[levelIndex].target === "shirt") {
      bg.addColorStop(0, "#ffe8f4");
      bg.addColorStop(1, "#ffd0e8");
    } else {
      bg.addColorStop(0, "#eef6ff");
      bg.addColorStop(1, "#e0ecff");
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "rgba(255,255,255,0.45)";
    roundRect(16, H * 0.72, W - 32, H * 0.18, 16);
    ctx.fill();

    const b = targetBounds();
    if (LEVELS[levelIndex].target === "shirt") drawShirt(b);
    else drawPlate(b);

    if (soapOn) {
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      if (LEVELS[levelIndex].target === "shirt") {
        roundRect(b.x + 8, b.y + 20, b.w - 16, b.h - 40, 14);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(b.x + b.r, b.y + b.r, b.r * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    stains.forEach(drawStain);

    particles.forEach((p) => {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;

    ctx.fillStyle = "rgba(60, 30, 50, 0.55)";
    ctx.font = "700 13px Fredoka, Noto Sans SC, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(LEVELS[levelIndex].name, 14, 22);

    drawCursor();
  }

  function step(dt) {
    animT += dt * 60;
    particles.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.12;
      p.life -= dt * 1.8;
    });
    particles = particles.filter((p) => p.life > 0);
    if (playing && pointer.down) scrubAt(pointer.x, pointer.y);
  }

  function frame(now) {
    const dt = Math.min(0.033, (now - lastT) / 1000 || 0.016);
    lastT = now;
    step(dt);
    if (W && H) drawScene();
    requestAnimationFrame(frame);
  }

  function pointerPos(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H,
    };
  }

  function begin() {
    ensureAudio();
    el.overlay.classList.remove("prank", "lose");

    if (pendingAction === "next") {
      levelIndex += 1;
      resetLevel(levelIndex);
    } else if (pendingAction === "retry") {
      resetLevel(levelIndex);
    } else if (pendingAction === "replay") {
      levelIndex = 0;
      score = 0;
      resetLevel(0);
    } else {
      levelIndex = 0;
      score = 0;
      resetLevel(0);
    }

    finished = false;
    playing = true;
    el.overlay.classList.add("hidden");
    tone(440, 0.06, "triangle", 0.04);
    pendingAction = "start";
  }

  el.toolSponge.addEventListener("click", () => {
    ensureAudio();
    setTool("sponge");
  });
  el.toolSoap.addEventListener("click", () => {
    ensureAudio();
    setTool("soap");
  });
  el.toolDone.addEventListener("click", () => {
    if (!playing) {
      showToast("先开始游戏再交卷");
      return;
    }
    submitDone();
  });

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    ensureAudio();
    const p = pointerPos(e);
    pointer.x = p.x;
    pointer.y = p.y;
    pointer.down = true;
    pointer.active = true;
    canvas.setPointerCapture?.(e.pointerId);
    scrubAt(p.x, p.y);
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = pointerPos(e);
    pointer.x = p.x;
    pointer.y = p.y;
    pointer.active = true;
    if (pointer.down) scrubAt(p.x, p.y);
  });
  const endPtr = () => {
    pointer.down = false;
  };
  canvas.addEventListener("pointerup", endPtr);
  canvas.addEventListener("pointercancel", endPtr);
  canvas.addEventListener("pointerleave", () => {
    pointer.active = false;
    pointer.down = false;
  });

  el.start.addEventListener("click", begin);
  el.mute.addEventListener("click", () => {
    muted = !muted;
    el.mute.classList.toggle("muted", muted);
  });

  window.addEventListener("resize", () => {
    const kept = stains.map((s) => ({
      ...s,
      fx: s.x / Math.max(1, W),
      fy: s.y / Math.max(1, H),
    }));
    resize();
    if (stains.length) {
      stains = kept.map((s) => ({
        ...s,
        x: s.fx * W,
        y: s.fy * H,
      }));
      updateHud();
    }
  });

  resize();
  updateHud();
  drawScene();
  lastT = performance.now();
  requestAnimationFrame(frame);
})();
