import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'org.stembot.control',
  appName: 'STEMBOT Control',
  webDir: 'dist',
  backgroundColor: '#1A120E',
  android: {
    // Everything ships inside the app. Mixed content is allowed only so the https://localhost
    // WebView can open ws:// sockets to Wi-Fi (ESP8266) robots; CSP connect-src still limits
    // the app to 'self' and ws:, so no remote http content can load.
    allowMixedContent: true,
  },
};

export default config;
