const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { AbstractEntity } = await import('./svision/js/abstractEntity.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { FireworksEntity } = await import('./fireworksEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ButtonEntity } = await import('./svision/js/platform/canvas2D/buttonEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
// begin code

/**
 * ABOUT GAME as a screen of its own: the title on row 1 and the original's
 * copyright line on row 23 as the menu has them, and the about text and its
 * buttons between them, all of the width, in the proportional ROM font.
 * Silent like the menu.
 *
 * ★ Behind it all the original's fireworks (`$A550`, FireworksEntity) go on
 * without an end; the text and the buttons are drawn over them, so the
 * panel and the copyright line have no background of their own.
 *
 * The title bar keeps the dialog's counter: five clicks on it show the game
 * statistics from the server, five more the system information, five more the
 * text again. CLOSE (Escape, GamepadExit) goes back to the menu, MORE INFO
 * (Enter, GamepadOK) opens the about page.
 */
export class AboutModel extends AbstractModel {

  constructor(app) {
    super(app);
    this.id = 'AboutModel';

    this.gameInfoEntity = null;
    this.titleEntity = null;
    this.subtitleEntity = null;
    this.copyrightEntity = null;
    this.aboutEntity = null;
    this.fireworksEntity = null;

    // the about panel under the title, all of the width: its heading one
    // empty row below the title (row 3), one more
    // empty row, the text from row 5, the buttons above the copyright
    // line on row 23 — all of it in the proportional ROM font
    this.panelX = 0;
    this.panelY = 3*8;
    this.panelWidth = 32*8;
    this.panelHeight = 19*8;
    this.panelBkColor = ZXColor.black;

    this.aboutText = 'Penetrator is a remake of the 1982 ZX␣Spectrum game written by Philip Mitchell at Beam Software ' +
                    'and published by Melbourne House.\n' +
                    'Fly the ship through four stages of caves, shoot the missiles that rise from the ground, bomb the ' +
                    'radars that guide them and destroy the store of neutron bombs at the far end - then fly all the way ' +
                    'back.\n' +
                    'The high scores are kept in the hall of fame on the server.';
    this.statsText = 'error:\nstatistics data not available!';
    this.clickCounter = 0;
  } // constructor

  newBorderEntity() {
    // no X in the border: CLOSE and the ESC of the panel go back to the menu
    return new BorderEntity(false, false);
  } // newBorderEntity

  init() {
    super.init();

    this.borderEntity.bkColor = ZXColor.black;
    this.desktopEntity.bkColor = ZXColor.black;

    // the data file: at once from localStorage, or from the server when it
    // is missing there (R-062)
    this.loadDataFiles(['fireworks'], (files, error) => this.initData(files, error));
  } // init

  /**
   * The part of init() that needs the data files. Runs inside init() when
   * they are in localStorage, later when they had to come from the server.
   * @param {Object|null} files - The data files, or null.
   * @param {Error} [error] - Why they are missing.
   */
  initData(files, error) {
    if (this.app.model !== this) {
      return;
    }
    if (!files) {
      this.app.showErrorMessage(error ? error.message : 'Game data could not be loaded.', 'restart');
    }
    // ★ the original's fireworks behind everything, all of the screen; the
    // chance of the show is seeded by the clock (a decoration, not the game)
    if (files && files.fireworks) {
      this.fireworksEntity = new FireworksEntity(this.desktopEntity, 0, 0, files.fireworks, Date.now());
      this.desktopEntity.addEntity(this.fireworksEntity);
    }
    // the head of the remake's screens: the title on row 1 as the menu has
    // it, and the original's copyright line on row 23
    this.titleEntity = new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8Mono, 0, 1*8, this.desktopWidth, 8, 'P E N E T R A T O R', ZXColor.brightCyan, false, {align: 'center'});
    this.desktopEntity.addEntity(this.titleEntity);
    this.copyrightEntity = new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8Mono, 0, 23*8, this.desktopWidth, 8, '©1982 Beam Software', ZXColor.brightWhite, false, {align: 'center'});
    this.desktopEntity.addEntity(this.copyrightEntity);

    // the about text and the buttons, over the middle of the frame
    this.aboutEntity = new AbstractEntity(this.desktopEntity, this.panelX, this.panelY, this.panelWidth, this.panelHeight, false, false);
    this.desktopEntity.addEntity(this.aboutEntity);
    var w = this.panelWidth, h = this.panelHeight;
    var fonts = this.app.fonts.zxFonts8x8;
    this.aboutEntity.addEntity(new ButtonEntity(this.aboutEntity, fonts, 0, 0, w, 8, 'ABOUT GAME', {id: 'clickLabel'}, [], ZXColor.brightRed, false, {align: 'center', member: 'titleBar', hoverColor: ZXColor.black, clickColor: ZXColor.black}));
    this.aboutEntity.addEntity(new TextEntity(this.aboutEntity, fonts, 0, 2*8, w, h-5*8, this.aboutText, ZXColor.brightWhite, false, {align: 'justify', textWrap: true, member: 'aboutText'}));
    // the buttons as CANCEL / OK of the player name dialog draw them
    // (PlayerNameEntity): the font's height plus 8, the text 4 px down, 2 px
    // over the bottom edge
    var buttonHeight = fonts.charsHeight+8;
    var buttonY = h-buttonHeight-2;
    var topMargin = Math.floor((buttonHeight-fonts.charsHeight)/2);
    this.aboutEntity.addEntity(new ButtonEntity(this.aboutEntity, fonts, 0, buttonY, 76, buttonHeight, 'MORE INFO', {id: 'openAboutURL'}, ['Enter', 'GamepadOK'], ZXColor.brightWhite, ZXColor.green, {align: 'center', topMargin: topMargin}));
    this.aboutEntity.addEntity(new ButtonEntity(this.aboutEntity, fonts, w-52, buttonY, 52, buttonHeight, 'CLOSE', {id: 'closeAbout'}, ['Escape', 'GamepadExit'], ZXColor.brightWhite, ZXColor.blue, {align: 'center', topMargin: topMargin}));

    this.fetchData('stats.db', false, {});


    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});
  } // initData

  setData(data) {
    this.statsText = '';
    Object.entries(data.data).forEach(([periodKey, periodValue]) => {
      this.statsText += periodKey + ': [';
      Object.entries(periodValue).forEach(([key, value]) => {
        this.statsText += key + ':' + value + ', ';
      });
      this.statsText = this.statsText.slice(0, -2) + ']\n';
    });
  } // setData

  errorData(error) {
  } // errorData

  /**
   * Switches the panel between the about text, the statistics and the system
   * information, by the count of clicks on the title bar.
   * @returns {void}
   */
  updateAbout() {
    switch (Math.floor(this.clickCounter/5)) {
      case 1:
        this.sendEvent(0, {id: 'updateEntity', member: 'titleBar', text: 'GAME STATS'});
        this.sendEvent(0, {id: 'updateEntity', member: 'aboutText', text: this.statsText});
        break;
      case 2:
        this.sendEvent(0, {id: 'updateEntity', member: 'titleBar', text: 'SYSTEM INFO'});
        var ipLabelSeparator = ' ';
        if (window.clientIP.indexOf(':') >= 0) {
          ipLabelSeparator = '\n';
        }
        var sysInfoText =
          'version: ' + this.app.version + '\n' +
          'element: ' + this.app.element.clientWidth + ' x ' + this.app.element.clientHeight + '\n' +
          'canvas: ' + this.app.element.width + ' x ' + this.app.element.height + '\n' +
          'ratio: ' + this.app.layout.ratio + '\n' +
          'ip:' + ipLabelSeparator + window.clientIP + '\n';
        this.sendEvent(0, {id: 'updateEntity', member: 'aboutText', text: sysInfoText});
        break;
      default:
        this.sendEvent(0, {id: 'updateEntity', member: 'titleBar', text: 'ABOUT GAME'});
        this.sendEvent(0, {id: 'updateEntity', member: 'aboutText', text: this.aboutText});
        break;
    }
  } // updateAbout

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {
      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;

      case 'closeAbout':
        this.app.setModel('MenuModel');
        return true;

      case 'openAboutURL':
        window.location.href = 'about';
        return true;

      case 'clickLabel':
        if (this.clickCounter < 14) {
          this.clickCounter++;
        } else {
          this.clickCounter = 0;
        }
        if (this.clickCounter%5 == 0) {
          this.updateAbout();
        }
        return true;

      case 'resizeModel':
        if (this.clickCounter > 9) {
          this.updateAbout();
        }
        return false;
    }

    return false;
  } // handleEvent

  loopModel(timestamp) {
    super.loopModel(timestamp);

    if (this.fireworksEntity) {
      this.fireworksEntity.loopEntity(timestamp);
    }
    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    }

    this.drawModel();
  } // loopModel

} // AboutModel
