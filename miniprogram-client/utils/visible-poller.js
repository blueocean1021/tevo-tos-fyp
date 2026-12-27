// Page-owned reads only. Never wrap a mutation, payment or checkout refresh.
// Keep this instance across hide/show so an unfinished read cannot overlap a new one.
function createVisiblePoller(read, interval = 3000) {
  let active = false, running = false, timer = null, resume = false;
  function finish() {
    running = false;
    if (!active) return;
    if (resume) { resume = false; run(); return; }
    timer = setTimeout(run, interval);
  }
  function run() {
    timer = null;
    if (!active || running) return;
    running = true;
    try { Promise.resolve(read()).then(finish, finish); }
    catch (_) { finish(); }
  }
  return {
    start() {
      if (active) return;
      active = true;
      if (running) resume = true;
      else run();
    },
    stop() {
      active = false;
      resume = false;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }
  };
}

module.exports = { createVisiblePoller };
