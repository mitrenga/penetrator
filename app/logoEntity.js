const { RasterEntity } = await import('./svision/js/platform/canvas2D/rasterEntity.js?ver='+window.srcVersion);
const { ScreenComposer } = await import('./screenComposer.js?ver='+window.srcVersion);
// begin code

/**
 * The drawn `Penetrator` of the original's title screen, at half its size:
 * 128 x 58 pixels, drawn dot by dot as the original's pen draws it.
 *
 * ★ The original (`$8251` / `$82A3`, the strokes at `$EBC0`) draws the title
 * in 380 dots of 2 x 4 pixels over the whole width of the screen, pixel rows
 * 40-155, so the picture is 256 x 116 pixels made of blocks of 2 x 2
 * (tools/matchscreen.mjs checks {@link ScreenComposer} stroke by stroke).
 * Here one such block is one pixel and a dot of the pen 1 x 2.
 *
 * ★ After every dot the original waits `$1400` turns of the loop `$8228`
 * (26 T each) — 133 120 T, with the dot itself about 38 ms — unless `ENTER`
 * was pressed. The remake's menu keeps that pace.
 */
export class LogoEntity extends RasterEntity {

  /**
   * @param {AbstractEntity} parentEntity - The parent.
   * @param {number} x - X position.
   * @param {number} y - Y position.
   * @param {Object} data - data/screen.json.
   * @param {string} penColor - The colour of the title.
   * @param {boolean} finished - True shows the whole title at once.
   */
  constructor(parentEntity, x, y, data, penColor, finished) {
    super(parentEntity, x, y, LogoEntity.WIDTH, LogoEntity.HEIGHT, penColor, false);
    this.id = 'LogoEntity';
    this.composer = new ScreenComposer(data);
    this.screen = ScreenComposer.newScreen();
    this.state = this.composer.logoStart();
    this.started = false;           // the time of the first loop, ms
    this.finished = false;
    if (finished) {
      this.finish();
    }
  } // constructor

  /** draws all the dots that are left */
  finish() {
    while (this.composer.logoStep(this.screen, this.state)) {
    }
    this.finished = true;
    this.invalidate();
  } // finish

  /**
   * Draws the dots whose time has come.
   * @param {number} timestamp - The time, ms.
   */
  loopEntity(timestamp) {
    if (this.finished) {
      return;
    }
    if (this.started === false) {
      this.started = timestamp;
    }
    var due = Math.floor((timestamp-this.started)/LogoEntity.DOT_MS)+1;
    var changed = false;
    while (this.state.steps < due) {
      if (!this.composer.logoStep(this.screen, this.state)) {
        this.finished = true;
        break;
      }
      changed = true;
    }
    if (changed) {
      this.invalidate();
    }
  } // loopEntity

  paintRaster(data) {
    var px = this.pixels;
    var ink = RasterEntity.colorValue(this.penColor);
    var i = 0;
    for (var y = 0; y < LogoEntity.HEIGHT; y++) {
      // the top line of the block of 2 x 2 in the video memory
      var line = LogoEntity.TOP+2*y;
      var row = ((line & 0xC0) << 5) | ((line & 7) << 8) | ((line & 0x38) << 2);
      for (var x = 0; x < LogoEntity.WIDTH; x++) {
        // the left pixel of the block: bits 7, 5, 3, 1 of the byte
        px[i++] = (this.screen[row+(x >> 2)] >> (7-2*(x & 3))) & 1 ? ink : 0;
      }
    }
  } // paintRaster

} // LogoEntity

// half of the original's 256 x 116
LogoEntity.WIDTH = 128;
LogoEntity.HEIGHT = 58;
// ★ the first pixel row of the title on the original's screen
LogoEntity.TOP = 40;
// ★ a dot of the pen: the delay `$8228` with BC = `$1400` and the dot, ms
LogoEntity.DOT_MS = 38;
