"use strict";

function mountSwarm(layer) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  layer.append(canvas);
  const start = document.getElementById("how");
  const fixed = layer.classList.contains("swarm-fixed");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const angleStep = Math.PI * (3 - Math.sqrt(5));
  const colors = [0.12, 0.25, 0.4];
  let palette;
  let particles = [];
  let bounds = { width: 0, height: 0, top: 0, viewHeight: 0, ratio: 1 };
  let frame = 0;
  let visible = false;
  let previousTime = 0;
  let time = 0;
  let previousOffset = -1;

  function updatePalette() {
    const root = document.documentElement;
    const dark = root.dataset.theme === "dark";
    const color = getComputedStyle(root).getPropertyValue(dark ? "--accent" : "--accent-text").trim();
    const hex = (color || "#d9a336").slice(1);
    const rgb = Number.parseInt(hex.length === 3 ? [...hex].map((c) => c.repeat(2)).join("") : hex, 16);
    const channels = `${(rgb >> 16) & 255}, ${(rgb >> 8) & 255}, ${rgb & 255}`;
    palette = {
      line: dark ? 0.26 : 0.34,
      strokes: colors.map((alpha) => `rgba(${channels}, ${alpha})`),
      dots: `rgba(${channels}, ${dark ? 0.6 : 0.55})`,
    };
    schedule();
  }

  function layout() {
    const width = layer.clientWidth;
    const top = fixed || !start ? 0 : start.getBoundingClientRect().top + window.scrollY;
    const height = fixed ? layer.clientHeight : Math.max(0, document.body.offsetHeight - top);
    const viewHeight = Math.min(height, window.innerHeight + 120);
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    if (width === bounds.width && height === bounds.height && top === bounds.top &&
        viewHeight === bounds.viewHeight && ratio === bounds.ratio) return;

    if (!fixed) {
      layer.style.top = `${top}px`;
      layer.style.height = `${height}px`;
    }
    if (width !== bounds.width || !particles.length) {
      const base = width < 620 ? 90 : width < 1000 ? 150 : 210;
      const count = Math.round(base * ((navigator.hardwareConcurrency || 4) <= 4 ? 0.65 : 1));
      const radius = Math.max(width, height) * 0.55;
      particles = Array.from({ length: count }, (_, i) => ({
        x: 0,
        y: 0,
        angle: i * angleStep,
        distance: Math.pow(i / (count - 1), 0.6) * radius,
        size: Math.random() * 1.4 + 0.5,
        phase: Math.random() * 2 * Math.PI,
        wander: 8 + Math.random() * 22,
      }));
    }
    const centerY = width === bounds.width && bounds.height ? bounds.centerY : height / 2;
    bounds = { width, height, top, viewHeight, ratio, centerY };
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(viewHeight * ratio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    canvas.style.height = `${viewHeight}px`;
    schedule();
  }

  function schedule() {
    if (!frame && visible && !document.hidden && bounds.width && bounds.viewHeight) {
      frame = requestAnimationFrame(draw);
    }
  }

  function draw(now) {
    frame = 0;
    if (!visible || document.hidden) {
      previousTime = 0;
      return;
    }
    const moving = !reducedMotion.matches && !layer.hasAttribute("data-paused");
    if (moving && previousTime) time += Math.min(now - previousTime, 40) * 0.00012;
    previousTime = now;

    const { width, height, top, viewHeight, ratio, centerY } = bounds;
    const offset = fixed ? 0 : Math.min(Math.max(window.scrollY - top, 0), height - viewHeight);
    if (offset !== previousOffset) {
      canvas.style.transform = offset ? `translateY(${offset}px)` : "";
      previousOffset = offset;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, -offset * ratio);
    ctx.clearRect(0, offset, width, viewHeight);

    const seenTop = offset - 120;
    const seenBottom = offset + viewHeight + 120;
    const lines = colors.map(() => new Path2D());
    const dots = new Path2D();
    for (const point of particles) {
      const angle = point.angle - time * (1 + 100 / (point.distance + 100));
      point.x = width / 2 + Math.cos(angle) * point.distance + Math.sin(time * 9 + point.phase) * point.wander;
      point.y = centerY + Math.sin(angle) * point.distance + Math.cos(time * 9 + point.phase) * point.wander;
      if (point.y < seenTop || point.y > seenBottom) continue;
      dots.moveTo(point.x + point.size, point.y);
      dots.arc(point.x, point.y, point.size, 0, Math.PI * 2);
    }

    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      if (a.y < seenTop || a.y > seenBottom) continue;
      for (let j = i + 1; j < Math.min(particles.length, i + 10); j++) {
        const b = particles[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distance = dx * dx + dy * dy;
        if (distance > 14400) continue;
        const alpha = (1 - Math.sqrt(distance) / 120) * palette.line;
        const path = lines[alpha < 0.18 ? 0 : alpha < 0.32 ? 1 : 2];
        path.moveTo(a.x, a.y);
        path.lineTo(b.x, b.y);
      }
    }

    ctx.lineWidth = 0.6;
    lines.forEach((path, i) => {
      ctx.strokeStyle = palette.strokes[i];
      ctx.stroke(path);
    });
    ctx.fillStyle = palette.dots;
    ctx.fill(dots);
    if (moving) schedule();
  }

  updatePalette();
  layout();
  new ResizeObserver(layout).observe(document.body);
  new MutationObserver(updatePalette).observe(document.documentElement, {
    attributes: true, attributeFilter: ["data-theme"],
  });
  if (fixed) {
    new MutationObserver(() => {
      previousTime = 0;
      if (layer.hasAttribute("data-paused")) {
        cancelAnimationFrame(frame);
        frame = 0;
      } else {
        schedule();
      }
    }).observe(layer, { attributes: true, attributeFilter: ["data-paused"] });
  }
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    previousTime = 0;
    schedule();
  }).observe(layer);
  window.addEventListener("resize", layout);
  if (!fixed) window.addEventListener("scroll", schedule, { passive: true });
  document.addEventListener("visibilitychange", () => {
    previousTime = 0;
    schedule();
  });
  reducedMotion.addEventListener("change", schedule);
}

const layer = document.getElementById("swarm-root");
if (layer) mountSwarm(layer);
