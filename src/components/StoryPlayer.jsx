import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, VolumeX } from 'lucide-react';
import { prefersReducedMotion } from '../lib/utils.js';

const W = 960;
const H = 600;
const DURATION = 15000;
const POSTER_MS = 12000;

// The story captions. The big kinetic type on stage shows the same words.
const CAPTIONS = [
  { start: 0, text: "Don't have Microsoft 365?" },
  { start: 2500, text: "Don't worry." },
  { start: 4800, text: 'Meet FlowTeams.' },
  { start: 7000, text: 'An alert glides from an app, through a glowing link, into a glass channel.' },
  { start: 11000, text: 'Every alert. One place.' },
  { start: 13400, text: 'FlowTeams. Sign in below.' },
];

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif';

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(a, b, t) { const x = clamp01((t - a) / (b - a)); return x * x * (3 - 2 * x); }
function easeOutCubic(x) { return 1 - Math.pow(1 - clamp01(x), 3); }
function easeInOutCubic(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
function easeOutBack(x) {
  const t = clamp01(x);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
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

function glowText(ctx, text, x, y, fill) {
  ctx.save();
  ctx.shadowColor = fill;
  ctx.shadowBlur = 34;
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
  ctx.shadowBlur = 0;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function blueGradient(ctx, y0, y1) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#5AC8FA');
  g.addColorStop(0.55, '#0A84FF');
  g.addColorStop(1, '#0071E3');
  return g;
}

function drawBackground(ctx, t) {
  ctx.fillStyle = '#050507';
  ctx.fillRect(0, 0, W, H);
  const drift = (t / DURATION) * Math.PI * 2;
  const glow = (x, y, r, alpha) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(10, 132, 255, ${alpha})`);
    g.addColorStop(1, 'rgba(10, 132, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  glow(W / 2 + Math.sin(drift) * 70, H * 0.42 + Math.cos(drift * 0.8) * 40, 430, 0.16);
  glow(W * 0.82 + Math.cos(drift * 0.7) * 50, H * 0.8, 300, 0.07);
  const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.72);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
}

function drawLogoMark(ctx, x, y, size, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(10,132,255,0.55)';
  ctx.shadowBlur = 40;
  const g = ctx.createLinearGradient(x, y, x + size, y + size);
  g.addColorStop(0, '#5AC8FA');
  g.addColorStop(1, '#0071E3');
  rr(ctx, x, y, size, size, size * 0.29);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  const s = size / 48;
  ctx.lineWidth = 4.4 * s;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.96)';
  ctx.beginPath();
  ctx.moveTo(x + 10 * s, y + 18 * s);
  ctx.bezierCurveTo(x + 16 * s, y + 12 * s, x + 21 * s, y + 24 * s, x + 27 * s, y + 18 * s);
  ctx.bezierCurveTo(x + 32 * s, y + 13 * s, x + 35 * s, y + 14 * s, x + 38 * s, y + 15 * s);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.beginPath();
  ctx.moveTo(x + 10 * s, y + 30 * s);
  ctx.bezierCurveTo(x + 16 * s, y + 24 * s, x + 21 * s, y + 36 * s, x + 27 * s, y + 30 * s);
  ctx.bezierCurveTo(x + 32 * s, y + 25 * s, x + 35 * s, y + 26 * s, x + 38 * s, y + 27 * s);
  ctx.stroke();
  ctx.restore();
}

function drawSceneOne(ctx, t) {
  const out = smooth(2150, 2450, t);
  if (out >= 1) return;
  const a = 1 - out;
  const line1 = easeOutCubic(smooth(80, 750, t));
  const line2 = easeOutCubic(smooth(500, 1250, t));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#F5F5F7';
  ctx.font = `600 66px ${FONT}`;
  ctx.fillText("Don't have", W / 2, 236 - (1 - line1) * 26 + out * 20);
  ctx.font = `600 92px ${FONT}`;
  ctx.fillStyle = blueGradient(ctx, 286, 386);
  glowText(ctx, 'Microsoft 365?', W / 2, 342 - (1 - line2) * 30 + out * 20, blueGradient(ctx, 286, 386));
  ctx.restore();
}

function drawSceneTwo(ctx, t) {
  const a = smooth(2480, 2800, t) * (1 - smooth(4520, 4780, t));
  if (a <= 0.001) return;
  const settle = easeOutCubic(smooth(2480, 3050, t));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 128px ${FONT}`;
  ctx.translate(W / 2, H / 2 + 4);
  ctx.scale(lerp(0.92, 1, settle), lerp(0.92, 1, settle));
  glowText(ctx, "Don't worry.", 0, 0, '#F5F5F7');
  ctx.restore();
}

function drawSceneThree(ctx, t) {
  const a = smooth(4850, 5200, t) * (1 - smooth(6780, 7000, t));
  if (a <= 0.001) return;
  const rise = easeOutCubic(smooth(4850, 5500, t));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 40px ${FONT}`;
  ctx.fillStyle = 'rgba(245,245,247,0.62)';
  ctx.fillText('Meet', W / 2, 232 - (1 - rise) * 20);
  ctx.font = `600 128px ${FONT}`;
  ctx.translate(W / 2, 340 - (1 - rise) * 28);
  const scale = lerp(0.94, 1, easeOutBack(smooth(4850, 5600, t)));
  ctx.scale(scale, scale);
  glowText(ctx, 'FlowTeams.', 0, 0, blueGradient(ctx, -64, 64));
  ctx.restore();
}

function drawAlertCard(ctx, x, y, w, h, alpha, shimmer = 0, scale = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x + w / 2, y + h / 2);
  ctx.scale(scale, scale);
  ctx.translate(-(w / 2), -(h / 2));
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  rr(ctx, 0, 0, w, h, 18);
  ctx.fillStyle = 'rgba(36, 36, 40, 0.94)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.stroke();

  // Status strip.
  rr(ctx, 8, 12, 5, h - 24, 3);
  ctx.fillStyle = '#FF3B30';
  ctx.fill();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(245,245,247,0.6)';
  ctx.font = `500 12px ${FONT}`;
  ctx.fillText('INC-1042', 24, 22);

  // Triggered pill with warning symbol.
  rr(ctx, w - 106, 10, 92, 24, 12);
  ctx.fillStyle = 'rgba(255, 59, 48, 0.2)';
  ctx.fill();
  ctx.fillStyle = '#FF6961';
  ctx.beginPath();
  ctx.moveTo(w - 91, 16.5);
  ctx.lineTo(w - 85, 28.5);
  ctx.lineTo(w - 97, 28.5);
  ctx.closePath();
  ctx.fill();
  ctx.font = `600 11px ${FONT}`;
  ctx.fillText('Triggered', w - 80, 22.5);

  ctx.fillStyle = '#F5F5F7';
  ctx.font = `600 19px ${FONT}`;
  ctx.fillText('API latency is high', 24, h * 0.52);
  ctx.fillStyle = 'rgba(245,245,247,0.58)';
  ctx.font = `400 12px ${FONT}`;
  ctx.fillText('Severity  High  ·  checkout-api', 24, h - 18);

  if (shimmer > 0 && shimmer < 1) {
    ctx.save();
    rr(ctx, 0, 0, w, h, 18);
    ctx.clip();
    const sx = -70 + shimmer * (w + 140);
    const g = ctx.createLinearGradient(sx, 0, sx + 70, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.34)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, 0, 70, h);
    ctx.restore();
  }
  ctx.restore();
}

function drawSceneFour(ctx, t) {
  const a = smooth(7050, 7350, t) * (1 - smooth(10700, 10950, t));
  if (a <= 0.001) return;
  const inA = easeOutCubic(smooth(7050, 7500, t));

  // Glass channel panel on the right.
  const px = 548 + (1 - inA) * 40;
  const py = 112;
  const pw = 330;
  const ph = 360;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 16;
  rr(ctx, px, py, pw, ph, 30);
  ctx.fillStyle = 'rgba(28, 28, 32, 0.72)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.stroke();

  // Glass top highlight line.
  const hl = ctx.createLinearGradient(px, py, px + pw, py + 80);
  hl.addColorStop(0, 'rgba(255,255,255,0.2)');
  hl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.save();
  rr(ctx, px, py, pw, ph, 30);
  ctx.clip();
  ctx.fillStyle = hl;
  ctx.fillRect(px, py, pw, 90);
  ctx.restore();

  // Channel header.
  ctx.fillStyle = '#F5F5F7';
  ctx.font = `600 24px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('# alerts', px + 26, py + 44);
  ctx.fillStyle = 'rgba(245,245,247,0.5)';
  ctx.font = `500 12.5px ${FONT}`;
  ctx.fillText('Alerts via Workflows', px + 26, py + 68);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px + 20, py + 92);
  ctx.lineTo(px + pw - 20, py + 92);
  ctx.stroke();

  const settled = smooth(9550, 9950, t);
  if (settled < 0.999) {
    ctx.globalAlpha = a * (1 - settled);
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(245,245,247,0.42)';
    ctx.font = `500 14px ${FONT}`;
    ctx.fillText('Waiting for the next alert…', px + pw / 2, py + 214);
    for (let i = 0; i < 3; i += 1) {
      const bob = (Math.sin((t / 300) + i * 0.8) + 1) / 2;
      ctx.beginPath();
      ctx.arc(px + pw / 2 - 18 + i * 18, py + 244 + bob * 5, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(10,132,255,${0.4 + bob * 0.5})`;
      ctx.fill();
    }
    ctx.globalAlpha = a;
  }
  if (settled > 0.001) {
    const shimmer = clamp01((t - 9850) / 900);
    drawAlertCard(ctx, px + 20, py + 116, pw - 40, 136, a * settled, shimmer, 1);
    ctx.globalAlpha = a * settled;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(245,245,247,0.46)';
    ctx.font = `500 12.5px ${FONT}`;
    ctx.fillText('Appears in the channel in real time', px + pw / 2, py + 298);
    ctx.globalAlpha = a;
  }

  // Small glass app tile on the left.
  const ax = 96;
  const ay = 214;
  const appIn = easeOutBack(smooth(7100, 7550, t));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(ax + 54, ay + 54);
  ctx.scale(appIn, appIn);
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  rr(ctx, -54, -54, 108, 108, 28);
  ctx.fillStyle = 'rgba(44, 44, 50, 0.9)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = 'rgba(255,255,255,0.24)';
  ctx.stroke();
  // Generic app glyph: four tiles.
  const tiles = [[-30, -30], [8, -30], [-30, 8], [8, 8]];
  tiles.forEach(([tx, ty], i) => {
    rr(ctx, tx, ty, 22, 22, 7);
    ctx.fillStyle = i === 3 ? '#0A84FF' : 'rgba(245,245,247,0.85)';
    ctx.fill();
  });
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(245,245,247,0.6)';
  ctx.font = `500 15px ${FONT}`;
  ctx.fillText('Your app', ax + 54, ay + 140);

  // Glowing webhook link path from app to channel.
  const from = { x: ax + 118, y: ay + 44 };
  const to = { x: px + 20, y: py + 176 };
  const c1 = { x: ax + 220, y: ay - 70 };
  const c2 = { x: px - 70, y: py + 250 };
  const drawPath = () => {
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, to.x, to.y);
  };
  ctx.save();
  ctx.globalAlpha = a;
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(10,132,255,0.85)';
  ctx.shadowBlur = 18;
  ctx.strokeStyle = 'rgba(10,132,255,0.55)';
  ctx.lineWidth = 4;
  drawPath();
  ctx.stroke();
  ctx.shadowBlur = 0;
  // Moving pulse along the link.
  ctx.setLineDash([10, 16]);
  ctx.lineDashOffset = -(t / 1000) * 90;
  ctx.strokeStyle = 'rgba(116, 196, 255, 0.95)';
  ctx.lineWidth = 3;
  drawPath();
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Webhook link node at the middle of the path.
  const mid = bezier(from, c1, c2, to, 0.5);
  const pulse = 0.5 + 0.5 * Math.sin(t / 260);
  ctx.save();
  ctx.globalAlpha = a;
  const halo = ctx.createRadialGradient(mid.x, mid.y, 0, mid.x, mid.y, 34 + pulse * 10);
  halo.addColorStop(0, `rgba(10,132,255,${0.42 + pulse * 0.2})`);
  halo.addColorStop(1, 'rgba(10,132,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(mid.x - 50, mid.y - 50, 100, 100);
  ctx.fillStyle = 'rgba(10,132,255,0.95)';
  ctx.beginPath();
  ctx.arc(mid.x, mid.y, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  // Chain-link glyph inside the node.
  ctx.beginPath();
  ctx.moveTo(mid.x - 5, mid.y + 1);
  ctx.lineTo(mid.x + 5, mid.y - 1);
  ctx.stroke();
  ctx.fillStyle = 'rgba(245,245,247,0.66)';
  ctx.font = `500 14px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Webhook', mid.x, mid.y + 34);
  ctx.restore();

  // Flying alert card: app to channel.
  const flight = easeInOutCubic(clamp01((t - 7450) / 2350));
  if (t >= 7420 && t < 10050) {
    const p = bezier(from, c1, c2, { x: to.x + 12, y: to.y - 18 }, flight);
    const flightAlpha = smooth(7420, 7600, t) * (1 - smooth(9760, 9980, t));
    ctx.save();
    ctx.globalAlpha = a * flightAlpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.sin(flight * Math.PI) * -0.1);
    ctx.translate(-135, -52);
    drawAlertCard(ctx, 0, 0, 270, 108, 1, 0, 1);
    ctx.restore();
  }

  // Arrival sparkles around the card.
  const sparkle = smooth(9500, 9800, t) * (1 - smooth(10150, 10600, t));
  if (sparkle > 0.001) {
    const dots = [
      [px + 4, py + 132, 3.4], [px + 26, py + 104, 2.4], [px + pw - 6, py + 126, 2.8],
      [px - 6, py + 250, 2.6], [px + pw + 2, py + 256, 3.2], [px + 40, py + 272, 2.2],
    ];
    dots.forEach(([x, y, r], i) => {
      const wave = 0.5 + 0.5 * Math.sin((t / 240) + i * 1.6);
      ctx.globalAlpha = a * sparkle * wave;
      ctx.fillStyle = i % 2 ? 'rgba(90, 200, 250, 0.95)' : 'rgba(255,255,255,0.95)';
      ctx.beginPath();
      ctx.arc(x, y + Math.sin(t / 300 + i) * 3, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  ctx.restore();
}

function drawSceneFive(ctx, t) {
  const a = smooth(11000, 11400, t) * (1 - smooth(13000, 13300, t));
  if (a <= 0.001) return;
  const rise = easeOutCubic(smooth(11000, 11650, t));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 96px ${FONT}`;
  ctx.fillStyle = '#F5F5F7';
  ctx.fillText('Every alert.', W / 2, 238 - (1 - rise) * 28);
  ctx.fillStyle = blueGradient(ctx, 286, 396);
  glowText(ctx, 'One place.', W / 2, 352 + (1 - rise) * 28, blueGradient(ctx, 286, 396));

  // Three status pills: Triggered, Acknowledged, Resolved.
  const pills = [
    { label: 'Triggered', color: '#FF6961', bg: 'rgba(255,59,48,0.16)' },
    { label: 'Acknowledged', color: '#FFB340', bg: 'rgba(255,149,0,0.16)' },
    { label: 'Resolved', color: '#30DB5B', bg: 'rgba(52,199,89,0.16)' },
  ];
  ctx.font = `600 14px ${FONT}`;
  const pillAlpha = smooth(11500, 12100, t);
  pills.forEach((pill, i) => {
    const textW = ctx.measureText(pill.label).width;
    const w = textW + 44;
    const x = W / 2 + (i - 1) * 178 - w / 2;
    ctx.globalAlpha = a * pillAlpha;
    rr(ctx, x, 444, w, 34, 17);
    ctx.fillStyle = pill.bg;
    ctx.fill();
    ctx.fillStyle = pill.color;
    ctx.beginPath();
    ctx.arc(x + 18, 461, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillText(pill.label, x + 29, 462);
    ctx.textAlign = 'center';
  });
  ctx.restore();
}

function drawSceneSix(ctx, t) {
  const a = smooth(13400, 13900, t);
  if (a <= 0.001) return;
  const pop = easeOutBack(smooth(13400, 14000, t));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.save();
  ctx.translate(W / 2, 208);
  ctx.scale(pop, pop);
  drawLogoMark(ctx, -56, -56, 112, 1);
  ctx.restore();

  ctx.font = `600 86px ${FONT}`;
  ctx.fillStyle = '#F5F5F7';
  ctx.fillText('FlowTeams', W / 2, 340);

  const lineA = smooth(13800, 14300, t);
  ctx.globalAlpha = a * lineA;
  ctx.font = `500 26px ${FONT}`;
  ctx.fillStyle = 'rgba(245,245,247,0.62)';
  ctx.fillText('Sign in below', W / 2, 428);
  const bob = Math.sin((t / 420)) * 4;
  ctx.strokeStyle = 'rgba(90,200,250,0.9)';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 9, 464 + bob);
  ctx.lineTo(W / 2, 474 + bob);
  ctx.lineTo(W / 2 + 9, 464 + bob);
  ctx.stroke();
  ctx.restore();
}

function drawFrame(ctx, time) {
  const t = ((time % DURATION) + DURATION) % DURATION;
  ctx.clearRect(0, 0, W, H);
  drawBackground(ctx, t);
  drawSceneOne(ctx, t);
  drawSceneTwo(ctx, t);
  drawSceneThree(ctx, t);
  drawSceneFour(ctx, t);
  drawSceneFive(ctx, t);
  drawSceneSix(ctx, t);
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
          <span className="story-eyebrow">15-second story</span>
          <figcaption className="story-title">From webhook to channel</figcaption>
        </div>
        <span className="story-muted"><VolumeX size={14} aria-hidden="true" /> Muted</span>
      </div>

      <div className="story-stage">
        <canvas ref={canvasRef} className="story-canvas" aria-hidden="true" />
        {reduced && !playing && (
          <span className="story-poster-badge">Still poster · reduced motion</span>
        )}
      </div>

      <div className="story-caption" role="note" aria-live="off" data-testid="story-caption">
        <span className="sr-only">Caption: </span>
        {caption}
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
        <span className="story-time">{elapsedLabel} / 0:15</span>
      </div>
    </figure>
  );
}
