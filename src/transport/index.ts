import { Capacitor } from '@capacitor/core';
import { CapacitorBleTransport } from './CapacitorBleTransport';
import { MockTransport } from './MockTransport';
import { WebBluetoothTransport } from './WebBluetoothTransport';
import { WifiTransport } from './WifiTransport';
import type { CarTransport } from './types';

export * from './types';
export { MOCK_CARS } from './MockTransport';
export {
  normalizeWifiAddress,
  wifiAddressLabel,
  wifiBlockedByPage,
  WIFI_DEFAULT_HOST,
} from './WifiTransport';

/** Where a saved car lives: a Bluetooth micro:bit, a demo car, or a Wi-Fi (ESP8266) robot. */
export type CarSource = 'real' | 'mock' | 'wifi';

let real: CarTransport | null = null;
let mock: MockTransport | null = null;
let wifi: WifiTransport | null = null;

export function getMockTransport(): MockTransport {
  mock ??= new MockTransport();
  return mock;
}

/** Picks the Bluetooth transport for this platform. Mock mode wins when enabled in dev options. */
export function getTransport(useMock: boolean): CarTransport {
  if (useMock) return getMockTransport();
  real ??= Capacitor.isNativePlatform() ? new CapacitorBleTransport() : new WebBluetoothTransport();
  return real;
}

export function getWifiTransport(): WifiTransport {
  wifi ??= new WifiTransport();
  return wifi;
}

/** The transport a saved car connects through. */
export function transportFor(source: CarSource): CarTransport {
  return source === 'wifi' ? getWifiTransport() : getTransport(source === 'mock');
}
