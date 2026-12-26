// Tracks the match board, or finds a required loose piece, off the main thread.
importScripts("vision.js?v=12", "engine.js", "pieces.js?v=12", "tracker.js?v=1");
const tracker = createTracker();
onmessage = ({ data: d }) => {
  if (d.reset) return tracker.reset();
  const reply = { n: d.n };
  if (d.frame) {
    const r = tracker.step(new Uint8ClampedArray(d.frame), d.w, d.h, d.known);
    Object.assign(reply, { state: r.state, H: r.H, cells: r.cells });
  }
  if (d.tray) {
    const { found } = scanLoose(new Uint8ClampedArray(d.tray), d.side, d.colour, d.target);
    reply.tray = true;
    reply.found = found;
  }
  postMessage(reply);
};
