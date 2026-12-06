// classic script (importScripts): no import, no export — R-001.
// Needs LandscapeRenderer (landscapeRenderer.js) loaded before it.
// begin code

/**
 * Penetrator's game: its state, the start of a game and of a ship, and one
 * pass of the main loop.
 *
 * A free rewrite (the operator, 2026-12-06) — the state is named, the
 * landscape is three arrays of its columns, the things in flight are
 * objects. What is the original's is what the rules do and in which order
 * (★, with the address of the routine; sources/docs/disasm_notes.md §3,
 * §4, §4a). The slips of the original that show are kept and marked.
 *
 * **M4: a whole game.** A pass is the whole pass of the original's main
 * loop `$8902`: the row of the danger, the ship in two half steps, the
 * flight of the rockets and of what stage 4 releases, the keys, the shots
 * and the bombs, the step of the landscape, the blasts, the collisions — of
 * the ship, the shots and the bombs with whatever is on the screen —, the
 * things on the ground and in flight that were hit, the score, the end of a
 * stage, the loss of a ship. Four times a pass the original calls its
 * sound, which counts down what the game sets for it (`soundStep` — the
 * state only; the pulses are M6).
 *
 * **Between two ships the original leaves its main loop** — `P L A Y E R  n`
 * before each ship of a game, `BONUS POINTS` after the depot, a tune after
 * a mission, `GAME  OVER` after the last ship. Here a pass that ends that
 * way leaves the game in an `interlude`: `showInterlude()` draws its screen
 * and `resume()` goes on with the next ship. How long an interlude stands
 * is the worker's business. ? Not here: the fireworks after the depot, the
 * second player, the table of the five best, the demonstration game.
 *
 * ★ **The collisions read the screen.** Everything is XORed in, so a sprite
 * that something was drawn across has lost pixels: that is a hit
 * (LandscapeRenderer.collides). The order of the drawing is therefore the
 * order of the original, routine by routine.
 *
 * ★ **The landscape does not scroll.** It is a line: the floor and the
 * ceiling by columns of 4 px. Every pass the 64 columns on the screen are
 * XORed out and in one column further, and a rocket or a radar on the
 * ground moves by one XOR of a phase that is the difference of its two
 * places. The step is not only a picture: a radar that leaves the screen
 * raises the danger, a rocket near the ship is launched.
 *
 * **Chance.** The original's generator reads the whole of its memory and
 * cannot be had without it; the game draws from a seeded generator of its
 * own with the original's thresholds (ZADANI chap. 10). The tools hand over
 * the numbers the original drew (`randomFeed`), so tools/matchlandscape.mjs
 * compares the video memory and the state after every pass of the
 * original.
 *
 * A classic script (no import/export).
 */
class PenetratorLogic extends LandscapeRenderer {

  /**
   * @param {Object} data - `{landscape, sprites, panel, global}`: the files
   *        of data/.
   * @param {Uint8Array|number[]} font - The ROM's font, characters 32-127.
   * @param {Object} [options] - `{lives, delay, seed}` instead of the
   *        defaults of data/global.json.
   */
  constructor(data, font, options) {
    super(data.sprites, font);
    options = options || {};
    var landscape = data.landscape;
    var segment = landscape.segments[0];
    var binary = atob(segment.bytes);
    var columns = landscape.columns;
    // ★ a column: its flags — bits 0-1 the object on the floor (1 a radar,
    // 2 a rocket), bit 2 the object gone, bit 6 the border of a stage,
    // bit 7 the end of the landscape — and the heights of the floor and of
    // the ceiling (8 = no ceiling). The flags change as the game goes.
    this.flags = new Uint8Array(columns);
    this.floor = new Uint8Array(columns);
    this.ceiling = new Uint8Array(columns);
    for (var i = 0; i < columns; i++) {
      this.flags[i] = binary.charCodeAt(3*i);
      this.floor[i] = binary.charCodeAt(3*i+1);
      this.ceiling[i] = binary.charCodeAt(3*i+2);
    }
    var column = (address) => (address-segment.address)/landscape.columnBytes;
    this.starts = {
      game: column(landscape.stages.game),
      training: landscape.stages.training.map(column),
      round: column(landscape.stages.roundStart),
      wayBack: column(landscape.stages.wayBackStart)
    };
    // the last column with bit 7: the end of the way there
    this.endColumn = Math.max.apply(null, landscape.boundaries.end);
    this.texts = {};
    Object.keys(data.panel.texts).forEach((name) => {
      this.texts[name] = data.panel.texts[name].text;
    });
    this.colours = data.panel.colours.stages;
    var global = data.global || {};
    this.startLives = options.lives === undefined ? global.lives : options.lives;
    this.startDelay = options.delay === undefined ? global.delay : options.delay;
    // the developer's `?devImmortal=1`: nothing blows the ship up. The
    // original has no such thing.
    this.immortal = !!options.immortal;
    // ★ `BONUS POINTS`: glyphs of nine rows, drawn 1, 2, 4 and 8 times as big
    this.bonus = data.panel.bonus || null;
    if (this.bonus) {
      var glyphs = atob(this.bonus.segments[0].bytes);
      this.bonusGlyph = (address) => {
        var rows = [];
        for (var n = 0; n < this.bonus.rows; n++) {
          rows.push(glyphs.charCodeAt(address-this.bonus.segments[0].address+n));
        }
        return rows;
      };
    }

    // ---- the state of a player (★ the record `$B76C`, 17 bytes)
    this.lives = 0;                 // 0 = the training
    this.stage = 1;
    this.checkpoint = 0;            // the column a ship starts from
    this.checkpointDanger = 0;
    this.wayBack = false;
    // ★ `($B772)`: six characters, spaces before the first digit
    this.digits = [0x20, 0x20, 0x20, 0x20, 0x20, 0x30];
    this.player = '1';
    this.depots = 1;                // ★ `($B779)`: which depot comes next (n × 1000)
    this.delay = 0;                 // ★ `($B77A)`: the pace, less after a mission
    this.dangerStep = 1;            // ★ `($B77C)`: what a radar that got away costs

    // ---- the state of a ship
    this.position = 0;              // ★ `($B76A)`: the column at the left edge
    this.danger = 0;                // ★ `($B7D2)`: 0-100
    this.alert = 0;                 // ★ `($B7D3)`: the blinking of RED ALERT
    this.keys = 0;                  // ★ `($B7A3)`
    this.depot = 0;                 // ★ `($B97C)`: counts down in stage 5
    this.launched = 0;              // ★ `($B978)`: 8 when a rocket goes (the sound, M6)
    this.fired = 0;                 // ★ `($B977)`: `$80` when a shot goes (the sound, M6)
    this.blast = 0;                 // ★ `($B979)`: `$10` when a thing blows up (M6)
    this.explosion = 0;             // ★ `($B7A5)`: `$1F` when the ship is hit, down to 0
    this.thrustTurn = 0;            // ★ `($B7A2)`: 2 and 1 in turns — when a held key becomes thrust
    // The remake's own controls (readKeys): the right key only moves the
    // ship and the shot has a key of its own. False is the original's one
    // key for both, which is what the tools measure.
    this.separateFire = !!(options && options.separateFire);
    this.fireHeld = false;          // the fire key in the pass before
    this.steered = 0;               // ★ `($B7A4)`: the keys as the ship's move left them
    this.shotWait = 0;              // ★ `($B7A9)`: passes until the next shot
    // the drive-in of the landscape at a ship's start (gameScreen): who is
    // called after each of its drawings, and what the drawings took
    this.driveIn = null;
    this.firstCosts = [];
    this.firstCost = 0;
    this.bombWait = 0;              // ★ `($B7AA)`: passes until the next bomb
    // ★ `($B97A)`: where the noise of the ship's blast is read from — the
    // original reads its ROM from `$0400` on (the sound, M6)
    this.noise = 0x0400;
    // the calls of the sound in the last pass, in order: `{kind, border, …}`
    // (soundStep; BeeperSound.call makes the writes to the speaker of them)
    this.sounds = [];
    // What the game waits in between two ships: null while it is played,
    // 'player' (`P L A Y E R  n` before a ship), 'bonus' (the depot is
    // destroyed), 'mission' (the way back is over) or 'over' (the last ship
    // is gone). See showInterlude() and resume().
    this.interlude = null;
    this.ship = {phase: 0, cell: 0, y: 0, table: this.sprites.ship};
    // ★ the two bombs (`$B7C4`, `$B7CB`): `state` 0 free, `$0C` down to 1
    // the passes of its fall, `$FF` hit; `sound` is the sound's (M6)
    this.bombs = [0, 1].map(() => ({state: 0, phase: 0, cell: 0, y: 0, table: this.sprites.bombs[0], sound: 0}));
    // ★ the store of stage 5 (`$CCCF`): a copy of the template for each
    // ship (startPosition) — before the first ship there is none
    this.store = [];
    // ★ three lists of things (`$B85B`, `$B8D4`, `$B925`): the shots (type
    // 1 a whole cell, 2 half a cell on; bit 7: it hit something), the
    // things in flight — launched rockets and what stage 4 releases — and
    // the blasts (the type counts down from `$10`). A slot with type 0 is
    // free.
    this.lists = data.panel.lists.map((list) => {
      var slots = [];
      for (var n = 0; n < list.records; n++) {
        slots.push({type: 0, phase: 0, cell: 0, y: 0, table: null, state: [0, 0]});
      }
      return slots;
    });
    this.shots = this.lists[0];
    this.flying = this.lists[1];
    this.blasts = this.lists[2];

    // what the last pass did to the picture, for a display that moves the
    // landscape between two passes: -1 the landscape went a column left,
    // 0 it stood or the whole screen was drawn anew. ★ On the way back it
    // goes left as well — the columns are read backwards, the picture moves
    // the same way (tools/runsmooth.mjs checks the direction)
    this.moved = 0;

    // ---- chance
    this.randomState = (options.seed || 0) >>> 0;
    // the tools: `[[limit, result], …]` as the original drew them
    this.randomFeed = null;
  } // constructor

  // ------------------------------------------------------------------ chance

  /**
   * ★ `$96B1` (`$96AF` with a limit of 100): a number 0..limit. The
   * original takes a byte and takes the limit off it until it fits — which
   * favours the low numbers and never gives 0 for a byte that is not 0;
   * that shape is kept. The byte itself is the game's own (the original's
   * comes out of its whole memory).
   * @param {number} limit - 0-255.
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
    if (limit === 0) {
      // ★ the original never comes back from a limit of nought (`$96EA`)
      return 0;
    }
    while (a > limit) {
      a -= limit;
    }
    return a;
  } // random

  /** ★ `$8CE1`: the first free slot of a list; null when it is full. */
  freeSlot(list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].type === 0) {
        return list[i];
      }
    }
    // ★ the original gives the address past its list here and the caller
    // writes there — a full list of the things in flight overwrites the
    // count and the first record of the list of blasts (measured in M5:
    // tools/traceentities.py, `full1` and `full4`). No play reaches it;
    // the game leaves the thing out (ZADANI chap. 10/3).
    return null;
  } // freeSlot

  /**
   * tools/matchlandscape.mjs (M2), where nothing but the landscape moves:
   * the list of the things in flight emptied, the picture left as it is.
   */
  clearFlying() {
    this.flying.forEach((slot) => {
      slot.type = 0;
    });
  } // clearFlying

  /**
   * The pass of M3 (physicsPass), which flies nothing: at the end of its
   * pass a thing in `flying` goes the way the original takes one that has
   * left the screen (`$9533`) — XORed out and its slot freed.
   */
  removeFlying() {
    this.flying.forEach((slot) => {
      if (slot.type !== 0) {
        this.drawSprite(slot, 0, true);
        slot.type = 0;
      }
    });
  } // removeFlying

  /** the score as a number */
  get score() {
    return parseInt(String.fromCharCode.apply(null, this.digits), 10) || 0;
  } // score

  // ------------------------------------------------------------------- start

  /**
   * ★ `$818E`, `$8139`: a game of one player. ★ The original shows
   * `P L A Y E R  1` before the first ship as before every other (`$8844`),
   * so the game starts in the interlude 'player': showInterlude(), then
   * resume() starts the ship.
   */
  newGame() {
    this.lives = this.startLives;
    this.stage = 1;
    this.checkpoint = this.starts.game;
    this.startRecord();
    this.interlude = 'player';
  } // newGame

  /**
   * ★ `$80D9`: the training — ships without a limit from the start of a
   * stage. The original's text offers 1-4, its code takes 5 as well.
   * @param {number} stage - 1-5.
   */
  training(stage) {
    this.lives = 0;
    this.stage = stage;
    this.checkpoint = this.starts.training[stage-1];
    this.startRecord();
    this.play();
  } // training

  /** ★ `$818E`: the record of a player at the start. */
  startRecord() {
    this.checkpointDanger = 0;
    this.wayBack = false;
    this.digits = [0x20, 0x20, 0x20, 0x20, 0x20, 0x30];
    this.player = '1';
    this.depots = 1;
    this.dangerStep = 1;
    this.delay = this.startDelay;
    this.paper = 0;
    this.interlude = null;
  } // startRecord

  // -------------------------------------------------------------- interludes

  /**
   * The screen of the interlude the game is in:
   *
   * - 'player' — ★ `$8844`: black, `P L A Y E R  n` in white. The original
   *   plays a tune to it (`$A37D`, M6).
   * - 'bonus' — ★ `$A138`: `BONUS` / `POINTS` / the bonus / `WOW` in letters
   *   of four sizes, flashing white on black. ★ Before it the original
   *   blinks the colours of the whole screen 400 times (blinkAttributes)
   *   and lets off its fireworks (`$A550`; ? not here), which leave the
   *   screen wiped; after it a tune (`$A382`).
   * - 'over' — ★ `$83E7`: `GAME  OVER` across the game screen, and a tune
   *   (`$A378`). ? The table of the five best that follows is the remake's
   *   hall of fame instead.
   * - 'mission' — ★ `$8A26`: nothing is drawn; the game screen stands while
   *   the tune plays (`$A382`).
   */
  showInterlude() {
    this.redrawn = true;
    this.moved = 0;
    switch (this.interlude) {
      case 'player':
        this.paper = 0;
        this.screen.fill(7, 6144, 6912);
        this.clearBitmap();
        this.putChar(this.player.charCodeAt(0), this.print(this.texts.player, 0x4808));
        break;
      case 'bonus':
        this.bonusScreen();
        break;
      case 'over':
        this.print(this.texts.gameOver, 0x4080);
        break;
    }
  } // showInterlude

  /**
   * The game goes on after its interlude: the next ship (`$8886`), or the
   * turn after the depot and after a mission (`$8A29`).
   */
  resume() {
    var interlude = this.interlude;
    this.interlude = null;
    switch (interlude) {
      case 'player':
        this.play();
        break;
      case 'bonus':
      case 'mission':
        this.turn();
        break;
      default:
        this.interlude = interlude;
        throw new Error('resume(): nothing to go on with ('+interlude+')');
    }
  } // resume

  /**
   * ★ `$A107`: the blinking after the depot — 400 times the border takes
   * the next of the eight colours and the attributes of the whole screen
   * are filled with it as ink on the paper of its complement. The fill
   * (`LDIR`) takes about as long as the screen takes to draw 72 lines, so
   * what a television shows is bands of the colours running over the
   * picture. This gives the attributes as the beam meets them in one
   * frame: the cell `index` at `time`.
   * @param {number} time - T-states since the blinking began.
   * @param {number} index - The cell, 0-767.
   * @returns {number} The attribute, or -1: not written yet.
   */
  static blinkAttribute(time, index) {
    var turn = Math.floor((time-PenetratorLogic.BLINK.first-PenetratorLogic.BLINK.cell*index)/PenetratorLogic.BLINK.turn);
    if (turn < 0) {
      return -1;
    }
    var colour = Math.min(turn, PenetratorLogic.BLINK.turns-1) & 7;
    return ((colour ^ 7) << 3) | colour;
  } // blinkAttribute

  /**
   * The blinking as one frame of a television shows it: the attributes of
   * every cell at the moment the beam draws its row.
   * @param {number} time - T-states since the blinking began, at the top of
   *        the frame.
   * @returns {number} The border at that moment.
   */
  blinkFrame(time) {
    this.redrawn = true;
    this.moved = 0;
    for (var row = 0; row < 24; row++) {
      // ★ the first line of the picture is drawn 14 336 T into the frame,
      // a line takes 224 T
      var at = time+14336+row*8*224;
      for (var cell = 0; cell < 32; cell++) {
        var attribute = PenetratorLogic.blinkAttribute(at, row*32+cell);
        if (attribute >= 0) {
          this.screen[6144+row*32+cell] = attribute;
        }
      }
    }
    return PenetratorLogic.blinkBorder(time);
  } // blinkFrame

  /**
   * ★ `$A10C` / `$A12F`: the border of the blinking — the colour of the
   * turn, black when the blinking is over.
   * @param {number} time - T-states since the blinking began.
   * @returns {number} 0-7.
   */
  static blinkBorder(time) {
    var turn = Math.floor(time/PenetratorLogic.BLINK.turn);
    return turn >= PenetratorLogic.BLINK.turns ? 0 : turn & 7;
  } // blinkBorder

  /**
   * ★ `$A138`-`$A229`: the screen of the bonus. The number is the depot's
   * — the count of the depots is already one on —, with three noughts
   * after it; ★ its tens are left out when they are nought, even after
   * hundreds.
   */
  bonusScreen() {
    var bonus = this.bonus;
    // ★ the fireworks start by wiping the whole video memory (`$A553`)
    this.clearBitmap();
    this.screen.fill(bonus.attribute, 6144, 6912);
    bonus.letters.forEach((letter) => {
      this.bigGlyph(letter.glyph, letter.address, letter.scale);
    });
    var number = bonus.number;
    var n = (this.depots-1) & 0xFF;
    var hundreds = Math.floor(n/100), tens = Math.floor(n%100/10);
    if (hundreds !== 0) {
      this.bigGlyph(bonus.digits+bonus.rows*hundreds, number.hundreds, number.scale);
    }
    if (tens !== 0) {
      this.bigGlyph(bonus.digits+bonus.rows*tens, number.tens, number.scale);
    }
    this.bigGlyph(bonus.digits+bonus.rows*(n%10), number.units, number.scale);
    number.zeros.forEach((address) => {
      this.bigGlyph(bonus.digits, address, number.scale);
    });
  } // bonusScreen

  /**
   * ★ `$A245` with one of `$A262`, `$A265`, `$A289`, `$A2AF`: a glyph of
   * nine rows written (not XORed) `scale` times as big — every pixel a
   * square of `scale` pixels.
   * @param {number} glyph - The address of the glyph in the original.
   * @param {number} address - The top left byte in the bitmap.
   * @param {number} scale - 1, 2, 4 or 8.
   */
  bigGlyph(glyph, address, scale) {
    var rows = this.bonusGlyph(glyph);
    for (var n = 0; n < rows.length; n++) {
      // the row as `scale` bytes
      var bytes = [];
      var value = 0, count = 0;
      for (var bit = 0; bit < 8; bit++) {
        for (var k = 0; k < scale; k++) {
          value = (value << 1) | ((rows[n] >> (7-bit)) & 1);
          if (++count === 8) {
            bytes.push(value);
            value = 0;
            count = 0;
          }
        }
      }
      for (var line = 0; line < scale; line++) {
        for (var i = 0; i < bytes.length; i++) {
          this.put((address & 0xFF00) | ((address+i) & 0xFF), bytes[i]);
        }
        address = LandscapeRenderer.rowDown(address);
      }
    }
  } // bigGlyph

  /** ★ `$8886`: a ship from the start (`$8B1B`: what a new ship resets). */
  play() {
    this.thrustTurn = 1;
    this.shotWait = 2;
    this.bombWait = 3;
    this.alert = 0;
    this.bombs[0].state = 0;
    this.bombs[1].state = 0;
    this.keys = 0;
    this.explosion = 0;
    this.shipStart();
  } // play

  /**
   * ★ `$8889`: the ship at the start of its stage — the colours, the game
   * screen and the ship on it.
   */
  shipStart() {
    this.keys = 0;
    this.fired = 0;
    this.bombs[0].sound = 0;
    this.bombs[1].sound = 0;
    this.launched = 0;
    this.blast = 0;
    this.noise = 0x0400;
    this.position = this.checkpoint;
    this.startPosition();
    this.stageColours();
    this.gameScreen(this.driveIn || undefined);
    this.position--;
    this.drawSprite(this.ship);
    this.attributes(this.ship);
    this.dangerRow();
  } // shipStart

  /**
   * ★ `$8B3B`: the start of a ship — the danger of the checkpoint, the ship
   * in cell 10 four pixels above the highest floor of ten columns, the
   * lists emptied.
   */
  startPosition() {
    this.store = this.storeTemplate.map((part) => Object.assign({}, part));
    this.depot = 0x32;
    this.danger = this.checkpointDanger;
    var first = this.position+(this.wayBack ? -9 : 9);
    var top = 0xFF;
    for (var i = 0; i < 10; i++) {
      top = Math.min(top, this.floor[first+i]);
    }
    this.ship.phase = 0;
    this.ship.cell = 10;
    this.ship.y = ((top-4) & 0xFF) & 0xFE;
    this.ship.table = this.sprites.ship;
    this.bombs[0].state = 0;
    this.bombs[1].state = 0;
    this.lists.forEach((list) => {
      list.forEach((slot) => {
        slot.type = 0;
      });
    });
  } // startPosition

  // ------------------------------------------------------------------- panel

  /**
   * ★ `$8A56`: the colours of the stage — the paper and the border, the
   * inks of the ship, the shots, the rockets and the radars, the two rows
   * of the panel and the play area.
   */
  stageColours() {
    var colours = this.colours[this.stage-1];
    this.paper = colours.paper;
    this.border = colours.border;
    this.sprites.ship.attribute = colours.ship;
    this.sprites.bombs.forEach((table) => {
      table.attribute = colours.shots;
    });
    this.sprites.rocketLeft.attribute = colours.landscape;
    this.sprites.rocketRight.attribute = colours.landscape;
    this.sprites.radars.forEach((table) => {
      table.attribute = colours.radars;
    });
    var panel = (colours.panel & 7) | this.paper;
    this.screen.fill(panel, 6144, 6144+32);
    this.screen.fill(panel, 6144+23*32, 6912);
    this.screen.fill(colours.landscape | this.paper, 6144+32, 6144+23*32);
  } // stageColours

  /** the right end of row 23: `Ships   n`, or ` Trainer ` in the training */
  shipsText() {
    if (this.lives === 0) {
      return this.texts.trainer;
    }
    return this.texts.ships+String(this.lives).padStart(3, ' ');
  } // shipsText

  /**
   * ★ `$965E`: the row of the danger — the place of ` RED ALERT ` wiped,
   * the dotted gauge (a dot for every two of the danger) and, from 64 up,
   * ` RED ALERT ` for three passes of six.
   */
  dangerRow() {
    this.print(this.texts.dangerClear, 0x50E8);
    var half = (this.danger >> 1) & 0x7F;
    if (half === 0) {
      return;
    }
    var address = 0x54E6;
    for (var i = (half >> 2) & 0x1F; i > 0; i--) {
      this.put(address, 0x55);
      address++;
    }
    var rest = half & 3;
    if (rest !== 0) {
      this.screen[address-0x4000] |= [0, 0x40, 0x50, 0x54][rest];
    }
    if (half < 0x20) {
      return;
    }
    this.alert++;
    if (this.alert === 6) {
      this.alert = 0;
    }
    if (this.alert >= 3) {
      this.print(this.texts.redAlert, 0x50E8);
    }
  } // dangerRow

  /**
   * ★ `$9DE0`: the game screen — the two rows of the panel and the
   * landscape of the 64 columns from the position. ★ The original lets the
   * landscape **slide in from the right**: 64 times it draws the first
   * columns at the right edge, waits and XORs them out again, each time
   * half a cell further left; the last drawing stays. The objects of those
   * columns are marked gone — they are not on the first screen.
   *
   * `firstCosts` is what each of the drawings shown took, in T states: the
   * 64 of the slide and the last one. It is a **model**, not a count of
   * instructions — fitted to the original's `$9E57` measured from 24 places
   * of the landscape both ways (within 0.1 ms a drawing, 0.4 % a slide).
   * @param {function()} [onStep] - Called after each drawing the original
   *        shows for a moment (and after the last).
   */
  gameScreen(onStep) {
    this.firstCosts = [];
    this.clearBitmap();
    this.redrawn = true;
    var row = this.texts.statusRow;
    this.print(row, 0x4000);
    this.putChar(0x30+this.stage, 0x4006);
    this.putChar(this.player.charCodeAt(0), 0x4011);
    this.print(this.texts.dangerRow.slice(0, 23)+this.shipsText(), 0x50E0);
    this.print(String.fromCharCode.apply(null, this.digits), 0x401A);
    var mask = 0x0F, cell = 0x1F;
    this.scrolling = true;
    for (;;) {
      this.firstDraw(mask, cell);
      this.firstCosts.push(this.firstCost);
      if (onStep) {
        onStep();
      }
      this.firstDraw(mask, cell);
      mask ^= 0xFF;
      if (mask !== 0x0F) {
        continue;
      }
      if (cell === 0) {
        break;
      }
      cell--;
    }
    var column = this.firstDraw(0xF0, 0);
    this.firstCosts.push(this.firstCost);
    this.scrolling = false;
    if (onStep) {
      onStep();
    }
    if (!this.wayBack) {
      return;
    }
    // ★ `$9E41`, a slip of the original: on the way back the three columns
    // past the left edge were to be marked gone — but the mark lands in
    // their **floor**, which is 4 px lower from then on
    this.floor[column+1] |= 4;
    this.floor[column] |= 4;
    this.floor[column-1] |= 4;
    this.position++;
  } // gameScreen

  /**
   * ★ `$9E57`: the floor and then the ceiling of the columns from the
   * position, drawn from a cell and its half to the right edge.
   * @returns {number} The column after the last one drawn.
   */
  firstDraw(mask, cell) {
    this.firstCost = PenetratorLogic.FIRST_DRAW.call;
    this.firstPass(this.floor, true, mask, cell);
    return this.firstPass(this.ceiling, false, mask, cell);
  } // firstDraw

  /**
   * ★ `$9E68`: one line of `$9E57`. The pass of the floor marks the objects
   * of its columns gone.
   * @returns {number} The column after the last one drawn.
   */
  firstPass(heights, mark, mask, cell) {
    var step = this.wayBack ? -1 : 1;
    var column = this.position;
    var address = LandscapeRenderer.rowAddress(heights[column-step]) | cell;
    do {
      if (mark && (this.flags[column-step] & 3) !== 0) {
        this.flags[column-step] |= 4;
      }
      address = this.line(heights[column-step], heights[column], mask, address);
      var rows = Math.abs(heights[column-step]-heights[column]);
      var cost = PenetratorLogic.FIRST_DRAW;
      this.firstCost += rows !== 0 ? cost.slope+cost.row*rows
                        : (heights[column] === 8 ? cost.none : cost.flat);
      column += step;
      mask ^= 0xFF;
      if (mask === 0xF0) {
        address = LandscapeRenderer.nextCell(address);
        cell++;
      }
    } while (mask !== 0xF0 || (cell & 0x20) === 0);
    return column;
  } // firstPass

  // ---------------------------------------------------------------- the pass

  /**
   * ★ One pass of the main loop `$8902`, in the order of its calls
   * (`$8946`-`$89BF`).
   * @param {number} raw - The keys held: bit 7 the bomb, 6 thrust / shot,
   *        5 the brake, 4 down, 3 up; with `separateFire` bit 6 is thrust
   *        alone and bit 1 the fire key.
   * @returns {string} 'pass'; 'stage' when a new stage began; 'depot' when
   *          the depot was hit; 'mission' when the way back ended; 'lost'
   *          when a ship was lost; 'over' when it was the last. After
   *          'depot', 'mission', 'over' and a 'lost' of a game the game is
   *          in an `interlude` (showInterlude, resume); a 'lost' of the
   *          training has started the stage anew.
   */
  pass(raw) {
    return this.wholePass(raw, true);
  } // pass

  /**
   * The pass of M3 — without the sound and without the flight: what the
   * step of the landscape launches or releases is gone at the end of the
   * pass, and no interlude is waited for (tools/matchphysics.mjs, whose
   * records of the original are made that way).
   * @returns {string} As pass().
   */
  physicsPass(raw) {
    var outcome = this.wholePass(raw, false);
    if (this.interlude !== null && this.interlude !== 'over') {
      this.resume();
    }
    return outcome;
  } // physicsPass

  wholePass(raw, whole) {
    if (this.interlude !== null) {
      throw new Error('pass(): the game is in the interlude \''+this.interlude+'\'');
    }
    this.redrawn = false;
    this.moved = 0;
    this.sounds = [];
    if (whole) {
      this.soundStep();
    }
    this.dangerRow();
    if (this.shipStep(0)) {
      return this.shipLost();
    }
    this.buildStore();
    if (whole) {
      this.soundStep();
      this.fly();
    }
    this.readKeys(raw);
    if (whole) {
      this.soundStep();
    }
    this.moveShots();
    this.moveBombs();
    if (this.explosion === 0) {
      this.shipStep(1);
      this.moved = -1;
      this.scroll();
    }
    this.fireShot();
    this.moveShotsOn();
    this.dropBomb();
    this.bombsFall();
    if (whole) {
      this.soundStep();
    }
    this.drawBlasts();
    this.moveBlasts();
    this.shipCollision();
    this.shotsCollide();
    this.bombsCollide();
    this.flyingHits();
    if (this.groundHits()) {
      return 'depot';
    }
    this.drawBlasts();
    // ★ a ship that is blowing up does not end a stage (`$89BB`)
    var outcome = this.explosion === 0 ? this.stageEnd() : 'pass';
    if (!whole) {
      this.removeFlying();
    }
    if (this.redrawn) {
      this.moved = 0;
    }
    return outcome;
  } // wholePass

  /**
   * ★ `$A499`, four times a pass: the game's sound. One sound at a time, in
   * this order: a bomb falling (its byte ten down a call), a blast, a shot,
   * a rocket going up, the ship blowing up (its noise read 56 bytes on);
   * otherwise the hum of the engine. Here is what the call does to the
   * game's state, and **which sound it is** goes to `sounds` with what it
   * was made of — the pulses are BeeperSound.call's (beeperSound.js, M6).
   */
  soundStep() {
    var first = this.bombs[0], second = this.bombs[1];
    // ★ `($B7A6)`: the border goes out with every write of the speaker
    var sound = {kind: 'engine', border: this.border};
    if (first.sound !== 0 || second.sound !== 0) {
      sound.kind = 'bomb';
      sound.first = first.sound;
      sound.second = second.sound;
      if (first.sound !== 0) {
        first.sound = (first.sound-10) & 0xFF;
      }
      if (second.sound !== 0) {
        second.sound = (second.sound-10) & 0xFF;
      }
    } else if (this.blast !== 0) {
      sound.kind = 'blast';
      this.blast--;
    } else if (this.fired !== 0) {
      sound.kind = 'shot';
      sound.fired = this.fired;
      this.fired = (this.fired-0x10) & 0xFF;
    } else if (this.launched !== 0) {
      sound.kind = 'launch';
      this.launched--;
    } else if (this.explosion !== 0) {
      sound.kind = 'noise';
      sound.pointer = this.noise;
      this.noise = (this.noise+2*0x1C) & 0xFFFF;
    }
    this.sounds.push(sound);
  } // soundStep

  /**
   * The pass of M2 — the picture alone: the row of the danger, the step of
   * the landscape and the end of a stage (tools/matchlandscape.mjs).
   * @returns {string} 'pass', 'stage' or 'mission'.
   */
  scrollPass() {
    this.redrawn = false;
    this.dangerRow();
    this.scroll();
    var outcome = this.stageEnd();
    if (this.interlude !== null) {
      this.resume();                        // the mission is done: the turn at once
    }
    this.moved = this.redrawn ? 0 : -1;
    return outcome;
  } // scrollPass

  // -------------------------------------------------------------------- keys

  /**
   * ★ `$8BDB`: the keys of the pass into `keys` (`($B7A3)`) with the three
   * bits the original derives from the pass before. The right key is two
   * things: let go before it became thrust it is a **shot** (bit 1); held,
   * it becomes **thrust** (bit 0) on a pass where `thrustTurn` is 2 and
   * stays thrust until it is let go. The bomb key counts once when it goes
   * down (bit 2).
   *
   * With `separateFire` (the remake's controls) the right key is **only**
   * thrust, from the pass it goes down in, and never a shot; the shot is
   * the fire key — bit 1 of `raw` —, once each time it goes down.
   * @param {number} raw - Bits 7-3, and bit 1 the fire key of `separateFire`.
   */
  readKeys(raw) {
    this.thrustTurn--;
    if (this.thrustTurn === 0) {
      this.thrustTurn = 2;
    }
    var keys = raw & 0xF8;
    var before = this.keys;
    if (this.separateFire) {
      var fire = (raw & 0x02) !== 0;
      if (keys & 0x40) {
        keys |= 0x01;
      }
      if (fire && !this.fireHeld) {
        keys |= 0x02;
      }
      this.fireHeld = fire;
    } else if (keys & 0x40) {
      if ((before & 0x40) && ((before & 0x01) || this.thrustTurn === 2)) {
        keys |= 0x01;
      }
    } else if ((before & 0x40) && (before & 0x01) === 0) {
      keys |= 0x02;
      this.thrustTurn = 2;
    }
    if ((before & 0x80) === 0 && (keys & 0x80)) {
      keys |= 0x04;
    }
    this.keys = keys;
  } // readKeys

  // -------------------------------------------------------------------- ship

  /**
   * ★ `$8CF1`: where the keys take the ship. Sideways it goes half a cell,
   * and only in the first half step: thrust to the right as far as the
   * second half of cell 13, the brake to the left as far as cell 0. Up and
   * down it goes two rows in each half step; up as far as row 20, ★ down
   * with no limit but the landscape.
   * @param {number} half - 0 the first half step, 1 the second.
   * @returns {Object} `{phase, cell, y, moved}` — `moved`: bit 0 right,
   *          1 left, 2 down, 3 up.
   */
  shipMove(half) {
    var ship = this.ship;
    var keys = this.keys;
    var phase = ship.phase, cell = ship.cell, y = ship.y;
    var moved = 0;
    if (half === 0) {
      if (keys & 0x01) {
        if ((keys & 0x20) === 0) {          // ★ thrust and the brake: neither
          moved |= 1;
          phase = 5-phase;
          if (phase === 0) {
            cell++;
            if (cell === 0x0E) {
              moved &= ~1;
              cell--;
              phase = 5;
              keys &= ~0x01;
            }
          }
        }
      } else if (keys & 0x20) {
        moved |= 2;
        phase = 5-phase;
        if (phase === 5) {
          cell--;
          if (cell < 0) {
            moved &= ~2;
            cell++;
            phase = 0;
            keys &= ~0x20;
          }
        }
      }
    }
    this.steered = keys;
    if (keys & 0x10) {
      if ((keys & 0x08) === 0) {            // ★ up and down: neither
        moved |= 4;
        y = (y+2) & 0xFF;
      }
    } else if ((keys & 0x08) && y !== 20) {
      moved |= 8;
      y = (y-2) & 0xFF;
    }
    return {phase: phase, cell: cell, y: y, moved: moved};
  } // shipMove

  /**
   * ★ `$9EFE`: half a step of the ship. A ship that flies is moved by one
   * XOR of a phase that is the difference of its two places — which phase,
   * and drawn from which of the places, goes by the direction. A ship that
   * was hit is its blast: 31 passes through a ring of six tables, the first
   * four rows lower; when they are over, the ship is gone.
   * @param {number} half - 0 the first half step of the pass, 1 the second.
   * @returns {boolean} The ship is lost.
   */
  shipStep(half) {
    var ship = this.ship;
    if (this.explosion !== 0) {
      this.drawSprite(ship);
      if (this.explosion === 0x1F) {
        ship.table = this.sprites.shipBlast;
        ship.y = (ship.y+4) & 0xFF;
      }
      this.explosion--;
      if (this.explosion === 0) {
        return true;
      }
      this.drawSprite(ship);
      this.attributes(ship);
      return false;
    }
    var to = this.shipMove(half);
    var moved = to.moved;
    if (moved === 0) {
      this.attributes(ship);
      return false;
    }
    var right = moved & 1, left = moved & 2, down = moved & 4, up = moved & 8;
    if ((right && down) || (!right && up && left)) {
      // ★ `$9F93`, `$9F7B`: from the place between the two — the new row
      // and the old half cell, or the old row and the new half cell
      var phase = right ? to.phase : ship.phase;
      var cell = right ? to.cell : ship.cell;
      if (right) {
        ship.y = to.y;
      }
      ship.phase = 5-phase;
      ship.cell = ship.phase === 0 ? cell : cell-1;
    } else if (!right && !up) {
      // ★ `$9F86`: from where it comes to
      ship.phase = to.phase;
      ship.cell = to.cell;
      ship.y = to.y;
    }
    // ★ `$9F62`: otherwise from where it was
    this.drawSprite(ship, PenetratorLogic.SHIP_PHASE[moved]);
    ship.phase = to.phase;
    ship.cell = to.cell;
    ship.y = to.y;
    this.attributes(ship);
    return false;
  } // shipStep

  /** ★ `$8E20`: the ship is hit when anything lies across it. */
  shipCollision() {
    if (this.explosion === 0 && !this.immortal && this.collides(this.ship, false)) {
      this.explosion = 0x1F;
    }
  } // shipCollision

  /**
   * ★ `$9F46`: the ship is gone. The training has ships without a limit
   * and starts the stage anew (`$8889`). A game takes a ship and leaves
   * the main loop: with a ship left it goes by `P L A Y E R  n` (`$8844`)
   * to the next one (`$8886`), with none to `GAME  OVER` (`$83DD`).
   * @returns {string} 'lost', or 'over' with the last ship.
   */
  shipLost() {
    if (this.lives === 0) {
      this.shipStart();
      return 'lost';
    }
    this.lives--;
    if (this.lives === 0) {
      this.interlude = 'over';
      return 'over';
    }
    this.interlude = 'player';
    return 'lost';
  } // shipLost

  // ------------------------------------------------------------------- shots

  /**
   * ★ `$A0DC`: a shot XORed in — a whole cell, or the second half of one
   * and the first half of the next. It has no colour of its own.
   */
  drawShot(shot) {
    var address = LandscapeRenderer.rowAddress(shot.y) | shot.cell;
    if ((shot.type & 0x7F) === 1) {
      this.xor(address, 0xFF);
      return;
    }
    this.xor(address, 0x0F);
    address = LandscapeRenderer.nextCell(address);
    if ((address & 0x1F) !== 0) {
      this.xor(address, 0xF0);
    }
  } // drawShot

  /** ★ `$8F1C`: a shot is hit when one of its pixels is not on the screen. */
  shotHit(shot) {
    var address = LandscapeRenderer.rowAddress(shot.y) | shot.cell;
    if ((shot.type & 0x7F) === 1) {
      return this.peek(address) !== 0xFF;
    }
    var hit = (this.peek(address) & 0x0F) !== 0x0F;
    address = LandscapeRenderer.nextCell(address);
    if ((address & 0x1F) !== 0 && (this.peek(address) & 0xF0) !== 0xF0) {
      hit = true;
    }
    return hit;
  } // shotHit

  /**
   * half a cell on; a shot that leaves the screen on the right is gone
   * @returns {boolean} It is still there.
   */
  shotOn(shot) {
    var type = shot.type ^ 3;
    if (type !== 2) {
      if (shot.cell === 0x1F) {
        shot.type = 0;
        return false;
      }
      shot.cell++;
    }
    shot.type = type;
    return true;
  } // shotOn

  /**
   * ★ `$921F`: the shots, the first half cell of the pass. A shot that was
   * hit in the pass before goes.
   */
  moveShots() {
    this.shots.forEach((shot) => {
      if (shot.type === 0) {
        return;
      }
      this.drawShot(shot);
      if (shot.type & 0x80) {
        shot.type = 0;
        return;
      }
      if (this.shotOn(shot)) {
        this.drawShot(shot);
      }
    });
  } // moveShots

  /**
   * ★ `$925F`: the shots, the second half cell — after the step of the
   * landscape. A shot the landscape has run into stays where it is.
   */
  moveShotsOn() {
    this.shots.forEach((shot) => {
      if (shot.type === 0 || this.shotHit(shot)) {
        return;
      }
      this.drawShot(shot);
      if (this.shotOn(shot)) {
        this.drawShot(shot);
      }
    });
  } // moveShotsOn

  /**
   * ★ `$92A5`: a shot leaves the ship — three cells right of it and four
   * rows up — not sooner than three passes after the one before.
   *
   * ? With `separateFire` it is four passes (the operator, 2026-12-06). The
   * original fires when its key is let go, and a press and a release take
   * two passes, which do not meet the three: the player of the recording
   * has four passes between two shots most often and four shots a second
   * at the most. A key of its own would make three passes easy.
   */
  fireShot() {
    if (this.explosion !== 0) {
      return;
    }
    if (this.shotWait > 0) {
      this.shotWait--;
      return;
    }
    if ((this.keys & 0x02) === 0) {
      return;
    }
    this.shotWait = this.separateFire ? 3 : 2;
    var shot = {type: this.ship.phase === 0 ? 1 : 2, cell: this.ship.cell+3, y: (this.ship.y-4) & 0xFF};
    this.drawShot(shot);
    // ? the list has 15 slots and the original writes past a full one; the
    // shots never come to more than ten
    var slot = this.freeSlot(this.shots);
    if (slot) {
      slot.type = shot.type;
      slot.cell = shot.cell;
      slot.y = shot.y;
    }
    this.fired = 0x80;
  } // fireShot

  /** ★ `$8EFD`: the shots that were hit are marked; the next pass takes them. */
  shotsCollide() {
    this.shots.forEach((shot) => {
      if (shot.type !== 0 && this.shotHit(shot)) {
        shot.type |= 0x80;
      }
    });
  } // shotsCollide

  // ------------------------------------------------------------------- bombs

  /**
   * ★ `$92F1`: a bomb leaves the ship — one cell right of it and five rows
   * down — when the bomb key goes down, one of the two is free and four
   * passes are over since the one before.
   */
  dropBomb() {
    if (this.explosion !== 0) {
      return;
    }
    if (this.bombWait > 0) {
      this.bombWait--;
      return;
    }
    if ((this.keys & 0x04) === 0) {
      return;
    }
    this.bombWait = 3;
    var bomb = this.bombs[0].state === 0 ? this.bombs[0] : this.bombs[1];
    if (bomb.state !== 0) {
      return;
    }
    bomb.state = 0x0C;
    bomb.phase = this.ship.phase;
    bomb.cell = this.ship.cell+1;
    bomb.y = this.ship.y+5;
    bomb.table = this.sprites.bombs[0];
    bomb.sound = 0xF0;
    this.drawSprite(bomb);
    this.attributes(bomb);
  } // dropBomb

  /** ★ `$934C`: a bomb XORed out and its place freed. */
  removeBomb(bomb) {
    bomb.state = 0;
    bomb.sound = 0;
    this.drawSprite(bomb);
  } // removeBomb

  /**
   * ★ `$935C`: the bombs, the first step of the pass — two rows down and,
   * by `state`: five passes half a cell forward with the ship, six passes
   * straight down, then half a cell back each pass — with the landscape. A
   * bomb that was hit in the pass before goes; so does one at the left
   * edge.
   */
  moveBombs() {
    this.bombs.forEach((bomb) => {
      if (bomb.state === 0) {
        return;
      }
      if (bomb.state === 0xFF) {
        this.removeBomb(bomb);
        return;
      }
      var state = bomb.state-1, phase = bomb.phase, cell = bomb.cell, y = bomb.y+2;
      var add = 1;
      if (state === 0) {
        add = 4;
        state = 1;
        phase = 5-phase;
        if (phase === 5) {
          cell--;
        }
      } else if (state >= 7) {
        add = 3;
        phase = 5-phase;
        if (phase === 0) {
          cell++;
        }
        if (state === 7) {
          bomb.table = this.sprites.bombs[1];
        }
      }
      // ★ `$93C5`: the row under the screen as the original asks for it —
      // the high byte of its address `$58` — is never the row of a bomb,
      // which is on the odd rows: under the screen a bomb falls on into
      // the attributes. ? Below row 255 the original's bomb falls on
      // through its RAM; here it goes.
      if (y > 0xFF || (LandscapeRenderer.rowAddress(y) >> 8) === 0x58 || cell < 0) {
        this.removeBomb(bomb);
        return;
      }
      bomb.state = state;
      bomb.y = y;
      if (add !== 3) {
        bomb.phase = phase;
        bomb.cell = cell;
        this.drawSprite(bomb, add);
        this.attributes(bomb);
        return;
      }
      // ★ `$93E8`: forward — drawn from the half cell it comes from
      bomb.phase = 5-phase;
      bomb.cell = bomb.phase === 0 ? cell : cell-1;
      this.drawSprite(bomb, add);
      bomb.phase = phase;
      bomb.cell = cell;
      this.attributes(bomb);
      if (state === 7) {
        this.bombFall(bomb);
      }
    });
  } // moveBombs

  /** ★ `$9426`: two more rows down, unless something lies across the bomb. */
  bombFall(bomb) {
    if (this.collides(bomb, false)) {
      return;
    }
    if (bomb.y+2 > 0xFF) {
      return;                               // ? as in moveBombs
    }
    bomb.y += 2;
    this.drawSprite(bomb, 1);
    this.attributes(bomb);
  } // bombFall

  /** ★ `$9418`: the bombs, the second step of the pass. */
  bombsFall() {
    this.bombs.forEach((bomb) => {
      if (bomb.state !== 0) {
        this.bombFall(bomb);
      }
    });
  } // bombsFall

  /** ★ `$8F45`: a bomb with something across it is hit; the next pass takes it. */
  bombsCollide() {
    this.bombs.forEach((bomb) => {
      if (bomb.state !== 0 && this.collides(bomb, false)) {
        bomb.state = 0xFF;
      }
    });
  } // bombsCollide

  // ------------------------------------------------------------------ blasts

  /**
   * ★ `$8CC5`: the blasts XORed — twice a pass, out and in again, each
   * time with the next table of the ring and one off the count.
   */
  drawBlasts() {
    this.blasts.forEach((blast) => {
      if (blast.type !== 0) {
        this.drawSprite(blast, 0, true);
        blast.type--;
      }
    });
  } // drawBlasts

  /**
   * ★ `$8C99`: the blasts go with the landscape, half a cell a pass — not
   * while the ship is blowing up, when the landscape stands. One that
   * comes to the left edge is over.
   */
  moveBlasts() {
    if (this.explosion !== 0) {
      return;
    }
    this.blasts.forEach((blast) => {
      if (blast.type === 0) {
        return;
      }
      blast.phase = 5-blast.phase;
      if (blast.phase === 5) {
        PenetratorLogic.cellBefore(blast);
        if (blast.cell === 0x1F) {
          blast.type = 0;
        }
      }
    });
  } // moveBlasts

  /**
   * ★ The cell before as the original takes it — one off the low byte of
   * the address: before cell 0 comes cell 31 of the character row above.
   */
  static cellBefore(object) {
    var address = LandscapeRenderer.rowAddress(object.y) | object.cell;
    address = (address & 0xFF00) | ((address-1) & 0xFF);
    object.cell = address & 0x1F;
    object.y = LandscapeRenderer.rowOf(address);
  } // cellBefore

  /**
   * ★ `$9032`: a blast where a thing was hit — half a cell left of it, for
   * eight passes. ? The list has 10 slots and the original writes past a
   * full one; here the blast is left out.
   * @param {Object} thing - `{phase, cell, y}` of what was hit.
   * @param {number[]} state - The two bytes the original copies along.
   */
  newBlast(thing, state) {
    this.blast = 0x10;
    var slot = this.freeSlot(this.blasts);
    if (!slot) {
      return;
    }
    slot.type = 0x10;
    slot.phase = 5-thing.phase;
    slot.cell = thing.cell;
    slot.y = thing.y;
    if (slot.phase === 5) {
      PenetratorLogic.cellBefore(slot);
    }
    slot.table = this.sprites.blast;
    slot.state[0] = state[0];
    slot.state[1] = state[1];
  } // newBlast

  // -------------------------------------------------------------------- hits

  /**
   * ★ `$8DA3`: points — `amount` added to the digit `index` of the six,
   * with the carry as far as digit 1 (★ a carry out of the ten thousands
   * is lost: the score goes round at 100 000). ★ When the ten thousands
   * change there is a ship more — not in the training.
   */
  addScore(index, amount) {
    var digits = this.digits;
    var before = digits[1];
    var i;
    for (i = index+1; i < 6; i++) {
      if (digits[i] === 0x20) {
        digits[i] = 0x30;
      }
    }
    var carry = amount;
    for (i = index; i > 0; i--) {
      var digit = (digits[i] === 0x20 ? 0x30 : digits[i])+carry;
      digits[i] = digit;
      if (digit < 0x3A) {
        break;
      }
      carry = 0;
      do {
        digit -= 10;
        carry++;
      } while (digit >= 0x3A);
      digits[i] = digit;
    }
    this.print(String.fromCharCode.apply(null, digits), 0x401A);
    if (digits[1] !== before && this.lives !== 0) {
      this.lives = (this.lives+1) & 0xFF;
      this.print(String(this.lives).padStart(3, ' '), 0x50FD);
    }
  } // addScore

  /**
   * ★ `$91C8`: a thing in flight with something across it is hit — 100
   * points for what stage 4 releases, 50 for a rocket — and leaves a blast.
   */
  flyingHits() {
    this.flying.forEach((slot) => {
      if (slot.type === 0 || !this.collides(slot, true)) {
        return;
      }
      this.drawSprite(slot, 0, true);
      this.addScore(4, slot.type === 5 ? 10 : 5);
      slot.type = 0;
      this.newBlast(slot, slot.state);
    });
  } // flyingHits

  /**
   * ★ `$8F5D`: the rockets and radars on the ground — whichever has
   * something across it is hit: it is XORed out, its column marked, 10
   * points for a rocket and 100 for a radar, a blast. ★ In stage 5, once
   * the count of the depot is down, the radars are the depot: hitting one
   * ends the way there.
   * @returns {boolean} The depot was hit: the way back has begun.
   */
  groundHits() {
    if (this.wayBack) {
      this.groundHitsBack();
      return false;
    }
    var sprites = this.sprites;
    for (var half = 0; half < 64; half++) {
      var column = this.position+half;
      var flags = this.flags[column];
      if ((flags & 4) !== 0 || (flags & 3) === 0) {
        continue;
      }
      var rocket = (flags & 2) !== 0;
      var thing = {phase: half & 1 ? 5 : 0, cell: half >> 1, y: (this.floor[column]-1) & 0xFF,
                   table: rocket ? (half & 1 ? sprites.rocketLeft : sprites.rocketRight)
                                 : this.stageFiveRadar(sprites.radars[half & 7])};
      if (!this.groundHit(thing, half, rocket)) {
        continue;
      }
      this.flags[column] |= 4;
      if (!rocket && this.stage === 5 && this.depot === 1) {
        this.depotHit();
        return true;
      }
      this.addScore(4, rocket ? 1 : 10);
      this.newBlast(thing, this.groundState(rocket));
    }
    return false;
  } // groundHits

  /**
   * ★ `$905F`: the same on the way back. ★ The row is taken from the
   * column next to the one the step of the landscape draws the thing on.
   */
  groundHitsBack() {
    var sprites = this.sprites;
    for (var half = 0; half < 64; half++) {
      var column = this.position-1-half;
      var y = (this.floor[column+1]-1) & 0xFF;
      var flags = this.flags[column-1];
      if ((flags & 4) === 0 && (flags & 2) !== 0) {
        var rocket = {phase: half & 1 ? 5 : 0, cell: half >> 1, y: y,
                      table: half & 1 ? sprites.rocketLeft : sprites.rocketRight};
        if (this.groundHit(rocket, half, true)) {
          this.flags[column-1] |= 4;
          this.addScore(4, 1);
          this.newBlast(rocket, this.groundState(true));
        }
      }
      flags = this.flags[column-2];
      if ((flags & 4) === 0 && (flags & 1) !== 0) {
        var radar = {phase: half & 1 ? 5 : 0, cell: half >> 1, y: y, table: sprites.radars[half & 7]};
        if (this.groundHit(radar, half, false)) {
          this.flags[column-2] |= 4;
          this.addScore(4, 10);
          this.newBlast(radar, this.groundState(false));
        }
      }
    }
  } // groundHitsBack

  /**
   * ★ `$900B`: is the thing on the ground hit? If so it is XORed out. In
   * the last three cells the look stops at the right edge.
   */
  groundHit(thing, half, rocket) {
    var table = thing.table;
    if (!this.collides(thing, half >= 2*0x1D)) {
      return false;
    }
    this.scrolling = true;                  // a thing of the landscape
    this.drawSprite(thing, 0, true);
    this.scrolling = false;
    thing.table = table;
    return true;
  } // groundHit

  /**
   * ★ the two bytes a blast carries along from the thing's record: the ink
   * and a byte of the link of the first table of its kind (`$C4D7`,
   * `$C793`)
   */
  groundState(rocket) {
    var table = rocket ? this.sprites.rocketLeft : this.sprites.radars[7];
    return [table.attribute, table.link.address & 0xFF];
  } // groundState

  /**
   * ★ `$A0F7`: the depot is hit — n × 1000 points for the n-th. The
   * original leaves its main loop here: it blinks the screen, lets off its
   * fireworks, writes `BONUS POINTS` to a tune and only then turns the
   * ship round (`$8A29`) — the interlude 'bonus'.
   */
  depotHit() {
    var depots = this.depots;
    this.depots = (depots+1) & 0xFF;
    this.addScore(2, depots);
    this.interlude = 'bonus';
  } // depotHit

  // ------------------------------------------------------------------- store

  /**
   * ★ `$9452`: the store of stage 5 — each of its 24 pieces waits its
   * passes from the start of the ship, comes in at the right edge and goes
   * with the landscape, half a cell a pass, until it leaves on the left.
   */
  buildStore() {
    if (this.explosion !== 0 || this.stage !== 5) {
      return;
    }
    this.store.forEach((part) => {
      part.wait = (part.wait-1) & 0xFF;
      if (part.wait !== 0) {
        return;
      }
      part.wait = 1;
      this.scrolling = true;                // it goes with the landscape
      this.drawSprite(part, 2, true);
      this.attributes(part);
      part.phase = 5-part.phase;
      if (part.phase === 5) {
        if (part.cell === 0) {
          part.phase = 0;
          this.drawSprite(part);
          part.wait = 0;
        } else {
          part.cell--;
        }
      }
      this.scrolling = false;
    });
  } // buildStore

  /**
   * ★ `$89C2`: the column at the left edge with bit 6 is the border of a
   * stage — its number on the panel, its colours, the checkpoint; with
   * bit 7, on the way back, the mission is done (the interlude 'mission').
   */
  stageEnd() {
    var flags = this.flags[this.position];
    var outcome = 'pass';
    if (flags & 0x40) {
      this.stage += this.wayBack ? -1 : 1;
      this.putChar(0x30+this.stage, 0x4006);
      this.checkpoint = this.position+(this.wayBack ? -1 : 1);
      this.stageColours();
      this.checkpointDanger = this.danger;
      outcome = 'stage';
    }
    // ★ bit 7 on the way there does nothing: the original flies on, and it
    // is the depot destroyed that ends the way (M4)
    if ((flags & 0x80) === 0 || !this.wayBack) {
      return outcome;
    }
    // ★ `$8A07`: the mission done — the next round is faster; with no delay
    // left the danger grows twice as fast instead
    if (this.delay === 0) {
      this.dangerStep = (this.dangerStep << 1) & 0xFF;
      if (this.dangerStep === 0x40) {
        this.dangerStep = 0x20;
      }
      this.delay = 0x0100;
    }
    this.delay = (this.delay-0x0100) & 0xFFFF;
    // ★ `$8A26`: a tune, and then the turn (`$8A29`)
    this.interlude = 'mission';
    return 'mission';
  } // stageEnd

  /**
   * ★ `$8A29`: the turn — the way back starts at the end of stage 4, the
   * next way there at the start of stage 1 — and a ship from there.
   */
  turn() {
    this.wayBack = !this.wayBack;
    this.position = this.wayBack ? this.starts.wayBack : this.starts.round;
    this.checkpoint = this.position;
    this.stage = this.wayBack ? 4 : 1;
    this.checkpointDanger = 0;
    this.shipStart();
  } // turn

  // -------------------------------------------------------------- the scroll

  /** ★ `$9854`: one step of the landscape. */
  scroll() {
    if (this.stage === 5) {
      this.depot = ((this.depot-1) & 0xFF) || 1;
    }
    this.scrolling = true;
    if (this.wayBack) {
      this.scrollBack();
    } else {
      this.scrollForward();
    }
    this.scrolling = false;
  } // scroll

  /**
   * The walk along the 64 columns of the screen, half a cell at a time:
   * which half, which radar and which rocket table belong to the place.
   * @param {function(Object)} each - Called for each half cell with the
   *        walk: `{mask, address, radar, rocket, clipped}`; it moves
   *        `address` along its line.
   */
  walk(address, each) {
    var radars = this.sprites.radars;
    var at = {mask: 0xF0, address: address, radar: radars[0], listed: radars[0],
              rocket: this.sprites.rocketLeft, clipped: false};
    var turn = 0;
    for (;;) {
      at.listed = radars[turn++];
      each(at);
      at.mask ^= 0xFF;
      at.rocket = this.sprites.rocketRight;
      if (at.mask !== 0xF0) {
        continue;
      }
      at.address = LandscapeRenderer.nextCell(at.address);
      if ((at.address & 3) === 0) {
        turn = 0;
      }
      if ((at.address & 0x1F) === 0) {
        return;
      }
      // ★ the last three cells: a sprite stops at the right edge
      at.clipped = (at.address & 0x1F) >= 0x1D;
      at.rocket = this.sprites.rocketLeft;
    }
  } // walk

  /** a line of the ceiling: two pieces a column — the old one out, the new one in */
  ceilingLine(column, step) {
    var ceiling = this.ceiling;
    var mask = 0xF0;
    var address = LandscapeRenderer.rowAddress(ceiling[column-step]);
    do {
      address = this.line(ceiling[column-step], ceiling[column], mask, address);
      this.line(ceiling[column], ceiling[column+step], mask, address);
      column += step;
      mask ^= 0xFF;
      if (mask === 0xF0) {
        address = LandscapeRenderer.nextCell(address);
      }
    } while (mask !== 0xF0 || (address & 0x1F) !== 0);
  } // ceilingLine

  /** ★ `$9928`: a radar got away — the danger up, 100 at most. */
  raiseDanger() {
    this.danger = Math.min(100, (this.dangerStep+this.danger) & 0xFF);
  } // raiseDanger

  /**
   * ★ `$9936`: the radar of the place — in stage 5, once the count of the
   * depot is down to 1, another table takes its place.
   */
  stageFiveRadar(radar) {
    return this.stage === 5 && this.depot === 1 ? this.sprites.stageFive : radar;
  } // stageFiveRadar

  /** ★ `$986C`: the way there. */
  scrollForward() {
    var flags = this.flags, floor = this.floor;
    var position = ++this.position;
    var column = position;
    var address = LandscapeRenderer.rowAddress(floor[position-1]);
    // the object of the column that leaves the screen on the left
    var leaving = flags[position-1];
    var radar = this.sprites.radars[0];
    if ((leaving & 4) === 0 && (leaving & 3) !== 0) {
      var up = LandscapeRenderer.rowUp(address);
      var place = {phase: 0, cell: up & 0x1F, y: LandscapeRenderer.rowOf(up), table: this.sprites.rocketRight};
      if ((leaving & 2) === 0) {
        this.raiseDanger();
        radar = this.stageFiveRadar(radar);
        place.table = radar;
      }
      this.drawSprite(place);
    }
    flags[position-1] &= ~4;
    this.walk(address, (at) => {
      at.address = this.line(floor[column-1], floor[column], at.mask, at.address);
      this.line(floor[column], floor[column+1], at.mask, at.address);
      column++;
      radar = at.listed;
      if ((flags[column-1] & 4) !== 0 || (flags[column-1] & 3) === 0) {
        return;
      }
      // ★ `$99B5`: the object of the column moves half a cell
      var type = flags[column-1] & 3;
      var up = LandscapeRenderer.rowUp(at.address);
      var cell = up & 0x1F, y = LandscapeRenderer.rowOf(up);
      radar = this.stageFiveRadar(radar);
      var object = {phase: 0, cell: cell, y: y, table: radar};
      var launch = false;
      if (type & 2) {
        object = this.release(column, column-1, at.mask, cell);
        launch = object === null;
        if (launch) {
          object = {type: this.rocketType, phase: 0, cell: cell, y: y, table: at.rocket, state: [0, 0]};
        }
      }
      object.phase = at.mask === 0xF0 ? 0 : 5;
      this.drawSprite(object, 2, at.clipped);
      this.attributes(object);
      this.liftReleased(object, at.clipped);
      if (launch) {
        this.launch(object, column-1);
      }
    });
    flags[column] &= ~4;                    // the column past the right edge
    this.ceilingLine(position, 1);
  } // scrollForward

  /**
   * ★ `$9A8C` / `$9D2A`: stage 4 releases a thing instead of the rocket
   * that comes in at the right edge — three times in ten, where the cave is
   * at least 24 high.
   * @param {number} column - The column after the rocket's line.
   * @param {number} rocket - The rocket's column.
   * @returns {Object} The thing in `flying`, or null: the rocket stays.
   */
  release(column, rocket, mask, cell) {
    if (this.stage !== 4 || mask !== 0x0F || cell !== 0x1F) {
      return null;
    }
    if (this.random(100) >= 30) {
      return null;
    }
    var floor = this.floor[column-1], ceiling = this.ceiling[column-1];
    var room = ((floor-ceiling) & 0xFF)-24;
    if (room < 0) {
      return null;
    }
    var slot = this.freeSlot(this.flying) || {state: [0, 0]};
    var y = (this.random(room)+ceiling+0x12) & 0xFF;
    slot.type = 5;
    slot.cell = 0x1F;
    slot.y = y;
    slot.table = this.sprites.released;
    slot.released = true;
    // ★ how far it may go up and down, in steps of 4 px: a step one way
    // takes one off and gives one to the other (flyReleased)
    slot.state[0] = (((y-ceiling-0x12) & 0xFF) >> 2) & 0x3F;
    slot.state[1] = (((floor-y-2) & 0xFF) >> 2) & 0x3F;
    this.flags[rocket] |= 4;
    return slot;
  } // release

  /**
   * What stage 4 has just released was drawn by the step of the landscape,
   * but it is no thing of the landscape: it flies.
   */
  liftReleased(object, clipped) {
    if (object.released) {
      object.released = false;
      this.liftSprite(object, clipped);
    }
  } // liftReleased

  // ------------------------------------------------------------------ flight

  /**
   * ★ `$9497`: the flight of the things in `flying` — the rockets that
   * were launched and what stage 4 has released.
   */
  fly() {
    this.flying.forEach((slot) => {
      if (slot.type === 5) {
        this.flyReleased(slot);
      } else if (slot.type !== 0) {
        this.flyRocket(slot);
      }
    });
  } // fly

  /** ★ `$9533`: a thing in flight is over — XORed out, its slot free. */
  flightOver(slot) {
    slot.type = 0;
    this.drawSprite(slot, 0, true);
  } // flightOver

  /**
   * ★ `$94B4`: a rocket in flight. Every pass a number 0-100 is drawn
   * against the danger: with the danger below it the rocket flies blind —
   * four rows up and half a cell left, with the landscape. Otherwise it
   * **goes by what the ship does**: straight on with the landscape, not
   * up, while the ship brakes or dives; straight up while it climbs or
   * thrusts; the diagonal otherwise. ★ While the ship blows up the
   * landscape stands and so does a rocket's way left — but not for the one
   * that goes by a ship that braked or dived. In character row 1 or at the
   * left edge the rocket is gone.
   */
  flyRocket(slot) {
    var blind = this.danger < this.random(100);
    var phase = slot.phase, cell = slot.cell, y = slot.y;
    var up = true, left = false;
    if (!blind && (this.steered & 0x30) !== 0) {
      up = false;
      left = true;
    } else if (this.explosion === 0 && (blind || (this.steered & 0x09) === 0)) {
      left = true;
    }
    if (up) {
      y = (y-4) & 0xFF;
    }
    if (left) {
      phase = 5-phase;
      if (phase === 5) {
        if (cell === 0) {
          this.flightOver(slot);
          return;
        }
        cell--;
      }
    }
    if (y >= 8 && y < 16) {
      this.flightOver(slot);
      return;
    }
    if (up && left) {
      // ★ `$9541`: the diagonal — from the new half cell in the old row
      slot.phase = phase;
      slot.cell = cell;
      this.drawSprite(slot, 3, true);
      slot.y = y;
    } else if (left) {
      // ★ `$964F`: from where it comes to
      slot.phase = phase;
      slot.cell = cell;
      this.drawSprite(slot, 2, true);
    } else {
      // ★ `$951C`: up — from where it was
      this.drawSprite(slot, 1, true);
      slot.y = y;
    }
    this.attributes(slot);
  } // flyRocket

  /**
   * ★ `$957A`: what stage 4 releases. It goes left with the landscape and
   * four rows up or down by where the ship is: **towards** the ship's row
   * when it is less than 8 cells right of the ship, **away** from it at
   * 8-15 cells; further off, and behind the ship, a thing above the ship
   * comes down and one below it goes up (not at 16-21 cells). How far up
   * and down it may go at all was set when it was released (`state`: the
   * steps left upwards and downwards).
   */
  flyReleased(slot) {
    var phase = slot.phase, cell = slot.cell, y = slot.y;
    var moved = 0;                          // bit 0 left, 1 down, 2 up
    if (this.explosion === 0) {
      moved = 1;
      phase = 5-phase;
      if (phase === 5) {
        if (cell === 0) {
          this.flightOver(slot);
          return;
        }
        cell--;
      }
    }
    var dx = (cell-this.ship.cell) & 0xFF;
    var dy = y-this.ship.y;
    var down = false, up = false;
    if (dy < 0) {
      up = dx >= 8 && dx < 16;
      down = !up;
    } else if (dy > 0) {
      down = dx >= 8 && dx < 16;
      up = dx < 8 || dx >= 22;
    }
    if (down && slot.state[1] !== 0) {
      slot.state[1]--;
      slot.state[0]++;
      moved |= 2;
      y += 4;
    } else if (up && slot.state[0] !== 0) {
      slot.state[0]--;
      slot.state[1]++;
      moved |= 4;
      y -= 4;
    }
    if (moved === 0) {
      return;
    }
    if (moved === 4) {
      // ★ `$951C`: up — from where it was
      this.drawSprite(slot, 1, true);
      slot.y = y;
    } else if (moved === 5) {
      // ★ `$9541`: up and left — from the new half cell in the old row
      slot.phase = phase;
      slot.cell = cell;
      this.drawSprite(slot, 3, true);
      slot.y = y;
    } else {
      // ★ `$964F`: left, down, or both — from where it comes to
      slot.phase = phase;
      slot.cell = cell;
      slot.y = y;
      this.drawSprite(slot, moved === 1 ? 2 : (moved === 2 ? 1 : 4), true);
    }
    this.attributes(slot);
  } // flyReleased

  /**
   * ★ `$9A18` / `$9CB6`: a rocket on the ground is launched — into
   * `flying` — when the ship is left of it and above it on its diagonal
   * (|dy / 4 − 2 dx| < 4), three times in ten.
   * @param {Object} rocket - The rocket as it was just drawn.
   * @param {number} column - Its column.
   */
  launch(rocket, column) {
    var dx = rocket.cell-this.ship.cell;
    // ★ a byte: a ship more than 127 px above is as good as below
    var dy = (rocket.y-this.ship.y) & 0xFF;
    if (dx < 0 || dy > 127) {
      return;
    }
    if (Math.abs((dy >> 2)-2*dx) >= 4) {
      return;
    }
    if (this.random(100) >= 30) {
      return;
    }
    var slot = this.freeSlot(this.flying);
    if (slot) {
      slot.type = rocket.type;
      slot.phase = rocket.phase;
      slot.cell = rocket.cell;
      slot.y = rocket.y;
      slot.table = rocket.table;
      // ★ the original copies eight bytes, the last two out of the table
      // of the rocket's left half: its ink and a byte of its link
      slot.state[0] = this.sprites.rocketLeft.attribute;
      slot.state[1] = this.sprites.rocketLeft.link.address & 0xFF;
      // it flies from now on: no longer a thing of the landscape
      this.liftSprite(slot, true);
    }
    this.launched = 8;
    this.flags[column] |= 4;
  } // launch

  /**
   * ★ `$9B09`: the way back — the same mirrored. The rocket of a place is
   * two columns behind its line, the radar three.
   */
  scrollBack() {
    var flags = this.flags, floor = this.floor;
    var old = this.position--;
    var column = old;
    var address = LandscapeRenderer.rowAddress(floor[old+1]);
    var up = LandscapeRenderer.rowUp(address);
    if ((flags[old-2] & 4) === 0 && (flags[old-2] & 2) !== 0) {
      // the rocket that leaves on the left
      this.drawSprite({phase: 0, cell: up & 0x1F, y: LandscapeRenderer.rowOf(up),
                       table: this.sprites.rocketRight});
    }
    flags[old-2] &= ~4;
    if ((flags[old-3] & 4) === 0 && (flags[old-3] & 1) !== 0) {
      // the radar that leaves on the left
      if ((address & 0x0700) === 0 && (address & 0xE0) === 0) {
        // ★ a slip of the original: with the floor in the top row of a
        // third of the screen it never leaves a loop here (`$9BE9`); the
        // landscape has no such floor
        throw new Error('$9BE9: the original never leaves this loop');
      }
      this.raiseDanger();
      this.drawSprite({phase: 0, cell: up & 0x1F, y: LandscapeRenderer.rowOf(up),
                       table: this.sprites.radars[0]});
    }
    this.walk(address, (at) => {
      at.address = this.line(floor[column+1], floor[column], at.mask, at.address);
      this.line(floor[column], floor[column-1], at.mask, at.address);
      column--;
      var up = LandscapeRenderer.rowUp(at.address);
      var cell = up & 0x1F, y = LandscapeRenderer.rowOf(up);
      var phase = at.mask === 0xF0 ? 0 : 5;
      if ((flags[column-2] & 4) === 0 && (flags[column-2] & 2) !== 0) {
        // ★ `$9C70`: the rocket. ★ A slip of the original: whether it may
        // be launched is asked of a bit of the *address of the radar's
        // table* of the place, not of the object's type as on the way
        // there — so only the rockets of some places are ever launched
        var launch = (at.listed.address & 2) !== 0;
        var object = this.release(column, column-2, at.mask, cell);
        if (object) {
          launch = false;
        } else {
          object = {type: this.rocketType, phase: 0, cell: cell, y: y, table: at.rocket, state: [0, 0]};
        }
        object.phase = phase;
        this.drawSprite(object, 2, at.clipped);
        this.attributes(object);
        this.liftReleased(object, at.clipped);
        if (launch) {
          this.launch(object, column-2);
        }
      }
      if ((flags[column-3] & 4) === 0 && (flags[column-3] & 1) !== 0) {
        // ★ `$9DA7`: the radar
        var radar = {phase: phase, cell: cell, y: y, table: at.listed};
        this.drawSprite(radar, 2, at.clipped);
        this.attributes(radar);
      }
    });
    flags[column-4] &= ~4;
    this.ceilingLine(old, -1);
  } // scrollBack

} // PenetratorLogic

// ★ the type of a launched rocket in `flying` (`$C4D1`); what stage 4
// releases is type 5
PenetratorLogic.prototype.rocketType = 1;

// ★ `$8D86`: which phase moves the ship, by where it goes (bit 0 right,
// 1 left, 2 down, 3 up) — added to the phase of the half cell
PenetratorLogic.SHIP_PHASE = {1: 2, 2: 2, 4: 1, 8: 1, 5: 3, 10: 3, 6: 4, 9: 4};

// ★ `$A107`-`$A12D`: the blinking after the depot in T-states — 400 turns
// of 16 264 T (the fill of the 768 attributes by `LDIR` is 16 102 T of it);
// the first attribute is written 97 T into a turn, every next one 21 T
// later (tools/tracerules.py measures the turn)
PenetratorLogic.BLINK = {turns: 400, turn: 16264, first: 97, cell: 21};

// ? The first drawing of the game screen (`$9DE0`) in T states — a model
// fitted to the original (gameScreen): `call` a drawing of the two lines
// (`$9E57`), a column of a line with nothing to draw (the ceiling at 8),
// with a flat piece, and with a slope of `row` T a row; `wait` the delay
// between a drawing and its erasing (`$9E1E`), `turn` what the loop takes
// between two drawings, `lead` the panel before the first drawing.
PenetratorLogic.FIRST_DRAW = {call: 460, none: 208, flat: 232, slope: 396, row: 53,
                              wait: 26005, turn: 35, lead: 167500};

if (typeof self !== 'undefined') { self.PenetratorLogic = PenetratorLogic; }
if (typeof module !== 'undefined' && module.exports) { module.exports = PenetratorLogic; }
