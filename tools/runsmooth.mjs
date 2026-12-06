#!/usr/bin/env node
/**
 * Plynulý posuv zobrazení (odchylka remaku, `app/gameAreaEntity.js`): mezi
 * dvěma průchody hry se krajina ukáže před svým místem: krokem 2 px o 2 a 0 px
 * (výchozí), krokem 1 px o 3, 2, 1 a 0 px (`?devSmooth=1`).
 *
 *   ./tools/runsmooth.mjs
 *
 * Originál tu není co měřit – mezipolohy nemá. Kontroluje se, že entita
 * skládá to, co má: pro oba kroky, 300 průchodů cesty tam a 300 cesty zpět a každou
 * polohu je každý pixel hrací plochy = krajina snímku posunutá o daný
 * počet pixelů (na okraji doplněná z minulého snímku) XOR zbytek obrazu
 * (loď, co letí), panel a atributy jsou snímku beze změny, a polohy se
 * střídají po stejném dílu průchodu. Poloha 0 je obraz hry sám – ten měří
 * `matchlandscape`.
 */
import path from 'node:path';
import url from 'node:url';
const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const { appData, newLogic } = await import(path.join(ROOT, 'tools/matchlib.mjs'));
globalThis.window = globalThis.window || globalThis; window.srcVersion = window.srcVersion || '0';
const { GameAreaEntity } = await import(path.join(ROOT, 'app/gameAreaEntity.js'));
const data = await appData();
const row = (y) => ((y & 0xC0) << 5) | ((y & 7) << 8) | ((y & 0x38) << 2);
const pix = (b, x, y) => (b[row(y)+(x >> 3)] >> (7-(x & 7))) & 1;
// the entity without a canvas: only its composing
const entity = Object.create(GameAreaEntity.prototype);
Object.assign(entity, {smooth: true, frame: null, before: null, arrived: 0, short: 0, composed: new Uint8Array(6912)});
let shown = null; entity.restore = (s) => { shown = s.slice(); };
let bad = 0, checks = 0;
for (const px of [2, 1]) for (const [start, back] of [[(l) => { l.newGame(); l.resume(); }, false], [(l) => { l.newGame(); l.resume(); for (let i=0;i<400;i++){l.scrollPass();l.clearFlying();} l.turn(); }, true]]) {
  const logic = newLogic(data); start(logic);
  const frame = () => ({screen: logic.screen.slice(), landscape: logic.landscape.slice(), moved: logic.moved, passMs: 70});
  entity.stepPx = px; entity.frame = null; entity.setFrame(Object.assign(frame(), {moved: 0}), 0);
  for (let n = 1; n <= 300; n++) {
    const prevL = logic.landscape.slice(), prevS = logic.screen.slice();
    logic.scrollPass(); logic.clearFlying();
    const f = frame();
    // the direction the frame claims is the one the landscape really went:
    // the new landscape is the old one a column further that way
    let claimed = 0, opposite = 0;
    for (let y = 8; y < 184; y++) for (let x = 8; x < 248; x++) {
      const v = pix(f.landscape, x, y);
      claimed += v ^ pix(prevL, x-4*f.moved, y);
      opposite += v ^ pix(prevL, x+4*f.moved, y);
    }
    checks++; if (f.moved === 0 || claimed > opposite) bad++;
    entity.setFrame(f, n*1000);
    for (let r = 4-px; r >= 0; r -= px) {
      if (r < 4-px) { const changed = entity.step(n*1000+(4-px-r)/px*(70*px/4)+1); checks++; if (!changed) bad++; }
      checks++; if (entity.short !== r) bad++;
      const rest = (x, y) => pix(f.screen, x, y) ^ pix(f.landscape, x, y);
      const dir = f.moved;       // -1: content moves left
      for (let y = 8; y < 184; y++) for (let x = 0; x < 256; x++) {
        const sx = dir < 0 ? x-r : x+r;        // where in the new landscape
        let want;
        if (sx >= 0 && sx < 256) { want = pix(f.landscape, sx, y); }
        else { want = pix(prevL, dir < 0 ? sx+4 : sx-4, y); }
        checks++; if ((want ^ rest(x, y)) !== pix(shown, x, y)) bad++;
      }
      // panel rows and attributes untouched
      for (let i = 6144; i < 6912; i++) { checks++; if (shown[i] !== f.screen[i]) bad++; }
      for (let y of [0, 7, 184, 191]) for (let i = 0; i < 32; i++) { checks++; if (shown[row(y)+i] !== f.screen[row(y)+i]) bad++; }
    }
    checks++; if (entity.step(n*1000+500)) bad++;
  }
}
console.log(`runsmooth: ${checks} kontrol, **${bad} rozdílů**`);
process.exit(bad ? 1 : 0);
