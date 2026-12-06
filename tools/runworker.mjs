#!/usr/bin/env node
/**
 * Celá smyčka workeru bez prohlížeče: nastartuje, tiká, kreslí a drží protokol.
 *
 *   ./tools/tracegame.py && ./tools/runworker.mjs
 *
 * `app/gameWorker.js` se spustí v atrapě prostředí workeru (`postMessage`,
 * `onmessage`, `setTimeout`, `importScripts`) přesně tak, jak ho načte
 * prohlížeč – je to klasický skript bez `import` / `export`, který si
 * `importScripts` bere `landscapeRenderer.js` a `penetratorLogic.js`.
 * Kontroluje se (`app/WORKER-PROTOCOL.md`):
 *
 * - skripty nemají `import` ani `export` a nevolají `Math.random()`
 * - `init` s daty (`data/*.json` + font ROM ze svision): hra začne
 *   obrazovkou `P L A Y E R  1` (fáze `player`), další `tick` je start lodi
 *   (`outcome` 'start') s **videopamětí 6912 B**
 * - režim `headless`: každý `tick` je právě jeden krok – průchod, nebo krok
 *   mezihry
 * - **celé partie proti originálu** (M4): worker s klávesami záznamů
 *   `tools/tracerules.py` a s čísly, která vylosoval generátor originálu
 *   (`randomFeed`), dá po každém kroku tutéž videopaměť, border, nebezpečí,
 *   etapu, lodě a skóre jako originál, který **běžel sám** – hra z menu až
 *   po `GAME  OVER` (obrazovky `PLAYER n`, zpráva `gameOver`), výcvik
 *   4. etapy s výsadkem a **nahrávka RZX** partie člověka etapami 1–5 až po
 *   zničení skladu; po něm blikání po snímcích a obrazovka `BONUS POINTS`
 *   proti originálu
 * - doby mezihry `WAITS` proti časům originálu ze záznamů (T-stavy)
 * - `controls` se projeví celé, bity `keys` jsou klávesy pro `$8BB6`
 * - `immortal` (`?devImmortal=1`): loď nic nezničí
 * - výcvik (`stage` 2–5): ` Trainer `, barvy etapy; loď bez ovládání
 *   narazí, vybuchne a etapa začne znovu (`outcome` 'lost', lodě bez omezení)
 * - stejné semínko = stejná hra; `reset` hodiny zastaví
 * - **hodiny**: bez `headless` worker tiká sám rekurzivním `setTimeout`
 *   po `PASS_MS` = 70 ms (1 s skutečného času: 14 průchodů ± 2), `pause`
 *   je zastaví a `continue` zase rozjede; po každé misi je průchod o 2 ms
 *   kratší, čtyřikrát (70 … 62 ms);
 *   hra stojí na `P L A Y E R  1` 6,65 s a po startu lodi 0,49 s jako
 *   originál, s `interludes: false` (`?devInterlude=0`) nestojí
 *
 * `PEN_WORKER` = jiný soubor workeru (zkouška nástroje záměrnou chybou).
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const json = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const FILE = process.env.PEN_WORKER || path.join(ROOT, 'app/gameWorker.js');
const SOURCE = fs.readFileSync(FILE, 'utf8');

let checks = 0, diffs = 0;
function check(ok, what) {
  checks++;
  if (!ok) { diffs++; console.log('  ROZDÍL: '+what); }
}

const APP = path.join(ROOT, 'app');

function newWorker() {
  const messages = [];
  const sandbox = {
    postMessage: (message) => messages.push(structuredClone(message)),
    setTimeout, clearTimeout, Date, Math, console, atob, Uint8Array,
    importScripts: (...files) => files.forEach((file) => {
      const name = path.join(APP, file.split('?')[0]);
      vm.runInContext(fs.readFileSync(name, 'utf8'), sandbox, {filename: name});
    })
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, {filename: FILE});
  return {
    sandbox,
    send(message) { sandbox.onmessage({data: message}); },
    take() { return messages.splice(0, messages.length); }
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** the source without its comments */
function stripComments(source) {
  let result = '';
  let i = 0;
  while (i < source.length) {
    if (source.startsWith('//', i)) {
      while (i < source.length && source[i] !== '\n') { i++; }
    } else if (source.startsWith('/*', i)) {
      i = source.indexOf('*/', i+2)+2;
    } else {
      result += source[i++];
    }
  }
  return result;
}

function sameBytes(a, b) {
  if (!a || !b || a.length !== b.length) { return false; }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) { return false; }
  }
  return true;
}

async function main() {
  const { RomLoader } = await import(path.join(ROOT, 'app/romLoader.js'));
  const zlib = await import('node:zlib');
  const global = json('data/global.json');
  const data = {landscape: json('data/landscape.json'), sprites: json('data/sprites.json'),
                panel: json('data/panel.json'), global};
  const rom = [RomLoader.romFont()];
  const init = (session, more) => ({id: 'init', session,
                                    initData: Object.assign({headless: true, data, rom}, more)});

  // --- the scripts themselves
  ['gameWorker.js', 'landscapeRenderer.js', 'penetratorLogic.js'].forEach((file) => {
    const code = stripComments(file === 'gameWorker.js' ? SOURCE : fs.readFileSync(path.join(APP, file), 'utf8'));
    const lines = code.split('\n').map((line) => line.trim());
    check(!lines.some((line) => line.startsWith('import ') || line.startsWith('export ')), file+': klasický skript bez import / export');
    check(!code.includes('Math.random'), file+': bez Math.random()');
    check(!code.includes('setInterval'), file+': bez setInterval');
  });

  // --- the protocol, headless
  let worker = newWorker();
  worker.send(init(7, {seed: 0x1A5, immortal: true}));
  let out = worker.take();
  check(out.length === 1 && out[0].id === 'frame', 'init odpoví jedním snímkem');
  check(out[0].session === 7, 'snímek nese číslo relace');
  check(out[0].phase === 'player' && out[0].pass === 0 && out[0].score === 0, 'start: obrazovka PLAYER 1, průchod 0, skóre 0');
  check(out[0].lives === global.lives && out[0].stage === global.stage,
        `výchozí lodě a etapa jsou z data/global.json (${out[0].lives}, ${out[0].stage})`);
  check(worker.sandbox.state.logic.delay === global.delay, 'výchozí zdržení je z data/global.json');
  check(out[0].seed === 0xA5, 'semínko je 8 bitů');
  check(worker.sandbox.state.logic.randomState === (Math.imul(0xA6, 0x9E3779B1) >>> 0), 'semínko jde do stavu generátoru');
  check(out[0].keys === 0, 'bez kláves je ($B7A3) nula');
  check(out[0].screen instanceof Uint8Array && out[0].screen.length === 6912, 'snímek nese videopaměť 6912 B');
  check(out[0].screen.subarray(6144).every((a) => a === 7), 'PLAYER 1: bílá na černé');
  worker.send({id: 'tick'});
  out = worker.take();
  check(out.length === 1 && out[0].phase === 'play' && out[0].outcome === 'start' && out[0].pass === 0,
        'druhý krok: start lodi');
  check(out[0].border === 0 && out[0].wayBack === false && out[0].danger === 0,
        'start: border 0, cesta tam, nebezpečí 0');
  for (let i = 1; i <= 200; i++) {
    worker.send({id: 'tick'});
    out = worker.take();
    check(out.length === 1 && out[0].id === 'frame' && out[0].pass === i && out[0].session === 7
          && out[0].screen.length === 6912 && out[0].phase === 'play', `tick ${i}: jeden průchod s obrazem`);
    check(out[0].landscape instanceof Uint8Array && out[0].landscape.length === 6144
          && out[0].moved === -1 && out[0].passMs === 70, `tick ${i}: vrstva krajiny, směr a délka průchodu pro plynulý posuv`);
  }
  check(out[0].lives === global.lives && worker.sandbox.state.logic.explosion === 0,
        'immortal: loď bez ovládání 200 průchodů nic nezničí');
  const bits = {bomb: 0x80, right: 0x40, left: 0x20, down: 0x10, up: 0x08};
  Object.keys(bits).forEach((action) => {
    const message = {id: 'controls', up: false, down: false, left: false, right: false, bomb: false, bogus: true};
    message[action] = true;
    worker.send(message);
    worker.send({id: 'tick'});
    out = worker.take();
    check(out.length === 1 && out[0].keys === bits[action], `ovládání ${action} = bit $${bits[action].toString(16)}`);
    check(out[0].controls[action] === true && !('bogus' in out[0].controls), `stav ovládání ${action}`);
    check((worker.sandbox.state.logic.keys & 0xF8) === bits[action], `ovládání ${action} je ve stavu hry`);
  });
  worker.send({id: 'controls', right: true, down: true});
  worker.send({id: 'tick'});
  out = worker.take();
  check(out[0].keys === 0x58, 'víc kláves naráz (right + down a up z minula)');
  // --- ovládání remaku: `right` jen pohyb, střela má vlastní vstup `fire`
  [true, false].forEach((separate) => {
    const own = newWorker();
    own.send(init(11, {seed: 5, immortal: true, training: true, separateFire: separate}));
    own.take();
    const logic = own.sandbox.state.logic;
    let shots = 0, frames = [];
    const run = (controls, passes) => {
      own.send(Object.assign({id: 'controls', up: false, down: false, left: false, right: false, fire: false, bomb: false}, controls));
      for (let i = 0; i < passes; i++) {
        own.send({id: 'tick'});
        frames = own.take();
        shots += (frames[0].sounds || []).filter((s) => s.kind === 'shot' && s.fired === 0x80).length;
      }
    };
    const mode = separate ? 'ovládání remaku' : 'ovládání originálu';
    run({}, 3);
    const place = () => logic.ship.cell*2+(logic.ship.phase ? 1 : 0);
    let at = place();
    // (the ship's sideways half step comes before the keys are read, so a
    // key moves it in the pass after the one it went down in)
    run({right: true}, separate ? 2 : 1);
    check(separate ? place() > at : place() === at, `${mode}: right ${separate ? 'je tah hned – loď se pohne druhým průchodem' : 'se tahem stane až držením'}`);
    run({}, 6);
    check(shots === (separate ? 0 : 1), `${mode}: krátký stisk right ${separate ? 'nestřílí' : 'je střela'} (${shots})`);
    shots = 0;
    at = place();
    run({right: true}, 6);
    run({}, 6);
    check(shots === 0 && place() > at, `${mode}: držené right je tah bez střely`);
    run({fire: true}, 1);
    check(frames[0].keys === (separate ? 0x02 : 0) && frames[0].controls.fire === true, `${mode}: fire ve snímku`);
    run({fire: true}, 7);
    check(shots === (separate ? 1 : 0), `${mode}: držené fire = ${separate ? 'jedna střela' : 'nic'} (${shots})`);
    run({}, 4);
    at = place();
    run({fire: true}, 2);
    run({}, 6);
    check(shots === (separate ? 2 : 0) && place() === at, `${mode}: další stisk fire = ${separate ? 'další střela' : 'nic'}, loď stojí`);
    // a press that came up again before the pass read the keys is not lost
    shots = 0;
    own.send({id: 'controls', fire: true});
    run({}, 4);
    check(shots === (separate ? 1 : 0), `${mode}: stisk fire kratší než průchod (${shots})`);
    const bombs = () => logic.bombs.filter((b) => b.state !== 0).length;
    const before = bombs();
    own.send({id: 'controls', bomb: true});
    run({}, 1);
    check(bombs() === before+1, `${mode}: stisk bomby kratší než průchod`);
    run({}, 12);
    shots = 0;
    run({fire: true, right: true}, 1);
    run({right: true}, 6);
    check(shots === (separate ? 1 : 0), `${mode}: fire při drženém right (${shots})`);
    if (separate) {
      // ? the remake's fire key: the next shot not sooner than four passes
      // after the one before (the original's three with its own controls)
      run({}, 12);
      shots = 0;
      run({fire: true}, 1);
      run({}, 2);
      run({fire: true}, 1);
      check(shots === 1, `${mode}: stisk fire tři průchody po střele propadne (${shots})`);
      run({}, 1);
      run({fire: true}, 1);
      check(shots === 2, `${mode}: další střela nejdřív za čtyři průchody (${shots})`);
    }
  });

  worker.send({id: 'reset'});
  worker.send({id: 'tick'});
  check(worker.take().length === 0, 'po reset worker mlčí');
  worker.send({id: 'init', session: 3, initData: {headless: true}});
  out = worker.take();
  check(out.length === 1 && out[0].id === 'error', 'init bez dat odpoví chybou, ne pádem');
  console.log(`protokol (headless)                    ${checks} kontrol, ${diffs} rozdílů`);

  // --- whole games against the original
  let c0 = checks, d0 = diffs;
  const readTrace = (name) => {
    const dir = path.join(ROOT, 'build/trace', name);
    const steps = JSON.parse(fs.readFileSync(path.join(dir, 'steps.json'), 'utf8'));
    const original = new Uint8Array(fs.readFileSync(path.join(dir, 'init.bin')));
    const blob = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'steps.bin.gz')));
    let offset = 0;
    const next = () => {
      const count = blob.readUInt32LE(offset);
      offset += 4;
      for (let i = 0; i < count; i++, offset += 3) { original[blob.readUInt16LE(offset)] = blob[offset+2]; }
    };
    // the numbers the original's generator drew, in order
    const randomFeed = [];
    steps.ops.forEach((op, index) => (steps.randoms[index] || []).forEach((drawn) => randomFeed.push(drawn)));
    return {steps, original, next, randomFeed};
  };
  const scoreOf = (memory) => parseInt(String.fromCharCode(...memory.subarray(0xB772, 0xB778)), 10) || 0;
  // the screen of `BONUS POINTS` as the original draws it (the first depot)
  let bonusScreen = null;
  {
    const {steps, original, next} = readTrace('rules-back');
    for (let index = 0; index < steps.ops.length && !bonusScreen; index++) {
      next();
      if (steps.ops[index] === 'bonus') { bonusScreen = original.slice(0x4000, 0x5B00); }
    }
  }
  // ★ how long the original stands (T-states; 3 500 T = 1 ms)
  const one = (list) => list && list.length && list.every((v) => v === list[0]) ? list[0] : null;
  const T = {};
  {
    const game = readTrace('rules-game1').steps.times, back = readTrace('rules-back').steps.times;
    Object.assign(T, {player: one(game.playerTune), over: one(game.overTune), ship: one(game.shipDelay),
                      bonus: one(back.bonusTune), mission: one(back.missionTune), turn: one(back.turnDelay)});
  }
  const ms = (tStates) => tStates/3500;
  const FRAME_T = 69888;
  const stands = (wait, where) => check(worker.sandbox.state.wait === wait,
                                        `${where}: hra stojí ${worker.sandbox.state.wait} ms, originál ${wait} ms`);
  const queued = (waits, where) => {
    const queue = worker.sandbox.state.queue.map((step) => step.wait);
    check(queue.length === waits.length && queue.every((wait, i) => wait === waits[i]),
          `${where}: kroky mezihry stojí [${queue.slice(-3).join(', ')}] ms (${queue.length}), originál [${waits.slice(-3).join(', ')}] (${waits.length})`);
  };
  const SOUND_KINDS = ['bomb', 'blast', 'shot', 'launch', 'noise', 'engine'];
  for (const name of ['rules-game1', 'rules-train4', 'rules-rzx']) {
    const {steps, original, next, randomFeed} = readTrace(name);
    worker = newWorker();
    worker.send(init(11, Object.assign({seed: 0, randomFeed},
                                       steps.training ? {training: true, stage: steps.training} : {})));
    let lost = 0, over = 0, passes = 0, players = 0, last = null;
    // the game's clock: every step starts where the one before it ended
    let clock = 0;
    for (let index = 0; index < steps.ops.length; index++) {
      const op = steps.ops[index];
      next();
      const where = `${name}: krok ${index} (${op})`;
      let raw = 0;
      if (op === 'pass') {
        raw = steps.keys[index];
        worker.send({id: 'controls', bomb: !!(raw & 0x80), right: !!(raw & 0x40), left: !!(raw & 0x20),
                     down: !!(raw & 0x10), up: !!(raw & 0x08)});
      }
      // a pass is as long as the delay says before it is made
      const length = worker.sandbox.passMs();
      if (index > 0) { worker.send({id: 'tick'}); }
      out = worker.take();
      const frame = out[0];
      last = frame;
      check(out.length >= 1 && frame.id === 'frame', `${where}: snímek`);
      if (!frame) { break; }
      check(sameBytes(frame.screen, original.subarray(0x4000, 0x5B00)), `${where}: obraz`);
      // M6: the clock, and what sounds — the calls of a pass, the tune of an interlude
      check(Math.abs(frame.clock-clock) < 1e-6, `${where}: hodiny hry ${frame.clock} ms, mají být ${clock} ms`);
      clock += (op === 'pass' ? length : 0)+worker.sandbox.state.wait;
      if (op === 'pass') {
        check(Array.isArray(frame.sounds) && frame.sounds.length >= 1 && frame.sounds.length <= 4 && frame.tune === null
              && frame.sounds.every((s) => SOUND_KINDS.includes(s.kind) && s.border >= 0 && s.border <= 7)
              && (frame.sounds[0].border === frame.border || frame.outcome !== 'pass'),
              `${where}: průchod nese 1–4 volání zvuku s borderem etapy`);
        check(frame.sounds.length === 4 || ['lost', 'over'].includes(frame.outcome),
              `${where}: čtyři volání zvuku (méně jen při ztrátě lodi), je ${frame.sounds.length}`);
      } else {
        const tune = {player: 'player', bonus: 'mission', over: 'over'}[op] || null;
        check(frame.sounds === null && frame.tune === tune, `${where}: melodie '${frame.tune}', má být '${tune}'`);
        check(tune === null || frame.border === 0, `${where}: pod melodií je border černý`);
      }
      check(frame.lives === original[0xB76C] && frame.score === scoreOf(original)
            && frame.stage === original[0xB76D]-0x30, `${where}: lodě, skóre a etapa`);
      if (op === 'pass') {
        passes++;
        check(frame.keys === raw && frame.phase === 'play', `${where}: průchod dostal klávesy záznamu`);
        check(frame.outcome === steps.outcomes[index], `${where}: výsledek '${frame.outcome}', originál '${steps.outcomes[index]}'`);
        check(frame.border === (original[0xB7A6] & 7) && frame.danger === original[0xB7D2], `${where}: border a nebezpečí`);
        lost += frame.outcome === 'lost' ? 1 : 0;
        check(out.length === 1, `${where}: jeden snímek`);
        // ★ a ship of the training starts anew at once and stands (`$88FC`);
        // a game goes into an interlude
        stands(steps.training && frame.outcome === 'lost' ? ms(T.ship) : 0, where);
        const blink = [];
        for (let time = 0; time < 400*16264; time += FRAME_T) { blink.push(ms(FRAME_T)); }
        queued(steps.training ? []
               : frame.outcome === 'lost' ? [ms(T.player), ms(T.ship)]
               : frame.outcome === 'over' ? [ms(T.over), 0]
               : frame.outcome === 'depot' ? blink.concat([ms(T.bonus), ms(T.turn+T.ship)])
               : frame.outcome === 'mission' ? [ms(T.mission), ms(T.turn+T.ship)] : [], where);
      } else if (op === 'start') {
        check(frame.outcome === 'start' || (index === 0 && steps.training), `${where}: start lodi`);
        check(out.length === 1, `${where}: jeden snímek`);
        stands(ms(T.ship), where);
      } else if (op === 'player') {
        players++;
        check(frame.phase === 'player' && out.length === 1, `${where}: fáze 'player'`);
        stands(ms(T.player), where);
      } else if (op === 'over') {
        over++;
        check(frame.phase === 'over' && out.length === 2 && out[1].id === 'gameOver'
              && out[1].session === 11 && out[1].score === scoreOf(original) && out[1].lives === 0,
              `${where}: GAME OVER a zpráva gameOver se skóre`);
        worker.send({id: 'tick'});
        check(worker.take().length === 0, `${name}: po konci hry worker netiká`);
      }
    }
    check(lost === steps.count.lost && over === steps.count.over,
          `${name}: ztrát lodi ${lost} (originál ${steps.count.lost}), konců hry ${over} (${steps.count.over})`);
    let note = '';
    if (last && last.outcome === 'depot') {
      // ★ after the depot: the blinking a frame at a time, then BONUS POINTS
      const turn = worker.sandbox.PenetratorLogic.BLINK;
      const frames = Math.ceil(turn.turns*turn.turn/69888);
      let blinks = 0, colours = new Set(), borders = new Set(), bitmap = true;
      const game = last.screen.subarray(0, 6144);
      const Logic = worker.sandbox.PenetratorLogic;
      const shown = last.screen.slice(6144);
      for (;;) {
        worker.send({id: 'tick'});
        out = worker.take();
        if (out.length !== 1 || out[0].phase !== 'blink') { break; }
        // the frame of the television `blinks` frames into the blinking:
        // every row of cells as the beam meets it (the first line of the
        // picture 14 336 T into the frame, 224 T a line)
        let right = out[0].border === Logic.blinkBorder(blinks*FRAME_T);
        for (let cell = 0; cell < 768; cell++) {
          const attribute = Logic.blinkAttribute(blinks*FRAME_T+14336+(cell >> 5)*8*224, cell);
          if (attribute >= 0) { shown[cell] = attribute; }
          right = right && out[0].screen[6144+cell] === shown[cell];
        }
        check(right, `${name}: blikání, snímek ${blinks} – atributy a border podle paprsku`);
        stands(ms(FRAME_T), `${name}: blikání, snímek ${blinks}`);
        blinks++;
        out[0].screen.subarray(6144).forEach((a) => colours.add(a));
        borders.add(out[0].border);
        bitmap = bitmap && sameBytes(out[0].screen.subarray(0, 6144), game) && out[0].moved === 0;
      }
      check(blinks === frames, `${name}: blikání ${blinks} snímků (400 kol po ${turn.turn} T = ${frames})`);
      check(borders.size === 8 && bitmap, `${name}: blikání – border všemi osmi barvami, bitmapa hry stojí`);
      check([0, 1, 2, 3, 4, 5, 6, 7].every((c) => colours.has(((c ^ 7) << 3) | c)),
            `${name}: blikání – atributy inkoust c na papíru 7 − c`);
      check(out.length === 1 && out[0].phase === 'bonus' && sameBytes(out[0].screen, bonusScreen),
            `${name}: obrazovka BONUS POINTS je originálu`);
      check(out[0].tune === 'mission' && out[0].border === 0, `${name}: BONUS POINTS hraje melodii konce mise, border černý`);
      stands(ms(T.bonus), `${name}: BONUS POINTS`);
      worker.send({id: 'tick'});
      out = worker.take();
      stands(ms(T.turn+T.ship), `${name}: obrat po BONUS POINTS`);
      check(out.length === 1 && out[0].outcome === 'start' && out[0].wayBack === true && out[0].stage === 4,
            `${name}: po BONUS POINTS obrat – cesta zpět od 4. etapy`);
      note = `, blikání ${blinks} snímků, BONUS POINTS`;
    } else {
      check(worker.sandbox.state.logic.randomFeed.length === 0, `${name}: worker losoval stejněkrát (${randomFeed.length}×)`);
    }
    console.log(`partie proti originálu (${name}: ${passes} průchodů, PLAYER ${players}×, ztrát ${lost}, konec hry ${over}${note})`.padEnd(64)
                +` ${checks-c0} kontrol, ${diffs-d0} rozdílů`);
    c0 = checks; d0 = diffs;
  }

  // --- how long the game stands: the original's times
  {
    const waits = newWorker().sandbox.WAITS;
    Object.keys(T).forEach((kind) => {
      check(T[kind] !== null && waits[kind] === T[kind], `WAITS.${kind} = ${waits[kind]} T (originál ${T[kind]})`);
    });
    console.log(`doby mezihry proti originálu            ${checks-c0} kontrol, ${diffs-d0} rozdílů`);
    c0 = checks; d0 = diffs;
  }

  // --- the training, the end of a mission, the seed
  for (let stage = 2; stage <= 5; stage++) {
    worker = newWorker();
    worker.send(init(20+stage, {stage, seed: 0}));
    out = worker.take();
    const colours = data.panel.colours.stages[stage-1];
    check(out.length === 1 && out[0].stage === stage && out[0].lives === 0 && out[0].phase === 'play',
          `výcvik ${stage}: etapa a lodě bez omezení, bez obrazovky PLAYER`);
    check(out[0].border === colours.border, `výcvik ${stage}: border ${colours.border}`);
    check(out[0].screen[0x1800+5*32] === (colours.paper | colours.landscape), `výcvik ${stage}: atribut hrací plochy`);
  }
  // stage 5 with no hand on the keys: the ship runs into the landscape,
  // blows up for 31 passes and the stage starts anew
  let lostAt = false, stood = 0;
  for (let i = 1; i <= 400 && lostAt === false; i++) {
    const exploding = worker.sandbox.state.logic.explosion !== 0;
    worker.send({id: 'tick'});
    out = worker.take();
    if (exploding) {
      stood++;
      check(out[0].moved === 0, `výcvik 5: při výbuchu lodi krajina stojí (průchod ${i})`);
    }
    if (out[0].outcome === 'lost') { lostAt = i; }
  }
  check(lostAt !== false && stood === 31, `výcvik 5: loď bez ovládání narazí a vybuchuje 31 průchodů (ztracena v průchodu ${lostAt})`);
  check(out[0].lives === 0 && out[0].stage === 5 && out[0].moved === 0 && worker.sandbox.state.running,
        'výcvik 5: po ztrátě lodi etapa znovu, lodě bez omezení, hra běží');
  // the same with `immortal`: nothing happens to the ship
  worker = newWorker();
  worker.send(init(26, {stage: 5, seed: 0, immortal: true}));
  worker.take();
  let hurt = false;
  for (let i = 1; i <= lostAt+40; i++) {
    worker.send({id: 'tick'});
    out = worker.take();
    hurt = hurt || out[0].outcome === 'lost' || worker.sandbox.state.logic.explosion !== 0;
  }
  check(!hurt, `výcvik 5 s immortal: ${lostAt+40} průchodů bez výbuchu`);
  // the end of a mission: the game screen stands (phase 'mission'), then the next round
  {
    worker = newWorker();
    worker.send(init(27, {stage: 1, training: true, seed: 0, immortal: true}));
    worker.take();
    const logic = worker.sandbox.state.logic;
    logic.wayBack = true;
    logic.checkpoint = 120;
    logic.shipStart();
    let frame = null, ticks = 0;
    do {
      worker.send({id: 'tick'});
      frame = worker.take()[0];
    } while (frame.outcome !== 'mission' && ++ticks < 200);
    check(frame.outcome === 'mission' && frame.phase === 'play', `konec mise po ${ticks+1} průchodech cesty zpět`);
    const screen = frame.screen;
    queued([ms(T.mission), ms(T.turn+T.ship)], 'konec mise');
    worker.send({id: 'tick'});
    out = worker.take();
    check(out.length === 1 && out[0].phase === 'mission' && out[0].pass === frame.pass && out[0].moved === 0
          && sameBytes(out[0].screen, screen), 'konec mise: herní obrazovka stojí (fáze mission)');
    stands(ms(T.mission), 'konec mise');
    worker.send({id: 'tick'});
    out = worker.take();
    stands(ms(T.turn+T.ship), 'obrat po konci mise');
    check(out.length === 1 && out[0].outcome === 'start' && out[0].wayBack === false && out[0].stage === 1,
          'po konci mise další kolo od 1. etapy');
    check(logic.delay === global.delay-0x0100 && out[0].passMs === 68 && worker.sandbox.state.missions === 1,
          'další kolo: zdržení o $0100 kratší, průchod o 2 ms');
  }
  const run = (seed) => {
    const w = newWorker();
    w.send(init(30, {seed}));
    w.take();
    let screen = null;
    for (let i = 0; i < 250; i++) { w.send({id: 'tick'}); screen = w.take()[0].screen; }
    return screen;
  };
  check(sameBytes(run(5), run(5)), 'stejné semínko = stejný obraz po 250 krocích');
  console.log(`výcvik, immortal, konec mise, semínko   ${checks-c0} kontrol, ${diffs-d0} rozdílů`);

  // --- the drive-in of the landscape at a ship's start (`initData.driveIn`)
  c0 = checks; d0 = diffs;
  for (const [stage, record] of [[1, 'rules-game1'], [2, 'rules-train2'], [3, 'rules-train3'],
                                 [4, 'rules-train4'], [5, 'rules-train5']]) {
    const original = readTrace(record).steps.times.firstDraw[0];
    const options = Object.assign({seed: 1}, stage > 1 ? {training: true, stage} : {});
    const plain = newWorker();
    plain.send(init(20, options));
    let frames = plain.take();
    if (stage === 1) { plain.send({id: 'tick'}); frames = plain.take(); }
    const started = frames[0];
    const slide = newWorker();
    slide.send(init(21, Object.assign({driveIn: true}, options)));
    frames = slide.take();
    if (stage === 1) { slide.send({id: 'tick'}); frames = slide.take(); }
    const shown = [];
    let total = 0, clockOk = true, clock = frames[0].clock;
    while (frames.length === 1 && frames[0].phase === 'driveIn' && shown.length < 100) {
      shown.push(frames[0]);
      clockOk = clockOk && Math.abs(frames[0].clock-clock) < 1e-6;
      total += slide.sandbox.state.wait;
      clock += slide.sandbox.state.wait;
      slide.send({id: 'tick'});
      frames = slide.take();
    }
    const where = `najetí krajiny, etapa ${stage}`;
    check(shown.length === 64, `${where}: 64 snímků 'driveIn' (${shown.length})`);
    check(frames.length === 1 && frames[0].outcome === 'start' && frames[0].phase === 'play'
          && sameBytes(frames[0].screen, started.screen), `${where}: pak snímek startu, stejný jako bez najetí`);
    check(clockOk && Math.abs(frames[0].clock-clock) < 1e-6, `${where}: hodiny hry jdou po čekáních`);
    check(slide.sandbox.state.wait === ms(T.ship), `${where}: po startu hra stojí jako bez najetí`);
    check(shown.every((f) => f.moved === 0 && f.outcome === null && f.sounds === null && f.tune === null),
          `${where}: snímky najetí bez posuvu a bez zvuku`);
    // the panel stands from the first drawing; the landscape grows from the right edge
    const lit = (f, from, to) => { let n = 0; for (let y = 8; y < 184; y++) { const row = ((y & 0xC0) << 5) | ((y & 7) << 8) | ((y & 0x38) << 2); for (let x = from; x < to; x++) { n += f.screen[row+x] ? 1 : 0; } } return n; };
    check(shown.length === 64 && lit(shown[0], 0, 31) === 0 && lit(shown[0], 31, 32) > 0
          && lit(shown[31], 0, 16) === 0 && lit(shown[31], 16, 32) > 0 && lit(shown[63], 0, 1) > 0,
          `${where}: krajina přijíždí zprava`);
    check(shown.length === 64 && sameBytes(shown[0].screen.subarray(0, 32), started.screen.subarray(0, 32)),
          `${where}: panel stojí od prvního snímku`);
    // ? the time is a model of the original's: within half a percent of it
    check(Math.abs(total*3500-original) < original*0.005,
          `${where}: trvá ${Math.round(total*3500)} T, originál ${original} T`);
    console.log(`  ${where}: ${Math.round(total*3500)} T, originál ${original} T (${((total*3500/original-1)*100).toFixed(2)} %)`);
  }
  {
    // without the interludes there is no drive-in either
    const quick = newWorker();
    quick.send(init(22, {seed: 1, driveIn: true, interludes: false}));
    quick.send({id: 'tick'});
    const frames = quick.take();
    check(frames.length >= 2 && frames.every((f) => f.phase !== 'driveIn'), 'najetí krajiny: bez mezihry se nedělá');
  }
  console.log(`najetí krajiny (driveIn)             ${checks-c0} kontrol, ${diffs-d0} rozdílů`);

  // --- the clock
  c0 = checks; d0 = diffs;
  worker = newWorker();
  check(worker.sandbox.PASS_MS === 70, `PASS_MS = 70 (je ${worker.sandbox.PASS_MS})`);
  worker.send(init(8, {headless: false, seed: 1, interludes: false, immortal: true}));
  check(worker.sandbox.passMs() === 70, 'průchod se zdržením $0400 trvá PASS_MS');
  await sleep(1000);
  out = worker.take();
  const passes = out[out.length-1].pass;
  check(passes >= 12 && passes <= 16, `1 s = 14 průchodů ± 2 (bylo ${passes})`);
  check(out[0].phase === 'player' && out[1].outcome === 'start', 'bez mezihry: PLAYER 1 a start lodi hned');
  check(out.every((m, i) => i < 2 || m.pass === out[i-1].pass+1), 'průchody jdou po jedné');
  worker.send({id: 'tick'});
  check(worker.take().length === 0, 'tick mimo headless nic nedělá');
  worker.send({id: 'pause'});
  await sleep(200);
  worker.take();
  await sleep(300);
  check(worker.take().length === 0, 'pause zastaví hodiny');
  worker.send({id: 'continue'});
  await sleep(500);
  out = worker.take();
  check(out.length >= 4 && out.length <= 8, `continue je rozjede (500 ms = ${out.length} průchodů)`);
  check(out.length > 0 && out[0].pass > passes, 'čítač pokračuje');
  // ? the pace by the missions done: 70, 68, 66, 64 and 62 ms from the
  // fifth mission on (the operator, 2026-12-06)
  [70, 68, 66, 64, 62, 62, 62, 62].forEach((want, missions) => {
    worker.sandbox.state.missions = missions;
    check(worker.sandbox.passMs() === want, `po ${missions} misích trvá průchod ${want} ms (je ${worker.sandbox.passMs()})`);
  });
  worker.sandbox.state.missions = 0;
  worker.sandbox.state.logic.delay = 0;
  check(worker.sandbox.passMs() === 70, 'zdržení logiky délku průchodu nemění');
  worker.send({id: 'reset'});
  await sleep(100);
  worker.take();
  await sleep(200);
  check(worker.take().length === 0, 'reset zastaví hodiny');
  // with the interludes: PLAYER 1 stands 6.65 s, the started ship 0.49 s
  worker = newWorker();
  const began = Date.now();
  worker.send(init(9, {headless: false, seed: 1, immortal: true}));
  await sleep(6300);
  out = worker.take();
  check(out.length === 1 && out[0].phase === 'player', 'P L A Y E R  1 stojí (po 6,3 s jediný snímek)');
  await sleep(550);
  out = worker.take();
  check(out.length === 1 && out[0].outcome === 'start', `po 6,65 s start lodi (${Date.now()-began} ms)`);
  await sleep(800);
  out = worker.take();
  // the start came 0.2 s into the 0.55 s, the first pass 0.49 s after it and the others 70 ms apart
  check(out.length >= 5 && out.length <= 9 && out[0].pass === 1, `po dalších 0,49 s první průchod (za 0,8 s jich bylo ${out.length})`);
  // nothing is caught up: a late timer makes the pass longer and the clock goes with it
  check(out.every((m, i) => i === 0 || (m.clock-out[i-1].clock >= 70-1e-6 && m.clock-out[i-1].clock < 100)),
        'hodiny hry jdou po délce průchodu a zpoždění časovače');
  check(out[0].clock >= ms(T.player)+ms(T.ship) && out[0].clock < ms(T.player)+ms(T.ship)+100,
        `hodiny hry po mezihře: melodie + zdržení + zpoždění časovačů (${out[0].clock.toFixed(1)} ms)`);
  // a pause inside a wait: the rest of it is waited after `continue`
  worker.send({id: 'reset'});
  worker = newWorker();
  worker.send(init(10, {headless: false, seed: 1, immortal: true, training: true, stage: 1}));
  await sleep(100);
  worker.send({id: 'pause'});
  await sleep(600);
  check(worker.take().length === 1, 'pauza ve zdržení po startu lodi: hra stojí');
  worker.send({id: 'continue'});
  await sleep(250);
  check(worker.take().length === 0, 'po continue se zbytek zdržení dočká (0,25 s nic)');
  await sleep(350);
  out = worker.take();
  check(out.length >= 1 && out.length <= 5 && out[0].pass === 1, `potom první průchod (za dalších 0,35 s jich bylo ${out.length})`);
  worker.send({id: 'reset'});
  console.log(`hodiny (setTimeout, PASS_MS, mezihry)  ${checks-c0} kontrol, ${diffs-d0} rozdílů`);

  console.log(`runworker: ${checks} kontrol, **${diffs} rozdílů**`);
  process.exit(diffs ? 1 : 0);
}

main().catch((error) => { console.error(error); process.exit(2); });
