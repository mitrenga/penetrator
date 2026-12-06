#!/usr/bin/env python3
"""Zvuk originálu zápis po zápisu – reference pro `tools/matchsound.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracesound.py [--scenario NAME] [--list] [--jobs N]

Druhý průchod partií `tools/tracerules.py`: originál **běží sám**, kód se
nezáplatuje, nástroj se jen dívá. K tomu, co zapisuje `tracerules.py`
(celá RAM po každém průchodu, klávesy, čísla generátoru), přibývá **každý
zápis na port `$FE` ze zvukových rutin** s časem v T-stavech:

    $A499  zvuk hry, čtyřikrát za průchod: stav na vstupu (bajty zvuku obou
           bomb, `($B979)`, `($B977)`, `($B978)`, `($B7A5)`, ukazatel šumu
           `($B97A)`, border `($B7A6)`), čas vstupu, zápisy [T od vstupu,
           hodnota] a délka volání (po návrat do hlavní smyčky)
    $A378 / $A37D / $A382
           melodie (`GAME  OVER`, `P L A Y E R  n`, konec mise a `BONUS
           POINTS`): zápisy [T od vstupu, hodnota] a délka včetně `RET`
           na `$A3E6`

Čas zápisu je T-stav **začátku instrukce `OUT ($FE),A`** – všechny zápisy
jsou tatáž instrukce, takže na tom, kde uvnitř ní zápis padne, nesejde.

Siréna menu (`$A518`, `$A50A`) se nezaznamenává: menu a titulku originálu
aplikace neukazuje (menu remaku je němé, R-024).

Nahrávka RZX tu není: počítá čas po snímcích, ne po T-stavech.

Výstup do `build/trace/sound-<scénář>/` (`init.bin`, `steps.json`,
`steps.bin.gz` jako `tracerules.py`, k tomu `sound.json.gz`) a
`build/coverage/sound.map`; na konci pokrytí zvukového kódu
`$A378`–`$A509` a kam až šum výbuchu lodi čte ROM.
"""
import argparse, gzip, json, multiprocessing, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import tracerules as R       # noqa: E402
import penlib as L           # noqa: E402

SOUND = 0xA499
# návraty čtyř volání `$A499` v hlavní smyčce
RETURNS = (0x8949, 0x8956, 0x8962, 0x898A)
OUTS = {0xA3F3, 0xA402, 0xA433, 0xA445, 0xA4CB, 0xA4D4}
TUNES = {0xA378: 'over', 0xA37D: 'player', 0xA382: 'mission'}
TUNE_END = 0xA3E6
RET_T = 10                   # `RET` na `$A3E6` do délky melodie patří
# zvukový kód: [od, do) – melodie a zvuk hry; siréna `$A50A`–`$A54F` ne
COVERED = ((0xA378, 0xA50A),)
MINE = {SOUND, TUNE_END} | set(RETURNS) | OUTS | set(TUNES)


class Listener(R.Observer):
    """`tracerules.Observer` a k němu zápisy zvukových rutin na port."""

    def __init__(self, *args):
        super().__init__(*args)
        self.sound = {}          # krok → [[vstup T, délka, stav, zápisy]]
        self.tunes = []          # [krok, jméno, délka, zápisy]
        self.pending = []
        self.call = None
        self.tune = None
        self.noise_top = 0

    def step(self, op, outcome=None):
        super().step(op, outcome)
        if self.pending:
            self.sound[len(self.ops) - 1] = self.pending
            self.pending = []

    def __call__(self, pc):
        if pc in MINE and self.last is not None and not self.done:
            m, r = self.mem, self.r
            now = self.clock()
            if pc == SOUND:
                pointer = m[0xB97A] | (m[0xB97B] << 8)
                state = [m[0xB7CA], m[0xB7D1], m[0xB979], m[0xB977], m[0xB978], m[0xB7A5], pointer, m[0xB7A6]]
                self.call = [now, 0, state, []]
            elif pc in TUNES:
                self.tune = [len(self.ops) - 1, TUNES[pc], now, []]
            elif pc in OUTS:
                if self.call is not None:
                    self.call[3].extend((now - self.call[0], r[0]))
                elif self.tune is not None:
                    self.tune[3].extend((now - self.tune[2], r[0]))
            elif pc in RETURNS:
                if self.call is not None:
                    self.call[1] = now - self.call[0]
                    self.pending.append(self.call)
                    self.call = None
                    self.noise_top = max(self.noise_top, self.mem[0xB97A] | (self.mem[0xB97B] << 8))
            elif pc == TUNE_END and self.tune is not None:
                self.tune[2] = now + RET_T - self.tune[2]
                self.tunes.append(self.tune)
                self.tune = None
        super().__call__(pc)


def extra(obs):
    return {'noiseTop': obs.noise_top, 'soundCalls': sum(len(v) for v in obs.sound.values()),
            'tuneCount': len(obs.tunes), '_sound': {'calls': obs.sound, 'tunes': obs.tunes}}


def free(start, training, pilot, limit=0, script=None):
    def record(name, out_root):
        made = script() if script else None

        def start_and_keep(m):
            R.F_MACHINE[0] = m
            start(m)
        kept = {}

        def keep(obs):
            info = extra(obs)
            kept['sound'] = info.pop('_sound')
            return info
        line, times, executed = R.run_free(name, out_root, start_and_keep, training, pilot, limit, made,
                                           observer=Listener, prefix='sound-', extra=keep)
        out = os.path.join(out_root, 'sound-' + name)
        with gzip.open(os.path.join(out, 'sound.json.gz'), 'wt', compresslevel=6) as f:
            json.dump(kept['sound'], f)
        info = json.load(open(os.path.join(out, 'steps.json')))
        return ('%s; zvuk %d volani, melodii %d, sum cte ROM do $%04X'
                % (line, info['soundCalls'], info['tuneCount'], info['noiseTop']), executed, info['noiseTop'])
    return record


SCENARIOS = {}
SCENARIOS['game1'] = free(R.to_game, 0, dict(seed=77, wild=0.01))
SCENARIOS['game2'] = free(R.to_game, 0, dict(seed=78, wild=0.05, bombs=0.8))
SCENARIOS['game3'] = free(R.to_game, 0, dict(seed=79, wild=0.0, careful=False))
for _s in range(1, 6):
    SCENARIOS['train%d' % _s] = free(R.to_training(_s), _s, dict(seed=40 + _s, wild=0.01), limit=1500)
SCENARIOS['stages'] = free(R.to_game, 0, dict(seed=81, wild=0.01, bombs=0.7), script=R.script_stages)
SCENARIOS['back'] = free(R.to_training(5), 5, dict(seed=31, wild=0.0, bombs=0.95), script=R.script_back)
SCENARIOS['rounds'] = free(R.to_training(1), 1, dict(seed=33, bombs=0.3), script=R.script_rounds)


def record(job):
    name, out_root = job
    return (name,) + SCENARIOS[name](name, out_root)


def coverage(executed):
    code = [int(line.strip().lstrip('$'), 16)
            for line in open(os.path.join(L.ROOT, 'sources', 'asm', 'code.map')) if line.strip()]
    mine = [a for a in code if any(lo <= a < hi for lo, hi in COVERED)]
    missing = [a for a in mine if a not in executed]
    print('pokryti zvukoveho kodu $A378-$A509: %d z %d instrukci' % (len(mine) - len(missing), len(mine)))
    if missing:
        print('  neprovedene: ' + ' '.join('$%04X' % a for a in missing))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--scenario')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--jobs', type=int, default=6)
    ap.add_argument('--out', default=os.path.join(L.ROOT, 'build', 'trace'))
    args = ap.parse_args()
    if args.list:
        print('\n'.join(SCENARIOS))
        return
    os.makedirs(args.out, exist_ok=True)
    names = [args.scenario] if args.scenario else list(SCENARIOS)
    map_path = os.path.join(L.ROOT, 'build', 'coverage', 'sound.map')
    executed = set()
    if args.scenario and os.path.exists(map_path):
        executed = set(int(line.strip().lstrip('$'), 16) for line in open(map_path) if line.strip())
    jobs = [(name, args.out) for name in names]
    if len(jobs) > 1 and args.jobs > 1:
        with multiprocessing.Pool(min(args.jobs, len(jobs))) as pool:
            results = pool.map(record, jobs, 1)
    else:
        results = [record(job) for job in jobs]
    top = 0
    for name, line, done, noise_top in results:
        print(line)
        executed.update(done)
        top = max(top, noise_top)
    os.makedirs(os.path.dirname(map_path), exist_ok=True)
    with open(map_path, 'w') as f:
        f.write(''.join('$%04X\n' % a for a in sorted(executed)))
    print('sum vybuchu lodi cte ROM nejdal do $%04X' % top)
    coverage(executed)


if __name__ == '__main__':
    main()
