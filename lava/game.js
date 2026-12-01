(() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const el = {
    time: document.getElementById("time"),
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
  let muted = false;
  let audioCtx = null;
  let lastT = 0;
  let animT = 0;

  let best = Number(localStorage.getItem("lava-best") || 0);
  el.best.textContent = String(Math.floor(best));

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
  let lavaY = 0;
  let lavaBase = 0;
  let survive = 0;
  let stars = 0;
  let gravity = 0.52;
  let moveSpeed = 3.6;
  let jumpV = -10.2;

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

  function makePlatform(x, y, w, crumbling = false) {
    return {
      x,
      y,
      w,
      h: 14,
      crumbling,
      life: crumbling ? 1 : Infinity,
      shake: 0,
    };
  }

  function spawnLevel() {
    platforms = [];
    pickups = [];
    particles = [];
    const rows = 5;
    const margin = 16;
    for (let r = 0; r < rows; r += 1) {
      const y = H * 0.22 + r * ((H * 0.55) / (rows - 1));
      const count = r % 2 === 0 ? 2 : 3;
      const gap = (W - margin * 2) / count;
      for (let i = 0; i < count; i += 1) {
        const pw = 56 + Math.random() * 36;
        const px = margin + i * gap + (gap - pw) * (0.2 + Math.random() * 0.5);
        platforms.push(makePlatform(px, y, pw, r > 1 && Math.random() < 0.35));
      }
    }
    // starting platform under player
    const start = makePlatform(W * 0.5 - 40, H * 0.62, 80, false);
    platforms.push(start);

    player.x = start.x + start.w / 2 - player.w / 2;
    player.y = start.y - player.h;
    player.vx = 0;
    player.vy = 0;
    player.onGround = true;
    player.jumps = 0;

    lavaBase = H * 0.92;
    lavaY = lavaBase;
    survive = 0;
    stars = 0;

    for (let i = 0; i < 4; i += 1) {
      const p = platforms[Math.floor(Math.random() * platforms.length)];
      pickups.push({
        x: p.x + p.w * (0.3 + Math.random() * 0.4),
        y: p.y - 18,
        r: 7,
        taken: false,
      });
    }
  }

  function addCrumblePlatform() {
    if (platforms.length > 16) return;
    const y = H * (0.18 + Math.random() * 0.5);
    const w = 50 + Math.random() * 40;
    const x = 12 + Math.random() * (W - w - 24);
    platforms.push(makePlatform(x, y, w, Math.random() < 0.55));
    if (Math.random() < 0.45) {
      pickups.push({
        x: x + w / 2,
        y: y - 18,
        r: 7,
        taken: false,
      });
    }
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

  function die() {
    if (dead) return;
    dead = true;
    running = false;
    burst(player.x + player.w / 2, player.y + player.h / 2, "#ff9a4a", 16);
    tone(180, 0.15, "sawtooth", 0.05);
    setTimeout(() => tone(120, 0.2, "triangle", 0.04), 80);
    const score = Math.floor(survive);
    if (score > best) {
      best = score;
      localStorage.setItem("lava-best", String(best));
      el.best.textContent = String(best);
    }
    el.overlayTitle.textContent = "掉进岩浆了！";
    el.overlaySub.textContent = `坚持了 ${score} 秒 · 星星 ${stars}`;
    el.start.textContent = "再试一次";
    el.overlay.classList.remove("hidden");
    el.hint.textContent = "小心脚下，岩浆会涨上来";
  }

  function jump() {
    if (!running || dead) return;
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
    survive += dt;
    el.time.textContent = String(Math.floor(survive));
    el.stars.textContent = String(stars);

    // rising lava — faster over time
    const rise = (10 + Math.min(28, survive * 0.55)) * dt;
    lavaY = Math.max(H * 0.28, lavaY - rise);

    if (Math.random() < 0.012 + Math.min(0.02, survive * 0.0008)) {
      addCrumblePlatform();
    }

    // input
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
    platforms.forEach((p) => {
      if (p.life <= 0) return;
      if (p.crumbling && p.life < Infinity) {
        // only tick when stood on recently handled below
      }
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

    platforms = platforms.filter((p) => p.life > 0);

    pickups.forEach((star) => {
      if (star.taken) return;
      const cx = player.x + player.w / 2;
      const cy = player.y + player.h / 2;
      const dx = cx - star.x;
      const dy = cy - star.y;
      if (dx * dx + dy * dy < (star.r + 14) ** 2) {
        star.taken = true;
        stars += 1;
        survive += 1.2;
        burst(star.x, star.y, "#ffe56a", 8);
        tone(720, 0.07, "sine", 0.045);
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

    if (player.y + player.h >= lavaY - 2) {
      die();
    }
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

    // glow bubbles
    ctx.fillStyle = "rgba(255, 230, 120, 0.35)";
    for (let i = 0; i < 7; i += 1) {
      const x = ((i * 67 + animT * 1.5) % (W + 40)) - 20;
      const y = top + 18 + (i % 3) * 16 + Math.sin(animT * 0.1 + i) * 4;
      ctx.beginPath();
      ctx.arc(x, y, 4 + (i % 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function draw() {
    // sky / cave
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#5a3020");
    bg.addColorStop(0.45, "#3a2018");
    bg.addColorStop(1, "#1a100c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // embers
    ctx.fillStyle = "rgba(255, 160, 60, 0.45)";
    for (let i = 0; i < 10; i += 1) {
      const x = (i * 53 + animT * 0.7) % W;
      const y = (i * 37 + Math.sin(animT * 0.05 + i) * 20) % (lavaY);
      ctx.beginPath();
      ctx.arc(x, Math.max(8, y), 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // platforms
    platforms.forEach((p) => {
      const shakeX = p.shake ? (Math.random() - 0.5) * p.shake : 0;
      const alpha = p.life < Infinity ? Math.max(0.25, p.life) : 1;
      ctx.globalAlpha = alpha;
      const g = ctx.createLinearGradient(0, p.y, 0, p.y + p.h);
      g.addColorStop(0, p.crumbling ? "#e0b070" : "#d8c0a0");
      g.addColorStop(1, p.crumbling ? "#a07040" : "#8a7050");
      ctx.fillStyle = g;
      roundRect(p.x + shakeX, p.y, p.w, p.h, 6);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      roundRect(p.x + shakeX + 3, p.y + 2, p.w - 6, 3, 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      p.shake = 0;
    });

    // stars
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

    // player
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

    // heat haze line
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
    if (running && !dead) update(dt);
    else animT += dt * 40;
    if (W && H) draw();
    requestAnimationFrame(frame);
  }

  function begin() {
    ensureAudio();
    dead = false;
    running = true;
    spawnLevel();
    el.overlay.classList.add("hidden");
    el.hint.textContent = "左右移动 · 跳跃 · 躲开上涨的岩浆";
    tone(440, 0.06, "triangle", 0.04);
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

  // tap sides of canvas as alternate move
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
    if (!running) {
      lavaY = H * 0.78;
      draw();
    }
  });

  resize();
  lavaY = H * 0.78;
  draw();
  lastT = performance.now();
  requestAnimationFrame(frame);
})();
