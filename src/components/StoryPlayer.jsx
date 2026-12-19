import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, VolumeX } from 'lucide-react';
import { prefersReducedMotion } from '../lib/utils.js';

const W = 640;
const H = 400;
const DURATION = 12000;
const POSTER_MS = 9850;

const CAPTIONS = [
  { start: 0, text: 'A Microsoft 365 license tag with a question mark.' },
  { start: 2400, text: 'No Microsoft 365 license?' },
  { start: 5000, text: "Don't worry — FlowTeams will help you." },
  { start: 8200, text: 'An alert card flies through a webhook link into a channel.' },
];

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(a, b, t) { const x = clamp01((t - a) / (b - a)); return x * x * (3 - 2 * x); }
function easeOutBack(t) {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}
function bezier(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

function rr(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function tealGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, '#28D5D9');
  g.addColorStop(1, '#0A8FA0');
  return g;
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text).split(' ');
  let line = '';
  let yy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, yy);
      line = word;
      yy += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, yy);
  return yy;
}

function drawTag(ctx, cx, cy, scale, alpha, t) {
  if (alpha <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.shadowColor = 'rgba(13, 60, 80, 0.20)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 12;
  rr(ctx, -158, -46, 316, 92, 26);
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.stroke();

  // Soft inner highlight.
  const hl = ctx.createLinearGradient(0, -46, 0, 0);
  hl.addColorStop(0, 'rgba(255,255,255,0.65)');
  hl.addColorStop(1, 'rgba(255,255,255,0)');
  rr(ctx, -150, -42, 300, 42, 20);
  ctx.fillStyle = hl;
  ctx.fill();

  ctx.fillStyle = '#1D1D1F';
  ctx.font = `650 25px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('Microsoft 365', -128, 1);

  const pulse = (Math.sin((t / 1000) * Math.PI * 2) + 1) / 2;
  ctx.beginPath();
  ctx.arc(112, 0, 29 + pulse * 6, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(20,184,196,${0.12 + (1 - pulse) * 0.10})`;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(112, 0, 25, 0, Math.PI * 2);
  ctx.fillStyle = tealGradient(ctx, 88, -25, 136, 25);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = `750 28px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('?', 112, 1);
  ctx.restore();
}

function drawAlertRow(ctx, x, y, w, h, alpha, shimmer = 0) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(15, 55, 75, 0.16)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  rr(ctx, x, y, w, h, 14);
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.fill();
  ctx.shadowColor = 'transparent';

  // Red status strip.
  rr(ctx, x + 7, y + 9, 5, h - 18, 3);
  ctx.fillStyle = '#E5484D';
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#6E6E73';
  ctx.font = `650 10px ${FONT}`;
  ctx.fillText('INC-1042', x + 22, y + 15);
  rr(ctx, x + w - 68, y + 6, 56, 17, 8.5);
  ctx.fillStyle = 'rgba(229,72,77,0.13)';
  ctx.fill();
  ctx.fillStyle = '#C62A32';
  ctx.font = `700 9px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('Triggered', x + w - 40, y + 15);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#1D1D1F';
  ctx.font = `650 13px ${FONT}`;
  ctx.fillText('API latency is high', x + 22, y + 36);
  ctx.fillStyle = '#6E6E73';
  ctx.font = `500 10px ${FONT}`;
  ctx.fillText('Alerts via Workflows', x + 22, y + 54);

  if (shimmer > 0 && shimmer < 1) {
    ctx.save();
    rr(ctx, x, y, w, h, 14);
    ctx.clip();
    const sx = x - 80 + shimmer * (w + 160);
    const g = ctx.createLinearGradient(sx, 0, sx + 80, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, y, 80, h);
    ctx.restore();
  }
  ctx.restore();
}

function drawFrame(ctx, time) {
  const t = ((time % DURATION) + DURATION) % DURATION;
  ctx.clearRect(0, 0, W, H);

  // Moving colour blobs inside the screen.
  const blob = (x, y, r, color) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const drift = (t / DURATION) * Math.PI * 2;
  blob(145 + Math.sin(drift) * 34, 110 + Math.cos(drift * 0.8) * 24, 230, 'rgba(84, 214, 220, 0.34)');
  blob(505 + Math.cos(drift * 0.9) * 38, 300 + Math.sin(drift * 0.7) * 30, 260, 'rgba(161, 150, 255, 0.30)');
  blob(385 + Math.sin(drift * 0.6 + 1) * 44, 80 + Math.cos(drift * 0.5) * 22, 210, 'rgba(255, 186, 150, 0.24)');

  // Scene 1–2: the license tag and the question.
  const tagIn = smooth(0, 450, t);
  const lift = smooth(2300, 2850, t);
  const tagOut = smooth(4850, 5250, t);
  const tagScale = (0.72 + 0.28 * easeOutBack(tagIn)) * lerp(1, 0.60, lift) * lerp(1, 0.88, tagOut);
  const tagY = lerp(200, 74, lift);
  drawTag(ctx, 320, tagY, tagScale, tagIn * (1 - tagOut), t);

  // Scene 2 text: "No Microsoft 365 license?"
  const text2In = smooth(2520, 2850, t);
  const text2Out = smooth(4830, 5120, t);
  const a2 = text2In * (1 - text2Out);
  if (a2 > 0.001) {
    ctx.save();
    ctx.globalAlpha = a2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1D1D1F';
    ctx.font = `750 44px ${FONT}`;
    ctx.fillText('No Microsoft 365', 320, 196 + (1 - text2In) * 18);
    ctx.fillText('license?', 320, 254 + (1 - text2In) * 18);
    ctx.restore();
  }

  // Scene 3 text: "Don't worry — FlowTeams will help you"
  const a3 = smooth(5080, 5420, t) * (1 - smooth(8050, 8280, t));
  if (a3 > 0.001) {
    ctx.save();
    ctx.globalAlpha = a3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#5B5B60';
    ctx.font = `600 26px ${FONT}`;
    ctx.fillText("Don't worry —", 320, 138 + (1 - smooth(5080, 5450, t)) * 14);
    ctx.font = `800 62px ${FONT}`;
    ctx.fillStyle = tealGradient(ctx, 180, 170, 480, 250);
    ctx.fillText('FlowTeams', 320, 208 + (1 - smooth(5180, 5550, t)) * 16);
    ctx.fillStyle = '#1D1D1F';
    ctx.font = `700 40px ${FONT}`;
    ctx.fillText('will help you', 320, 272 + (1 - smooth(5260, 5630, t)) * 16);

    // Soft sparkle accents.
    const sparkle = (x, y, size, phase) => {
      const s = 0.6 + 0.4 * Math.sin((t / 320) + phase);
      ctx.save();
      ctx.globalAlpha = a3 * s;
      ctx.fillStyle = 'rgba(20,184,196,0.75)';
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    sparkle(122, 132, 3.5, 0);
    sparkle(520, 118, 4, 1.4);
    sparkle(546, 272, 3, 2.4);
    sparkle(96, 250, 2.6, 3.1);
    ctx.restore();
  }

  // Scene 4: alert card flies through a webhook link into a channel.
  const scene4 = smooth(8180, 8480, t);
  if (scene4 > 0.001) {
    const fadeOut = 1 - smooth(11620, 12000, t);
    ctx.save();
    ctx.globalAlpha = scene4 * fadeOut;

    // Channel panel.
    const px = 352 + (1 - scene4) * 26;
    const py = 50;
    const pw = 256;
    const ph = 300;
    ctx.shadowColor = 'rgba(15, 55, 75, 0.18)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 12;
    rr(ctx, px, py, pw, ph, 26);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.stroke();

    // Channel header.
    ctx.beginPath();
    ctx.arc(px + 28, py + 34, 9, 0, Math.PI * 2);
    ctx.fillStyle = tealGradient(ctx, px + 19, py + 25, px + 37, py + 43);
    ctx.fill();
    ctx.fillStyle = '#1D1D1F';
    ctx.font = `750 20px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('# alerts', px + 46, py + 34);
    ctx.fillStyle = '#77777D';
    ctx.font = `500 11px ${FONT}`;
    ctx.fillText('Alerts via Workflows', px + 46, py + 53);
    ctx.strokeStyle = 'rgba(29,29,31,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px + 18, py + 72);
    ctx.lineTo(px + pw - 18, py + 72);
    ctx.stroke();

    const settled = smooth(10480, 10720, t);
    if (settled < 0.999) {
      ctx.globalAlpha = scene4 * fadeOut * (1 - settled);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#8B8B91';
      ctx.font = `550 12.5px ${FONT}`;
      ctx.fillText('Waiting for the next alert…', px + pw / 2, py + 166);
      for (let i = 0; i < 3; i += 1) {
        const bob = (Math.sin((t / 260) + i * 0.8) + 1) / 2;
        ctx.beginPath();
        ctx.arc(px + pw / 2 - 16 + i * 16, py + 194 + bob * 4, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(20,184,196,${0.35 + bob * 0.45})`;
        ctx.fill();
      }
      ctx.globalAlpha = scene4 * fadeOut;
    }
    if (settled > 0.001) {
      const shimmer = clamp01((t - 10620) / 900);
      drawAlertRow(ctx, px + 12 - (1 - settled) * 10, py + 96, pw - 24, 74, scene4 * fadeOut * settled, shimmer);
      ctx.globalAlpha = scene4 * fadeOut;
      ctx.fillStyle = '#8B8B91';
      ctx.font = `500 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('Appears in the channel in real time', px + pw / 2, py + 205);
    }

    // Webhook link node.
    const nodeX = 96;
    const nodeY = 214;
    ctx.save();
    ctx.translate(nodeX, nodeY);
    ctx.rotate(-0.55);
    rr(ctx, -30, -13, 38, 26, 13);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#0E9EAD';
    ctx.stroke();
    rr(ctx, -8, -13, 38, 26, 13);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = '#147D8A';
    ctx.font = `700 12.5px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('Webhook', nodeX, nodeY + 48);

    // Soft dotted guide from the link to the channel.
    ctx.setLineDash([2, 8]);
    ctx.strokeStyle = 'rgba(20,150,165,0.34)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(nodeX + 34, nodeY - 4);
    ctx.quadraticCurveTo(206, 142, px - 10, py + 134);
    ctx.stroke();
    ctx.setLineDash([]);

    // Flying compact alert card.
    const flight = clamp01((t - 8280) / 2050);
    if (flight > 0 && t < 10620) {
      const p = bezier(
        { x: 40, y: 318 }, { x: 70, y: 118 }, { x: 224, y: 324 }, { x: px - 28, y: py + 134 },
        easeInOutCubic(flight),
      );
      const flightAlpha = smooth(8280, 8420, t) * (1 - smooth(10340, 10580, t));
      ctx.save();
      ctx.globalAlpha = scene4 * fadeOut * flightAlpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.sin(flight * Math.PI) * -0.16);
      const sc = 0.9 - flight * 0.18;
      ctx.scale(sc, sc);
      drawAlertRow(ctx, -84, -34, 168, 64, 1, 0);
      ctx.restore();
    }

    // Arrival sparkles.
    const sparkleA = smooth(10150, 10450, t) * (1 - smooth(10750, 11200, t));
    if (sparkleA > 0.001) {
      const dots = [
        [px - 22, py + 100, 3.2], [px + 8, py + 74, 2.4], [px + pw - 6, py + 92, 2.8],
        [px - 8, py + 186, 2.6], [px + pw - 18, py + 188, 3.4], [px + 22, py + 226, 2.2],
      ];
      ctx.save();
      dots.forEach(([x, y, r], i) => {
        const wave = 0.5 + 0.5 * Math.sin((t / 220) + i * 1.7);
        ctx.globalAlpha = scene4 * fadeOut * sparkleA * wave;
        ctx.fillStyle = i % 2 ? 'rgba(20,184,196,0.9)' : 'rgba(255,255,255,0.95)';
        ctx.beginPath();
        ctx.arc(x, y + Math.sin(t / 300 + i) * 3, r, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    }
    ctx.restore();
  }
}

function easeInOutCubic(x) {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function captionAt(time) {
  let current = CAPTIONS[0];
  for (const caption of CAPTIONS) {
    if (time >= caption.start) current = caption;
  }
  return current.text;
}

function formatSeconds(ms) {
  const total = Math.floor((ms / 1000) % 60);
  return `0:${String(total).padStart(2, '0')}`;
}

export default function StoryPlayer() {
  const canvasRef = useRef(null);
  const currentRef = useRef(prefersReducedMotion() ? POSTER_MS : 0);
  const [reduced, setReduced] = useState(() => prefersReducedMotion());
  const [time, setTime] = useState(currentRef.current);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const [runId, setRunId] = useState(0);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!media) return undefined;
    const onChange = (event) => setReduced(event.matches);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (reduced) {
      setPlaying(false);
      currentRef.current = POSTER_MS;
      setTime(POSTER_MS);
    }
  }, [reduced]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawFrame(ctx, time);
  }, [time]);

  useEffect(() => {
    if (!playing) return undefined;
    let raf = 0;
    const base = performance.now() - currentRef.current;
    const tick = (now) => {
      const elapsed = (now - base) % DURATION;
      currentRef.current = elapsed;
      setTime(elapsed);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, runId]);

  const togglePlay = useCallback(() => {
    setPlaying((value) => !value);
  }, []);

  const replay = useCallback(() => {
    currentRef.current = 0;
    setTime(0);
    setRunId((value) => value + 1);
    setPlaying(true);
  }, []);

  const caption = captionAt(time);
  const progress = Math.max(0, Math.min(1, time / DURATION));
  const elapsedLabel = reduced && !playing && time === POSTER_MS ? 'Poster' : formatSeconds(time);

  return (
    <figure className="story-player glass" aria-label="A short FlowTeams story video. It has captions and no sound.">
      <div className="story-head">
        <div>
          <span className="story-eyebrow">12-second story</span>
          <figcaption className="story-title">From webhook to channel</figcaption>
        </div>
        <span className="story-muted"><VolumeX size={14} aria-hidden="true" /> Muted</span>
      </div>

      <div className="story-stage">
        <canvas ref={canvasRef} className="story-canvas" aria-hidden="true" />
        <div className="story-caption" role="note" aria-live="off">
          <span className="sr-only">Caption: </span>
          {caption}
        </div>
        {reduced && !playing && (
          <span className="story-poster-badge">Still poster · reduced motion</span>
        )}
      </div>

      <div className="story-controls">
        <button
          type="button"
          className="story-control story-control-main"
          onClick={togglePlay}
          aria-label={playing ? 'Pause story' : 'Play story'}
          title={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        </button>
        <button type="button" className="story-control" onClick={replay} aria-label="Replay story from the start" title="Replay">
          <RotateCcw size={15} aria-hidden="true" />
        </button>
        <div className="story-progress" aria-hidden="true">
          <span style={{ transform: `scaleX(${progress})` }} />
        </div>
        <span className="story-time">{elapsedLabel} / 0:12</span>
      </div>
    </figure>
  );
}
