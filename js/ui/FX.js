// Visual Effects Engine (Canvas Particles, Fire, Water Splash, Radar Ring)

export class FXEngine {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.particles = [];
    this.animId = null;
    this.dpr = 1;

    if (this.canvas && this.ctx) {
      this.resize();
      window.addEventListener('resize', () => this.resize());
    }
  }

  prefersReducedMotion() {
    return typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    if (!this.canvas || !this.ctx) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  ensureLoop() {
    if (this.animId !== null || !this.ctx) return;
    this.animId = requestAnimationFrame(() => this.loop());
  }

  spawnHitExplosion(x, y) {
    if (!this.ctx || this.prefersReducedMotion()) return;
    const count = 42;
    const palette = ['#ff4b3e', '#ffd15c', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2 + Math.random() * 8;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2 + Math.random() * 5,
        color: palette[i % palette.length],
        alpha: 1,
        decay: 0.02 + Math.random() * 0.03,
        type: 'fire'
      });
    }
    this.ensureLoop();
  }

  spawnWaterSplash(x, y) {
    if (!this.ctx || this.prefersReducedMotion()) return;
    const count = 26;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1 + Math.random() * 4;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1,
        radius: 1.5 + Math.random() * 3.5,
        color: i % 3 === 0 ? '#ffffff' : '#8ed8ff',
        alpha: 1,
        decay: 0.02 + Math.random() * 0.02,
        type: 'water'
      });
    }
    this.ensureLoop();
  }

  spawnSunkShockwave(x, y) {
    if (!this.ctx || this.prefersReducedMotion()) return;
    this.particles.push({
      x,
      y,
      radius: 5,
      maxRadius: 100,
      color: '#ff4b3e',
      alpha: 1,
      decay: 0.028,
      type: 'shockwave'
    });
    this.particles.push({
      x,
      y,
      radius: 2,
      maxRadius: 75,
      color: '#ffd15c',
      alpha: 0.95,
      decay: 0.036,
      type: 'shockwave'
    });
    this.ensureLoop();
  }

  clear() {
    this.particles = [];
    if (this.animId !== null) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
    if (this.ctx) {
      this.ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  loop() {
    if (!this.ctx) {
      this.animId = null;
      return;
    }

    this.ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];

      if (p.type === 'shockwave') {
        p.radius += 4;
        p.alpha -= p.decay;
        this.ctx.save();
        this.ctx.beginPath();
        this.ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        this.ctx.strokeStyle = p.color;
        this.ctx.globalAlpha = Math.max(0, p.alpha);
        this.ctx.lineWidth = 3;
        this.ctx.stroke();
        this.ctx.restore();
      } else {
        p.x += p.vx;
        p.y += p.vy;
        p.alpha -= p.decay;
        p.radius = Math.max(0.1, p.radius - 0.05);

        this.ctx.save();
        this.ctx.beginPath();
        this.ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        this.ctx.fillStyle = p.color;
        this.ctx.globalAlpha = Math.max(0, p.alpha);
        this.ctx.shadowBlur = 10;
        this.ctx.shadowColor = p.color;
        this.ctx.fill();
        this.ctx.restore();
      }

      if (p.alpha <= 0 || p.radius <= 0.12) {
        this.particles.splice(i, 1);
      }
    }

    if (this.particles.length > 0) {
      this.animId = requestAnimationFrame(() => this.loop());
    } else {
      this.ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      this.animId = null;
    }
  }
}
