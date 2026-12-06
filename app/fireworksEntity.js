const { ZXVideoRAMEntity } = await import('./svision/js/platform/canvas2D/zx/zxVideoRAMEntity.js?ver='+window.srcVersion);
const { Fireworks } = await import('./fireworks.js?ver='+window.srcVersion);
// begin code

/**
 * The original's fireworks (`$A550`) as a picture of the whole screen: a ZX
 * video memory that {@link Fireworks} draws into, shown by svision's
 * {@link ZXVideoRAMEntity}.
 *
 * ★ The original runs the show for 100 rounds before its title and for 1000
 * after the store of bombs is destroyed. ? Here it never ends: the count of
 * rounds is Infinity, so idle rockets are launched for ever (the operator,
 * 2026-12-06).
 *
 * ★ The original waits for no frame: a round takes 49 000 to 171 000 T
 * states by what there is to draw. ? The entity goes at the average of the
 * shows of 1000 rounds, steadily ({@link Fireworks.ROUND_MS}), one round a
 * call at most — a round missed is not made up for.
 */
export class FireworksEntity extends ZXVideoRAMEntity {

  /**
   * @param {AbstractEntity} parentEntity - The parent.
   * @param {number} x - X position.
   * @param {number} y - Y position.
   * @param {Object} data - data/fireworks.json.
   * @param {number} seed - The seed of the show's chance.
   */
  constructor(parentEntity, x, y, data, seed) {
    super(parentEntity, x, y, {col: 0, row: 0, cols: 32, rows: 24});
    this.id = 'FireworksEntity';
    this.fireworks = new Fireworks(data, {seed: seed});
    this.fireworks.start(Infinity);
    this.last = false;              // the time of the last round, ms
    this.restore(this.fireworks.screen);
  } // constructor

  /**
   * A round of the show when its time has come.
   * @param {number} timestamp - The time, ms.
   */
  loopEntity(timestamp) {
    if (this.last === false) {
      this.last = timestamp;
      return;
    }
    if (timestamp-this.last < Fireworks.ROUND_MS) {
      return;
    }
    this.last += Fireworks.ROUND_MS;
    if (timestamp-this.last >= Fireworks.ROUND_MS) {
      this.last = timestamp;
    }
    this.fireworks.round();
    this.restore(this.fireworks.screen);
  } // loopEntity

} // FireworksEntity
