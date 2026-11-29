(() => {
  if (!window.matchMedia || !window.matchMedia('(pointer: fine)').matches) {
    return;
  }

  let dot = null;
  let core = null;
  let canvas = null;
  let ctx = null;
  let dpr = 1;
  let mouseX = -100;
  let mouseY = -100;
  let lastSmokeX = -100;
  let lastSmokeY = -100;
  let lastSmokeTime = 0;
  let lastTarget = null;
  let isVisible = false;
  let isHoverState = false;
  let rafId = null;

  const particles = [];
  const ripples = [];

  const INTERACTIVE_SELECTOR = 'a, button, select, label, [role="button"], .avatar-option, .choice-btn, .soundboard-pad, .selfie-filter-btn, .selfie-card, .reaction-btn, .chart-toggle-btn, .auth-tab-btn, .btn, input[type="checkbox"], input[type="radio"], input[type="range"], input[type="file"]';
  const TEXT_SELECTOR = 'input[type="text"], input[type="password"], input[type="search"], input[type="email"], input[type="number"], textarea';

  function resizeCanvas() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function ensureElements() {
    if (dot && canvas) return true;
    if (!document.body) return false;

    canvas = document.createElement('canvas');
    canvas.id = 'bt-cursor-canvas';
    canvas.className = 'bt-cursor-canvas';
    ctx = canvas.getContext('2d', { alpha: true });
    document.body.appendChild(canvas);
    resizeCanvas();

    dot = document.createElement('div');
    dot.id = 'bt-cursor-dot';
    dot.className = 'bt-cursor-dot is-hidden';

    core = document.createElement('div');
    core.className = 'bt-cursor-core';
    dot.appendChild(core);

    document.body.appendChild(dot);
    return true;
  }

  function showCursor() {
    if (!ensureElements()) return;
    if (!isVisible) {
      isVisible = true;
      dot.classList.remove('is-hidden');
      document.documentElement.classList.add('bt-custom-cursor-active');
    }
  }

  function hideCursor() {
    isVisible = false;
    lastTarget = null;
    document.documentElement.classList.remove('bt-custom-cursor-active');
    if (dot) dot.classList.add('is-hidden');
  }

  function updateTargetState(target) {
    if (!core || !target || target === lastTarget || !target.closest) return;
    lastTarget = target;
    const isText = Boolean(target.closest(TEXT_SELECTOR));
    const isInteractive = !isText && Boolean(target.closest(INTERACTIVE_SELECTOR));
    isHoverState = isInteractive;

    core.classList.toggle('is-text', isText);
    core.classList.toggle('is-hovering', isInteractive);
  }

  function startLoop() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(renderLoop);
  }

  function renderLoop(now) {
    if (!ctx || !canvas) {
      rafId = null;
      return;
    }

    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      const age = now - p.born;
      const t = age / p.life;
      if (t >= 1) {
        particles.splice(i, 1);
        continue;
      }

      const ease = 1 - Math.pow(1 - t, 2.2);
      const x = p.x + p.vx * ease;
      const y = p.y + p.vy * ease;
      const radius = p.r0 + (p.r1 - p.r0) * ease;
      const alpha = (1 - t) * (1 - t) * 0.55;

      const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
      if (p.gold) {
        grad.addColorStop(0, `rgba(255, 235, 60, ${alpha})`);
        grad.addColorStop(0.45, `rgba(255, 145, 0, ${alpha * 0.45})`);
        grad.addColorStop(1, 'rgba(255, 145, 0, 0)');
      } else {
        grad.addColorStop(0, `rgba(0, 245, 255, ${alpha})`);
        grad.addColorStop(0.45, `rgba(0, 145, 255, ${alpha * 0.45})`);
        grad.addColorStop(1, 'rgba(0, 145, 255, 0)');
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      const age = now - r.born;
      const t = age / r.life;
      if (t >= 1) {
        ripples.splice(i, 1);
        continue;
      }

      const ease = 1 - Math.pow(1 - t, 3);
      const radius = 6 + ease * 24;
      const alpha = (1 - t) * 0.85;

      ctx.strokeStyle = r.gold ? `rgba(255, 230, 0, ${alpha})` : `rgba(0, 245, 255, ${alpha})`;
      ctx.lineWidth = 2 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (particles.length > 0 || ripples.length > 0) {
      rafId = requestAnimationFrame(renderLoop);
    } else {
      rafId = null;
    }
  }

  function spawnSmoke(x, y) {
    if (!isVisible) return;
    const now = performance.now();
    const dx = x - lastSmokeX;
    const dy = y - lastSmokeY;
    const distSq = dx * dx + dy * dy;
    if (distSq < 9 && now - lastSmokeTime < 28) return;
    if (now - lastSmokeTime < 10) return;

    lastSmokeX = x;
    lastSmokeY = y;
    lastSmokeTime = now;

    if (particles.length > 36) {
      particles.shift();
    }

    particles.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 18 - Math.max(-18, Math.min(18, dx * 0.2)),
      vy: (Math.random() - 0.5) * 18 - Math.max(-18, Math.min(18, dy * 0.2)) - 8,
      r0: 6 + Math.random() * 4,
      r1: 16 + Math.random() * 8,
      born: now,
      life: 420 + Math.random() * 140,
      gold: isHoverState
    });

    startLoop();
  }

  function spawnRipple(x, y) {
    if (!isVisible) return;
    ripples.push({
      x,
      y,
      born: performance.now(),
      life: 360,
      gold: isHoverState
    });
    startLoop();
  }

  function onPointerMove(e) {
    if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    mouseX = e.clientX;
    mouseY = e.clientY;
    showCursor();
    if (dot) {
      dot.style.transform = `translate3d(${mouseX}px, ${mouseY}px, 0)`;
    }
    updateTargetState(e.target);
    spawnSmoke(mouseX, mouseY);
  }

  window.addEventListener('resize', resizeCanvas, { passive: true });
  document.addEventListener('pointermove', onPointerMove, { passive: true });

  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') {
      hideCursor();
      return;
    }
    if (e.button !== 0 || !isVisible) return;
    if (core) core.classList.add('is-clicking');
    spawnRipple(e.clientX, e.clientY);
  }, { passive: true });

  document.addEventListener('pointerup', () => {
    if (core) core.classList.remove('is-clicking');
  }, { passive: true });

  document.addEventListener('mouseleave', hideCursor);
  window.addEventListener('blur', hideCursor);
})();
