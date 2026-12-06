const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { AbstractEntity } = await import('./svision/js/abstractEntity.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { LogoEntity } = await import('./logoEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ButtonEntity } = await import('./svision/js/platform/canvas2D/buttonEntity.js?ver='+window.srcVersion);
const { MenuEntity } = await import('./svision/js/platform/canvas2D/menuEntity.js?ver='+window.srcVersion);
const { ZXPlayerNameEntity } = await import('./svision/js/platform/canvas2D/zx/zxPlayerNameEntity.js?ver='+window.srcVersion);
const { ZXVolumeEntity } = await import('./svision/js/platform/canvas2D/zx/zxVolumeEntity.js?ver='+window.srcVersion);
const { ZXSettingsEntity } = await import('./svision/js/platform/canvas2D/zx/zxSettingsEntity.js?ver='+window.srcVersion);
const { ZXWaitForAudioEventEntity } = await import('./svision/js/platform/canvas2D/zx/zxWaitForAudioEventEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { ZXDialogEntity } = await import('./svision/js/platform/canvas2D/zx/zxDialogEntity.js?ver='+window.srcVersion);
const { ZXDialogProperties } = await import('./svision/js/platform/canvas2D/zx/zxDialogProperties.js?ver='+window.srcVersion);
const { DialogTheme } = await import('./svision/js/platform/canvas2D/dialogs/dialogTheme.js?ver='+window.srcVersion);
// begin code

/**
 * Main menu, the same structure as the other ZX remakes: white on black as
 * the original's own screens are, the original's drawn `Penetrator` at half
 * its size on top (LogoEntity, 128 x 58 px, drawn by the pen as the original
 * draws it) and the items below.
 *
 * ★ The original's menu is its screen `INSTRUCTIONS` (`$8060`): `"1" OR "2"
 * FOR NUMBER OF PLAYERS`, `"T" FOR TRAINING CONTROL CENTER`, `"E" FOR THE
 * LANDSCAPE EDITOR`, `"L" TO LOAD ANOTHER LANDSCAPE`, `"S" TO DISABLE
 * SIRENS` — ScreenComposer builds it out of the original's data and
 * tools/matchscreen.mjs checks it. The remake's menu is its own, as with its
 * siblings (ZADANI chap. 10): one player, the player's name, the hall of
 * fame on the server, SOUNDS, SETTINGS (the keys, the touch controls, the
 * gamepad), LOAD TAPE and ABOUT GAME. The editor and the loading of
 * landscapes are not converted at all.
 *
 * The menu itself never touches the audio buses (R-024); items that need
 * sound go through ZXWaitForAudioEventEntity first when the browser wants a
 * user gesture.
 */
export class MenuModel extends AbstractModel {

  constructor(app, selectionItem) {
    super(app);
    this.id = 'MenuModel';

    // ? the colours are the remake's: the game itself in bright yellow, the
    // choices in bright cyan (the colour of the title in the loading
    // picture), ABOUT GAME in bright white
    var game = ZXColor.brightYellow, choice = ZXColor.brightCyan, about = ZXColor.brightWhite;
    this.menuItems = [
      {t1: 'START GAME', event: {id: 'startGame'}, penColor: game},
      {t1: 'PLAYER NAME', event: {id: 'setPlayerName'}, penColor: game},
      {t1: 'HALL OF FAME', event: {id: 'showHallOfFame'}, penColor: game},
      {t1: 'SOUNDS', event: {id: 'setSounds'}, penColor: choice},
      {t1: 'SETTINGS', event: {id: 'setSettings'}, penColor: choice},
      {t1: 'LOAD TAPE', event: {id: 'startTapeLoading'}, penColor: choice},
      {t1: 'ABOUT GAME', event: {id: 'showAbout'}, penColor: about}
    ];
    this.menuOptions = {
      fonts: this.app.fonts.zxFonts8x8,
      // the items below the title
      leftMargin: 4,
      rightMargin: 4,
      topMargin: 8,
      itemHeight: 12,
      t1LeftMargin: 3,
      t1TopMargin: 2,
      t2Width: 96,
      t2RightMargin: 3,
      t2TopMargin: 2,
      textColor: ZXColor.brightWhite,
      // the bar takes the colour of the selected item's group (selectionBarColor
      // false) and the text goes black on it
      selectionTextColor: ZXColor.black,
      selectionBarColor: false,
      hoverColor: '#333333ff',
      selectionHoverColor: false,
      clickColor: '#444444ff',
      selectionClickColor: false,
      selection: selectionItem
    };
    // the dialogs opened from the menu: a black window with the title in
    // bright red over the black screen below the panel. The contents come from svision and are
    // laid out for 200 x 124 px; the window has no frame, only the title bar,
    // so they get 192 x 117 — the right edge of the volume panel (MAX, +) and
    // of the keyboard loses up to 6 px, the bottom row moves up with the
    // height. It fills cells 4-27 in width and has the title on the row of
    // the menu's first item (y 42), with the bottom edge at 168. What is not set here is the default of
    // ZXDialogProperties (the look of Manic Miner)
    this.dialogProperties = ZXDialogProperties.merge({
      x: 32,
      y: 42,
      width: 192,
      height: 126,
      frameWidth: 0,
      titleColor: ZXColor.brightRed,
      bkColor: ZXColor.black,
      // the title and the buttons in the proportional ROM font, as the about
      // screen and the hall of fame have them
      fonts: 'zxFonts8x8',
      theme: {
        buttonFont: 'zxFonts8x8',
        penColor: ZXColor.brightWhite,
        valueColor: choice,
        selectionColor: game,
        selectionPenColor: ZXColor.black,
        hoverColor: '#333333ff',
        clickColor: '#444444ff',
        separatorColor: ZXColor.brightWhite,
        iconColor: ZXColor.brightCyan,
        sliderColor: ZXColor.brightWhite,
        keyboardButtonsBkColor: ZXColor.brightCyan,
        // the default keyboard is 194 px wide, the panel 192: the rows are shifted
        // by 7 instead of 9 and SPACE is 23 instead of 25, so the widest row is
        // exactly 192. `update` merges `buttons` key by key (the other keys stay)
        // and replaces `rows` whole
        keyboardLayout: {
          action: 'update',
          options: {
            rows: [{shiftX: 0}, {shiftX: 5}, {shiftX: 10}, {shiftX: 0}],
            buttons: {
              '⇧': {width: 19},
              ' ': {width: 21}
            }
          }
        }
      },
      // the remap dialog covers the whole settings window, its title bar
      // included: the contents start 9 px under the top of the window, so the
      // dialog sits at -9 and the contents must not clip it. It looks like the
      // settings window itself: no frame, black panel, the title in bright
      // red, the same colours inside
      clipsChildren: false,
      remapKeys: {
        x: 0,
        y: -9,
        width: 192,
        height: 126,
        frameWidth: 0,
        titleColor: ZXColor.brightRed,
        bkColor: ZXColor.black,
        theme: {
          penColor: ZXColor.brightWhite,
          valueColor: choice,
          // the field awaiting the key: black cursor on cyan
          selectionColor: ZXColor.cyan,
          selectionPenColor: ZXColor.black
        }
      },
      // the gesture for audio: the popup of the about panel, black on yellow
      waitForAudioEvent: {frameColor: ZXColor.black, bkColor: ZXColor.brightYellow, theme: {penColor: ZXColor.black}}
    });

    // the settings and the volume dialogs: the window from row 3 to row 22
    // (24-176), so that the title is where the hall of fame and the about
    // screen have their heading and the bottom buttons end at 174, as their
    // buttons do
    this.settingsProperties = DialogTheme.mergeDeep(this.dialogProperties, {
      y: 24,
      height: 152,
      // and the settings window all the width of the desktop
      x: 0,
      width: 256,
      // the remap dialog covers the whole settings window, so it grows with
      // it; it and the gamepad list are in the proportional ROM font as well
      remapKeys: {
        width: 256,
        height: 152,
        fonts: 'zxFonts8x8',
        theme: {labelFont: 'zxFonts8x8', buttonFont: 'zxFonts8x8'}
      },
      // eight rows of the font's height plus 5 in a 1 px frame
      // (SelectingGamepadEntity.windowHeight): 106 px instead of 83
      selectingGamepad: {
        height: 106,
        fonts: 'zxFonts8x8',
        theme: {labelFont: 'zxFonts8x8'}
      },
      // its items in the proportional ROM font too: all of the labels fit in
      // the full width (the widest is FLY RIGHT); only the mouse tab's
      // CONTROL IS DISABLED is 15 px wider than its area and spills into the
      // margins on either side
      theme: {labelFont: 'zxFonts8x8'}
    });
    // the volume dialog: rows 3-22 as well, its labels in the proportional
    // ROM font too, and the window 240 px wide (8-248) instead of 192, because
    // CHANGE VOLUME FOR GAME SOUNDS is 226 px in that font
    this.soundsProperties = DialogTheme.mergeDeep(this.dialogProperties, {
      y: 24,
      height: 152,
      x: 8,
      width: 240,
      theme: {labelFont: 'zxFonts8x8'}
    });

    // the player name dialog: the same black window, but the keys of its
    // keyboard bright white and a held CAPS SHIFT / SYMBOL SHIFT bright
    // yellow; the other dialogs keep the menu's. The window is rows 3-22
    // (24-176) like the settings and the volume dialogs, so the title is where
    // theirs is and CANCEL / OK end where their buttons do. The prompt, the
    // input and the keyboard, centred between the top and the buttons, are
    // moved 5 px down to stay where the window of 34-176 had them. A plain
    // deep merge over the menu's properties: ZXDialogProperties.merge would
    // fill them in from the ZX defaults again (the yellow window of Manic Miner)
    this.playerNameProperties = DialogTheme.mergeDeep(this.dialogProperties, {
      y: 24,
      height: 152,
      theme: {
        inputBlockShift: 5,
        keyboardButtonsBkColor: ZXColor.brightWhite,
        keyboardButtonsShiftColor: ZXColor.brightYellow
      }
    });

    this.titleEntity = null;
    this.subtitleEntity = null;
    this.versionEntity = null;
    this.remakeEntity = null;
    this.menuEntity = null;
    this.newVersionAvailable = false;
    // the window of the dialog open from the menu (openDialog), while it lasts
    this.dialogEntity = null;
    this.gameInfoEntity = null;
  } // constructor

  newBorderEntity() {
    return new BorderEntity(false, false);
  } // newBorderEntity

  init() {
    super.init();

    this.borderEntity.bkColor = ZXColor.black;
    this.desktopEntity.bkColor = ZXColor.black;

    // the data files: at once from localStorage, or from the server when
    // they are missing there (R-062)
    this.loadDataFiles(['screen', 'sound'], (files, error) => this.initData(files, error));

    this.sendEvent(0, {id: 'closeAllAudioBuses'});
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
    // ★ the title: the original's drawn `Penetrator` at half its size,
    // 128 x 58 px, centred, right at the top edge on pixel rows 0-57, white as the original's
    // title is (its attribute `$07`). The pen draws it the first
    // time the menu comes up; after that it is there at once
    if (files && files.screen) {
      this.titleEntity = new LogoEntity(this.desktopEntity, (this.desktopWidth-LogoEntity.WIDTH)/2, 0, files.screen, ZXColor.white, this.app.logoDrawn === true);
      this.desktopEntity.addEntity(this.titleEntity);
    }
    // below the title: cells 4-27, 4 px kept free on either side; the seven
    // items on pixel rows 62-145
    this.menuEntity = new MenuEntity(this.desktopEntity, 36, 54, 184, 96, this.desktopEntity.bkColor, this.menuOptions, this, this.getMenuData);
    this.desktopEntity.addEntity(this.menuEntity);

    // the version, centred in the ZX font on row 20; still a button, because
    // a newer version on the server turns it into UPGRADE !
    var versionText = 'v'+this.app.version;
    var versionWidth = 20*8;                            // twenty cells, centred
    this.versionEntity = new ButtonEntity(this.desktopEntity, this.app.fonts.zxFonts8x8Mono, (this.desktopWidth-versionWidth)/2, 20*8, versionWidth, 8, versionText, {id: 'upgradeApp'}, [], ZXColor.brightWhite, ZXColor.black, {align: 'center'});
    this.desktopEntity.addEntity(this.versionEntity);
    // suppress the hover/click colors resolved in init(), so the button always
    // looks like plain text
    this.versionEntity.hoverColor = false;
    this.versionEntity.clickColor = false;
    this.checkServerVersion();
    // the remake's own line on the bottom row, in white, as in Manic Miner
    this.remakeEntity = new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8, 0, 23*8, this.desktopWidth, 8, this.app.copyright, ZXColor.white, false, {align: 'center'});
    this.desktopEntity.addEntity(this.remakeEntity);


    // the flash clock of the ZX attributes (app.stack.flashState, 330 ms like
    // the ROM's 16 frames): the blinking cursor of the remap dialog and of the
    // player name input reads it, so the menu has to keep it going like every
    // other model
    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});
  } // initData


  checkServerVersion() {
    var receiver = {
      id: this.id+'Version',
      fetchDataId: '',
      setData: (data) => {
        if (data.data.version && data.data.version !== 'unknown' && data.data.version !== this.app.version) {
          this.newVersionAvailable = true;
          // not over the copyright line of an open dialog; showVersion() puts
          // UPGRADE ! there when the dialog closes
          if (this.dialogEntity === null) {
            this.showVersion();
          }
        }
      },
      errorData: () => {}
    };
    receiver.fetchDataId = this.app.fetchData('version.db', false, {}, receiver);
  } // checkServerVersion

  getMenuData(self, key, row) {
    switch (key) {

      case 'numberOfItems':
        return self.menuItems.length;

      case 't2':
        switch (row) {
          case 1:
            return self.app.playerName;
          case 3:
            return self.volumeText(self.app.audioManager.volume.sounds);
        }
        break;

      default:
        if (key in self.menuItems[row]) {
          return self.menuItems[row][key];
        }
        break;

    }
    return '';
  } // getMenuData

  /**
   * The level as the volume dialog words it (VolumeControl.levelText): OFF,
   * 10%..90%, MAX.
   * @param {number} volume - A slider's 0-10.
   * @returns {string}
   */
  volumeText(volume) {
    return ZXVolumeEntity.levelText(volume);
  } // volumeText

  /**
   * Opens a dialog from the menu: the window with the title (ZXDialogEntity)
   * over the black screen below the panel, placed and coloured by the dialog
   * properties, and the contents the factory makes for it, as the modal of
   * the desktop.
   * @param {string} title - The text of the title bar.
   * @param {Function} contentFactory - Called with the window, returns the contents entity.
   */
  openDialog(title, contentFactory, properties) {
    var p = properties || this.dialogProperties;
    this.dialogEntity = new ZXDialogEntity(this.desktopEntity, p.x, p.y, p.width, p.height, title, p, contentFactory);
    this.desktopEntity.addModalEntity(this.dialogEntity);
    // while the dialog is open the bottom band shows the copyright line of the
    // original's screen instead of the version, like the hall of fame and the
    // about screen do; the version comes back when the dialog closes
    // (handleEvent, 'destroy' of the window). The version sits on row 20,
    // which the dialogs cover, so the copyright line goes down to row 23 in
    // place of the remake's line, as on the about and hall of fame screens,
    // and showVersion() brings both back
    this.versionEntity.y = 23*8;
    this.remakeEntity.hide = true;
    // the dialogs start on pixel row 24 or 42 and would cut the drawn title
    // in two, so it goes away with them
    if (this.titleEntity) {
      this.titleEntity.hide = true;
    }
    this.versionEntity.setText('©1982 Beam Software');
    this.versionEntity.setPenColor(ZXColor.brightWhite);
  } // openDialog

  /**
   * Puts the version back on the bottom band: the version number, or UPGRADE !
   * in red when the server has a newer one.
   */
  showVersion() {
    this.versionEntity.y = 20*8;
    this.remakeEntity.hide = false;
    if (this.titleEntity) {
      this.titleEntity.hide = false;
    }
    if (this.newVersionAvailable) {
      this.versionEntity.setText('UPGRADE !');
      this.versionEntity.setPenColor(ZXColor.brightRed);
    } else {
      this.versionEntity.setText('v'+this.app.version);
      this.versionEntity.setPenColor(ZXColor.brightWhite);
    }
  } // showVersion

  /**
   * Asks for the browser's gesture for audio before an action that plays
   * sound: ZXWaitForAudioEventEntity in a window without a title, centred on
   * the screen, coloured by the `waitForAudioEvent` dialog properties.
   * @param {string} continueEvent - The event sent when the gesture comes.
   */
  openWaitForAudioEvent(continueEvent) {
    var p = this.dialogProperties.waitForAudioEvent;
    this.desktopEntity.addModalEntity(new ZXDialogEntity(this.desktopEntity, 66, 77, 124, 41, false, p, (dialog) => new ZXWaitForAudioEventEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, continueEvent, p)));
  } // openWaitForAudioEvent

  handleEvent(event) {
    // the dialog's window closing — the desktop removes it in super.handleEvent
    // and returns true, so the version has to come back before that
    if (event.id == 'destroy' && event.entity === this.dialogEntity) {
      this.dialogEntity = null;
      this.showVersion();
    }
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {
      case 'startGame':
        if (!this.app.playerName.length) {
          this.openDialog('PLAYER NAME', (dialog) => new ZXPlayerNameEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, true, this.playerNameProperties), this.playerNameProperties);
          return true;
        } else {
          if (this.app.inputEventsManager.needEventForAudio()) {
            this.openWaitForAudioEvent('startGame2');
            return true;
          }
        }
      case 'startGame2':
        this.app.startGame();
        return true;

      case 'setPlayerName':
        this.openDialog('PLAYER NAME', (dialog) => new ZXPlayerNameEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, false, this.playerNameProperties), this.playerNameProperties);
        return true;

      case 'showHallOfFame':
        // a screen of its own (hallOfFameModel.js); silent, so no gesture for
        // audio is needed on the way
        this.app.setModel('HallOfFameModel');
        return true;

      case 'setSounds':
        // the sample is AudioManager.volumeSample
        this.openDialog('SOUNDS', (dialog) => new ZXVolumeEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, 'sounds', 'audioBusSoundsLevel', 'volumeSample', this.soundsProperties), this.soundsProperties);
        return true;

      case 'setSettings':
        this.openDialog('SETTINGS', (dialog) => new ZXSettingsEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, this.app.controlsOptions, this.settingsProperties), this.settingsProperties);
        return true;

      case 'startTapeLoading':
        if (this.app.inputEventsManager.needEventForAudio()) {
          this.openWaitForAudioEvent('startTapeLoading2');
          return true;
        }
      case 'startTapeLoading2':
        this.app.setModel('TapeLoadingModel');
        return true;

      case 'showAbout':
        // a screen of its own (aboutModel.js)
        if (this.app.inputEventsManager.needEventForAudio()) {
          this.openWaitForAudioEvent('showAbout2');
          return true;
        }
      case 'showAbout2':
        this.app.setModel('AboutModel');
        return true;

      case 'upgradeApp':
        if (this.newVersionAvailable) {
          this.app.upgradeApp();
        }
        return true;

      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;
    }

    return false;
  } // handleEvent

  loopModel(timestamp) {
    super.loopModel(timestamp);

    // the pen of the title goes on under a dialog as well
    if (this.titleEntity) {
      this.titleEntity.loopEntity(timestamp);
      if (this.titleEntity.finished) {
        this.app.logoDrawn = true;
      }
    }
    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    } else if (this.menuEntity) {
      // a player's name too long for its column ping-pongs
      this.menuEntity.loopEntity(timestamp);
    }

    this.drawModel();
  } // loopModel

} // MenuModel
