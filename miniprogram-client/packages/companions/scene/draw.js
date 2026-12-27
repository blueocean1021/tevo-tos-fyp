// Shared by the browser preview and the proposed WeChat canvas component.
// 4 genuinely drawn poses. Position/size are fixed for the entire loop.
const SCENE = { width: 360, height: 94, cycle: 5600 };
const VENO = { x: 5, y: 12, w: 128.8, h: 78 };
const PLATE = { x: 140.5, y: 60.6, w: 74, h: 33.4 };
const CAKE = { x: 153.3, y: 25.3, w: 48.4, h: 60.72 };
const NONO = { x: 220, y: 7, w: 127.7, h: 83 };

function sceneFrames(time = 0, forcedFrame = null) {
  const phase = time % SCENE.cycle;
  const nono = forcedFrame ?? (phase < 1600 ? 0 : phase < 1900 ? 1 : phase < 2350 ? 2 : phase < 2650 ? 1 : phase < 3000 ? 3 : 0);
  const veno = forcedFrame ?? ([0, 1, 2, 3][Math.floor((phase % 2400) / 600)]);
  return { veno, nono, phase };
}

function drawScene(ctx, images, time = 0, forcedFrame = null) {
  const { veno, nono, phase } = sceneFrames(time, forcedFrame);
  ctx.clearRect(0, 0, SCENE.width, SCENE.height);
  for (const [key, frame, box] of [['veno', veno, VENO], ['nono', nono, NONO]]) {
    const img = images[key], fw = img.width / 2, fh = img.height / 2;
    ctx.drawImage(img, frame % 2 * fw, Math.floor(frame / 2) * fh, fw, fh, box.x, box.y, box.w, box.h);
  }
  ctx.drawImage(images.plate, PLATE.x, PLATE.y, PLATE.w, PLATE.h);
  ctx.drawImage(images.cake, CAKE.x, CAKE.y, CAKE.w, CAKE.h);
  return { veno, nono, phase };
}
if (typeof module !== 'undefined') module.exports = { SCENE, drawScene, sceneFrames };
