/** Gentle snowfall on a canvas (lock screen). Skipped for reduced-motion users. Returns a stop function. */
export function startSnow(parent: HTMLElement): () => void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  let running = true;
  const canvas = document.createElement('canvas');
  canvas.className = 'snow';
  canvas.setAttribute('aria-hidden', 'true');
  parent.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;
  let w = 0;
  let h = 0;
  const flakes = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 1.8, s: 0.15 + Math.random() * 0.45, d: Math.random() * Math.PI * 2 }));

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);

  let last = performance.now();
  const frame = (now: number) => {
    if (!running) return;
    const dt = Math.min(50, now - last) / 16.7;
    last = now;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    for (const f of flakes) {
      f.y += (f.s * dt) / h * 2.2 * (1 + f.r);
      f.d += 0.01 * dt;
      if (f.y > 1.02) {
        f.y = -0.02;
        f.x = Math.random();
      }
      const x = f.x * w + Math.sin(f.d) * 12;
      ctx.globalAlpha = 0.35 + f.r / 4;
      ctx.beginPath();
      ctx.arc(x, f.y * h, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return () => {
    running = false;
    window.removeEventListener('resize', resize);
    canvas.remove();
  };
}
