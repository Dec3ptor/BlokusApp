// Run the browser scripts together, as the page does.
const fs = require("fs"),
  path = require("path"),
  vm = require("vm");
const root = path.join(__dirname, "..");
const code = ["engine.js", "rules.js", "power.js", "backstab.js"]
  .map((f) => fs.readFileSync(path.join(root, f), "utf8"))
  .join("\n");
module.exports = vm.runInThisContext(
  "(() => {" +
    code +
    "\nreturn { power, backstab, modes, defineMode, corners, edges, gates, inventory, names, placements, legal };})()",
);
module.exports.random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
