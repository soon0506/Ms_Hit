// Visual Effects Engine (Canvas Particles, Fire, Water Splash, Radar Ring)

export class FXEngine {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.particles = [];
    this.animId = null;

    if (this.canvas) {
      this.resize();
      window.addEventListener('resize', () => this.resize());
      this.loop();
    }
  }

  resize() {
    if (!this.canvas) return;
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  spawnHitExplosion(x, y) {
    if (!this.ctx) return;
    const count = 40;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2 + Math.random() * 8;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2 + Math.random() * 5,
        color: i % 2 === 0 ? '#ff3300' : '#ffb700',
        alpha: 1,
        decay: 0.02 + Math.random() * 0.03,
        type: 'fire'
      });
    }
  }

  spawnWaterSplash(x, y) {
    if (!this.ctx) return;
    const count = 25;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1 + Math.random() * 4;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1,
        radius: 1.5 + Math.random() * 3.5,
        color: '#00e5ff',
        alpha: 1,
        decay: 0.02 + Math.random() * 0.02,
        type: 'water'
      });
    }
  }

  spawnSunkShockwave(x, y) {
    if (!this.ctx) return;
    this.particles.push({
      x,
      y,
      radius: 5,
      maxRadius: 100,
      color: '#ff0055',
      alpha: 1,
      decay: 0.03,
      type: 'shockwave'
    });
  }

  loop() {
    if (!this.ctx) return;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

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

      if (p.alpha <= 0 || p.radius <= 0) {
        this.particles.splice(i, 1);
      }
    }

    this.animId = requestAnimationFrame(() => this.loop());
  }
}
