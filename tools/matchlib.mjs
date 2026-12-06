/**
 * Společné čtení záznamů originálu a porovnání pro `match*` M2
 * (`matchlandscape.mjs`, `matchsprites.mjs`, `matchpanel.mjs`).
 *
 * Převod je **volný přepis** (`app/landscapeRenderer.js`,
 * `app/penetratorLogic.js`) – paměť originálu nemá. Tady je proto napsané,
 * **kde originál drží to, co převod jmenuje**: `inject()` nastaví stav
 * převodu z paměti originálu (výchozí stav případu, srovnání po rozdílu)
 * a `compareState()` porovná stav převodu s pamětí originálu – celou
 * videopaměť, celou krajinu a proměnné, seznamy a loď.
 *
 * Kód aplikace se načítá tak, jak ho načte worker: klasické skripty přes
 * `svision/tools/classicScript.cjs`. `PEN_RENDERER` / `PEN_LOGIC` = jiný
 * soubor (zkouška nástroje záměrnou chybou).
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
export const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const require = createRequire(import.meta.url);
const loadClassicScript = require(path.join(ROOT, 'app/svision/tools/classicScript.cjs'));

export const LandscapeRenderer = loadClassicScript(
  path.resolve(process.env.PEN_RENDERER || path.join(ROOT, 'app/landscapeRenderer.js')));
globalThis.LandscapeRenderer = LandscapeRenderer;
export const PenetratorLogic = loadClassicScript(
  path.resolve(process.env.PEN_LOGIC || path.join(ROOT, 'app/penetratorLogic.js')));

export const json = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
export const hex = (v, n = 2) => '$'+v.toString(16).toUpperCase().padStart(n, '0');
export const verbose = process.argv.includes('--verbose');

/** font ROM, znaky 32–127, ze svision (to, co worker dostane od modelu) */
export async function romFont() {
  const { RomLoader } = await import(path.join(ROOT, 'app/romLoader.js'));
  return RomLoader.romFont();
}

/** data aplikace a font */
export async function appData() {
  return {
    landscape: json('data/landscape.json'),
    sprites: json('data/sprites.json'),
    panel: json('data/panel.json'),
    global: json('data/global.json'),
    font: (await romFont()).bytes
  };
}

export function newLogic(data, options) {
  return new PenetratorLogic(data, data.font, options);
}

/** počítadlo kontrol s výpisem prvních rozdílů */
export class Counter {
  constructor(name) {
    this.name = name;
    this.checks = 0;
    this.diffs = 0;
    this.shown = 0;
    this.c0 = 0;
    this.d0 = 0;
  }

  check(ok, what) {
    this.checks++;
    if (!ok) {
      this.diffs++;
      if (verbose && this.shown++ < 60) { console.log('  '+what()); }
    }
    return ok;
  }

  /** porovná úsek dvou pamětí bajt po bajtu */
  compare(mine, theirs, from, to, where) {
    for (let a = from; a < to; a++) {
      this.checks++;
      if (mine[a] !== theirs[a]) {
        this.diffs++;
        if (verbose && this.shown++ < 60) {
          console.log(`  ${where}: ${hex(a, 4)} mám ${hex(mine[a])} originál ${hex(theirs[a])}`);
        }
      }
    }
  }

  section(title) {
    console.log(`${title.padEnd(64)} ${String(this.checks-this.c0).padStart(11)} kontrol, ${this.diffs-this.d0} rozdílů`);
    this.c0 = this.checks;
    this.d0 = this.diffs;
  }

  finish() {
    console.log(`${this.name}: ${this.checks} kontrol, **${this.diffs} rozdílů**`);
    process.exit(this.diffs ? 1 : 0);
  }
}

/** záznam `tools/tracegame.py` / `tools/tracesprites.py`: paměť a kroky */
export class Trace {
  constructor(dir) {
    this.dir = path.join(ROOT, 'build/trace', dir);
    if (!fs.existsSync(path.join(this.dir, 'steps.json'))) {
      throw new Error(`chybí ${this.dir} (tools/tracegame.py, tools/tracesprites.py)`);
    }
    this.info = JSON.parse(fs.readFileSync(path.join(this.dir, 'steps.json'), 'utf8'));
    if (!this.info.randoms) {
      throw new Error(`${this.dir} je starý záznam (bez čísel generátoru) – pusť tracegame.py a tracesprites.py znovu`);
    }
    this.init = new Uint8Array(fs.readFileSync(path.join(this.dir, 'init.bin')));
    this.blob = zlib.gunzipSync(fs.readFileSync(path.join(this.dir, 'steps.bin.gz')));
    this.offset = 0;
  }

  /** změny dalšího kroku zapíše do paměti `memory` */
  apply(memory) {
    const count = this.blob.readUInt32LE(this.offset);
    let o = this.offset+4;
    for (let i = 0; i < count; i++, o += 3) {
      memory[this.blob.readUInt16LE(o)] = this.blob[o+2];
    }
    this.offset = o;
    return count;
  }
}

/** obraz paměti z kazety (`tools/tracegame.py` ho ukládá vedle záznamů) */
export function tapeImage() {
  return new Uint8Array(fs.readFileSync(path.join(ROOT, 'build/trace/tape.bin')));
}

// ---------------------------------------------------------------------------
// Kde to originál má
// ---------------------------------------------------------------------------

const LANDSCAPE = 0xD000;
const SHIP = 0xBC4B;
const word = (mem, a) => mem[a] | (mem[a+1] << 8);
const rowOf = LandscapeRenderer.rowOf, rowAddress = LandscapeRenderer.rowAddress;

/** záznam spritu originálu (fáze, adresa, tabulka) → objekt převodu */
function objectAt(logic, mem, address, object) {
  const screen = word(mem, address+1);
  object.phase = (mem[address]-2)/2;
  object.cell = screen & 0x1F;
  object.y = rowOf(screen);
  object.table = logic.tables[word(mem, address+3)] || null;
  return object;
}

/** objekt převodu → 5 bajtů záznamu originálu */
function recordBytes(object) {
  const screen = rowAddress(object.y) | object.cell;
  const table = object.table ? object.table.address : 0;
  return [2+2*object.phase, screen & 0xFF, screen >> 8, table & 0xFF, table >> 8];
}

/** proměnné: [adresa, délka, čtení z převodu, zápis do převodu] */
const VARIABLES = [
  [0xB76A, 2, (l) => LANDSCAPE+3*l.position, (l, v) => { l.position = (v-LANDSCAPE)/3; }],
  [0xB76C, 1, (l) => l.lives, (l, v) => { l.lives = v; }],
  [0xB76D, 1, (l) => 0x30+l.stage, (l, v) => { l.stage = v-0x30; }],
  [0xB76E, 2, (l) => LANDSCAPE+3*l.checkpoint, (l, v) => { l.checkpoint = (v-LANDSCAPE)/3; }],
  [0xB770, 1, (l) => l.checkpointDanger, (l, v) => { l.checkpointDanger = v; }],
  [0xB771, 1, (l) => l.wayBack ? 1 : 0, (l, v) => { l.wayBack = v !== 0; }],
  [0xB778, 1, (l) => l.player.charCodeAt(0), (l, v) => { l.player = String.fromCharCode(v); }],
  [0xB77A, 2, (l) => l.delay, (l, v) => { l.delay = v; }],
  [0xB77C, 1, (l) => l.dangerStep, (l, v) => { l.dangerStep = v; }],
  [0xB7A3, 1, (l) => l.keys, (l, v) => { l.keys = v; }],
  [0xB7A6, 1, (l) => l.border, (l, v) => { l.border = v; }],
  [0xB7A7, 1, (l) => l.paper, (l, v) => { l.paper = v; }],
  [0xB7D2, 1, (l) => l.danger, (l, v) => { l.danger = v; }],
  [0xB7D3, 1, (l) => l.alert, (l, v) => { l.alert = v; }],
  [0xB978, 1, (l) => l.launched, (l, v) => { l.launched = v; }],
  [0xB97C, 1, (l) => l.depot, (l, v) => { l.depot = v; }]
];
const SCORE = 0xB772;

/**
 * M3 – co přibylo s lodí, střelami a bombami. `compareState` to měří jen
 * s `physics` (`matchphysics.mjs`), aby čísla kontrol M2 zůstala, jak jsou
 * zapsaná; `inject` to nastavuje vždy.
 */
const PHYSICS = [
  [0xB779, 1, (l) => l.depots, (l, v) => { l.depots = v; }],
  [0xB7A2, 1, (l) => l.thrustTurn, (l, v) => { l.thrustTurn = v; }],
  [0xB7A4, 1, (l) => l.steered, (l, v) => { l.steered = v; }],
  [0xB7A5, 1, (l) => l.explosion, (l, v) => { l.explosion = v; }],
  [0xB7A9, 1, (l) => l.shotWait, (l, v) => { l.shotWait = v; }],
  [0xB7AA, 1, (l) => l.bombWait, (l, v) => { l.bombWait = v; }],
  [0xB977, 1, (l) => l.fired, (l, v) => { l.fired = v; }],
  [0xB979, 1, (l) => l.blast, (l, v) => { l.blast = v; }]
];
/**
 * M4 – co přibylo s celým průchodem (zvuk `$A499` jako stav). Měří se jen
 * s `physics` = 'rules' (`matchrules.mjs`).
 */
const RULES = [
  [0xB97A, 2, (l) => l.noise, (l, v) => { l.noise = v; }]
];
// ★ dvě bomby po 7 B: stav, fáze, adresa, tabulka, bajt zvuku
const BOMBS = [0xB7C4, 0xB7CB];
// ★ stavba skladu 5. etapy: počet a záznamy po 6 B (čekání, fáze, adresa, tabulka)
const STORE = 0xCCCF;

/**
 * Nastaví stav převodu z paměti originálu.
 * @param {PenetratorLogic} logic - Převod.
 * @param {Uint8Array} mem - 64 KB originálu.
 * @param {Object[]} lists - `data/panel.json` `lists`.
 */
export function inject(logic, mem, lists) {
  logic.screen.set(mem.subarray(0x4000, 0x5B00));
  for (let i = 0, a = LANDSCAPE; i < logic.flags.length; i++, a += 3) {
    logic.flags[i] = mem[a];
    logic.floor[i] = mem[a+1];
    logic.ceiling[i] = mem[a+2];
  }
  VARIABLES.forEach(([address, length, , set]) => {
    set(logic, length === 2 ? word(mem, address) : mem[address]);
  });
  PHYSICS.forEach(([address, , , set]) => { set(logic, mem[address]); });
  RULES.forEach(([address, , , set]) => { set(logic, word(mem, address)); });
  logic.interlude = null;
  for (let i = 0; i < 6; i++) { logic.digits[i] = mem[SCORE+i]; }
  objectAt(logic, mem, SHIP, logic.ship);
  lists.forEach((list, n) => {
    logic.lists[n].forEach((slot, i) => {
      const a = list.address+1+8*i;
      slot.type = mem[a];
      if (n === 0) {
        // ★ a shot is its type and its address
        slot.cell = mem[a+1] & 0x1F;
        slot.y = rowOf(word(mem, a+1));
        return;
      }
      objectAt(logic, mem, a+1, slot);
      slot.state[0] = mem[a+6];
      slot.state[1] = mem[a+7];
    });
  });
  BOMBS.forEach((a, n) => {
    const bomb = logic.bombs[n];
    bomb.state = mem[a];
    objectAt(logic, mem, a+1, bomb);
    bomb.table = bomb.table || logic.sprites.bombs[0];
    bomb.sound = mem[a+6];
  });
  // ★ the working copy of the store is as long as its count says (none
  // before the first ship)
  while (logic.store.length < mem[STORE]) { logic.store.push({}); }
  logic.store.length = mem[STORE];
  logic.store.forEach((part, i) => {
    const a = STORE+1+6*i;
    part.wait = mem[a];
    objectAt(logic, mem, a+1, part);
  });
  Object.values(logic.tables).forEach((table) => { table.attribute = mem[table.address]; });
  logic.randomFeed = [];
}

/**
 * Porovná stav převodu s pamětí originálu: videopaměť, krajina, proměnné,
 * loď, seznamy (obsazené záznamy celé, volné jen bajt typu), inkousty
 * tabulek spritů.
 */
export function compareState(logic, mem, lists, counter, where, physics, unplayed) {
  // `unplayed`: před první lodí hry (obrazovka `PLAYER 1`) – co nastavuje
  // až start lodi `$8889` (poloha, loď, sklad, ukazatel šumu), originál
  // ještě nemá a převod to jako stav nevede; neměří se
  const before = counter.diffs;
  const byte = (address, mine, what) => counter.check(mine === mem[address],
    () => `${where}: ${what} ${hex(address, 4)} mám ${hex(mine & 0xFF)} originál ${hex(mem[address])}`);
  const screen = logic.screen;
  for (let i = 0; i < 6912; i++) {
    counter.checks++;
    if (screen[i] !== mem[0x4000+i]) {
      counter.diffs++;
      if (verbose && counter.shown++ < 60) {
        console.log(`  ${where}: obraz ${hex(0x4000+i, 4)} mám ${hex(screen[i])} originál ${hex(mem[0x4000+i])}`);
      }
    }
  }
  for (let i = 0, a = LANDSCAPE; i < logic.flags.length; i++, a += 3) {
    byte(a, logic.flags[i], `sloupec ${i} příznaky`);
    byte(a+1, logic.floor[i], `sloupec ${i} dno`);
    byte(a+2, logic.ceiling[i], `sloupec ${i} strop`);
  }
  VARIABLES.forEach(([address, length, get]) => {
    if (unplayed && address === 0xB76A) { return; }
    const value = get(logic);
    byte(address, value & 0xFF, 'proměnná');
    if (length === 2) { byte(address+1, (value >> 8) & 0xFF, 'proměnná'); }
  });
  for (let i = 0; i < 6; i++) { byte(SCORE+i, logic.digits[i], 'skóre'); }
  if (!unplayed) { recordBytes(logic.ship).forEach((value, i) => byte(SHIP+i, value, 'loď')); }
  if (physics) {
    PHYSICS.forEach(([address, , get]) => byte(address, get(logic) & 0xFF, 'proměnná'));
    if (physics === 'rules' && !unplayed) {
      RULES.forEach(([address, , get]) => {
        byte(address, get(logic) & 0xFF, 'proměnná');
        byte(address+1, (get(logic) >> 8) & 0xFF, 'proměnná');
      });
    }
    BOMBS.forEach((a, n) => {
      const bomb = logic.bombs[n];
      byte(a, bomb.state, `bomba ${n} stav`);
      byte(a+6, bomb.sound, `bomba ${n} zvuk`);
      if (bomb.state !== 0) {
        recordBytes(bomb).forEach((value, k) => byte(a+1+k, value, `bomba ${n}`));
      }
    });
    if (!unplayed) { byte(STORE, logic.store.length, 'sklad počet'); }
    logic.store.forEach((part, i) => {
      const a = STORE+1+6*i;
      byte(a, part.wait, `sklad ${i} čekání`);
      recordBytes(part).forEach((value, k) => byte(a+1+k, value, `sklad ${i}`));
    });
  }
  lists.forEach((list, n) => {
    logic.lists[n].forEach((slot, i) => {
      const a = list.address+1+8*i;
      byte(a, slot.type, `seznam ${n} záznam ${i} typ`);
      if (n === 0) {
        if (physics && slot.type !== 0) {
          const screen = rowAddress(slot.y) | slot.cell;
          byte(a+1, screen & 0xFF, `střela ${i}`);
          byte(a+2, screen >> 8, `střela ${i}`);
        }
        return;
      }
      if (slot.type !== 0 && slot.table) {
        recordBytes(slot).forEach((value, k) => byte(a+1+k, value, `seznam ${n} záznam ${i}`));
        byte(a+6, slot.state[0], `seznam ${n} záznam ${i}`);
        byte(a+7, slot.state[1], `seznam ${n} záznam ${i}`);
      }
    });
  });
  Object.values(logic.tables).forEach((table) => byte(table.address, table.attribute, 'inkoust tabulky'));
  return counter.diffs === before;
}

// ---------------------------------------------------------------------------
// Celá partie: záznam originálu, který běží sám
// ---------------------------------------------------------------------------

/** zbytek hrací plochy po odečtení krajiny musí být jen loď */
function layerCheck(logic, counter, where) {
  if (logic.explosion !== 0 || logic.interlude !== null) { return; }
  if (logic.shots.some((s) => s.type !== 0) || logic.flying.some((s) => s.type !== 0)
      || logic.blasts.some((s) => s.type !== 0) || logic.bombs.some((b) => b.state !== 0)) { return; }
  const scratch = {screen: new Uint8Array(6912), landscape: new Uint8Array(6144), scrolling: false,
                   xor: LandscapeRenderer.prototype.xor};
  LandscapeRenderer.prototype.drawSprite.call(scratch, Object.assign({}, logic.ship), 0, false);
  let wrong = 0;
  for (let i = 0; i < 6144; i++) {
    const row = ((i >> 5) & 7) | ((i >> 8) & 0x18);     // character row
    if (row === 0 || row === 23) { continue; }
    if ((logic.screen[i] ^ logic.landscape[i] ^ scratch.screen[i]) !== 0) { wrong++; }
  }
  counter.check(wrong === 0, () => `${where}: vrstva krajiny – ${wrong} bajtů zbytku není loď`);
}

/**
 * Přehraje záznam `tools/tracerules.py` / `tools/traceentities.py` proti
 * převodu, který začíná **jen z dat** (`newGame()` / `training(n)`):
 * klávesy a čísla generátoru ze záznamu, po každém kroku `compareState`
 * (s `physics` = 'rules'), výsledek průchodu a vrstva krajiny.
 *
 * Kroky: `start` (první průchod po startu lodi – po mezihře `resume()`),
 * `pass`, `player` / `bonus` / `over` (obrazovka mezihry –
 * `showInterlude()`), `inject` (záplata dat originálu mimo průchod: převod
 * si stav vezme z paměti originálu).
 * @param {string} dir - Adresář v `build/trace`.
 * @param {string} name - Jméno do výpisů.
 * @param {Counter} counter - Čítač kontrol.
 * @param {Object} data - `appData()`.
 * @param {function(Object, string, number)} [each] - Po každém kroku:
 *        `(logic, op, index)`.
 * @returns {Object} `{info, logic, passes, seen, drawn}`.
 */
export function replayGame(dir, name, counter, data, each) {
  const trace = new Trace(dir);
  const info = trace.info;
  const lists = data.panel.lists;
  const reference = Uint8Array.from(trace.init);
  // the game from the data alone
  const logic = newLogic(data);
  if (info.training) {
    logic.training(info.training);
  } else {
    logic.newGame();
  }
  const seen = {};
  let stopped = false, drawn = 0, passes = 0, repaired = 0;
  // before the first ship of a game the original has no ship's state yet
  let unplayed = !info.training;
  info.ops.forEach((op, index) => {
    trace.apply(reference);
    if (stopped) { counter.check(false, () => `${name} krok ${index}: převod skončil`); return; }
    const where = `${name} krok ${index} (${op})`;
    if (op !== 'inject') {
      logic.randomFeed = (info.randoms[index] || []).slice();
      drawn += logic.randomFeed.length;
    }
    let outcome = op;
    try {
      if (op === 'start') {
        if (logic.interlude !== null) { logic.resume(); }
        unplayed = false;
      } else if (op === 'player' || op === 'bonus' || op === 'over') {
        counter.check(logic.interlude === op, () => `${where}: převod je v mezihře '${logic.interlude}'`);
        logic.interlude = op;
        logic.showInterlude();
      } else if (op === 'inject') {
        inject(logic, reference, lists);
        outcome = 'inject';
      } else {
        passes++;
        outcome = logic.pass(info.keys[index]);
        const expected = info.outcomes[index];
        counter.check(outcome === expected, () => `${where}: průchod skončil '${outcome}', originál '${expected}'`);
      }
      counter.check(logic.randomFeed.length === 0, () => `${where}: originál losoval víckrát než převod`);
    } catch (error) {
      stopped = true;
      counter.check(false, () => `${where}: ${error.message}`);
      if (verbose) { console.log(error.stack); }
      return;
    }
    seen[outcome] = (seen[outcome] || 0)+1;
    if (!compareState(logic, reference, lists, counter, where, 'rules', unplayed)) {
      // one wrong step would be counted in every step after it
      if (verbose && repaired++ < 5) { console.log(`  ${name}: rozdíl v kroku ${index} (${op}), sloupec ${logic.position}, klávesy $${(info.keys[index] || 0).toString(16)}`); }
      const interlude = logic.interlude;
      inject(logic, reference, lists);
      logic.interlude = interlude;
    } else if (op === 'pass' || op === 'start') {
      layerCheck(logic, counter, where);
    }
    if (each) { each(logic, op, index); }
  });
  return {info, logic, passes, seen, drawn};
}

// ---------------------------------------------------------------------------
// Rutiny originálu a jejich protějšky
// ---------------------------------------------------------------------------

const SKIP = Symbol('skip');
const sprite = (clipped) => (l, r, mem) => {
  const object = r.hl === SHIP ? l.ship : objectAt(l, mem, r.hl, {});
  const e = r.de & 0xFF;
  if (!object.table || !Number.isInteger(object.phase) || e & 1 || !object.table.phases[object.phase+e/2]) {
    return SKIP;                // fáze, kterou tabulka nemá: originál čte „fázi“ z ROM
  }
  l.drawSprite(object, e/2, clipped);
  return {hl: r.hl};
};

/**
 * Rutina originálu → volání převodu: `(logic, {a, bc, de, hl}, paměť před
 * voláním, seznamy)` → registry, které se dají zkontrolovat, nebo `SKIP`.
 * Rutiny, které volný přepis nemá jako samostatný kus (číslice `$8AF9`,
 * generátor `$96B1`), tu nejsou a jejich případy se přeskočí.
 */
export const ROUTINES = {
  0x9FA8: {name: 'drawSprite $9FA8', call: sprite(false)},
  0xA00C: {name: 'drawSprite $A00C', call: sprite(true)},
  0xA07E: {name: 'attributes $A07E', call: (l, r, mem) => {
    const object = r.hl === SHIP ? l.ship : objectAt(l, mem, r.hl, {});
    if (!object.table || !object.table.phases[object.phase]) { return SKIP; }
    l.attributes(object);
    return {hl: r.hl};
  }},
  0x96F9: {name: 'line $96F9', call: (l, r) => ({hl: l.line(r.bc >> 8, r.bc & 0xFF, r.de >> 8, r.hl), bc: r.bc, de: r.de})},
  0x9DE0: {name: 'gameScreen $9DE0', call: (l) => { l.gameScreen(); return {}; }},
  0x9854: {name: 'scroll $9854', call: (l) => { l.scroll(); return {}; }},
  0x965E: {name: 'dangerRow $965E', call: (l) => { l.dangerRow(); return {}; }},
  0x8A56: {name: 'stageColours $8A56', call: (l) => {
    if (l.stage < 1 || l.stage > 5) { return SKIP; }   // etapa, kterou hra nemá
    l.stageColours();
    return {};
  }},
  0x8889: {name: 'shipStart $8889', call: (l) => { l.shipStart(); return {}; }},
  0x8B3B: {name: 'startPosition $8B3B', call: (l) => { l.startPosition(); return {}; }},
  0x837E: {name: 'putChar $837E', call: (l, r) => {
    if (r.a < 0x20 || r.a > 0x7F) { return SKIP; }
    return {de: l.putChar(r.a, r.de), hl: r.hl, bc: r.bc, a: r.a};
  }},
  0x8375: {name: 'print $8375', call: (l, r, mem) => {
    let text = '';
    for (let i = 0; i < (r.bc & 0xFF); i++) { text += String.fromCharCode(mem[r.hl+i]); }
    return {de: l.print(text, r.de)};
  }},
  0x8CE1: {name: 'freeSlot $8CE1', call: (l, r, mem, lists) => {
    const n = lists.findIndex((list) => list.address === r.hl);
    const slot = l.freeSlot(l.lists[n]);
    const index = slot ? l.lists[n].indexOf(slot) : l.lists[n].length;
    return {hl: r.hl+1+8*index};
  }}
};

/**
 * Přehraje sadu případů `tools/tracesprites.py`: stav převodu z výchozí
 * paměti s `pokes`, volání převodu, pak stav proti paměti originálu
 * a registry, které se dají zkontrolovat.
 * @returns {Object} `{done: {rutina: počet}, skipped: počet}`.
 */
export function runCases(set, counter, data, only) {
  const trace = new Trace(set);
  const base = trace.init;
  const reference = Uint8Array.from(base);
  const start = Uint8Array.from(base);
  const logic = newLogic(data);
  const lists = data.panel.lists;
  const done = {};
  let skipped = 0;
  trace.info.cases.forEach((item, index) => {
    const [routine, a, bc, de, hl, pokes, outA, outBC, outDE, outHL] = item;
    // the delta is against the base: put back what the last case changed
    reference.set(base);
    trace.apply(reference);
    if (only && !only(routine)) { return; }
    const entry = ROUTINES[routine];
    if (!entry) { skipped++; return; }
    start.set(base);
    for (let i = 0; i < pokes.length; i += 2) { start[pokes[i]] = pokes[i+1]; }
    const where = `${entry.name} případ ${index}`;
    let out;
    try {
      inject(logic, start, lists);
      // the numbers the original's generator drew in this case
      logic.randomFeed = (trace.info.randoms[index] || []).slice();
      out = entry.call(logic, {a, bc, de, hl}, start, lists);
      if (out === SKIP) { skipped++; return; }
      counter.check(logic.randomFeed.length === 0, () => `${where}: originál losoval víckrát než převod`);
    } catch (error) {
      counter.check(false, () => `${where}: ${error.message}`);
      return;
    }
    done[entry.name] = (done[entry.name] || 0)+1;
    compareState(logic, reference, lists, counter, where);
    if ('a' in out) { counter.check(out.a === outA, () => `${where}: A ${hex(out.a)} originál ${hex(outA)}`); }
    if ('bc' in out) { counter.check(out.bc === outBC, () => `${where}: BC ${hex(out.bc, 4)} originál ${hex(outBC, 4)}`); }
    if ('de' in out) { counter.check(out.de === outDE, () => `${where}: DE ${hex(out.de, 4)} originál ${hex(outDE, 4)}`); }
    if ('hl' in out) { counter.check(out.hl === outHL, () => `${where}: HL ${hex(out.hl, 4)} originál ${hex(outHL, 4)}`); }
  });
  return {done, skipped};
}

/** `drawSprite 5×, line 3×` a počet přeskočených */
export function casesTitle(set, result) {
  const names = Object.keys(result.done).map((name) => `${name} ${result.done[name]}×`).join(', ');
  return `sada ${set}: ${names}`+(result.skipped ? `; bez protějšku ${result.skipped}×` : '');
}

/** úseky datových souborů (`segments`, base64) položené do prázdné paměti */
export function segmentMemory(files) {
  const memory = new Uint8Array(65536);
  files.forEach((file) => {
    (file.segments || []).concat(file.rom ? file.rom.segments : []).forEach((segment) => {
      const binary = atob(segment.bytes);
      for (let i = 0; i < binary.length; i++) { memory[segment.address+i] = binary.charCodeAt(i); }
    });
  });
  return memory;
}
