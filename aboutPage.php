<?php

require_once 'app/svision/php/abstractAboutPage.php';

/**
 * The /about page: the story of the original Penetrator and of this remake.
 */
class AboutPage extends AbstractAboutPage {

  protected function aboutData() {
    return [
      'image' => 'images/cover.png',
      'sections' => [
        [
          'heading' => 'The original game (1982)',
          'html' =>
            '<p>Penetrator was written in 1982 for the ZX Spectrum by Philip Mitchell at Beam Software and '.
            'published by Melbourne House. A ship flies through four stages of caves that grow narrower and '.
            'narrower: it shoots the missiles that rise from the ground, bombs the radars that guide them, and at '.
            'the far end destroys the store of neutron bombs — and then it has to fly all the way back.</p>'.
            '<p>The landscape is a line drawn afresh on every pass of the game, the program runs with the '.
            'interrupts off, and the tape carried a training mode and an editor of the landscape as well.</p>',
        ],
        [
          'heading' => 'This remake',
          'html' =>
            '<p>This is a faithful remake, rewritten for the web browser rather than emulated, and checked against '.
            'the running original byte for byte. It is a work in progress: the application, its menu and the '.
            'loading from tape are there, the game itself is being converted. The editor of the landscape is not '.
            'part of the remake.</p>'.
            '<p>It runs directly in your browser — nothing to install, nothing to download. Keyboard '.
            '(keys of your own choice), touch controls and gamepads are supported.</p>'.$this->installNote(),
        ],
      ],
      'links' => [],
      'footer' =>
        '<p>An unofficial fan remake. The original game and its artwork belong to their respective owners.</p>',
    ];
  } // aboutData

} // AboutPage
