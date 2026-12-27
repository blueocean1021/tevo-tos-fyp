// Store guest Wi-Fi networks (WPA2 Personal).
// Primary tries 汀梵茶集 TEVO LOUNGE first and falls back to 2.4GHz automatically.
const STORE_WIFI_NETWORKS = [
  { ssid: '汀梵茶集 TEVO LOUNGE', password: 'tevo88888888', band: 'primary' },
  { ssid: '汀梵茶集客人专用-2.4G', password: 'tevo88888888', band: '2.4G' }
];

module.exports = {
  STORE_WIFI_NETWORKS
};
