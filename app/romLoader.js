const { ZXFonts8x8 } = await import('./svision/js/platform/canvas2D/zx/zxFonts8x8.js?ver='+window.srcVersion);
// begin code

/**
 * What the screen goes through while the tape loads — the ROM and the
 * original's loader in BASIC, as writes into 6912 bytes of video memory.
 *
 * ★ The tape has no loader of its own: `LOAD ""` and eight lines of BASIC
 * (sources/docs/tape_layout.md). So this is not a conversion of a routine
 * but the list of what the ROM does to the screen, step by step, **measured**
 * on a load simulated pulse by pulse (tools/traceloading.py) and checked
 * against it frame by frame by tools/matchtape.mjs:
 *
 * 1. {@link RomLoader#reset}: the screen of BASIC — white, attributes `$38`
 * 2. {@link RomLoader#programName}: the ROM's `Program: penetrator` on row 1
 * 3. {@link RomLoader#clear}: `CLEAR 24575` wipes it
 * 4. {@link RomLoader#colours}: `BORDER 1: PAPER 1: INK 1: CLS` — rows 0-21
 *    blue on blue (`$09`), the two lines of the lower screen in the border's
 *    colours (`$0F`)
 * 5. {@link RomLoader#poke}: `FOR x=23232 TO 23263: POKE x,9` — row 22 a
 *    cell at a time
 * 6. {@link RomLoader#bytesHeader}: `Bytes: s` with the name padded to ten
 *    characters on row 23 — blue on blue, **invisible**
 * 7. {@link RomLoader#byte}: the picture, a byte of the block at a time from
 *    `$4000` on
 * 8. `bytesHeader` again for `p`: seventeen cells of the finished picture's
 *    bottom left corner go blue
 *
 * The numbers of the BASIC (the colours, the cells poked, the row of the
 * ROM's report) come from data/loading.json, where tools/mktape.py put them
 * out of the BASIC's own lines.
 *
 * `dirty` collects the offsets written since the caller last emptied it, so
 * a model copies only those into its screen entity. No DOM here (R-001).
 */
export class RomLoader {

  /**
   * @param {Object} loading - data/loading.json.
   * @param {function(number): Uint8Array} [glyph] - The eight bytes of the
   *        ROM font's character with the given code; svision's by default.
   */
  constructor(loading, glyph) {
    this.basic = loading.basic;
    this.glyph = glyph || RomLoader.romGlyph();
    this.screen = new Uint8Array(6912);
    this.dirty = [];
    // ★ ATTR-P of BASIC after NEW: black on white
    this.attribute = RomLoader.BASIC_ATTRIBUTE;
    this.border = RomLoader.BASIC_BORDER;
  } // constructor

  /**
   * The ROM's font out of svision's ZXFonts8x8, by character code (the
   * table is in the ROM's order: 96 is £, 127 is ©).
   * @returns {function(number): Uint8Array}
   */
  static romGlyph() {
    var fonts = new ZXFonts8x8({}, false);
    return (code) => fonts.glyphBytes(code == 0x60 ? '£' : (code == 0x7F ? '©' : String.fromCharCode(code)));
  } // romGlyph

  /**
   * The ROM's font as it lies in the ROM: the 96 characters `$20`-`$7F` at
   * `$3D00`-`$3FFF`. The game prints with it (`$837E`: `$3C00 + 8 × code`),
   * so the worker gets it into its memory.
   * @returns {Object} A segment `{address, bytes}`.
   */
  static romFont() {
    var glyph = RomLoader.romGlyph();
    var bytes = [];
    for (var code = 0x20; code < 0x80; code++) {
      var lines = glyph(code);
      for (var line = 0; line < 8; line++) {
        bytes.push(lines[line]);
      }
    }
    return {address: 0x3D00, bytes: bytes};
  } // romFont

  /** writes a byte at its offset from `$4000` and notes it */
  write(offset, value) {
    if (this.screen[offset] !== value) {
      this.screen[offset] = value;
      this.dirty.push(offset);
    }
  } // write

  /** fills the bitmap with nought and rows `from`..`to` with an attribute */
  fill(from, to, attribute) {
    for (var offset = 0; offset < 0x1800; offset++) {
      this.write(offset, 0);
    }
    for (offset = 0x1800+from*32; offset < 0x1800+(to+1)*32; offset++) {
      this.write(offset, attribute);
    }
  } // fill

  /**
   * A text in the ROM font from a cell on, each cell getting the attribute.
   * @param {number} row - 0-23.
   * @param {number} col - 0-31.
   * @param {string} text - Codes 32-127.
   * @param {number} attribute - ATTR-T.
   */
  print(row, col, text, attribute) {
    for (var i = 0; i < text.length && col+i < 32; i++) {
      var bytes = this.glyph(text.charCodeAt(i));
      var cell = ((row >> 3) << 11) | ((row & 7) << 5) | (col+i);
      for (var line = 0; line < 8; line++) {
        this.write(cell | (line << 8), bytes[line]);
      }
      this.write(0x1800+row*32+col+i, attribute);
    }
  } // print

  /** 1. the screen `LOAD ""` starts on */
  reset() {
    this.attribute = RomLoader.BASIC_ATTRIBUTE;
    this.border = RomLoader.BASIC_BORDER;
    this.fill(0, 23, this.attribute);
  } // reset

  /**
   * 2. ★ the ROM has found the BASIC's header: `Program: ` and the name on
   * row 1 (a newline comes first).
   * @param {string} name - The ten characters of the header.
   */
  programName(name) {
    this.print(1, 0, 'Program: '+name, this.attribute);
  } // programName

  /** 3. ★ `CLEAR 24575`: the screen wiped in BASIC's own colours */
  clear() {
    this.fill(0, 23, this.attribute);
  } // clear

  /**
   * 4. ★ `BORDER b: PAPER p: INK i: CLS`. The main screen takes ATTR-P;
   * the two lines of the lower screen take BORDCR — the border's colour as
   * paper with the ink the ROM picks against it (white on a dark border,
   * black on a light one).
   */
  colours() {
    var b = this.basic;
    this.border = b.border;
    this.attribute = (b.paper << 3) | b.ink;
    this.fill(0, 21, this.attribute);
    var bordcr = (b.border << 3) | (b.border < 4 ? 7 : 0);
    for (var offset = 0x1800+22*32; offset < 0x1B00; offset++) {
      this.write(offset, bordcr);
    }
  } // colours

  /** how many cells the loop of POKEs writes */
  pokes() {
    return this.basic.poke.last-this.basic.poke.first+1;
  } // pokes

  /**
   * 5. ★ one turn of `FOR x=… : POKE x,9 : NEXT x`.
   * @param {number} k - Which, from nought.
   */
  poke(k) {
    this.write(0x1800+this.basic.poke.first+k, this.basic.poke.value);
  } // poke

  /**
   * 6. and 8. ★ the ROM has found a `Bytes` header: `Bytes: ` and the name,
   * all ten characters of it, on the row DF_SZ = 0 sends it to, in ATTR-P.
   * @param {string} name - The ten characters of the header.
   */
  bytesHeader(name) {
    this.print(this.basic.messageRow, 0, 'Bytes: '+name, this.attribute);
  } // bytesHeader

  /**
   * 7. ★ a byte of the picture's block, straight into the video memory.
   * @param {number} at - Its offset from `$4000`.
   * @param {number} value - The byte.
   */
  byte(at, value) {
    if (at >= 0 && at < 6912) {
      this.write(at, value);
    }
  } // byte

} // RomLoader

/** ★ ATTR-P after NEW: black ink on white paper */
RomLoader.BASIC_ATTRIBUTE = 0x38;
/** ★ and the border white */
RomLoader.BASIC_BORDER = 7;
