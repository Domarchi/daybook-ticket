// The app shares a few pure model files with the web (ticket states, numbers, phone rules) straight from ../lib,
// so both always agree. Only files without imports are shared: CI builds the app without the web's dependencies.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, '../lib')];

module.exports = config;
