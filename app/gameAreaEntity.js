const { ZXVideoRAMEntity } = await import('./svision/js/platform/canvas2D/zx/zxVideoRAMEntity.js?ver='+window.srcVersion);
const { ScreenLayout } = await import('./screenLayout.js?ver='+window.srcVersion);
// begin code

/**
 * The game's 256x192 picture: a ZX Spectrum video memory, panel included.
 *
 * ★ The original draws straight into the video memory — the landscape as a
 * line XORed out and in every pass, the sprites XORed over it, the attributes
 * under them recoloured — and its collisions read it back. The worker keeps
 * such a memory and draws into it in the original's order
 * (landscapeRenderer.js, penetratorLogic.js); every `frame` brings its 6912
 * bytes and this entity shows them. The memory, the painting, the FLASH and the off-screen
 * cache are svision's {@link ZXVideoRAMEntity} (R-003, R-022) — the library
 * needs nothing new for the scrolling landscape, because nothing scrolls.
 *
 * **The smooth scroll — on by default in steps of 1 px**, switched off in
 * SETTINGS > DISPLAY (the operator, 2026-12-07; in the dev mode
 * `?devSmooth=2` shows 2 px, `?devSmooth=0` turns it off). ★ The original
 * moves the landscape a column of 4 px a pass. The game does the same and
 * is measured that way; only the *display* is finer: a frame comes with the
 * landscape's part of the bitmap (`landscape`) apart, and between two passes
 * that part is shown short of its place in steps of `stepPx` pixels — by
 * 2 px (`?devSmooth=2`: two places a pass, half a pass each), or
 * by 1 px (the default: three, two, one and no pixel short, a quarter of
 * a pass each) — the rest of the screen (the panel, the ship,
 * what flies) stands where the game put it. The strip that the shift
 * uncovers at the edge comes from the frame before. The attributes do not
 * move: colour is by cells of 8 px, as on the machine.
 */
export class GameAreaEntity extends ZXVideoRAMEntity {

  constructor(parentEntity, x, y) {
    super(parentEntity, x, y, {col: 0, row: 0, cols: ScreenLayout.COLS, rows: ScreenLayout.ROWS});
    this.id = 'GameAreaEntity';
    // the smooth scroll: off shows every frame as the game made it;
    // GameModel sets both from `?devSmooth`
    this.smooth = false;
    this.stepPx = 2;                // the step of the display: 1 or 2 px
    this.frame = null;              // the last frame of the worker
    this.before = null;             // the landscape of the frame before it
    this.arrived = 0;               // when the last frame came (ms)
    this.short = 0;                 // how many pixels short the landscape is shown
    this.composed = new Uint8Array(6912);
  } // constructor

  /**
   * Shows a frame of the worker.
   * @param {Object} data - The `frame` message (WORKER-PROTOCOL.md).
   * @param {number} [now] - The time of its arrival, ms.
   */
  setFrame(data, now) {
    if (!data.screen) {
      return;
    }
    this.before = this.frame && this.frame.landscape ? this.frame.landscape : null;
    this.frame = data;
    this.arrived = now || 0;
    var moving = this.smooth && data.moved && data.landscape && this.before;
    this.short = moving ? GameAreaEntity.COLUMN-this.stepPx : 0;
    this.show();
  } // setFrame

  /**
   * Between two frames: moves the landscape on when its time has come.
   * @param {number} now - The time, ms (the same clock as setFrame's).
   * @returns {boolean} True when the picture changed and is to be drawn.
   */
  step(now) {
    if (this.short === 0 || !this.frame) {
      return false;
    }
    var steps = GameAreaEntity.COLUMN/this.stepPx;
    var part = (this.frame.passMs || 70)/steps;
    var short = Math.max(0, steps-1-Math.floor((now-this.arrived)/part))*this.stepPx;
    if (short === this.short) {
      return false;
    }
    this.short = short;
    this.show();
    return true;
  } // step

  /** puts the frame, with its landscape `short` pixels short, on the screen */
  show() {
    var data = this.frame;
    if (this.short === 0) {
      this.restore(data.screen);
      return;
    }
    var out = this.composed;
    out.set(data.screen);
    var now = data.landscape, before = this.before;
    var r = this.short;
    // the play area: character rows 1-22
    for (var y = 8; y < 184; y++) {
      var row = ((y & 0xC0) << 5) | ((y & 7) << 8) | ((y & 0x38) << 2);
      var i, moved;
      if (data.moved < 0) {
        // the landscape goes left: shown `r` px to the right of its place,
        // the left edge still holds the end of the column that is leaving
        for (i = 31; i >= 0; i--) {
          moved = i > 0 ? ((now[row+i] >> r) | (now[row+i-1] << (8-r))) & 0xFF
                        : (now[row] >> r) | ((before[row] << (4-r)) & (0xFF << (8-r)) & 0xFF);
          out[row+i] = data.screen[row+i] ^ now[row+i] ^ moved;
        }
      } else {
        // the landscape goes right: shown `r` px to the left of its place
        for (i = 0; i < 32; i++) {
          moved = i < 31 ? ((now[row+i] << r) | (now[row+i+1] >> (8-r))) & 0xFF
                         : ((now[row+31] << r) & 0xFF) | ((before[row+31] & 0x0F) >> (4-r));
          out[row+i] = data.screen[row+i] ^ now[row+i] ^ moved;
        }
      }
    }
    this.restore(out);
  } // show

} // GameAreaEntity

// a column of the landscape is 4 px
GameAreaEntity.COLUMN = 4;
