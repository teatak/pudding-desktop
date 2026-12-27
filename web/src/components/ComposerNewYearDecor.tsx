import { useEffect, useRef } from "react";

import { useTheme } from "@/theme/theme";

const WIDTH = 72;
const HEIGHT = 32;
const CYCLE_SECONDS = 4;
const LAUNCH_SECONDS = 0.48;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function createFireworks(ctx: CanvasRenderingContext2D, dark: boolean) {
  const style = getComputedStyle(ctx.canvas);
  const gold = style.getPropertyValue("--new-year-gold");
  const red = style.getPropertyValue("--new-year-red");
  const blue = style.getPropertyValue("--new-year-blue");
  const violet = style.getPropertyValue("--new-year-violet");
  const hot = style.getPropertyValue("--new-year-hot");
  ctx.setTransform(ctx.canvas.width / WIDTH, 0, 0, ctx.canvas.height / HEIGHT, 0, 0);
  ctx.globalCompositeOperation = dark ? "lighter" : "source-over";

  function sparkGlow(color: string) {
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 2.5);
    glow.addColorStop(0, hot);
    glow.addColorStop(0.19, color);
    glow.addColorStop(0.36, color);
    glow.addColorStop(0.55, `color-mix(in srgb, ${color} 20%, transparent)`);
    glow.addColorStop(1, dark ? "transparent" : "rgba(255, 255, 255, 0)");
    return glow;
  }

  function shell(at: number, x: number, y: number, radius: number, color: string, accent: string, launchX?: number) {
    const count = Math.round(radius * 2.6);
    const primary = sparkGlow(color);
    const secondary = sparkGlow(accent);
    // A golden-angle spiral projects a round shell with stars both near the rim and inside it.
    const sparks = Array.from({ length: count }, (_, i) => {
      const angle = i * GOLDEN_ANGLE + x;
      const speed = radius * Math.sqrt(1 - (i / count) ** 2) * (0.94 + 0.08 * Math.sin(i * 1.7));
      return {
        dx: Math.cos(angle) * speed,
        dy: Math.sin(angle) * speed,
        glow: i % 3 === 0 ? secondary : primary,
        size: 0.72 + 0.14 * Math.cos(i * 3.6),
        life: (1.1 + 0.28 * Math.sin(i * 5.2) + 0.24 * (1 - i / count)) * (launchX == null ? 0.52 : 1),
      };
    });
    return { at, x, y, launchX, color, sparks };
  }

  const shells = [
    shell(0.48, 18, 14, 16, gold, red, 9),
    shell(0.84, 55, 17, 13.5, blue, violet, 63),
    shell(1.76, 36, 13, 14, red, gold, 33),
    shell(2.2, 25, 11, 5.4, gold, red),
    shell(2.32, 45, 6, 5.8, gold, gold),
    shell(2.48, 42, 23, 4.8, gold, red),
  ];

  function dot(x: number, y: number, size: number, color: string | CanvasGradient, alpha: number) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, 2 * Math.PI);
    ctx.fill();
  }

  function flash(x: number, y: number, size: number, color: string, alpha: number) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, size);
    glow.addColorStop(0, hot);
    glow.addColorStop(0.2, color);
    glow.addColorStop(1, dark ? "transparent" : "rgba(255, 255, 255, 0)");
    dot(x, y, size, glow, alpha);
  }

  return (seconds: number) => {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    for (const { at, x, y, color, launchX, sparks } of shells) {
      const t = seconds - at;
      if (t < 0) {
        if (launchX == null || t < -LAUNCH_SECONDS) continue;
        for (let i = 0; i < 8; i++) {
          const u = (-t + i * 0.022) / LAUNCH_SECONDS;
          const px = x + (launchX - x) * u;
          const py = y + (HEIGHT - y) * u * (0.5 + 0.5 * u);
          if (i === 0) flash(px, py, 3.6, color, 0.55);
          dot(px, py, i === 0 ? 1.1 : 0.65 - i * 0.06, color, 1 - i / 8);
        }
        continue;
      }

      // Drag slows the initial explosion. Gravity keeps acting as each star burns out.
      const spread = 1 - Math.exp(-4.8 * t);
      const drop = 4.5 * t * t;
      // Leave a trail of individual grains, brightest close to each moving tip.
      if (t < 1 && launchX != null) {
        ctx.fillStyle = color;
        for (let i = 1; i <= 6; i++) {
          const d = spread * (1 - i * 0.115);
          const size = 0.63 - i * 0.052;
          ctx.globalAlpha = (1 - i * 0.09) * Math.min(1, (1 - t) * 1.65);
          ctx.beginPath();
          for (const spark of sparks) {
            if (t >= spark.life) continue;
            const px = x + spark.dx * d;
            const py = y + spark.dy * d + drop;
            ctx.moveTo(px + size, py);
            ctx.arc(px, py, size, 0, 2 * Math.PI);
          }
          ctx.fill();
        }
      }
      for (const spark of sparks) {
        if (t >= spark.life) continue;
        const px = x + spark.dx * spread;
        const py = y + spark.dy * spread + drop;
        const flicker = Math.sin(t * 16 + spark.dx) ** 2;
        const alpha = Math.min(1, (spark.life - t) * 3, (HEIGHT - py) / 3) * (1 - Math.min(t, 0.8) * flicker);
        if (alpha <= 0) continue;
        ctx.save();
        ctx.translate(px, py);
        ctx.scale(spark.size, spark.size);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = spark.glow;
        ctx.fillRect(-2.5, -2.5, 5, 5);
        ctx.restore();
      }
      if (t < 0.32) flash(x, y, launchX == null ? 4 : 9, color, 1 - t / 0.32);
    }
  };
}

export function ComposerNewYearDecor({ year }: { year: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { resolved } = useTheme();

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const draw = createFireworks(ctx, resolved === "dark");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let frame = 0;
    let start = 0;
    let last = 0;
    function animate(now: number) {
      if (now - last >= 30) {
        draw(((now - start) / 1000) % CYCLE_SECONDS);
        last = now;
      }
      frame = requestAnimationFrame(animate);
    }
    function update() {
      cancelAnimationFrame(frame);
      if (!visible || document.hidden) return;
      if (motion.matches) {
        draw(1.08);
        return;
      }
      start = performance.now();
      frame = requestAnimationFrame(animate);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer.observe(ctx.canvas);
    motion.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      motion.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [resolved]);

  return (
    <span className="pudding-composer-new-year" aria-hidden="true">
      <svg width="50" height="30" viewBox="0 0 50 30" focusable="false">
        <text x="1" y="27">{year}</text>
      </svg>
      <canvas ref={canvas} width={WIDTH * 3} height={HEIGHT * 3} style={{ width: WIDTH, height: HEIGHT }} />
    </span>
  );
}
