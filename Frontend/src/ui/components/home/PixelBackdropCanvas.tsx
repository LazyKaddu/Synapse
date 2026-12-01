import { type JSX, useEffect, useRef } from 'react';

const W = 320;
const H = 180;

interface Star {
  x: number;
  y: number;
  phase: number;
  speed: number;
  bright: boolean;
}

interface Cloud {
  x: number;
  y: number;
  w: number;
  speed: number;
}

interface Firefly {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
}

interface Ember {
  x: number;
  y: number;
  vy: number;
  life: number;
  maxLife: number;
}

export function PixelBackdropCanvas(): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    // Deterministic pseudo-random helper for consistent pixel world
    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const stars: Star[] = Array.from({ length: 58 }, () => ({
      x: Math.floor(rand() * W),
      y: Math.floor(rand() * 88),
      phase: rand() * Math.PI * 2,
      speed: 1.5 + rand() * 3,
      bright: rand() > 0.65,
    }));

    const clouds: Cloud[] = [
      { x: 24, y: 26, w: 38, speed: 3.2 },
      { x: 140, y: 18, w: 48, speed: 2.1 },
      { x: 245, y: 34, w: 32, speed: 4.0 },
    ];

    const fireflies: Firefly[] = Array.from({ length: 18 }, () => ({
      x: Math.floor(rand() * W),
      y: 108 + Math.floor(rand() * 58),
      vx: (rand() - 0.5) * 10,
      vy: (rand() - 0.5) * 5,
      phase: rand() * Math.PI * 2,
    }));

    const embers: Ember[] = Array.from({ length: 12 }, () => ({
      x: 248 + (rand() - 0.5) * 6,
      y: 148,
      vy: 8 + rand() * 12,
      life: rand() * 1.4,
      maxLife: 0.9 + rand() * 0.9,
    }));

    // Precompute mountain & tree silhouettes
    const farMtn = new Int16Array(W);
    const nearMtn = new Int16Array(W);
    for (let x = 0; x < W; x++) {
      farMtn[x] = Math.floor(
        96 -
          Math.abs(Math.sin(x * 0.022) * 20) -
          Math.abs(Math.cos(x * 0.055) * 8)
      );
      nearMtn[x] = Math.floor(
        112 -
          Math.abs(Math.sin(x * 0.031 + 1.2) * 14) -
          Math.abs(Math.cos(x * 0.07) * 5)
      );
    }

    const treePositions = [
      10, 22, 36, 52, 66, 84, 98, 114, 198, 212, 228, 272, 288, 304,
    ];

    let rafId = 0;
    let last = performance.now();

    const drawPixelCloud = (cx: number, cy: number, cw: number) => {
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      ctx.fillStyle = '#252c4a';
      ctx.fillRect(ix, iy + 2, cw, 6);
      ctx.fillStyle = '#323b63';
      ctx.fillRect(ix + 4, iy, cw - 8, 6);
      ctx.fillRect(ix + 8, iy - 3, Math.floor(cw * 0.45), 4);
    };

    const drawPineTree = (tx: number, baseY: number, scale: number) => {
      ctx.fillStyle = '#2e1f18';
      ctx.fillRect(tx, baseY - 4, 2, 4);
      const tiers = scale > 1 ? 3 : 2;
      for (let t = 0; t < tiers; t++) {
        const w = (tiers - t) * 4 + 2;
        const y = baseY - 6 - t * 4;
        ctx.fillStyle = t === tiers - 1 ? '#1f4d3a' : '#16382b';
        ctx.fillRect(tx - Math.floor(w / 2) + 1, y, w, 4);
      }
    };

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const tSec = now / 1000;

      // 1. Sky bands
      const skyBands = ['#0b0e1a', '#101528', '#151c35', '#1b2444', '#232e54'];
      const bandH = 22;
      for (let i = 0; i < skyBands.length; i++) {
        ctx.fillStyle = skyBands[i];
        ctx.fillRect(0, i * bandH, W, bandH);
      }

      // 2. Twinkling pixel stars
      for (const s of stars) {
        const tw = Math.sin(tSec * s.speed + s.phase);
        if (tw > -0.2) {
          ctx.fillStyle = s.bright && tw > 0.4 ? '#fde68a' : '#94a3b8';
          ctx.fillRect(s.x, s.y, 1, 1);
        }
      }

      // 3. Pixel crescent moon
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(266, 20, 10, 10);
      ctx.fillRect(264, 22, 14, 6);
      ctx.fillRect(268, 18, 6, 14);
      ctx.fillStyle = '#101528';
      ctx.fillRect(270, 19, 8, 9);
      ctx.fillRect(272, 18, 6, 11);

      // 4. Drifting clouds
      for (const c of clouds) {
        c.x += c.speed * dt;
        if (c.x > W + 10) c.x = -c.w - 10;
        drawPixelCloud(c.x, c.y, c.w);
      }

      // 5. Far mountains
      ctx.fillStyle = '#19213c';
      for (let x = 0; x < W; x++) {
        ctx.fillRect(x, farMtn[x], 1, H - farMtn[x]);
      }

      // 6. Near mountains
      ctx.fillStyle = '#131a30';
      for (let x = 0; x < W; x++) {
        ctx.fillRect(x, nearMtn[x], 1, H - nearMtn[x]);
      }

      // 7. Horizon pine forest strip
      ctx.fillStyle = '#10241e';
      ctx.fillRect(0, 118, W, 14);
      for (let i = 0; i < treePositions.length; i++) {
        drawPineTree(treePositions[i], 124, i % 2 === 0 ? 2 : 1);
      }

      // 8. Foreground pixel meadow
      ctx.fillStyle = '#1a3c2b';
      ctx.fillRect(0, 128, W, 14);
      ctx.fillStyle = '#224c35';
      ctx.fillRect(0, 142, W, 38);

      // Grass pixel tufts
      ctx.fillStyle = '#2f6b47';
      for (let gx = 4; gx < W; gx += 11) {
        const gy = 132 + ((gx * 7) % 36);
        ctx.fillRect(gx, gy, 2, 1);
        ctx.fillRect(gx + 1, gy - 1, 1, 1);
      }

      // Subtle cobblestone path at bottom center
      ctx.fillStyle = '#2b3042';
      ctx.fillRect(118, 152, 84, 28);
      ctx.fillStyle = '#3b4259';
      for (let sx = 122; sx < 198; sx += 10) {
        ctx.fillRect(sx, 155, 6, 3);
        ctx.fillRect(sx + 3, 162, 6, 3);
        ctx.fillRect(sx - 1, 169, 6, 3);
      }

      // 9. Campfire on right side
      const fx = 248;
      const fy = 152;
      // Warm ground glow
      ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.fillRect(fx - 14, fy - 4, 28, 12);
      // Logs
      ctx.fillStyle = '#5c3a21';
      ctx.fillRect(fx - 5, fy + 1, 10, 3);
      ctx.fillStyle = '#3b2313';
      ctx.fillRect(fx - 3, fy + 2, 6, 2);
      // Flickering flame
      const flicker = Math.floor(tSec * 9) % 3;
      ctx.fillStyle = '#ea580c';
      ctx.fillRect(fx - 3, fy - 4 - flicker, 6, 5 + flicker);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(fx - 2, fy - 3 - flicker, 4, 4);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(fx - 1, fy - 1, 2, 2);

      // Rising embers
      for (const e of embers) {
        e.life += dt;
        e.y -= e.vy * dt;
        e.x += Math.sin(tSec * 5 + e.y) * 4 * dt;
        if (e.life >= e.maxLife) {
          e.life = 0;
          e.y = fy - 2;
          e.x = fx + (Math.random() - 0.5) * 6;
        }
        ctx.fillStyle = e.life < e.maxLife * 0.5 ? '#fde047' : '#f97316';
        ctx.fillRect(Math.floor(e.x), Math.floor(e.y), 1, 1);
      }

      // 10. Drifting fireflies
      for (const f of fireflies) {
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        if (f.x < 0) f.x = W - 1;
        if (f.x >= W) f.x = 0;
        if (f.y < 105) f.y = 166;
        if (f.y > 168) f.y = 108;
        const glow = Math.sin(tSec * 3.5 + f.phase);
        if (glow > 0) {
          ctx.fillStyle = glow > 0.6 ? '#fef08a' : '#a3e635';
          ctx.fillRect(Math.floor(f.x), Math.floor(f.y), 1, 1);
        }
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 z-0 h-full w-full [image-rendering:pixelated]"
      aria-hidden="true"
    />
  );
}

