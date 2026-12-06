<?php
  $appName = 'PENETRATOR';
  $appDescription = 'Play Penetrator online for free in your browser. Faithful remake of the 1982 ZX Spectrum cave shooter by Philip Mitchell (Beam Software / Melbourne House), no download required.';
  $appPrefix = 'pn';
  $appNoscript =
    '<h1>Penetrator</h1>'.
    '<p>Penetrator is a 1982 ZX Spectrum shooter written by Philip Mitchell at Beam Software and published by '.
    'Melbourne House. A ship flies through four stages of caves, shoots the missiles rising from the ground, '.
    'bombs the radars that guide them and destroys the store of neutron bombs at the far end — and then has '.
    'to fly all the way back.</p>'.
    '<p>This is a faithful remake that runs directly in your web browser. '.
    'There is nothing to install and nothing to download — just open the page and play. '.
    'Please enable JavaScript to start the game.</p>'.
    '<p><a href="about">More about Penetrator and this remake</a></p>';
  $appOpenGraph = [
    'image' => 'images/poster.png',
  ];
  $appJsonLd = [
    'genre' => 'Shooter',
    'isBasedOn' => [
      '@type' => 'VideoGame',
      'name' => 'Penetrator',
      'author' => [
        ['@type' => 'Person', 'name' => 'Philip Mitchell'],
      ],
      'publisher' => ['@type' => 'Organization', 'name' => 'Melbourne House'],
      'datePublished' => '1982',
      'gamePlatform' => 'ZX Spectrum',
    ],
  ];
  require_once 'config/config.php';
  require_once 'app/svision/php/main.php';
