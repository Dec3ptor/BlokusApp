# Corner Lens

Independent camera assistant for the standard 20 × 20 four-colour Blokus board. Unaffiliated with Mattel.

Serve this directory over HTTPS (or localhost for development). Power Play is a referee for a match on the physical board. Players cover floating icons to collect abilities, and the camera checks each move. Rules are in `power.js`, the camera referee in `power-live.js`. Run the rules tests with `node --test tests/*.test.js` and the balance simulator with `node tools/simulate-power.js 400`.

Camera frames stay in the browser. Align the four handles with the corners of the playable grid, excluding the rim. Check the detected cells before following a suggestion.

The calculator ranks legal placements heuristically. It makes no guarantee of optimal play. For a dedicated native analysis engine see [Pentobi](https://pentobi.sourceforge.io/). No Pentobi code is bundled.
