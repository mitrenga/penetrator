const { RomLoader } = await import('./romLoader.js?ver='+window.srcVersion);
// begin code

/**
 * Builds the original's screens outside the game — the title with the drawn
 * `Penetrator`, the menu `INSTRUCTIONS` and the training screen — as the
 * 6912 bytes of ZX video memory, out of data/screen.json
 * (tools/dumpscreen.py) with conversions of the original's own routines:
 *
 * - `$822E` {@link ScreenComposer#cls}: every attribute one value, the
 *   bitmap wiped
 * - `$8375` / `$837E` {@link ScreenComposer#print}: text in the **ROM font**
 *   (`$3C00 + 8 × code`) at an address of the video memory; only the low
 *   byte of the address moves on (`INC E`), so a text wraps within its third
 * - `$8251` / `$82A3` {@link ScreenComposer#logoStep}: the drawn title, a
 *   list of strokes of 2 × 4 pixel dots
 *
 * tools/matchscreen.mjs checks all of it against the video memory of the
 * running original — the title stroke by stroke — with zero differences.
 *
 * No DOM here (R-001): the tools load this file under Node.
 */
export class ScreenComposer {

  /**
   * @param {Object} data - data/screen.json.
   * @param {function(number): Uint8Array} [glyph] - The eight bytes of the
   *        ROM font's character with the given code; svision's ZXFonts8x8 by
   *        default (it carries the ROM's 96 glyphs).
   */
  constructor(data, glyph) {
    this.data = data;
    this.glyph = glyph || RomLoader.romGlyph();
    var binary = atob(data.logo.bytes);
    this.logoBase = data.logo.address;
    this.logoBytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      this.logoBytes[i] = binary.charCodeAt(i);
    }
  } // constructor

  /** @returns {Uint8Array} An empty video memory, 6912 bytes. */
  static newScreen() {
    return new Uint8Array(6912);
  } // newScreen

  /**
   * ★ `$822E`: all 768 attributes one value and the bitmap wiped.
   * @param {Uint8Array} screen - The video memory.
   * @param {number} attribute - Paper | ink, `($B7A7) | ($B7A8)`.
   */
  cls(screen, attribute) {
    screen.fill(0, 0, 0x1800);
    screen.fill(attribute, 0x1800, 0x1B00);
  } // cls

  /**
   * ★ `$8375`: a text in the ROM font from an address of the video memory.
   * Only `E` is incremented after a character (`$839B`), so the text runs
   * on through the rows of its third and wraps inside it.
   * @param {Uint8Array} screen - The video memory.
   * @param {number} address - Where the first character goes, `$4000`–`$57FF`.
   * @param {string} text - The characters, codes 32-127.
   */
  print(screen, address, text) {
    var high = (address >> 8) & 0xFF, low = address & 0xFF;
    for (var i = 0; i < text.length; i++) {
      var bytes = this.glyph(text.charCodeAt(i));
      for (var line = 0; line < 8; line++) {
        screen[(((high+line) & 0xFF) << 8 | low)-0x4000] = bytes[line];
      }
      low = (low+1) & 0xFF;
    }
  } // print

  /**
   * Prints the lines of one of the screens of data/screen.json.
   * @param {Uint8Array} screen - The video memory.
   * @param {Object[]} lines - `[{address, text}]`.
   */
  printLines(screen, lines) {
    lines.forEach((line) => this.print(screen, line.address, line.text));
  } // printLines

  // --------------------------------------------------------- the drawn title

  /** a byte of the strokes at its address in the original's memory */
  logoByte(address) {
    var offset = address-this.logoBase;
    return offset >= 0 && offset < this.logoBytes.length ? this.logoBytes[offset] : 0;
  } // logoByte

  /**
   * ★ `$8251`: the state the routine starts with. `ix` is the original's
   * `IX`, `hl` the address in the video memory and `b` the half of the byte
   * (1 = the left nibble, 2 = the right one); `group`, `left`, `repeats` and
   * `mark` are the loop of `$828F` (`C`, `E` and the `IX` saved on the stack).
   * @returns {Object} The state for {@link ScreenComposer#logoStep}.
   */
  logoStart() {
    return {ix: this.logoBase-1, hl: 0, b: 0, phase: 'stroke',
            group: 0, left: 0, repeats: 0, mark: 0, steps: 0, done: false};
  } // logoStart

  /**
   * ★ One call of `$82A3` — one dot of the title — with the bookkeeping of
   * `$8259`–`$82A1` round it. The state **before** the dot is what the
   * original has on entry to `$82A3` (tools/tracescreen.py records it).
   * @param {Uint8Array} screen - The video memory.
   * @param {Object} s - The state of {@link ScreenComposer#logoStart}.
   * @returns {boolean} False when the title is finished and nothing was drawn.
   */
  logoStep(screen, s) {
    if (!this.logoNext(s)) {
      return false;
    }
    this.logoDot(screen, s);
    s.left--;
    s.steps++;
    return true;
  } // logoStep

  /**
   * ★ `$8259`–`$82A1`: reads the strokes on to the next dot due. After it
   * `hl`, `b` and `ix` are the original's `HL`, `B` and `IX` on entry to
   * `$82A3`.
   * @param {Object} s - The state.
   * @returns {boolean} False when the title is finished.
   */
  logoNext(s) {
    while (s.left == 0) {
      if (s.done) {
        return false;
      }
      if (s.phase == 'repeat') {
        // $8298: DEC E — once more from the saved IX, or on to the next byte
        s.repeats--;
        if (s.repeats > 0) {
          s.ix = s.mark;
          s.left = s.group;
          break;
        }
        s.phase = 'command';
      }
      if (s.phase == 'stroke') {
        // $8259: the head of a stroke — the address and the half of the byte
        s.ix++;
        s.hl = this.logoByte(s.ix) | (this.logoByte(s.ix+1) << 8);
        s.b = this.logoByte(s.ix+2);
        s.ix += 3;
        if (s.b == 0) {
          s.done = true;
          return false;
        }
        s.phase = 'command';
      }
      // $8272: a command, or a group of commands repeated
      var a = this.logoByte(s.ix);
      if (a == 0) {
        s.phase = 'stroke';
        continue;
      }
      s.group = 1;
      s.repeats = 1;
      if (a & 0x80) {
        s.repeats = a & 0x1F;
        s.group = ((a >> 5) & 3)+1;
        s.ix++;
      }
      s.mark = s.ix;
      s.left = s.group;
      s.phase = 'repeat';
      // ★ a count of nought is 256 repeats in the original (DEC E / JR Z);
      // the data have none
      if (s.repeats == 0) {
        s.repeats = 256;
      }
    }
    return true;
  } // logoNext

  /**
   * ★ `$82A3`: the dot and the move after it. Bit 0 of the command lights
   * the left pair of pixels of the nibble (`$0C`), bit 1 the right pair
   * (`$03`), four pixel lines high; the high nibble is the direction of the
   * move, in dots: 0 up, 1 up right, 2 right, 3 down right, 4 down, 5 down
   * left, 6 left, 7 up left.
   */
  logoDot(screen, s) {
    var command = this.logoByte(s.ix);
    var mask = 0;
    if (command & 0x01) { mask |= 0x0C; }
    if (command & 0x02) { mask |= 0x03; }
    if (s.b == 1) {
      mask <<= 4;
    }
    var h = s.hl >> 8, l = s.hl & 0xFF;
    for (var line = 0; line < 4; line++) {
      var offset = ((((h+line) & 0xFF) << 8) | l)-0x4000;
      if (offset >= 0 && offset < 0x1B00) {
        screen[offset] |= mask;
      }
    }
    s.ix++;
    var up = () => {              // $8319
      h = (h-4) & 0xFF;
      if ((h & 7) == 4) {
        var borrow = l < 0x20;
        l = (l-0x20) & 0xFF;
        if (!borrow) { h = (h+8) & 0xFF; }
      }
    };
    var down = () => {            // $8338
      h = (h+4) & 0xFF;
      if ((h & 7) == 0) {
        var carry = l+0x20 > 0xFF;
        l = (l+0x20) & 0xFF;
        if (!carry) { h = (h-8) & 0xFF; }
      }
    };
    var left = () => {            // $834D
      s.b ^= 3;
      if (s.b != 1) { l = (l-1) & 0xFF; }
    };
    var right = () => {           // $8359
      s.b ^= 3;
      if (s.b != 2) { l = (l+1) & 0xFF; }
    };
    switch (command & 0xF0) {
      case 0x00: up(); break;
      case 0x10: right(); up(); break;
      case 0x20: right(); break;
      case 0x30: right(); down(); break;
      case 0x40: down(); break;
      case 0x50: left(); down(); break;
      case 0x60: left(); break;
      case 0x70: left(); up(); break;
    }
    s.hl = (h << 8) | l;
  } // logoDot

  // ------------------------------------------------------------- the screens

  /**
   * ★ The title as the original leaves it before its menu (`$802F`–`$8057`):
   * white on black, the drawn `Penetrator` and the two lines of text on
   * rows 22 and 23.
   * @param {Uint8Array} screen - The video memory.
   * @param {boolean} [withoutLogo] - Leave the drawing to the caller
   *        (stroke by stroke with logoStart / logoStep).
   */
  title(screen, withoutLogo) {
    this.cls(screen, this.data.title.attribute);
    if (!withoutLogo) {
      var state = this.logoStart();
      while (this.logoStep(screen, state)) {
      }
    }
    this.printLines(screen, this.data.title.lines);
  } // title

  /**
   * ★ `$81E8`: the original's menu — `INSTRUCTIONS` on row 0 and its seven
   * lines from row 8.
   * @param {Uint8Array} screen - The video memory.
   */
  menu(screen) {
    this.cls(screen, this.data.menu.attribute);
    this.printLines(screen, this.data.menu.lines);
  } // menu

  /**
   * ★ `$8203`: `TRAINING MODE` and the prompt for the stage.
   * @param {Uint8Array} screen - The video memory.
   */
  training(screen) {
    this.cls(screen, this.data.training.attribute);
    this.printLines(screen, this.data.training.lines);
  } // training

} // ScreenComposer
