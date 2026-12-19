// metro.config.js
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Required to use expo-camera/next (CameraView)
config.transformer.enableBabelRCLookup = true;
config.resolver.sourceExts.push("cjs");

//required to load .md files
config.resolver.assetExts.push("md");

module.exports = config;