#!/usr/bin/env node
/**
 * **Akceptace M5**: nepřátelé originálu, každý druh zvlášť, proti kódu,
 * který jde do prohlížeče (volný přepis, `app/penetratorLogic.js`).
 *
 *   ./tools/traceentities.py && ./tools/matchentities.mjs [--verbose] [scénář …]
 *
 * Záznamy `tools/traceentities.py` (`build/trace/ent-*`): originál běží sám,
 * kód bez záplat; záplatovaná jsou **data** před prvním průchodem – krajina
 * jen s raketami nebo jen s radary, `Danger` a jeho přírůstek, start na
 * cestě zpět, krajina s raketou v každém sloupci. Převod startuje z dat
 * (`training(n)`), v kroku `inject` si vezme stav z paměti originálu a dál
 * dostává jen klávesy a čísla generátoru. Po každém kroku se porovná totéž
 * co v `matchrules.mjs` (`matchlib.mjs` `replayGame`): celá videopaměť,
 * celá krajina, proměnné, loď, střely, bomby, **letící**, výbuchy, sklad,
 * inkousty tabulek, stav zvuku, výsledek průchodu a vrstva krajiny.
 *
 * K tomu **co nepřátelé v záznamech opravdu udělali** (`entities` –
 * počítadla z registrů originálu na místech rozhodnutí): každý řádek
 * `REQUIRED` musí nastat aspoň jednou, jinak je to rozdíl – záznam, ve
 * kterém se větev neprovedla, by ji neměřil.
 *
 * **Plný seznam letících** (`full1`, `full4`, `full5`): originál při jedenáctém
 * startu píše za seznam, do seznamu výbuchů; záznam končí průchodem před
 * tím. Kontroluje se, že převod má v tu chvíli seznam plný také, a vypíše
 * se, co udělal originál (`ZADANI.md` §10/3 – převod start zahodí).
 */
import { Counter, appData, replayGame, verbose, ROOT } from './matchlib.mjs';
import fs from 'node:fs';
import path from 'node:path';

/** větve, které záznamy musí obsahovat (klíče počítadel `traceentities.py`) */
const REQUIRED = [
  'rocket: drew blind', 'rocket: drew to follow the ship',
  'rocket blind: up and left', 'rocket blind: up (ship blows up)',
  'rocket follows: up', 'rocket follows: left', 'rocket follows: up and left',
  'rocket follows: up (ship blows up)', 'rocket follows: left (ship blows up)',
  'rocket gone: left edge', 'rocket gone: top row', 'para gone: left edge',
  'para above the ship, <8 cells: down', 'para above the ship, 8-15 cells: up',
  'para above the ship, 16-21 cells: down', 'para above the ship, >=22 cells: down',
  'para above the ship, behind it: down',
  'para below the ship, <8 cells: up', 'para below the ship, 8-15 cells: down',
  'para below the ship, 16-21 cells: stays', 'para below the ship, >=22 cells: up',
  'para below the ship, behind it: up',
  'para level the ship, <8 cells: stays', 'para level the ship, 8-15 cells: stays',
  'para: no step down left', 'para: no step up left',
  'launch refused: the ship is right of the rocket',
  'launch refused: the ship is below or over 127 rows above',
  'launch refused: off the diagonal',
  'launch: drawn', 'launch', 'launch: drawn (way back)', 'launch (way back)',
  'launch: drawn with the rocket in the cell of the ship',
  'launch refused: the ship is below the rocket where the diagonal would be',
  'release: drawn', 'release', 'release: drawn (way back)', 'release (way back)',
  'release refused: the cave is under 24 rows high',
  'radar away: danger up', 'radar away: danger up (way back)', 'radar away: danger kept at 100',
  'rocket in flight hit by: shot', 'rocket in flight hit by: bomb', 'rocket in flight hit by: ship',
  'para in flight hit by: shot', 'para in flight hit by: bomb', 'para in flight hit by: ship'
];

const counter = new Counter('matchentities');
const data = await appData();
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const names = fs.readdirSync(path.join(ROOT, 'build/trace')).filter((d) => d.startsWith('ent-'))
  .map((d) => d.slice(4)).filter((n) => !wanted.length || wanted.includes(n)).sort();
if (!names.length) { throw new Error('žádný záznam build/trace/ent-* (tools/traceentities.py)'); }

const hex = (bytes) => bytes.map((v) => v.toString(16).toUpperCase().padStart(2, '0')).join(' ');
const total = {passes: 0, launched: 0, released: 0};
const entities = {};
const overflows = [];
for (const name of names) {
  let most = 0;
  const {info, logic, passes, seen, drawn} = replayGame('ent-'+name, name, counter, data, (logic) => {
    most = Math.max(most, logic.flying.filter((slot) => slot.type !== 0).length);
  });
  const c = info.count;
  counter.check(most === c.flying, () => `${name}: naráz letí nejvíc ${most}, v originálu ${c.flying}`);
  Object.keys(info.entities).forEach((key) => { entities[key] = (entities[key] || 0)+info.entities[key]; });
  if (info.overflow) {
    // ★ the eleventh thing: the original writes past its list. The record
    // ends with the pass before; the list of the rewrite is full as well
    const full = logic.flying.every((slot) => slot.type !== 0);
    counter.check(full, () => `${name}: seznam letících převodu není plný`);
    counter.check(info.overflow.pass === passes, () => `${name}: zápis za seznam v průchodu ${info.overflow.pass}, záznam má ${passes}`);
    overflows.push([name, info.overflow]);
  }
  total.passes += passes;
  total.launched += c.launched;
  total.released += c.released;
  counter.section(`${name}: ${passes} průchodů (${Object.keys(seen).map((k) => `${k} ${seen[k]}`).join(', ')}), rakety ${c.launched}, výsadek ${c.released}, naráz ${c.flying}, losováno ${drawn}×`);
}

if (!wanted.length) {
  REQUIRED.forEach((key) => {
    counter.check((entities[key] || 0) > 0, () => `větev '${key}' v žádném záznamu nenastala`);
  });
  counter.section(`větve nepřátel, které záznamy musí obsahovat (${REQUIRED.length})`);
}
if (verbose || !wanted.length) {
  console.log('co nepřátelé v záznamech udělali (počítadla originálu):');
  Object.keys(entities).sort().forEach((key) => {
    console.log(`  ${key.padEnd(62)} ${String(entities[key]).padStart(6)}${REQUIRED.includes(key) ? '' : '  (nepovinné)'}`);
  });
}
overflows.forEach(([name, o]) => {
  console.log(`${name}: plný seznam letících – ${o.kind === 'launch' ? 'start rakety' : 'výsadek'} v průchodu ${o.pass+1}: `
    +`originál přepsal $B925–$B92D [${hex(o.before)}] → [${hex(o.after)}], potom ${o.survived} průchodů`
    +(o.alive ? '' : ` a konec (PC $${o.pc.toString(16).toUpperCase()})`)
    +` – výšek krajiny přepsáno ${o.heights}, bajtů kódu změněno ${o.code}`);
});
console.log(`průchodů celkem ${total.passes}, startů raket ${total.launched}, výsadků ${total.released}`);
counter.finish();
