/** @type {import('expo/config').ExpoConfig} */
module.exports = {
  name: "RARIRO OPS",
  slug: "rariro-ops",
  version: "0.1.0",
  orientation: "portrait",
  scheme: "rariroops",
  userInterfaceStyle: "dark",
  icon: "./assets/icon.png",
  splash: {
    image: "./assets/splash.png",
    backgroundColor: "#0c1117",
    resizeMode: "contain",
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: "com.rariro.ops",
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: "com.rariro.ops",
    adaptiveIcon: {
      foregroundImage: "./assets/icon.png",
      backgroundColor: "#0c1117",
    },
  },
  plugins: ["expo-router", "expo-status-bar"],
  extra: {
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  },
};
