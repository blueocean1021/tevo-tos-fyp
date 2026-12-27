// Shared motion and Bezier geometry for native and browser Canvas 2D.
// All coordinates are measured CSS pixels. Navigation remains owned by the shell.
function createMotion(x, radius, halfWidth = radius) {
  return { x, target: x, radius, halfWidth, velocity: 0, stretch: 0, stretchVelocity: 0,
    skew: 0, skewVelocity: 0, elapsed: 0, resting: true };
}

function targetMotion(state, x, immediate = false) {
  if (immediate) {
    Object.assign(state, createMotion(x, state.radius, state.halfWidth));
  } else if (state.target !== x) {
    state.target = x;
    state.elapsed = 0;
    state.resting = false;
  }
}

function advanceMotion(state, seconds, deformation = 1) {
  if (state.resting) return;
  const elapsed = Math.min(Math.max(seconds, 0), 0.05);
  const steps = Math.max(1, Math.ceil(elapsed * 120)), dt = elapsed / steps;
  for (let i = 0; i < steps; i++) {
    const acceleration = (state.target - state.x) * 480 - state.velocity * 30;
    state.velocity += acceleration * dt;
    state.x += state.velocity * dt;
    const extension = 0.38 * Math.tanh(Math.abs(state.velocity) / 1000) * deformation;
    const lag = (-0.30 * Math.tanh(state.velocity / 800) + 0.05 * Math.tanh(acceleration / 30000)) * deformation;
    state.stretchVelocity += ((extension - state.stretch) * 700 - state.stretchVelocity * 38) * dt;
    state.stretch += state.stretchVelocity * dt;
    state.skewVelocity += ((lag - state.skew) * 600 - state.skewVelocity * 32) * dt;
    state.skew += state.skewVelocity * dt;
  }
  state.elapsed += elapsed;
  if ((Math.abs(state.x - state.target) < 0.06 && Math.abs(state.velocity) < 1.4
    && Math.abs(state.stretch) < 0.004 && Math.abs(state.skew) < 0.004) || state.elapsed > 0.9) {
    targetMotion(state, state.target, true);
  }
}

function contour(state, y, width = Infinity) {
  const r = state.radius, stretch = Math.max(-0.06, Math.min(0.40, state.stretch));
  const skew = Math.max(-0.35, Math.min(0.35, state.skew));
  const left = Math.max(Number.isFinite(width) ? 1 : -Infinity, state.x - state.halfWidth * (1 + stretch) - skew * r * 0.22);
  const right = Math.min(width - 1, state.x + state.halfWidth * (1 + stretch) - skew * r * 0.22);
  const height = r / (1 + stretch * 0.55), top = y - height, bottom = y + height;
  const k = 0.5522847498;
  const capLeft = Math.min(height * (1 + stretch * 0.4 + skew * 0.25), (right - left) / 2);
  const capRight = Math.min(height * (1 + stretch * 0.4 - skew * 0.25), (right - left) / 2);
  const a = left + capLeft, b = right - capRight, bend = skew * r * 0.12;
  return {
    start: [a, top],
    curves: [
      [a + (b - a) / 3, top - bend, b - (b - a) / 3, top + bend, b, top],
      [b + capRight * k, top, right, y - height * k, right, y],
      [right, y + height * k, b + capRight * k, bottom, b, bottom],
      [b - (b - a) / 3, bottom + bend, a + (b - a) / 3, bottom - bend, a, bottom],
      [a - capLeft * k, bottom, left, y + height * k, left, y],
      [left, y - height * k, a - capLeft * k, top, a, top]
    ], left, right, top, bottom
  };
}

function paintDrop(ctx, state, layout) {
  const shape = contour(state, layout.y, layout.width);
  ctx.clearRect(0, 0, layout.width, layout.height);
  ctx.beginPath();
  ctx.moveTo(...shape.start);
  shape.curves.forEach(points => ctx.bezierCurveTo(...points));
  ctx.closePath();
  const fill = ctx.createLinearGradient(shape.left, shape.top, shape.right, shape.bottom);
  fill.addColorStop(0, 'rgba(255,253,247,0.82)');
  fill.addColorStop(0.27, 'rgba(255,252,244,0.35)');
  fill.addColorStop(0.60, 'rgba(244,238,223,0.12)');
  fill.addColorStop(1, 'rgba(214,202,179,0.40)');
  ctx.fillStyle = fill;
  ctx.shadowColor = 'rgba(75,59,41,0.16)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
  ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  const rim = ctx.createLinearGradient(0, shape.top, 0, shape.bottom);
  rim.addColorStop(0, 'rgba(255,255,251,0.98)');
  rim.addColorStop(0.45, 'rgba(255,253,245,0.40)');
  rim.addColorStop(1, 'rgba(108,91,67,0.22)');
  ctx.strokeStyle = rim; ctx.lineWidth = 1; ctx.stroke();
  ctx.save();ctx.clip();
  const lightX = state.x - state.radius * 0.3 + state.skew * state.radius;
  const light = ctx.createRadialGradient(lightX, layout.y - state.radius * 0.5, 0, lightX, layout.y - state.radius * 0.5, state.radius * 1.6);
  light.addColorStop(0, 'rgba(255,255,252,0.40)'); light.addColorStop(0.65, 'rgba(255,253,247,0.04)'); light.addColorStop(1, 'rgba(255,253,247,0)');
  ctx.fillStyle = light; ctx.fill();ctx.restore();
}

function createAnimator({ canvas, context, layout, reduced = false }) {
  const state = createMotion(layout.centers[layout.selected], layout.radius, layout.halfWidth);
  let frame = null, last = 0, destroyed = false, slowFrames = 0;
  const paint = () => paintDrop(context, state, layout);
  const cancel = () => { if (frame !== null) canvas.cancelAnimationFrame(frame); frame = null; last = 0; };
  const tick = timestamp => {
    frame = null;
    if (destroyed) return;
    const dt = last ? (timestamp - last) / 1000 : 1 / 60;
    last = timestamp;
    if (dt > 0.027) slowFrames++;
    advanceMotion(state, dt, slowFrames > 3 ? 0.55 : 1);
    paint();
    if (!state.resting) frame = canvas.requestAnimationFrame(tick);
    else last = 0;
  };
  paint();
  return {
    moveTo(slot, immediate = false) {
      if (destroyed || layout.centers[slot] === undefined) return;
      targetMotion(state, layout.centers[slot], immediate || reduced);
      if (state.resting) { cancel(); paint(); }
      else if (frame === null) frame = canvas.requestAnimationFrame(tick);
    },
    pause() { cancel(); targetMotion(state, state.target, true); paint(); },
    destroy() { destroyed = true; cancel(); }
  };
}

module.exports = { createMotion, targetMotion, advanceMotion, contour, paintDrop, createAnimator };
