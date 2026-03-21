/* ─────────────────────────────────────────────────────────────
   LUNAR MISSION — Space Rocket Game
   Coordinate system: Y-UP (math convention)
   Earth center at world (0, 0).  Moon at (0, MOON_Y).
   Canvas transform flips Y so +world-Y = up on screen.
───────────────────────────────────────────────────────────── */
'use strict';

// ═══════════════════════════════
//  CONSTANTS
// ═══════════════════════════════
const EARTH_RADIUS   = 400;
const MOON_Y         = 11500;   // world-Y of Moon centre
const MOON_RADIUS    = 160;
const GRAVITY        = 0.014;   // world units / frame²  (downward)
const THRUST_ACC     = 0.038;   // world units / frame²  (along rocket axis)
const FUEL_BURN_RATE = 0.055;   // fuel % / frame while thrusting
const EXHAUST_SPEED  = 8;       // base exhaust particle speed
const CAM_LERP       = 0.045;   // camera smoothing
// HUD display scaling
const UNITS_TO_KM    = (384400 / MOON_Y); // ~33.4 km per world-unit
// Velocity: world-units/frame → m/s  (1 unit = UNITS_TO_KM km, 60 fps, ×1000 m/km)
const UNITS_PER_FRAME_TO_MS = UNITS_TO_KM * 60 * 1000 / 3600; // ≈ 556 m/s per unit/frame
// G-force display scale: maps max vy (~15 units/frame) to ~1.18 g over 1 g baseline
const GFORCE_DISPLAY_SCALE  = 0.012;

// ═══════════════════════════════
//  CANVAS
// ═══════════════════════════════
const canvas = document.getElementById('gameCanvas');
const ctx    = canvas.getContext('2d');

function resizeCanvas() {
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

// ═══════════════════════════════
//  GAME STATE
// ═══════════════════════════════
let game, rocket, camera, particles, stars;

function createInitialState() {
  game = {
    phase:       'menu',    // menu | countdown | flight | victory
    mode:        'auto',    // auto | manual
    autoPhase:   'liftoff', // liftoff | ascent | cruise | approach | landing
    time:        0,         // frames since launch
    missionSecs: 0,
    won:         false,
  };

  rocket = {
    x:         0,
    y:         EARTH_RADIUS,   // start on Earth surface
    vx:        0,
    vy:        0,
    angle:     0,              // 0 = pointing straight up; clockwise = positive
    thrusting: false,
    fuel:      100,
    onGround:  true,
    onMoon:    false,
  };

  camera = {
    x: 0,
    // Place rocket at ~78 % of screen height initially
    y: EARTH_RADIUS + canvas.height * 0.28,
  };

  particles = [];
  stars     = buildStars();
}

// ═══════════════════════════════
//  STARS  (3 parallax layers)
// ═══════════════════════════════
function buildStars() {
  const list = [];
  // Layer config: [count, parallax, minSize, maxSize]
  const layers = [
    [220, 0.08, 0.4, 1.1],
    [110, 0.38, 0.9, 1.9],
    [50,  0.72, 1.5, 3.0],
  ];
  layers.forEach(([count, parallax, sMin, sMax]) => {
    for (let i = 0; i < count; i++) {
      list.push({
        x:          (Math.random() - 0.5) * 9000,
        y:          Math.random() * (MOON_Y + 2000) - 600,
        size:       sMin + Math.random() * (sMax - sMin),
        brightness: 0.45 + Math.random() * 0.55,
        twinkle:    Math.random() * Math.PI * 2,
        tSpeed:     0.018 + Math.random() * 0.028,
        parallax,
      });
    }
  });
  return list;
}

// ═══════════════════════════════
//  INPUT
// ═══════════════════════════════
const keys = {};
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  // prevent page scroll on arrows / space
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) {
    e.preventDefault();
  }
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

// ═══════════════════════════════
//  PARTICLES
// ═══════════════════════════════
function spawnExhaust() {
  if (rocket.fuel <= 0) return;

  // Nozzle world position: local (0, -55) rotated by rocket.angle
  // World pos = rocket + rotate_yup(0, -55, angle)
  // In Y-up: rotate local (lx, ly) by angle → (lx*cos-ly*sin, lx*sin+ly*cos)
  // local = (0, -55): wx = 0 + 55*sin(a), wy = rocket.y - 55*cos(a)
  const nozzleX = rocket.x + 55 * Math.sin(rocket.angle);
  const nozzleY = rocket.y - 55 * Math.cos(rocket.angle);

  // Exhaust direction: opposite of thrust direction
  // Thrust in Y-up = (sin a, cos a); exhaust = (-sin a, -cos a)
  for (let i = 0; i < 9; i++) {
    const speed   = EXHAUST_SPEED * (0.6 + Math.random() * 0.8);
    const spread  = (Math.random() - 0.5) * 3.2;
    const perpX   =  Math.cos(rocket.angle) * spread;
    const perpY   = -Math.sin(rocket.angle) * spread;

    particles.push({
      x:       nozzleX + perpX * 0.4,
      y:       nozzleY + perpY * 0.4,
      vx:      rocket.vx - Math.sin(rocket.angle) * speed + perpX * 0.5,
      vy:      rocket.vy - Math.cos(rocket.angle) * speed + perpY * 0.5,
      life:    0,
      maxLife: 22 + Math.random() * 22,
      size:    2 + Math.random() * 3.5,
    });
  }
}

function updateParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x    += p.vx;
    p.y    += p.vy;
    p.vy   -= GRAVITY * 0.08;
    p.life++;
    if (p.life >= p.maxLife) particles.splice(i, 1);
  }
}

// ═══════════════════════════════
//  PHYSICS
// ═══════════════════════════════
function updatePhysics() {
  if (game.phase !== 'flight') return;

  // Manual input
  if (game.mode === 'manual') {
    if (keys['ArrowLeft']  || keys['KeyA']) rocket.angle -= 0.045;
    if (keys['ArrowRight'] || keys['KeyD']) rocket.angle += 0.045;
  }

  // Determine thrust
  const wantThrust = (game.mode === 'auto')
    ? rocket.thrusting
    : (keys['ArrowUp'] || keys['KeyW'] || keys['Space']);

  if (wantThrust && rocket.fuel > 0) {
    // Thrust vector in Y-up world: (sin a, cos a)
    rocket.vx      += Math.sin(rocket.angle) * THRUST_ACC;
    rocket.vy      += Math.cos(rocket.angle) * THRUST_ACC;
    rocket.fuel     = Math.max(0, rocket.fuel - FUEL_BURN_RATE);
    rocket.thrusting = true;
    spawnExhaust();
  } else {
    rocket.thrusting = false;
  }

  // Gravity (always downward = subtract from vy)
  rocket.vy -= GRAVITY;

  // Atmospheric drag (only close to Earth)
  const atmRatio = Math.max(0, 1 - (rocket.y - EARTH_RADIUS) / 1200);
  if (atmRatio > 0) {
    rocket.vx *= (1 - 0.003 * atmRatio);
    rocket.vy *= (1 - 0.002 * atmRatio);
  }

  // Integrate position
  rocket.x += rocket.vx;
  rocket.y += rocket.vy;

  // ── Collisions ──
  // Hit Earth surface
  if (rocket.y <= EARTH_RADIUS && rocket.vy < 0) {
    rocket.y  = EARTH_RADIUS;
    rocket.vy = 0;
    rocket.vx = 0;
    rocket.onGround = true;
  }

  // Hit Moon surface (check distance to moon centre)
  const dx = rocket.x - 0;
  const dy = rocket.y - MOON_Y;
  if (Math.sqrt(dx * dx + dy * dy) <= MOON_RADIUS + 80) {
    rocket.y        = MOON_Y - MOON_RADIUS;
    rocket.vy       = 0;
    rocket.vx       = 0;
    rocket.onMoon   = true;
    rocket.thrusting = false;
    if (game.phase === 'flight') triggerVictory();
  }
}

// ═══════════════════════════════
//  AUTO PILOT
// ═══════════════════════════════
function updateAutoPilot() {
  if (game.mode !== 'auto' || game.phase !== 'flight') return;

  const distToMoon   = MOON_Y - rocket.y;
  const speed        = Math.sqrt(rocket.vx * rocket.vx + rocket.vy * rocket.vy);

  // Smooth angle helper
  function aimAt(targetAngle) {
    let diff = targetAngle - rocket.angle;
    // Normalise to [-π, π]
    while (diff >  Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    rocket.angle += diff * 0.06;
  }

  switch (game.autoPhase) {

    case 'liftoff':
      rocket.thrusting = true;
      aimAt(0); // straight up
      if (rocket.y > EARTH_RADIUS + 350) game.autoPhase = 'ascent';
      break;

    case 'ascent':
      // Nearly vertical ascent — minimal horizontal drift
      aimAt(0.03);
      rocket.thrusting = true;
      if (rocket.y > EARTH_RADIUS + 2800 || rocket.vy > 14) game.autoPhase = 'cruise';
      break;

    case 'cruise':
      // Coast — correct any lateral drift back toward the moon's x=0
      aimAt(0.02);
      rocket.thrusting = (rocket.fuel > 15 && speed < 12);
      if (distToMoon < 6000) game.autoPhase = 'approach';
      break;

    case 'approach': {
      // Aim directly at moon centre for both prograde and retrograde burns
      const angleToMoon = Math.atan2(0 - rocket.x, Math.max(50, MOON_Y - rocket.y));
      const aBrake = THRUST_ACC + GRAVITY;
      const vStop  = Math.sqrt(2 * aBrake * Math.max(0, distToMoon - 300));
      if (rocket.vy > vStop + 0.4) {
        aimAt(angleToMoon + Math.PI); // retrograde toward-moon axis
        rocket.thrusting = true;
      } else if (rocket.vy < 1.0) {
        aimAt(angleToMoon); // prograde — maintain speed, correct drift
        rocket.thrusting = true;
      } else {
        rocket.thrusting = false;
        aimAt(angleToMoon);
      }
      if (distToMoon < 500) game.autoPhase = 'landing';
      break;
    }

    case 'landing': {
      const angleToMoon = Math.atan2(0 - rocket.x, Math.max(10, MOON_Y - rocket.y));
      const targetVy = Math.max(0.6, Math.min(2.5, distToMoon * 0.005));
      if (rocket.vy > targetVy + 0.3) {
        aimAt(angleToMoon + Math.PI); // retrograde
        rocket.thrusting = true;
      } else if (rocket.vy < targetVy - 0.3) {
        aimAt(angleToMoon); // toward moon
        rocket.thrusting = true;
      } else {
        rocket.thrusting = false;
        aimAt(angleToMoon);
      }
      break;
    }
  }
}

// ═══════════════════════════════
//  CAMERA
// ═══════════════════════════════
function updateCamera() {
  // Keep rocket at ~72 % of screen height (leaves space above)
  const targetY = rocket.y + canvas.height * 0.22;
  const targetX = rocket.x;
  camera.y += (targetY - camera.y) * CAM_LERP;
  camera.x += (targetX - camera.x) * CAM_LERP * 0.6;
}

// ═══════════════════════════════
//  WORLD → SCREEN helpers
// ═══════════════════════════════
// Call inside withWorld() to get screen coords of a world point:
//   sx = wx - cam.x + W/2
//   sy = -(wy - cam.y) + H/2

function withWorld(fn) {
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(1, -1);
  ctx.translate(-camera.x, -camera.y);
  fn();
  ctx.restore();
}

// Convert world → screen (for drawing in screen space)
function w2s(wx, wy) {
  return {
    x: wx - camera.x + canvas.width  / 2,
    y: -(wy - camera.y) + canvas.height / 2,
  };
}

// ═══════════════════════════════
//  DRAW — BACKGROUND
// ═══════════════════════════════
function drawBackground() {
  const alt       = Math.max(0, rocket.y - EARTH_RADIUS);
  const spaceRatio = Math.min(1, alt / 2000);

  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  // Near Earth: subtle deep blue → jet black; deep space: pure black
  const topR = Math.round(2  + (1 - spaceRatio) * 5);
  const topG = Math.round(0  + (1 - spaceRatio) * 5);
  const topB = Math.round(12 + (1 - spaceRatio) * 35);
  grad.addColorStop(0,   `rgb(${topR},${topG},${topB})`);
  grad.addColorStop(0.6, 'rgb(1,0,8)');
  grad.addColorStop(1,   'rgb(0,0,5)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  drawNebula();
}

function drawNebula() {
  // Static, very subtle nebula wisps in screen space (move at ~3% of camera)
  const offY  = camera.y * 0.03;
  const blobs = [
    { sx: 0.15, sy: 0.25, r: 0.45, col: 'rgba(18,8,55,0.11)'  },
    { sx: 0.82, sy: 0.60, r: 0.38, col: 'rgba(8,25,50,0.09)'  },
    { sx: 0.50, sy: 0.10, r: 0.55, col: 'rgba(28,8,48,0.10)'  },
    { sx: 0.35, sy: 0.80, r: 0.30, col: 'rgba(5,20,55,0.08)'  },
  ];
  blobs.forEach(b => {
    const nx  = b.sx * canvas.width;
    const ny  = (b.sy * canvas.height + offY) % canvas.height;
    const rad = b.r * Math.min(canvas.width, canvas.height);
    const g   = ctx.createRadialGradient(nx, ny, 0, nx, ny, rad);
    g.addColorStop(0, b.col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(nx, ny, rad, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ═══════════════════════════════
//  DRAW — STARS (screen space)
// ═══════════════════════════════
function drawStars() {
  stars.forEach(star => {
    star.twinkle += star.tSpeed;
    const twinkle = 0.7 + 0.3 * Math.sin(star.twinkle);
    const alpha   = star.brightness * twinkle;

    // Parallax: star moves at (parallax) fraction of camera speed
    const sx = star.x - camera.x * star.parallax + canvas.width  / 2;
    const sy = -star.y + camera.y * star.parallax + canvas.height / 2;

    // Wrap horizontally so stars fill the screen
    const wx = ((sx % canvas.width) + canvas.width) % canvas.width;

    if (sy < -20 || sy > canvas.height + 20) return;

    const sz = star.size * twinkle;
    ctx.fillStyle = `rgba(255,255,255,${alpha})`;
    ctx.beginPath();
    ctx.arc(wx, sy, sz, 0, Math.PI * 2);
    ctx.fill();

    // Glow for larger stars
    if (star.size > 1.8) {
      const glow = ctx.createRadialGradient(wx, sy, 0, wx, sy, sz * 4.5);
      glow.addColorStop(0, `rgba(190,215,255,${alpha * 0.28})`);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(wx, sy, sz * 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

// ═══════════════════════════════
//  DRAW — EARTH
// ═══════════════════════════════
function drawEarth() {
  withWorld(() => {
    const cx = 0, cy = 0, r = EARTH_RADIUS;

    // Ocean base
    const base = ctx.createRadialGradient(cx - r * 0.18, cy + r * 0.22, r * 0.05, cx, cy, r);
    base.addColorStop(0,   '#1a73d8');
    base.addColorStop(0.45,'#1557b0');
    base.addColorStop(0.82,'#0c3d87');
    base.addColorStop(1,   '#071830');
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Continents (clipped blobs)
    const continents = [
      { ex: -0.32, ey: 0.18, rx: 0.19, ry: 0.27, rot: -0.3 }, // Americas
      { ex:  0.12, ey:-0.05, rx: 0.10, ry: 0.29, rot:  0.2 }, // Europe/Africa
      { ex:  0.34, ey: 0.17, rx: 0.24, ry: 0.20, rot:  0.4 }, // Asia
      { ex:  0.42, ey:-0.35, rx: 0.09, ry: 0.11, rot: -0.1 }, // Australia
    ];
    continents.forEach((c, i) => {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx + r * c.ex, cy + r * c.ey, r * c.rx, r * c.ry, c.rot, 0, Math.PI * 2);
      ctx.clip();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      const shade = i === 0 ? 0.72 : i === 2 ? 0.60 : 0.68;
      ctx.fillStyle = `rgba(48,118,38,${shade})`;
      ctx.fill();
      ctx.restore();
    });

    // Cloud band 1
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.08, cy + r * 0.28, r * 0.32, r * 0.07, 0.55, 0, Math.PI * 2);
    ctx.clip();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fill();
    ctx.restore();

    // Cloud band 2
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.22, cy - r * 0.18, r * 0.26, r * 0.05, -0.3, 0, Math.PI * 2);
    ctx.clip();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.17)';
    ctx.fill();
    ctx.restore();

    // Atmosphere glow (6 halos)
    for (let h = 0; h < 6; h++) {
      const hr  = r + 6 + h * 14;
      const ha  = 0.16 - h * 0.024;
      const hg  = ctx.createRadialGradient(cx, cy, r - 5, cx, cy, hr);
      hg.addColorStop(0, `rgba(70,170,255,${ha})`);
      hg.addColorStop(1, 'rgba(0,80,200,0)');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(cx, cy, hr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Specular highlight
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    const spec = ctx.createRadialGradient(cx + r * 0.28, cy + r * 0.28, 0, cx + r * 0.28, cy + r * 0.28, r * 0.7);
    spec.addColorStop(0, 'rgba(255,255,255,0.09)');
    spec.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = spec;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  });
}

// ═══════════════════════════════
//  DRAW — MOON
// ═══════════════════════════════
function drawMoon() {
  withWorld(() => {
    const cx = 0, cy = MOON_Y, r = MOON_RADIUS;

    // Base
    const base = ctx.createRadialGradient(cx + r * 0.22, cy + r * 0.22, r * 0.08, cx, cy, r);
    base.addColorStop(0,   '#e0e0e0');
    base.addColorStop(0.5, '#b8b8b8');
    base.addColorStop(0.85,'#888');
    base.addColorStop(1,   '#3a3a3a');
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Craters
    const craterDefs = [
      { dx:-0.30, dy: 0.20, r: 0.15 },
      { dx: 0.38, dy:-0.12, r: 0.22 },
      { dx:-0.12, dy:-0.40, r: 0.13 },
      { dx: 0.24, dy: 0.32, r: 0.10 },
      { dx:-0.50, dy:-0.18, r: 0.09 },
      { dx: 0.08, dy: 0.08, r: 0.07 },
      { dx:-0.20, dy: 0.50, r: 0.06 },
      { dx: 0.52, dy: 0.28, r: 0.08 },
    ];
    craterDefs.forEach(c => {
      const crx = cx + r * c.dx;
      const cry = cy + r * c.dy;
      const crr = r * c.r;
      // Rim
      ctx.strokeStyle = 'rgba(200,200,200,0.55)';
      ctx.lineWidth   = crr * 0.18;
      ctx.beginPath();
      ctx.arc(crx, cry, crr, 0, Math.PI * 2);
      ctx.stroke();
      // Floor
      const floor = ctx.createRadialGradient(crx, cry, 0, crx, cry, crr);
      floor.addColorStop(0, 'rgba(80,80,80,0.5)');
      floor.addColorStop(1, 'rgba(80,80,80,0)');
      ctx.fillStyle = floor;
      ctx.beginPath();
      ctx.arc(crx, cry, crr, 0, Math.PI * 2);
      ctx.fill();
    });

    // Terminator shadow
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    const shadow = ctx.createRadialGradient(cx - r * 0.18, cy, r * 0.85, cx - r * 0.18, cy, r * 1.4);
    shadow.addColorStop(0, 'rgba(0,0,0,0)');
    shadow.addColorStop(0.65,'rgba(0,0,0,0.12)');
    shadow.addColorStop(1,   'rgba(0,0,10,0.52)');
    ctx.fillStyle = shadow;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();

    // Landing zone marker (when rocket is close)
    if (MOON_Y - rocket.y < 1500) {
      const alpha = Math.max(0, 1 - (MOON_Y - rocket.y) / 1500) * 0.75;
      ctx.strokeStyle = `rgba(0,255,180,${alpha})`;
      ctx.lineWidth   = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(cx, cy - MOON_RADIUS, 28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });
}

// ═══════════════════════════════
//  DRAW — LAUNCH PAD
// ═══════════════════════════════
function drawLaunchPad() {
  withWorld(() => {
    const px = rocket.x;
    const py = EARTH_RADIUS;

    // Gantry arm
    ctx.strokeStyle = '#556677';
    ctx.lineWidth   = 3;
    ctx.beginPath();
    ctx.moveTo(px - 40, py);
    ctx.lineTo(px - 40, py + 60);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(px - 40, py + 32);
    ctx.lineTo(px - 5,  py + 32);
    ctx.stroke();

    // Pad slab
    ctx.fillStyle = '#3a4a5a';
    ctx.fillRect(px - 35, py - 8, 70, 8);

    // Flame deflector pit
    ctx.fillStyle = '#1a2230';
    ctx.fillRect(px - 15, py - 16, 30, 10);
  });
}

// ═══════════════════════════════
//  DRAW — EXHAUST PARTICLES
// ═══════════════════════════════
function drawParticles() {
  particles.forEach(p => {
    const t     = p.life / p.maxLife;
    const alpha = (1 - t) * 0.85;
    const size  = p.size * (1 - t * 0.6);

    // Colour: white core → orange → red → transparent
    let r, g, b;
    if (t < 0.2) {
      r = 255; g = 255; b = Math.round(220 - t * 5 * 200);
    } else if (t < 0.55) {
      r = 255; g = Math.round(255 - (t - 0.2) / 0.35 * 160); b = 20;
    } else {
      r = 255; g = Math.round(95 - (t - 0.55) / 0.45 * 95); b = 0;
    }

    const { x: sx, y: sy } = w2s(p.x, p.y);

    const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, size * 2.2);
    grad.addColorStop(0, `rgba(${r},${g},${b},${alpha})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(sx, sy, size * 2.2, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ═══════════════════════════════
//  DRAW — ROCKET
// ═══════════════════════════════
function drawRocket() {
  const { x: sx, y: sy } = w2s(rocket.x, rocket.y);

  ctx.save();
  ctx.translate(sx, sy);
  // In screen space, angle 0 = up = negative screen-Y.
  // Clockwise angle in world Y-up = counter-clockwise in screen.
  ctx.rotate(-rocket.angle); // negate due to Y-flip

  const thrustLevel = rocket.thrusting && rocket.fuel > 0 ? 1 : 0;

  // ── Flame ──
  if (thrustLevel > 0) {
    const flicker  = 0.85 + Math.random() * 0.3;
    const flameLen = (45 + Math.random() * 25) * flicker;

    // Outer flame (orange/red)
    const fg1 = ctx.createLinearGradient(0, 55, 0, 55 + flameLen);
    fg1.addColorStop(0,   'rgba(255,220,80,0.92)');
    fg1.addColorStop(0.3, 'rgba(255,120,20,0.75)');
    fg1.addColorStop(0.7, 'rgba(200,40,0,0.40)');
    fg1.addColorStop(1,   'rgba(100,0,0,0)');
    ctx.fillStyle = fg1;
    ctx.beginPath();
    ctx.moveTo(-12, 55);
    ctx.quadraticCurveTo(-7,  55 + flameLen * 0.45,  0, 55 + flameLen);
    ctx.quadraticCurveTo( 7,  55 + flameLen * 0.45, 12, 55);
    ctx.closePath();
    ctx.fill();

    // Inner core (white/blue)
    const fg2 = ctx.createLinearGradient(0, 55, 0, 55 + flameLen * 0.55);
    fg2.addColorStop(0,   'rgba(255,255,255,0.95)');
    fg2.addColorStop(0.4, 'rgba(180,230,255,0.70)');
    fg2.addColorStop(1,   'rgba(80,150,255,0)');
    ctx.fillStyle = fg2;
    ctx.beginPath();
    ctx.moveTo(-6, 55);
    ctx.quadraticCurveTo(-3, 55 + flameLen * 0.3,  0, 55 + flameLen * 0.55);
    ctx.quadraticCurveTo( 3, 55 + flameLen * 0.3,  6, 55);
    ctx.closePath();
    ctx.fill();
  }

  // ── Engine nozzle ──
  const engGrad = ctx.createLinearGradient(-12, 0, 12, 0);
  engGrad.addColorStop(0,   '#444');
  engGrad.addColorStop(0.5, '#888');
  engGrad.addColorStop(1,   '#444');
  ctx.fillStyle = engGrad;
  ctx.beginPath();
  ctx.moveTo(-9,  40);
  ctx.lineTo(-13, 55);
  ctx.lineTo( 13, 55);
  ctx.lineTo(  9, 40);
  ctx.closePath();
  ctx.fill();

  // ── Fins (left & right) ──
  ctx.fillStyle = '#bb2222';
  // Left
  ctx.beginPath();
  ctx.moveTo(-10,  35);
  ctx.lineTo(-28,  52);
  ctx.lineTo(-28,  40);
  ctx.lineTo(-10,  40);
  ctx.closePath();
  ctx.fill();
  // Right
  ctx.beginPath();
  ctx.moveTo( 10,  35);
  ctx.lineTo( 28,  52);
  ctx.lineTo( 28,  40);
  ctx.lineTo( 10,  40);
  ctx.closePath();
  ctx.fill();

  // ── Main body ──
  const bodyGrad = ctx.createLinearGradient(-10, 0, 10, 0);
  bodyGrad.addColorStop(0,   '#9a9a9a');
  bodyGrad.addColorStop(0.2, '#e8e8e8');
  bodyGrad.addColorStop(0.5, '#ffffff');
  bodyGrad.addColorStop(0.8, '#e2e2e2');
  bodyGrad.addColorStop(1,   '#888');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(-10, -35, 20, 75);

  // Body accent bands
  ctx.fillStyle = '#cc2222';
  ctx.fillRect(-10, -35, 20, 11);
  ctx.fillRect(-10,  29, 20, 10);

  // Side detail lines
  ctx.strokeStyle = 'rgba(140,140,140,0.5)';
  ctx.lineWidth = 0.8;
  for (const yy of [-14, 8]) {
    ctx.beginPath();
    ctx.moveTo(-10, yy);
    ctx.lineTo( 10, yy);
    ctx.stroke();
  }

  // ── Nose cone ──
  const noseGrad = ctx.createLinearGradient(-10, 0, 10, 0);
  noseGrad.addColorStop(0,   '#888');
  noseGrad.addColorStop(0.25,'#d8d8d8');
  noseGrad.addColorStop(0.5, '#f0f0f0');
  noseGrad.addColorStop(0.75,'#d0d0d0');
  noseGrad.addColorStop(1,   '#777');
  ctx.fillStyle = noseGrad;
  ctx.beginPath();
  ctx.moveTo(0, -70);           // tip
  ctx.lineTo(-10, -35);
  ctx.lineTo( 10, -35);
  ctx.closePath();
  ctx.fill();

  // ── Porthole window ──
  ctx.fillStyle = '#001844';
  ctx.beginPath();
  ctx.arc(0, -8, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#aacce8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, -8, 7, 0, Math.PI * 2);
  ctx.stroke();
  // Shine
  ctx.fillStyle = 'rgba(140,200,255,0.35)';
  ctx.beginPath();
  ctx.arc(-2, -10, 3.5, 0, Math.PI * 2);
  ctx.fill();

  // ── Engine glow ──
  if (thrustLevel > 0) {
    const glow = ctx.createRadialGradient(0, 50, 0, 0, 50, 30);
    glow.addColorStop(0, 'rgba(255,180,60,0.35)');
    glow.addColorStop(1, 'rgba(255,80,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 50, 30, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

// ═══════════════════════════════
//  DRAW — TRAJECTORY LINE (auto)
// ═══════════════════════════════
function drawTrajectory() {
  if (game.mode !== 'auto' || game.phase !== 'flight') return;
  if (['approach', 'landing'].includes(game.autoPhase)) return;

  // Project a simple dotted line from rocket to moon
  const steps  = 18;
  const startY = rocket.y;
  const endY   = MOON_Y - MOON_RADIUS;

  ctx.save();
  ctx.strokeStyle = 'rgba(0,255,180,0.2)';
  ctx.lineWidth   = 1;
  ctx.setLineDash([5, 10]);
  ctx.beginPath();

  for (let i = 0; i <= steps; i++) {
    const t  = i / steps;
    const wy = startY + (endY - startY) * t;
    const wx = rocket.x * (1 - t) * 0.5; // slight arc
    const { x: sx, y: sy } = w2s(wx, wy);
    if (i === 0) ctx.moveTo(sx, sy);
    else         ctx.lineTo(sx, sy);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

// ═══════════════════════════════
//  DRAW — ALTITUDE SCALE
// ═══════════════════════════════
function drawAltitudeScale() {
  if (game.phase !== 'flight') return;

  const altKm  = Math.max(0, (rocket.y - EARTH_RADIUS) * UNITS_TO_KM);
  const moonKm = (MOON_Y - EARTH_RADIUS) * UNITS_TO_KM;
  const prog   = Math.min(1, altKm / moonKm);

  const barH = canvas.height * 0.55;
  const bx   = canvas.width  - 28;
  const by   = canvas.height / 2 - barH / 2;

  // Track
  ctx.fillStyle = 'rgba(0,255,180,0.08)';
  ctx.fillRect(bx - 2, by, 4, barH);

  // Fill
  ctx.fillStyle = 'rgba(0,255,180,0.35)';
  ctx.fillRect(bx - 2, by + barH * (1 - prog), 4, barH * prog);

  // Rocket dot
  const dotY = by + barH * (1 - prog);
  ctx.fillStyle = '#00ffcc';
  ctx.beginPath();
  ctx.arc(bx, dotY, 5, 0, Math.PI * 2);
  ctx.fill();

  // Moon dot (top)
  ctx.fillStyle = '#cccccc';
  ctx.beginPath();
  ctx.arc(bx, by, 5, 0, Math.PI * 2);
  ctx.fill();

  // Earth dot (bottom)
  ctx.fillStyle = '#3399ff';
  ctx.beginPath();
  ctx.arc(bx, by + barH, 5, 0, Math.PI * 2);
  ctx.fill();
}

// ═══════════════════════════════
//  HUD UPDATE (DOM)
// ═══════════════════════════════
function updateHUD() {
  if (game.phase !== 'flight') return;

  const altKm     = Math.max(0, Math.round((rocket.y - EARTH_RADIUS) * UNITS_TO_KM));
  const velMs     = Math.round(Math.sqrt(rocket.vx * rocket.vx + rocket.vy * rocket.vy) * UNITS_PER_FRAME_TO_MS);
  const moonDistKm = Math.max(0, Math.round((MOON_Y - MOON_RADIUS - rocket.y) * UNITS_TO_KM));
  const gforce    = (Math.abs(rocket.vy) * GFORCE_DISPLAY_SCALE + 1).toFixed(1);
  const fuelPct   = Math.max(0, rocket.fuel);

  document.getElementById('hud-altitude').textContent = altKm.toLocaleString() + ' km';
  document.getElementById('hud-velocity').textContent = velMs.toLocaleString() + ' m/s';
  document.getElementById('hud-moon-dist').textContent = moonDistKm.toLocaleString() + ' km';
  document.getElementById('hud-gforce').textContent   = gforce + ' g';
  document.getElementById('hud-mode').textContent     = game.mode === 'auto' ? 'AUTO' : 'MANUAL';

  const fuelBar = document.getElementById('fuel-bar');
  fuelBar.style.width = fuelPct + '%';
  if (fuelPct < 20) {
    fuelBar.style.background = 'linear-gradient(90deg, #ff4400, #ff8800)';
    fuelBar.style.boxShadow  = '0 0 8px rgba(255,80,0,0.6)';
  } else {
    fuelBar.style.background = 'linear-gradient(90deg, #00ff88, #00ccff)';
    fuelBar.style.boxShadow  = '0 0 8px rgba(0,255,150,0.6)';
  }

  // Mission clock
  const secs    = Math.floor(game.time / 60);
  const mins    = Math.floor(secs / 60);
  const ss      = String(secs % 60).padStart(2, '0');
  const mm      = String(mins).padStart(2, '0');
  document.getElementById('mission-status').textContent = `T+${mm}:${ss}`;

  // Phase label
  const phaseNames = {
    liftoff:  'LIFTOFF',
    ascent:   'ASCENT',
    cruise:   'CRUISE',
    approach: 'APPROACH',
    landing:  'LANDING',
    '':       rocket.onMoon ? 'LANDED' : 'FLIGHT',
  };
  document.getElementById('phase-label').textContent =
    game.mode === 'auto' ? (phaseNames[game.autoPhase] || 'FLIGHT') : 'MANUAL FLIGHT';
}

// ═══════════════════════════════
//  VICTORY
// ═══════════════════════════════
function triggerVictory() {
  game.phase = 'victory';
  game.won   = true;

  const secs  = Math.floor(game.time / 60);
  const mins  = Math.floor(secs / 60);
  const ss    = String(secs % 60).padStart(2, '0');
  const mm    = String(mins).padStart(2, '0');

  document.getElementById('victory-stats').textContent =
    `Mission time: ${mm}:${ss}  ·  Mode: ${game.mode.toUpperCase()}  ·  Fuel remaining: ${Math.round(rocket.fuel)}%`;
  document.getElementById('victory-screen').style.display = 'flex';
  document.getElementById('hud').style.display = 'none';
}

// ═══════════════════════════════
//  MAIN RENDER
// ═══════════════════════════════
function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawBackground();
  drawStars();
  drawEarth();
  drawMoon();
  if (game.phase === 'menu' || (game.phase === 'flight' && rocket.onGround)) {
    drawLaunchPad();
  }
  drawTrajectory();
  drawParticles();
  drawRocket();
  drawAltitudeScale();
}

// ═══════════════════════════════
//  GAME LOOP
// ═══════════════════════════════
function gameLoop() {
  if (game.phase === 'flight') {
    updateAutoPilot();
    updatePhysics();
    updateParticles();
    game.time++;
  }
  updateCamera();
  render();
  updateHUD();
  requestAnimationFrame(gameLoop);
}

// ═══════════════════════════════
//  UI — Mode selection
// ═══════════════════════════════
function setMode(mode) {
  game.mode = mode;
  document.getElementById('btn-auto').classList.toggle('active', mode === 'auto');
  document.getElementById('btn-manual').classList.toggle('active', mode === 'manual');
  document.getElementById('manual-hint').style.display = mode === 'manual' ? 'block' : 'none';
}

// ═══════════════════════════════
//  UI — Countdown → Launch
// ═══════════════════════════════
function startCountdown() {
  document.getElementById('launch-panel').style.display  = 'none';
  document.getElementById('countdown-overlay').style.display = 'flex';
  document.getElementById('hud').style.display           = 'flex';

  let count = 3;
  const numEl   = document.getElementById('countdown-number');
  const labelEl = document.getElementById('countdown-label');

  function tick() {
    if (count <= 0) {
      labelEl.textContent = 'LIFTOFF! 🚀';
      numEl.textContent   = '';
      numEl.style.animation = 'none';
      setTimeout(() => {
        document.getElementById('countdown-overlay').style.display = 'none';
        game.phase = 'flight';
        rocket.onGround = false;
      }, 800);
      return;
    }
    numEl.textContent = count;
    // Restart animation
    numEl.style.animation = 'none';
    void numEl.offsetWidth; // reflow
    numEl.style.animation = 'pulseNum 1s ease-in-out forwards';
    count--;
    setTimeout(tick, 1000);
  }
  tick();
}

// ═══════════════════════════════
//  UI — Reset
// ═══════════════════════════════
function resetGame() {
  document.getElementById('victory-screen').style.display = 'none';
  document.getElementById('launch-panel').style.display   = 'flex';
  document.getElementById('hud').style.display            = 'none';
  createInitialState();
}

// ═══════════════════════════════
//  BOOT
// ═══════════════════════════════
createInitialState();
gameLoop();
