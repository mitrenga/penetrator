/**
 * Ohňostroj: volný přepis `app/fireworks.js` proti originálu `$A550`.
 *
 *     ./tools/tracefireworks.py && node tools/matchfireworks.mjs [--verbose]
 *
 * Pro každý záznam `build/trace/fw-<scénář>/` (tools/tracefireworks.py)
 * pustí převod se stejným počtem kol a s čísly generátoru, která vylosoval
 * originál, a **po každém kole** porovná:
 *
 * - celou videopaměť (6912 B)
 * - stav osmi raket a padesáti jisker proti `$A5DF`–`$A806` (stav, dráhy,
 *   polohy, čítače, barvy)
 * - že převod losoval právě tolikrát a s týmiž mezemi jako originál
 * - že skončil ve stejném kole
 *
 * `PEN_FIREWORKS` = jiný soubor místo `app/fireworks.js` (zkouška chybou).
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const { Fireworks } = await import(path.join(ROOT, process.env.PEN_FIREWORKS || 'app/fireworks.js'));

const verbose = process.argv.includes('--verbose');
const hex = (v, n = 2) => '$'+v.toString(16).toUpperCase().padStart(n, '0');
const SCREEN = 6912, STATE = 552, ROCKET = 19, SPARK = 8, SPARKS_AT = 0xA677-0xA5DF;

let checks = 0, diffs = 0, shown = 0;
function count(ok, what) {
  checks++;
  if (!ok) {
    diffs++;
    if (verbose && shown++ < 40) { console.log('  '+what()); }
  }
  return ok;
}

function where(offset) {
  if (offset >= 0x1800) {
    const cell = offset-0x1800;
    return `atribut řádek ${cell >> 5} sloupec ${cell & 31}`;
  }
  const row = ((offset >> 11) << 3) | ((offset >> 5) & 7);
  return `bitmapa řádek ${row} linka ${(offset >> 8) & 7} sloupec ${offset & 31}`;
}

// where the original keeps what the rewrite names
const place = (p) => [p.hl & 0xFF, p.hl >> 8, p.c];
const word = (v) => [v & 0xFF, v >> 8];
function rocketBytes(r) {
  return [r.state, ...word(r.headPath), ...place(r.head), r.headRuns, r.headSteps,
          ...place(r.trail), ...word(r.tailPath), ...place(r.tail), r.tailRuns, r.tailSteps, r.colour];
}
function sparkBytes(s) {
  return [...word(s.path), ...place(s.at), s.runs, s.steps, s.colour];
}

function main() {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/fireworks.json'), 'utf8'));
  const root = path.join(ROOT, 'build/trace');
  const names = fs.readdirSync(root).filter((n) => n.startsWith('fw-')).sort();
  if (!names.length) {
    console.log('chybí build/trace/fw-* (tools/tracefireworks.py)');
    process.exit(1);
  }
  let rounds = 0;
  for (const name of names) {
    const c0 = checks, d0 = diffs;
    const info = JSON.parse(fs.readFileSync(path.join(root, name, 'info.json'), 'utf8'));
    const ref = fs.readFileSync(path.join(root, name, 'rounds.bin'));
    const fw = new Fireworks(data);
    fw.start(info.entry);
    for (let k = 0; k < info.rounds; k++) {
      fw.randomFeed = info.randoms[k].map((x) => x.slice());
      let more = false;
      try {
        more = fw.round();
      } catch (e) {
        count(false, () => `${name} kolo ${k}: ${e.message}`);
      }
      count(fw.randomFeed.length === 0, () => `${name} kolo ${k}: originál losoval o ${fw.randomFeed.length} víc`);
      count(more === (k < info.rounds-1), () => `${name} kolo ${k}: převod ${more ? 'pokračuje' : 'skončil'}`);
      const base = k*(SCREEN+STATE);
      for (let i = 0; i < SCREEN; i++) {
        count(fw.screen[i] === ref[base+i], () => `${name} kolo ${k}: ${where(i)}  mám ${hex(fw.screen[i])} originál ${hex(ref[base+i])}`);
      }
      fw.rockets.forEach((r, n) => rocketBytes(r).forEach((v, i) => {
        const want = ref[base+SCREEN+n*ROCKET+i];
        count(v === want, () => `${name} kolo ${k}: raketa ${n} bajt ${i}  mám ${hex(v)} originál ${hex(want)}`);
      }));
      fw.sparks.forEach((s, n) => sparkBytes(s).forEach((v, i) => {
        const want = ref[base+SCREEN+SPARKS_AT+n*SPARK+i];
        count(v === want, () => `${name} kolo ${k}: jiskra ${n} bajt ${i}  mám ${hex(v)} originál ${hex(want)}`);
      }));
    }
    rounds += info.rounds;
    console.log(`${name.padEnd(10)} ${String(info.rounds).padStart(5)} kol (HL ${info.entry}) ${String(checks-c0).padStart(9)} kontrol, ${diffs-d0} rozdílů`);
  }
  console.log(`matchfireworks: ${names.length} záznamů, ${rounds} kol, ${checks} kontrol, **${diffs} rozdílů**`);
  process.exit(diffs ? 1 : 0);
}

main();
