(() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const el = {
    level: document.getElementById("level"),
    best: document.getElementById("best"),
    stars: document.getElementById("stars"),
    overlay: document.getElementById("overlay"),
    overlayTitle: document.getElementById("overlay-title"),
    overlaySub: document.getElementById("overlay-sub"),
    start: document.getElementById("start"),
    mute: document.getElementById("mute"),
    left: document.getElementById("left"),
    right: document.getElementById("right"),
    jump: document.getElementById("jump"),
    hint: document.getElementById("hint"),
  };

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let W = 0;
  let H = 0;

  let running = false;
  let dead = false;
  let cleared = false;
  let muted = false;
  let audioCtx = null;
  let lastT = 0;
  let animT = 0;
  let pendingAction = "start"; // start | next | replay

  let best = Number(localStorage.getItem("lava-best-level") || 0);
  el.best.textContent = String(best);

  const keys = { left: false, right: false, jump: false };
  let jumpPressed = false;

  const player = {
    x: 0,
    y: 0,
    w: 24,
    h: 30,
    vx: 0,
    vy: 0,
    onGround: false,
    jumps: 0,
    facing: 1,
  };

  let platforms = [];
  let pickups = [];
  let particles = [];
  let goal = null;
  let lavaY = 0;
  let stars = 0;
  let totalStars = 0;
  let levelIndex = 0;
  let gravity = 0.52;
  let moveSpeed = 3.6;
  let jumpV = -10.2;
  let lavaRiseRate = 10;
  let lavaCapFrac = 0.3;

  // Designed layouts: fx/fy/fw are fractions of canvas size.
  const LEVELS = [
    {
      name: "热浪初升",
      lavaRise: 9,
      lavaCap: 0.34,
      start: { fx: 0.38, fy: 0.78, fw: 0.24 },
      plats: [
        { fx: 0.08, fy: 0.64, fw: 0.2 },
        { fx: 0.58, fy: 0.58, fw: 0.22 },
        { fx: 0.22, fy: 0.46, fw: 0.2, crumbling: true },
        { fx: 0.62, fy: 0.36, fw: 0.18 },
        { fx: 0.12, fy: 0.28, fw: 0.2 },
      ],
      goal: { fx: 0.55, fy: 0.16, fw: 0.28 },
      stars: [
        { fx: 0.18, fy: 0.58 },
        { fx: 0.68, fy: 0.5 },
        { fx: 0.22, fy: 0.22 },
      ],
    },
    {
      name: "岩浆风暴",
      lavaRise: 14,
      lavaCap: 0.3,
      start: { fx: 0.1, fy: 0.8, fw: 0.2 },
      plats: [
        { fx: 0.42, fy: 0.7, fw: 0.16, crumbling: true },
        { fx: 0.7, fy: 0.58, fw: 0.18 },
        { fx: 0.28, fy: 0.5, fw: 0.16, crumbling: true },
        { fx: 0.06, fy: 0.4, fw: 0.18 },
        { fx: 0.48, fy: 0.34, fw: 0.15, crumbling: true },
        { fx: 0.72, fy: 0.26, fw: 0.16 },
        { fx: 0.3, fy: 0.22, fw: 0.16 },
      ],
      goal: { fx: 0.52, fy: 0.1, fw: 0.26 },
      stars: [
        { fx: 0.78, fy: 0.5 },
        { fx: 0.14, fy: 0.32 },
        { fx: 0.8, fy: 0.18 },
        { fx: 0.38, fy: 0.14 },
      ],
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

  function makePlatform(x, y, w, crumbling = false, isGoal = false) {
    return {
      x,
      y,
      w,
      h: 14,
      crumbling,
      isGoal,
      life: crumbling ? 1 : Infinity,
      shake: 0,
    };
  }

  function updateHud() {
    el.level.textContent = `${levelIndex + 1}/${LEVELS.length}`;
    el.stars.textContent = String(totalStars + stars);
    el.best.textContent = String(best);
  }

  function spawnLevel(idx) {
    levelIndex = Math.max(0, Math.min(idx, LEVELS.length - 1));
    const L = LEVELS[levelIndex];
    platforms = [];
    pickups = [];
    particles = [];
    lavaRiseRate = L.lavaRise;
    lavaCapFrac = L.lavaCap;

    const start = makePlatform(L.start.fx * W, L.start.fy * H, L.start.fw * W, false);
    platforms.push(start);

    L.plats.forEach((p) => {
      platforms.push(makePlatform(p.fx * W, p.fy * H, p.fw * W, !!p.crumbling));
    });

    goal = makePlatform(L.goal.fx * W, L.goal.fy * H, L.goal.fw * W, false, true);
    platforms.push(goal);

    player.x = start.x + start.w / 2 - player.w / 2;
    player.y = start.y - player.h;
    player.vx = 0;
    player.vy = 0;
    player.onGround = true;
    player.jumps = 0;
    player.facing = 1;

    lavaY = H * 0.94;
    stars = 0;
    cleared = false;
    dead = false;

    L.stars.forEach((s) => {
      pickups.push({
        x: s.fx * W,
        y: s.fy * H,
        r: 7,
        taken: false,
      });
    });

    updateHud();
  }

  function burst(x, y, color, n = 8) {
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * Math.PI * 2;
      particles.push({
        x,
        y,
        vx: Math.cos(a) * (1 + Math.random() * 2.5),
        vy: Math.sin(a) * (1 + Math.random() * 2.5) - 1,
        life: 1,
        color,
      });
    }
  }

  function recordBest() {
    const reached = levelIndex + 1;
    if (reached > best) {
      best = reached;
      localStorage.setItem("lava-best-level", String(best));
      el.best.textContent = String(best);
    }
  }

  function die() {
    if (dead || cleared) return;
    dead = true;
    running = false;
    burst(player.x + player.w / 2, player.y + player.h / 2, "#ff9a4a", 16);
    tone(180, 0.15, "sawtooth", 0.05);
    setTimeout(() => tone(120, 0.2, "triangle", 0.04), 80);
    pendingAction = "start";
    el.overlayTitle.textContent = "掉进岩浆了！";
    el.overlaySub.textContent = `第 ${levelIndex + 1} 关失败 · 本关星星 ${stars}`;
    el.start.textContent = "再试本关";
    el.overlay.classList.remove("hidden");
    el.hint.textContent = "跳到发光终点石台就能过关";
  }

  function clearLevel() {
    if (cleared || dead) return;
    cleared = true;
    running = false;
    burst(goal.x + goal.w / 2, goal.y, "#ffe56a", 18);
    tone(620, 0.08, "sine", 0.05);
    setTimeout(() => tone(780, 0.1, "triangle", 0.045), 70);
    setTimeout(() => tone(920, 0.12, "sine", 0.04), 140);
    totalStars += stars;
    recordBest();
    updateHud();

    const hasNext = levelIndex < LEVELS.length - 1;
    if (hasNext) {
      pendingAction = "next";
      el.overlayTitle.textContent = `第 ${levelIndex + 1} 关通过！`;
      el.overlaySub.textContent = `${LEVELS[levelIndex].name} 通关 · 星星 ${stars} · 下一关更热`;
      el.start.textContent = "进入下一关";
      el.hint.textContent = "终点在最上方的发光石台";
    } else {
      pendingAction = "replay";
      el.overlayTitle.textContent = "全部通关！";
      el.overlaySub.textContent = `两关都过了 · 累计星星 ${totalStars}`;
      el.start.textContent = "再玩一遍";
      el.hint.textContent = "恭喜冲出岩浆峡谷";
    }
    el.overlay.classList.remove("hidden");
  }

  function jump() {
    if (!running || dead || cleared) return;
    if (player.jumps >= 2) return;
    player.vy = jumpV;
    player.onGround = false;
    player.jumps += 1;
    tone(player.jumps === 1 ? 480 : 560, 0.06, "triangle", 0.04);
  }

  function update(dt) {
    const steps = Math.max(1, Math.round(dt / 0.016));
    const step = dt / steps;
    for (let s = 0; s < steps; s += 1) {
      stepPhysics(step);
    }
  }

  function stepPhysics(dt) {
    animT += dt * 60;

    const rise = lavaRiseRate * dt;
    lavaY = Math.max(H * lavaCapFrac, lavaY - rise);

    let ax = 0;
    if (keys.left) ax -= 1;
    if (keys.right) ax += 1;
    player.vx = ax * moveSpeed;
    if (ax) player.facing = ax;

    if (jumpPressed) {
      jump();
      jumpPressed = false;
    }

    player.vy += gravity;
    if (player.vy > 14) player.vy = 14;

    player.x += player.vx;
    player.y += player.vy;

    if (player.x < 4) player.x = 4;
    if (player.x + player.w > W - 4) player.x = W - 4 - player.w;

    player.onGround = false;
    let touchedGoal = false;
    platforms.forEach((p) => {
      if (p.life <= 0) return;
      const prevBottom = player.y + player.h - player.vy;
      const onTop =
        player.vy >= 0 &&
        prevBottom <= p.y + 2 &&
        player.y + player.h >= p.y &&
        player.x + player.w > p.x + 4 &&
        player.x < p.x + p.w - 4;
      if (onTop) {
        player.y = p.y - player.h;
        player.vy = 0;
        player.onGround = true;
        player.jumps = 0;
        if (p.isGoal) touchedGoal = true;
        if (p.crumbling) {
          if (p.life === Infinity) p.life = 1.1;
          p.life -= dt * 1.35;
          p.shake = 2 + Math.random() * 2;
          if (p.life <= 0) {
            burst(p.x + p.w / 2, p.y, "#c48a55", 10);
            tone(200, 0.08, "sawtooth", 0.03);
          }
        }
      }
    });

    platforms = platforms.filter((p) => p.life > 0 || p.isGoal);

    pickups.forEach((star) => {
      if (star.taken) return;
      const cx = player.x + player.w / 2;
      const cy = player.y + player.h / 2;
      const dx = cx - star.x;
      const dy = cy - star.y;
      if (dx * dx + dy * dy < (star.r + 14) ** 2) {
        star.taken = true;
        stars += 1;
        burst(star.x, star.y, "#ffe56a", 8);
        tone(720, 0.07, "sine", 0.045);
        updateHud();
      }
    });
    pickups = pickups.filter((s) => !s.taken);

    particles.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.15;
      p.life -= dt * 1.6;
    });
    particles = particles.filter((p) => p.life > 0);

    if (touchedGoal) {
      clearLevel();
      return;
    }

    if (player.y + player.h >= lavaY - 2) die();
    if (player.y > H + 40) die();
  }

  function drawLava() {
    const top = lavaY;
    const g = ctx.createLinearGradient(0, top, 0, H);
    g.addColorStop(0, "#ffb040");
    g.addColorStop(0.25, "#ff6a2a");
    g.addColorStop(0.7, "#c43010");
    g.addColorStop(1, "#6a1008");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, top + 8);
    for (let x = 0; x <= W; x += 12) {
      const y =
        top +
        Math.sin(x * 0.05 + animT * 0.12) * 5 +
        Math.sin(x * 0.12 + animT * 0.08) * 3;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "rgba(255, 230, 120, 0.35)";
    for (let i = 0; i < 7; i += 1) {
      const x = ((i * 67 + animT * 1.5) % (W + 40)) - 20;
      const y = top + 18 + (i % 3) * 16 + Math.sin(animT * 0.1 + i) * 4;
      ctx.beginPath();
      ctx.arc(x, y, 4 + (i % 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawGoalFlag(p) {
    const poleX = p.x + p.w * 0.72;
    const baseY = p.y;
    const bob = Math.sin(animT * 0.12) * 2;
    ctx.strokeStyle = "#fff4d8";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(poleX, baseY);
    ctx.lineTo(poleX, baseY - 28 + bob);
    ctx.stroke();

    ctx.fillStyle = "#3dff9a";
    ctx.beginPath();
    ctx.moveTo(poleX, baseY - 28 + bob);
    ctx.lineTo(poleX + 16, baseY - 22 + bob);
    ctx.lineTo(poleX, baseY - 16 + bob);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "rgba(90, 255, 180, 0.28)";
    roundRect(p.x - 4, p.y - 6, p.w + 8, p.h + 12, 10);
    ctx.fill();

    ctx.fillStyle = "#ffe9a8";
    ctx.font = "700 11px Fredoka, Noto Sans SC, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("终点", p.x + p.w / 2, p.y - 8);
  }

  function draw() {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#5a3020");
    bg.addColorStop(0.45, "#3a2018");
    bg.addColorStop(1, "#1a100c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "rgba(255, 160, 60, 0.45)";
    for (let i = 0; i < 10; i += 1) {
      const x = (i * 53 + animT * 0.7) % W;
      const y = (i * 37 + Math.sin(animT * 0.05 + i) * 20) % Math.max(20, lavaY);
      ctx.beginPath();
      ctx.arc(x, Math.max(8, y), 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    platforms.forEach((p) => {
      const shakeX = p.shake ? (Math.random() - 0.5) * p.shake : 0;
      const alpha = p.life < Infinity ? Math.max(0.25, p.life) : 1;
      ctx.globalAlpha = alpha;
      const g = ctx.createLinearGradient(0, p.y, 0, p.y + p.h);
      if (p.isGoal) {
        g.addColorStop(0, "#b8ffe0");
        g.addColorStop(1, "#2ecf88");
      } else {
        g.addColorStop(0, p.crumbling ? "#e0b070" : "#d8c0a0");
        g.addColorStop(1, p.crumbling ? "#a07040" : "#8a7050");
      }
      ctx.fillStyle = g;
      roundRect(p.x + shakeX, p.y, p.w, p.h, 6);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      roundRect(p.x + shakeX + 3, p.y + 2, p.w - 6, 3, 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (p.isGoal) drawGoalFlag(p);
      p.shake = 0;
    });

    pickups.forEach((s) => {
      const bob = Math.sin(animT * 0.15 + s.x) * 3;
      ctx.fillStyle = "#ffe56a";
      ctx.beginPath();
      for (let i = 0; i < 10; i += 1) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? s.r : s.r * 0.42;
        const px = s.x + Math.cos(a) * r;
        const py = s.y + bob + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    });

    const px = player.x;
    const py = player.y;
    ctx.fillStyle = "#ffe0c8";
    roundRect(px + 4, py, 16, 14, 7);
    ctx.fill();
    ctx.fillStyle = "#3db7ff";
    roundRect(px + 2, py + 12, 20, 16, 6);
    ctx.fill();
    ctx.fillStyle = "#2f2a28";
    ctx.beginPath();
    ctx.arc(px + 9 + player.facing * 2, py + 6, 1.8, 0, Math.PI * 2);
    ctx.arc(px + 15 + player.facing * 2, py + 6, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ff9a4a";
    ctx.fillRect(px + (player.facing > 0 ? 18 : -2), py + 16, 6, 4);

    particles.forEach((p) => {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;

    drawLava();

    ctx.strokeStyle = "rgba(255, 200, 80, 0.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 10) {
      const y = lavaY - 6 + Math.sin(x * 0.08 + animT * 0.2) * 2;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function frame(now) {
    const dt = Math.min(0.033, (now - lastT) / 1000 || 0.016);
    lastT = now;
    if (running && !dead && !cleared) update(dt);
    else animT += dt * 40;
    if (W && H) draw();
    requestAnimationFrame(frame);
  }

  function begin() {
    ensureAudio();
    if (pendingAction === "next") {
      levelIndex += 1;
    } else if (pendingAction === "replay") {
      levelIndex = 0;
      totalStars = 0;
    } else if (pendingAction === "start" && !running && dead) {
      // retry current level; keep totalStars
    } else if (pendingAction === "start") {
      levelIndex = 0;
      totalStars = 0;
    }

    dead = false;
    cleared = false;
    running = true;
    spawnLevel(levelIndex);
    el.overlay.classList.add("hidden");
    el.hint.textContent = `第 ${levelIndex + 1} 关 · ${LEVELS[levelIndex].name} · 冲向终点`;
    tone(440, 0.06, "triangle", 0.04);
    pendingAction = "start";
  }

  function bindHold(btn, key) {
    const down = (e) => {
      e.preventDefault();
      keys[key] = true;
      btn.classList.add("held");
      ensureAudio();
    };
    const up = () => {
      keys[key] = false;
      btn.classList.remove("held");
    };
    btn.addEventListener("pointerdown", down);
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointerleave", up);
    btn.addEventListener("pointercancel", up);
  }

  bindHold(el.left, "left");
  bindHold(el.right, "right");

  el.jump.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    el.jump.classList.add("held");
    ensureAudio();
    if (running) jump();
  });
  el.jump.addEventListener("pointerup", () => el.jump.classList.remove("held"));
  el.jump.addEventListener("pointerleave", () => el.jump.classList.remove("held"));

  window.addEventListener("keydown", (e) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") keys.left = true;
    if (e.code === "ArrowRight" || e.code === "KeyD") keys.right = true;
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
      e.preventDefault();
      if (!e.repeat) {
        jumpPressed = true;
        if (running) jump();
      }
    }
  });
  window.addEventListener("keyup", (e) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") keys.left = false;
    if (e.code === "ArrowRight" || e.code === "KeyD") keys.right = false;
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (!running) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x < rect.width * 0.33) keys.left = true;
    else if (x > rect.width * 0.66) keys.right = true;
    else {
      jumpPressed = true;
      jump();
    }
  });
  canvas.addEventListener("pointerup", () => {
    keys.left = false;
    keys.right = false;
  });
  canvas.addEventListener("pointercancel", () => {
    keys.left = false;
    keys.right = false;
  });

  el.start.addEventListener("click", begin);
  el.mute.addEventListener("click", () => {
    muted = !muted;
    el.mute.classList.toggle("muted", muted);
  });

  window.addEventListener("resize", () => {
    resize();
    if (running && !dead && !cleared) {
      spawnLevel(levelIndex);
    } else {
      lavaY = H * 0.78;
      draw();
    }
  });

  resize();
  lavaY = H * 0.78;
  updateHud();
  draw();
  lastT = performance.now();
  requestAnimationFrame(frame);
})();
