// begin code

/**
 * Geometry and timing of the Penetrator screen, read out of the original's
 * own code (sources/docs/screen_layout.md, hw_notes.md).
 *
 * The screen is the plain ZX Spectrum one: 256x192 pixels, attributes in 8x8
 * cells. The game draws straight into video memory.
 */
export const ScreenLayout = {

  WIDTH: 256,
  HEIGHT: 192,

  CELL: 8,
  COLS: 32,
  ROWS: 24,

  // ★ row 0: `Stage 1. Player -1- Score      0`; rows 1-22: the play area
  // (176 px); row 23: `Danger` and `Ships` ($9DE0)
  STATUS_ROW: 0,
  PLAY_ROW: 1,
  PLAY_ROWS: 22,
  DANGER_ROW: 23,

  // ★ the ZX Spectrum 48K: 69 888 T states a frame at 3.5 MHz, 50.08 Hz
  FRAME_TSTATES: 69888,
  CLOCK: 3500000,

  // ★ The original runs with the interrupts off and its main loop ($8902)
  // waits for nothing: a pass — the landscape one column (4 px) on — takes
  // 160 286 to 345 546 T states by what there is to draw, 251 007 T = 71.7 ms
  // on average (tools/tracecadence.py, the demonstration game). ? The remake
  // ticks at that average, steadily (the proposal of ZADANI chap. 10; the
  // operator decides between it and a model of the pass's length).
  PASS_MS: 72

}; // ScreenLayout
