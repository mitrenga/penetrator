// begin code

/**
 * The original's fireworks (`$A550`) — the show it puts on before its title
 * and after the store of bombs is destroyed — as a free rewrite over a ZX
 * video memory of its own, out of data/fireworks.json
 * (tools/dumpfireworks.py).
 *
 * ★ What the original does, a round at a time (`$A57A`):
 *
 * - **eight rockets** (`$A877`). An idle one is launched (`$AA31`) from the
 *   bottom centre along one of eleven paths picked by chance, in one of six
 *   colours. Its head is a cross of five pixels, erased and drawn a step on
 *   every round; where the head was, one pixel of trail is left, and a tail
 *   three steps behind wipes the trail again. At the end of the path the
 *   rocket bursts into up to eight sparks and its tail runs two steps more.
 * - **fifty sparks** (`$A807`): the same cross, each along one of eight
 *   paths, the eight of one burst in the eight directions.
 * - a **path** is pairs of bytes — steps, flags. Bits 0-2 of the flags are
 *   the direction, bits 3-5 how many times the pair is run (less one) and
 *   bits 6-7 the direction of the last step of each run; steps of nought end
 *   the path.
 * - everything is a pixel set or reset in the bitmap, and a set pixel puts
 *   the rocket's colour into the attribute of its cell. Nothing checks the
 *   edges: a position is an address of the video memory and a bit, and one
 *   that leaves the bitmap is written all the same (outside the 6912 bytes
 *   it lands in ROM or in memory that is not shown, and is dropped here).
 * - when the count of rounds runs out no more rockets are launched and the
 *   show is over once all rockets and all sparks are idle. A count of
 *   Infinity never runs out.
 *
 * ★ The original's generator (`$ABB5`) reads the ROM through a pointer and
 * a register its caller happens to hold; the rewrite draws from a seeded
 * generator of its own with the same reduction to 0..limit, and a tool
 * hands it the numbers the original drew (`randomFeed`).
 * tools/matchfireworks.mjs compares the whole video memory after every
 * round with the original's.
 *
 * ★ Kept as the original has them: a launched rocket draws its first cross
 * in the colour its slot had before (black for a slot never used), and the
 * tail of a burst rocket takes its count of runs from the wrong byte
 * (`$AA25` has `INC HL` for `INC DE`).
 *
 * No DOM here (R-001): the tools load this file under Node.
 */
export class Fireworks {

  /**
   * @param {Object} data - data/fireworks.json.
   * @param {Object} [options] - `{seed}`.
   */
  constructor(data, options) {
    options = options || {};
    this.data = data;
    var binary = atob(data.paths.bytes);
    this.pathsBase = data.paths.address;
    this.pathBytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      this.pathBytes[i] = binary.charCodeAt(i);
    }
    /** the video memory: 6144 bytes of bitmap and 768 of attributes */
    this.screen = new Uint8Array(6912);
    this.randomState = (options.seed || 0) >>> 0;
    /** tools: `[[limit, value], …]`, what the original drew */
    this.randomFeed = null;
    this.rockets = [];
    this.sparks = [];
    this.rounds = 0;
    this.idleRockets = 0;
    this.idleSparks = 0;
    this.finished = true;
    this.start(0);
  } // constructor

  /**
   * ★ `$A550`: the screen wiped, attributes and all, every rocket and spark
   * idle.
   * @param {number} rounds - The count of rounds (`HL`); Infinity for a
   *        show without an end.
   */
  start(rounds) {
    this.screen.fill(0);
    this.rockets = [];
    for (var i = 0; i < this.data.rocketCount; i++) {
      this.rockets.push({
        state: 0,                       // 0 idle; 4, 3, 2 the tail waits; 1 flying
        colour: 0,
        head: {hl: 0, c: 0}, headPath: 0, headRuns: 0, headSteps: 0,
        trail: {hl: 0, c: 0},           // where the head was a round ago
        tail: {hl: 0, c: 0}, tailPath: 0, tailRuns: 0, tailSteps: 0
      });
    }
    this.sparks = [];
    for (i = 0; i < this.data.sparkCount; i++) {
      this.sparks.push({at: {hl: 0, c: 0}, path: 0, runs: 0, steps: 0, colour: 0});
    }
    this.rounds = rounds;
    this.idleRockets = 0;
    this.idleSparks = 0;
    this.finished = false;
  } // start

  // ------------------------------------------------------------------ chance

  /**
   * ★ `$ABB5`: a number 0..limit — a byte with the limit taken off until it
   * fits (`$ABE1`). The byte is the rewrite's own.
   * @param {number} limit - 1-255.
   * @returns {number} 0..limit.
   */
  random(limit) {
    if (this.randomFeed) {
      var drawn = this.randomFeed.shift();
      if (!drawn || drawn[0] !== limit) {
        throw new Error('random('+limit+'): the original drew '+(drawn ? 'with a limit of '+drawn[0] : 'nothing'));
      }
      return drawn[1];
    }
    this.randomState = (Math.imul(this.randomState, 1103515245)+12345) >>> 0;
    var a = (this.randomState >>> 16) & 0xFF;
    while (a > limit) {
      a -= limit;
    }
    return a;
  } // random

  // ------------------------------------------------------------------ pixels

  /** a byte of the paths at its address in the original's memory */
  pathByte(address) {
    var offset = address-this.pathsBase;
    return offset >= 0 && offset < this.pathBytes.length ? this.pathBytes[offset] : 0;
  } // pathByte

  /** ★ `$AB0D`: a pixel line up */
  up(p) {
    var h = ((p.hl >> 8)-1) & 0xFF, l = p.hl & 0xFF;
    if ((h & 7) == 7) {
      var borrow = l < 0x20;
      l = (l-0x20) & 0xFF;
      if (!borrow) { h = (h+8) & 0xFF; }
    }
    p.hl = (h << 8) | l;
  } // up

  /** ★ `$AB1E`: a pixel line down */
  down(p) {
    var h = ((p.hl >> 8)+1) & 0xFF, l = p.hl & 0xFF;
    if ((h & 7) == 0) {
      var carry = l+0x20 > 0xFF;
      l = (l+0x20) & 0xFF;
      if (!carry) { h = (h-8) & 0xFF; }
    }
    p.hl = (h << 8) | l;
  } // down

  /** ★ `$AAFA`: a pixel left — only the low byte of the address moves */
  left(p) {
    var carry = p.c & 0x80;
    p.c = ((p.c << 1) | (p.c >> 7)) & 0xFF;
    if (carry) { p.hl = (p.hl & 0xFF00) | ((p.hl-1) & 0xFF); }
  } // left

  /** ★ `$AB08`: a pixel right */
  right(p) {
    var carry = p.c & 0x01;
    p.c = (p.c >> 1) | (carry << 7);
    if (carry) { p.hl = (p.hl & 0xFF00) | ((p.hl+1) & 0xFF); }
  } // right

  /**
   * ★ `$AAD9`: a step in one of eight directions — 0 up right, 1 down
   * right, 2 down left, 3 up left, 4 up, 5 right, 6 down, 7 left.
   */
  move(p, direction) {
    switch (direction) {
      case 0: this.up(p); this.right(p); break;
      case 1: this.down(p); this.right(p); break;
      case 2: this.down(p); this.left(p); break;
      case 3: this.up(p); this.left(p); break;
      case 4: this.up(p); break;
      case 5: this.right(p); break;
      case 6: this.down(p); break;
      case 7: this.left(p); break;
    }
  } // move

  /**
   * ★ `$AB9A` / `$AB87`: the colour into the attribute of the pixel's third
   * (`$58 + bits 3-4 of H`, the same low byte) and the pixel set.
   */
  set(p, colour) {
    var attribute = ((0x58+((p.hl >> 11) & 3)) << 8 | (p.hl & 0xFF))-0x4000;
    if (attribute < 0x1B00) {
      this.screen[attribute] = colour;
    }
    var offset = p.hl-0x4000;
    if (offset >= 0 && offset < 0x1B00) {
      this.screen[offset] |= p.c;
    }
  } // set

  /** ★ `$ABAD`: the pixel reset */
  reset(p) {
    var offset = p.hl-0x4000;
    if (offset >= 0 && offset < 0x1B00) {
      this.screen[offset] &= ~p.c;
    }
  } // reset

  /**
   * ★ `$AB2D` / `$AB69` / `$AB4B`: the cross of five pixels — the place, the
   * pixel above it, right of it, below it and left of it — set in a colour,
   * or reset when the colour is false. The place comes back where it was.
   */
  cross(p, colour) {
    var dot = colour === false ? () => this.reset(p) : () => this.set(p, colour);
    dot();
    this.up(p);
    dot();
    this.move(p, 1);
    dot();
    this.move(p, 2);
    dot();
    this.move(p, 3);
    dot();
    this.right(p);
  } // cross

  /** ★ bits 3-5 of a pair's flags: how many times the pair is run */
  runs(flags) {
    return ((flags >> 3) & 7)+1;
  } // runs

  // ----------------------------------------------------------------- rockets

  /**
   * ★ `$AA31`: an idle rocket is counted and, while there are rounds left,
   * launched.
   */
  launch(r) {
    this.idleRockets++;
    if (this.rounds-1 == 0) {
      return;
    }
    var path = this.data.rockets[this.random(this.data.pathLimit)];
    r.state = 4;
    r.headPath = path;
    r.tailPath = path;
    var p = {hl: this.data.start.address, c: this.data.start.mask};
    r.trail = {hl: p.hl, c: p.c};
    r.head = {hl: p.hl, c: p.c};
    r.tail = {hl: p.hl, c: p.c};
    // ★ in the colour the slot had before: the new one is drawn after it
    this.cross(p, r.colour);
    r.headSteps = r.tailSteps = this.pathByte(path);
    r.headRuns = r.tailRuns = this.runs(this.pathByte(path+1));
    r.colour = this.random(this.data.colourLimit)+this.data.colourBase;
  } // launch

  /**
   * ★ `$A8A5` / `$A9D7`: the pixel of the trail under the tail reset and the
   * tail a step on.
   * @param {Object} r - The rocket.
   * @param {boolean} burst - The rocket has burst (`$A9BC`): ★ the count of
   *        runs of the next pair is read from its first byte.
   */
  tailStep(r, burst) {
    var p = r.tail;
    this.reset(p);
    var flags = this.pathByte(r.tailPath+1);
    r.tailSteps = (r.tailSteps-1) & 0xFF;
    if (r.tailSteps != 0) {
      this.move(p, flags & 7);
      return;
    }
    r.tailSteps = this.pathByte(r.tailPath);
    this.move(p, flags >> 6);
    r.tailRuns = (r.tailRuns-1) & 0xFF;
    if (r.tailRuns != 0) {
      return;
    }
    r.tailPath += 2;
    r.tailSteps = this.pathByte(r.tailPath);
    r.tailRuns = this.runs(this.pathByte(burst ? r.tailPath : r.tailPath+1));
  } // tailStep

  /** ★ `$A877`: a round of one rocket */
  rocketStep(r) {
    if (r.state == 0) {
      return;
    }
    if (r.headSteps == 0) {
      // $A9BC: burst — three rounds more, the tail going on in two of them
      r.state++;
      if (r.state == 4) {
        r.state = 0;
        return;
      }
      this.cross({hl: r.head.hl, c: r.head.c}, false);
      this.tailStep(r, true);
      return;
    }
    var p = r.head;
    this.cross(p, false);
    var was = {hl: p.hl, c: p.c};
    this.set(r.trail, r.colour);
    r.state--;
    if (r.state == 0) {
      r.state = 1;
      this.tailStep(r, false);
    }
    r.trail = was;
    var flags = this.pathByte(r.headPath+1);
    r.headSteps = (r.headSteps-1) & 0xFF;
    if (r.headSteps != 0) {
      this.move(p, flags & 7);
      this.cross(p, r.colour);
      return;
    }
    r.headSteps = this.pathByte(r.headPath);
    this.move(p, flags >> 6);
    this.cross(p, r.colour);
    r.headRuns = (r.headRuns-1) & 0xFF;
    if (r.headRuns != 0) {
      return;
    }
    r.headPath += 2;
    r.headSteps = this.pathByte(r.headPath);
    r.headRuns = this.runs(this.pathByte(r.headPath+1));
    if (r.headSteps == 0) {
      this.burst(r);
    }
  } // rocketStep

  /**
   * ★ `$A963`: the end of the path — the free sparks, eight at most, start
   * from the head, each along the next of the sparks' paths.
   */
  burst(r) {
    var p = r.head;
    var left = this.data.sparks.length;
    var slots = this.data.sparkSlots;
    var index = 0, next = 0;
    while (true) {
      while (this.sparks[index].steps != 0) {
        index++;
        if (--slots == 0) {
          return;
        }
      }
      var s = this.sparks[index];
      s.colour = r.colour;
      this.cross(p, r.colour);
      s.at = {hl: p.hl, c: p.c};
      s.path = this.data.sparks[next++];
      s.steps = this.pathByte(s.path);
      s.runs = this.runs(this.pathByte(s.path+1));
      index++;
      if (--slots == 0 || --left == 0) {
        return;
      }
    }
  } // burst

  // ------------------------------------------------------------------ sparks

  /** ★ `$A807`: a round of one spark */
  sparkStep(s) {
    if (s.steps == 0) {
      this.idleSparks++;
      return;
    }
    var p = s.at;
    this.cross(p, false);
    var flags = this.pathByte(s.path+1);
    s.steps = (s.steps-1) & 0xFF;
    if (s.steps != 0) {
      this.move(p, flags & 7);
      this.cross(p, s.colour);
      return;
    }
    s.steps = this.pathByte(s.path);
    this.move(p, flags >> 6);
    this.cross(p, s.colour);
    s.runs = (s.runs-1) & 0xFF;
    if (s.runs != 0) {
      return;
    }
    s.path += 2;
    s.steps = this.pathByte(s.path);
    if (s.steps == 0) {
      // the end of the path: the spark goes out
      this.cross(p, false);
      return;
    }
    s.runs = this.runs(this.pathByte(s.path+1));
  } // sparkStep

  // ------------------------------------------------------------------- round

  /**
   * ★ `$A57A`: one round — the eight rockets, then the fifty sparks.
   * @returns {boolean} False when the show is over (`$A5CA`).
   */
  round() {
    if (this.finished) {
      return false;
    }
    this.idleRockets = 0;
    for (var i = 0; i < this.rockets.length; i++) {
      var r = this.rockets[i];
      if (r.state == 0) {
        this.launch(r);
      }
      this.rocketStep(r);
    }
    this.idleSparks = 0;
    for (i = 0; i < this.sparks.length; i++) {
      this.sparkStep(this.sparks[i]);
    }
    this.rounds--;
    if (this.rounds != 0) {
      return true;
    }
    this.rounds = 1;
    if (this.idleRockets == this.rockets.length && this.idleSparks == this.sparks.length) {
      this.finished = true;
      return false;
    }
    return true;
  } // round

} // Fireworks

/**
 * ★ A round of the original takes 49 000 to 171 000 T states by what there
 * is to draw, 90 000 to 94 000 on average over a show of 1000 rounds
 * (tools/tracefireworks.py) — 26 ms.
 */
Fireworks.ROUND_MS = 26;
