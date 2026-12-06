// classic script (importScripts): no import, no export — R-001
// begin code

/**
 * Penetrator's picture: the screen of the game as a ZX Spectrum video
 * memory (6912 bytes: bitmap and attributes) and everything that draws into
 * it — the ROM's font, the two rows of the panel, the line of the landscape
 * and the sprites with their attributes.
 *
 * A free rewrite (the operator, 2026-12-06): the state has names, the places
 * are a cell and a pixel row, the sprites come parsed out of
 * data/sprites.json. What stays the original's is **what ends up on the
 * screen and in which order** — ★ everything is XORed in, a sprite and a
 * line of the landscape across each other included, and the game's
 * collisions read the bitmap (M3), so the order of the drawing is part of
 * the rules. The addresses in the comments (`$9FA8` …) say which routine of
 * the original a method stands for (sources/docs/disasm_notes.md §4a).
 *
 * tools/matchsprites.mjs and tools/matchpanel.mjs run the methods against
 * the original's routines, the whole video memory after every call.
 *
 * A classic script (no import/export): the worker loads it with
 * importScripts(), the tools with svision/tools/classicScript.cjs.
 */
class LandscapeRenderer {

  /**
   * @param {Object} sprites - data/sprites.json.
   * @param {Uint8Array|number[]} font - The ROM's font, characters 32-127
   *        (768 bytes, `$3D00`-`$3FFF`).
   */
  constructor(sprites, font) {
    // the video memory: 6144 bytes of bitmap, 768 of attributes
    this.screen = new Uint8Array(6912);
    // What of the bitmap belongs to the landscape — its line and the things
    // on the ground: everything XORed in while `scrolling` is set goes here
    // as well. The screen is this XOR the rest (the ship, what flies), so a
    // display can move the landscape alone (GameAreaEntity: the smooth
    // scroll, a deviation of the remake). The game itself never reads it.
    this.landscape = new Uint8Array(6144);
    this.scrolling = false;
    // ★ the border is the paper of the stage (`$8A7B`)
    this.border = 0;
    // ★ the paper of the stage as attribute bits (`($B7A7)`)
    this.paper = 0;
    this.font = font;
    this.tables = LandscapeRenderer.parseSprites(sprites);
    var table = (address) => {
      if (!this.tables[address]) {
        throw new Error('data/sprites.json has no table $'+address.toString(16));
      }
      return this.tables[address];
    };
    // ★ which table is what — the operands of the original's code
    this.sprites = {
      ship: table(0xBC50),                              // $8B91
      // the ship blown up: six tables in a ring, one drawing each
      shipBlast: table(0xBE2F),                         // $9F10
      // a bomb: as it leaves the ship and as it falls
      bombs: [table(0xC199), table(0xC1B0)],            // $932E, $93AC
      // what is left of a thing that was hit: eight tables in a ring
      blast: table(0xC289),                             // $9055
      // a rocket on the ground: the left and the right half of a cell
      rocketLeft: table(0xC4D7),                        // $995B
      rocketRight: table(0xC4EE),                       // $98D7
      // the radar turns with the place on the screen: eight tables, one for
      // each half of four cells (the list `$C77D`)
      radars: sprites.radarTables.map(table),
      released: table(0xCB41),                          // $9AE1
      stageFive: table(0xCE79)                          // $9943
    };
    // ★ `$CD60`: the store of stage 5 — 24 pieces, each `{wait, phase, cell,
    // y, table}`; a ship gets a copy of it at its start (`$8B3B`)
    this.storeTemplate = LandscapeRenderer.parseStore(sprites, this.tables, 0xCD60);
  } // constructor

  /**
   * The tables of data/sprites.json with their bitmaps.
   * @param {Object} sprites - data/sprites.json.
   * @returns {Object} `{address: {address, attribute, link, phases}}` — a
   *          phase is `{width, height, rows}` (the bitmap, bottom row first)
   *          or null; `link` is the table itself until the second pass.
   */
  static parseSprites(sprites) {
    var segment = sprites.segments[0];
    var binary = atob(segment.bytes);
    var tables = {};
    sprites.tables.forEach((entry) => {
      tables[entry.address] = {
        // ★ the original's address is the table's name here; one slip of
        // the original reads it as a number (PenetratorLogic.rocketBack)
        address: entry.address,
        // ★ the ink; the stage's colours overwrite it (`$8A56`)
        attribute: entry.attribute,
        link: entry.link,
        phases: entry.phases.map((phase) => {
          if (!phase) {
            return null;
          }
          var rows = new Uint8Array(phase.width*phase.height);
          var offset = phase.address+2-segment.address;
          for (var i = 0; i < rows.length; i++) {
            rows[i] = binary.charCodeAt(offset+i);
          }
          return {width: phase.width, height: phase.height, rows: rows};
        })
      };
    });
    // ★ the link is the next table of an animation
    Object.keys(tables).forEach((address) => {
      tables[address].link = tables[tables[address].link] || tables[address];
    });
    return tables;
  } // parseSprites

  /**
   * ★ The list of the store's pieces: a count and records of six bytes —
   * the passes it waits, the phase, the address of its bottom left byte and
   * its table.
   * @returns {Object[]} `{wait, phase, cell, y, table}`.
   */
  static parseStore(sprites, tables, address) {
    var segment = sprites.segments[0];
    var binary = atob(segment.bytes);
    var byte = (a) => binary.charCodeAt(a-segment.address);
    var parts = [];
    for (var i = 0, a = address+1; i < byte(address); i++, a += 6) {
      var screen = byte(a+2) | (byte(a+3) << 8);
      parts.push({wait: byte(a), phase: (byte(a+1)-2)/2, cell: screen & 0x1F,
                  y: LandscapeRenderer.rowOf(screen), table: tables[byte(a+4) | (byte(a+5) << 8)]});
    }
    return parts;
  } // parseStore

  // ------------------------------------------------------------------ places

  /**
   * The address in the video memory of pixel row `y`, cell 0. ★ A height of
   * the landscape is a byte: 192 and more lands in the attributes and
   * beyond, as it does in the original (`$9889`).
   */
  static rowAddress(y) {
    return ((0x40 | ((y & 0xC0) >> 3) | (y & 7)) << 8) | ((y & 0x38) << 2);
  } // rowAddress

  /** the pixel row of an address in the bitmap */
  static rowOf(address) {
    return ((address >> 8) & 0x18) << 3 | (address & 0xE0) >> 2 | (address >> 8) & 7;
  } // rowOf

  /** one pixel row up; ★ above the screen is the ROM, which takes no write */
  static rowUp(address) {
    var h = ((address >> 8)-1) & 0xFF, l = address & 0xFF;
    if ((h & 7) === 7) {
      var borrow = l < 0x20;
      l = (l-0x20) & 0xFF;
      if (!borrow) {
        h = (h+8) & 0xFF;
      }
    }
    return (h << 8) | l;
  } // rowUp

  /** one pixel row down */
  static rowDown(address) {
    var h = ((address >> 8)+1) & 0xFF, l = address & 0xFF;
    if ((h & 7) === 0) {
      var carry = l+0x20 > 0xFF;
      l = (l+0x20) & 0xFF;
      if (!carry) {
        h = (h-8) & 0xFF;
      }
    }
    return (h << 8) | l;
  } // rowDown

  /** the next cell of the row (the low byte only, as `INC L`) */
  static nextCell(address) {
    return (address & 0xFF00) | ((address+1) & 0xFF);
  } // nextCell

  /** a byte of the screen XORed; outside the video memory nothing happens */
  xor(address, mask) {
    if (address >= 0x4000 && address < 0x5B00) {
      this.screen[address-0x4000] ^= mask;
      if (this.scrolling && address < 0x5800) {
        this.landscape[address-0x4000] ^= mask;
      }
    }
  } // xor

  /**
   * a byte of the screen; ? outside the video memory the original reads its
   * ROM and its RAM, which the game does not have: nought
   */
  peek(address) {
    return address >= 0x4000 && address < 0x5B00 ? this.screen[address-0x4000] : 0;
  } // peek

  put(address, value) {
    if (address >= 0x4000 && address < 0x5B00) {
      this.screen[address-0x4000] = value;
    }
  } // put

  // -------------------------------------------------------------------- text

  /**
   * ★ `$837E`: a character in the ROM's font at an address of the bitmap.
   * @param {number} code - The character, 32-127.
   * @param {number} address - Its top row.
   * @returns {number} The address of the next character.
   */
  putChar(code, address) {
    var glyph = (code-0x20)*8;
    for (var line = 0; line < 8; line++) {
      this.put((address+(line << 8)) & 0xFFFF, this.font[glyph+line]);
    }
    return LandscapeRenderer.nextCell(address);
  } // putChar

  /** ★ `$8375`: a text at an address of the bitmap. */
  print(text, address) {
    for (var i = 0; i < text.length; i++) {
      address = this.putChar(text.charCodeAt(i), address);
    }
    return address;
  } // print

  /** ★ `$8242`: the bitmap wiped. */
  clearBitmap() {
    this.screen.fill(0, 0, 6144);
    this.landscape.fill(0);
  } // clearBitmap

  // -------------------------------------------------------------- collisions

  /**
   * ★ `$8E32` (and `$8E92`, which stops a row at the right edge): is a
   * sprite still whole on the screen? Everything is XORed in, so whatever
   * was drawn across a sprite took some of its pixels out again — a pixel of
   * the object's own phase that is not set on the screen is a collision.
   * ★ The rows go upwards and stop at the top character row, as the
   * drawing does — but the first row is looked at wherever it is.
   * @param {Object} object - `{phase, cell, y, table}`.
   * @param {boolean} [clipped] - `$8E92`.
   * @returns {boolean} Something lies across it.
   */
  collides(object, clipped) {
    var phase = object.table.phases[object.phase];
    if (!phase) {
      throw new Error('table $'+object.table.address.toString(16)+' has no phase '+object.phase);
    }
    var address = LandscapeRenderer.rowAddress(object.y) | object.cell;
    var source = 0;
    for (var row = 0; row < phase.height; row++) {
      var at = address;
      for (var i = 0; i < phase.width; i++) {
        if ((~this.peek(at) & phase.rows[source+i]) !== 0) {
          return true;
        }
        at = LandscapeRenderer.nextCell(at);
        if (clipped && (at & 0x1F) === 0) {
          break;
        }
      }
      source += phase.width;
      address = LandscapeRenderer.rowUp(address);
      if ((address & 0xE0) === 0 && (address & 0x1800) === 0) {
        return false;
      }
    }
    return false;
  } // collides

  // -------------------------------------------------------------------- line

  /**
   * ★ `$96F9`: a piece of the landscape's line in one column of 4 px, XORed
   * in — from height `from` to height `to`, so a step between two
   * neighbours is a vertical run. A flat line at 8 is no ceiling: nothing
   * is drawn.
   * @param {number} from - The height the line comes from.
   * @param {number} to - The height it goes to.
   * @param {number} mask - The half of the cell: `$F0` or `$0F`.
   * @param {number} address - The address of row `from` in the cell.
   * @returns {number} The address of row `to`.
   */
  line(from, to, mask, address) {
    var diff = (from-to) & 0xFF;
    var up = LandscapeRenderer.rowUp, down = LandscapeRenderer.rowDown;
    var i;
    if (diff === 0) {
      if (to !== 8) {
        this.xor(address, mask);
      }
      return address;
    }
    if (diff === 1 || diff === 0xFF) {      // one row: a pixel here, three there
      this.xor(address, mask & 0x88);
      if (to === 8) {
        return address;
      }
      address = diff === 1 ? up(address) : down(address);
      this.xor(address, mask & 0x77);
      return address;
    }
    if (diff === 2 || diff === 0xFE) {      // two rows: two pixels each
      var step = diff === 2 ? up : down;
      address = step(address);
      this.xor(address, mask & 0xCC);
      address = step(address);
      this.xor(address, mask & 0x33);
      return address;
    }
    if (from < to) {                        // down, three rows or more
      for (i = (to-from-2) & 0xFF; i > 0; i--) {
        address = down(address);
        this.xor(address, mask & 0x88);
      }
      address = down(address);
      this.xor(address, mask & 0x44);
      address = down(address);
      this.xor(address, mask & 0x33);
      return address;
    }
    address = up(address);                  // up, three rows or more
    this.xor(address, mask & 0x88);
    for (i = (from-to-2) & 0xFF; i > 0; i--) {
      address = up(address);
      this.xor(address, mask & 0x44);
    }
    address = up(address);
    this.xor(address, mask & 0x33);
    return address;
  } // line

  // ----------------------------------------------------------------- sprites

  /**
   * ★ `$9FA8` (and `$A00C`, which stops a row at the right edge of the
   * screen): a sprite XORed into the bitmap. An object is `{phase, cell, y,
   * table}` — `cell` 0-31 and `y` the pixel row of its **bottom** left
   * byte. The rows go upwards; nothing is drawn into the top character row.
   * ★ The object goes on to the table's link: that is how a sprite animates.
   * @param {Object} object - What is drawn.
   * @param {number} [add] - Added to the object's phase (the scroll draws
   *        the phase two on: the difference of two places, half a cell
   *        apart, so one XOR moves the thing).
   * @param {boolean} [clipped] - `$A00C`.
   */
  drawSprite(object, add, clipped) {
    var table = object.table;
    var phase = table.phases[object.phase+(add || 0)];
    if (!phase) {
      throw new Error('table $'+table.address.toString(16)+' has no phase '+(object.phase+(add || 0)));
    }
    object.table = table.link;
    var address = LandscapeRenderer.rowAddress(object.y) | object.cell;
    var source = 0;
    for (var row = 0; row < phase.height; row++) {
      if ((address & 0xE0) === 0 && (address & 0x1800) === 0) {
        return;
      }
      var at = address;
      for (var i = 0; i < phase.width; i++) {
        this.xor(at, phase.rows[source+i]);
        at = LandscapeRenderer.nextCell(at);
        if (clipped && (at & 0x1F) === 0) {
          break;
        }
      }
      source += phase.width;
      address = LandscapeRenderer.rowUp(address);
    }
  } // drawSprite

  /**
   * A sprite as it stands on the screen taken out of the landscape's part
   * of the bitmap: a rocket that has been launched flies on its own. The
   * screen does not change. (Only a display that moves the landscape
   * between two passes reads that part.)
   * @param {Object} object - `{phase, cell, y, table}` as it is now.
   * @param {boolean} [clipped] - It stops at the right edge.
   */
  liftSprite(object, clipped) {
    var phase = object.table.phases[object.phase];
    if (!phase) {
      return;
    }
    var address = LandscapeRenderer.rowAddress(object.y) | object.cell;
    var source = 0;
    for (var row = 0; row < phase.height; row++) {
      if ((address & 0xE0) === 0 && (address & 0x1800) === 0) {
        return;
      }
      var at = address;
      for (var i = 0; i < phase.width; i++) {
        if (at >= 0x4000 && at < 0x5800) {
          this.landscape[at-0x4000] ^= phase.rows[source+i];
        }
        at = LandscapeRenderer.nextCell(at);
        if (clipped && (at & 0x1F) === 0) {
          break;
        }
      }
      source += phase.width;
      address = LandscapeRenderer.rowUp(address);
    }
  } // liftSprite

  /**
   * ★ `$A07E`: the attributes under a sprite — the table's ink on the
   * stage's paper, as many cells as the object's own phase is wide and as
   * many rows as it reaches into, up to character row 1.
   * @param {Object} object - `{phase, cell, y, table}`.
   */
  attributes(object) {
    var phase = object.table.phases[object.phase];
    if (!phase) {
      throw new Error('table $'+object.table.address.toString(16)+' has no phase '+object.phase);
    }
    var attribute = object.table.attribute | this.paper;
    var address = 0x5800+(object.y >> 3)*32+object.cell;
    var rows = (((phase.height+0x0E-(object.y & 7)) & 0xFF) >> 3) & 0x1F;
    do {
      var cell = address;
      var count = phase.width;
      do {
        this.put(cell, attribute);
        cell = LandscapeRenderer.nextCell(cell);
        if ((cell & 0x1F) === 0) {
          break;
        }
        count--;
      } while (count !== 0);
      address = (address-0x20) & 0xFFFF;
      if ((address & 0xFFE0) === 0x5800) {
        // ★ the row above is the panel's: it stops there. An object *in*
        // row 0 goes on upwards into the bitmap instead, as the original's
        break;
      }
      rows = (rows-1) & 0xFF;
    } while (rows !== 0);
  } // attributes

} // LandscapeRenderer

if (typeof self !== 'undefined') { self.LandscapeRenderer = LandscapeRenderer; }
if (typeof module !== 'undefined' && module.exports) { module.exports = LandscapeRenderer; }
