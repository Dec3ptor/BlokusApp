# Corner Lens

Independent camera assistant for the standard 20 × 20 four-colour Blokus board. Unaffiliated with Mattel.

Serve this directory over HTTPS (or localhost for development). ## Table matches

The Power tab runs a match on the physical board, on one phone or one phone each. The camera checks every move.

| File | Job |
| --- | --- |
| `rules.js` | Shared Blokus match rules and camera readings. `defineMode()` lists the hooks. |
| `power.js`, `power-ui.js` | Power Play: its rules, and what it adds to the screen |
| `backstab.js`, `backstab-ui.js` | Backstab: normal Blokus with coins, tricks, truces and secret missions |
| `room.js` | Seats, saving, undo, phone connections, reconnecting and host handover |
| `table.js` | The full-screen game |
| `tracker.js` | Follows the board through movement, tilt, hands and partial views |
| `lens.js`, `lens-worker.js` | The match camera, drawing each frame with its own measured position |
| `history.js` | Records every match for replay, on the phone only |

To add a mode, call `defineMode()` in a new file, optionally add `screens.<id>`, and load both in `index.html` next to the Power Play files. Rooms, reconnection, the camera, undo, scoring and replays need no changes. Match state must be plain JSON. With more than one mode, the start screen shows a picker.

Phones find each other through the public PeerJS broker and then connect directly. Only match state is sent, never camera frames. To use your own broker, set `window.TABLE_BROKER` to PeerJS options before `room.js` loads.

Run the tests with `node --test tests/*.test.js` and the Power Play balance simulator with `node tools/simulate-power.js 400`, or Backstab with `node tools/simulate-backstab.js 100`.

Camera frames stay in the browser. Align the four handles with the corners of the playable grid, excluding the rim. Check the detected cells before following a suggestion.

The calculator ranks legal placements heuristically. It makes no guarantee of optimal play. For a dedicated native analysis engine see [Pentobi](https://pentobi.sourceforge.io/). No Pentobi code is bundled.
