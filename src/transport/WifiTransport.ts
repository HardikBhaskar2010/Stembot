import { Capacitor } from '@capacitor/core';
import {
  TransportError,
  type CarConnection,
  type CarTransport,
  type ConnectionHandlers,
  type DeviceInfo,
  type ServiceDescription,
  type SupportResult,
} from './types';

/**
 * Wi-Fi robots (ESP8266 NodeMCU, firmware in esp8266/). The robot runs a WebSocket server and
 * speaks the same text lines as the micro:bit cars, so CarLink and fleet need no changes.
 *
 * There is no system chooser: the user types the robot's address in the add-car flow, and
 * that address (normalised to a ws:// URL) is the car's deviceId.
 */

/** The address an ESP8266 has on its own Wi-Fi network (soft access point). */
export const WIFI_DEFAULT_HOST = '192.168.4.1';
export const WIFI_DEFAULT_PORT = 81;
/** Prefix shown as the device name, like "BBC micro:bit" for Bluetooth cars. */
export const WIFI_NAME_PREFIX = 'ESP robot';

const CONNECT_TIMEOUT_MS = 5000;

/** Minimal WebSocket surface, so tests can pass a fake. */
export interface SocketLike {
  readonly readyState: number;
  binaryType: string;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}

export type SocketFactory = (url: string) => SocketLike;

const OPEN = 1;

/**
 * Turns what the user typed ("192.168.4.1", "robot.local:81", "ws://10.0.0.7:81/") into
 * "ws://host:port". Returns null for anything that is not a plain host and optional port.
 */
export function normalizeWifiAddress(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (s.startsWith('ws://')) s = s.slice(5);
  s = s.replace(/\/+$/, '');
  if (!s) return null;
  const m =
    /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*)(?::(\d{1,5}))?$/.exec(
      s,
    );
  if (!m) return null;
  const host = m[1] ?? '';
  const port = m[5] ? Number(m[5]) : WIFI_DEFAULT_PORT;
  if (port < 1 || port > 65535) return null;
  // Dotted numbers must be a real IPv4 address.
  if (/^[\d.]+$/.test(host)) {
    const parts = host.split('.');
    if (parts.length !== 4 || parts.some((p) => Number(p) > 255)) return null;
  }
  return `ws://${host}:${port}`;
}

/** "ws://192.168.4.1:81" -> "192.168.4.1" (default port hidden) for display. */
export function wifiAddressLabel(deviceId: string): string {
  const s = deviceId.replace(/^ws:\/\//, '');
  return s.endsWith(`:${WIFI_DEFAULT_PORT}`) ? s.slice(0, -`:${WIFI_DEFAULT_PORT}`.length) : s;
}

/**
 * A plain ws:// socket is blocked by the browser from an https:// page (mixed content).
 * It works from http:// pages (npm run dev on localhost) and inside the Android app.
 */
export function wifiBlockedByPage(): boolean {
  if (Capacitor.isNativePlatform()) return false;
  return typeof location !== 'undefined' && location.protocol === 'https:';
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class WifiTransport implements CarTransport {
  readonly kind = 'wifi' as const;

  constructor(
    private readonly makeSocket: SocketFactory = (url) => new WebSocket(url) as SocketLike,
  ) {}

  async checkSupport(): Promise<SupportResult> {
    if (typeof WebSocket === 'undefined') return { ok: false, reason: 'unsupported' };
    if (wifiBlockedByPage()) return { ok: false, reason: 'insecure' };
    return { ok: true };
  }

  /** Not used: Wi-Fi robots are added by address (see normalizeWifiAddress). */
  async requestDevice(): Promise<DeviceInfo> {
    throw new TransportError('needs-picker', 'Wi-Fi robots are added by address');
  }

  async canReconnect(deviceId: string): Promise<boolean> {
    return normalizeWifiAddress(deviceId) !== null;
  }

  connect(deviceId: string, handlers: ConnectionHandlers): Promise<CarConnection> {
    const url = normalizeWifiAddress(deviceId);
    if (!url) return Promise.reject(new TransportError('not-found', 'Bad address'));
    let socket: SocketLike;
    try {
      socket = this.makeSocket(url);
    } catch (e) {
      // Thrown synchronously for a blocked (mixed content / CSP) or malformed URL.
      return Promise.reject(
        new TransportError('connect-failed', e instanceof Error ? e.message : String(e)),
      );
    }
    socket.binaryType = 'arraybuffer';
    const device: DeviceInfo = { id: url, name: `${WIFI_NAME_PREFIX} ${wifiAddressLabel(url)}` };

    return new Promise<CarConnection>((resolve, reject) => {
      let opened = false;
      let closedByUs = false;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        closedByUs = true;
        socket.close();
        reject(new TransportError('timeout', `No answer from ${url}`));
      }, CONNECT_TIMEOUT_MS);

      socket.onmessage = (ev) => {
        const d = ev.data;
        if (typeof d === 'string') handlers.onData(encoder.encode(d));
        else if (d instanceof ArrayBuffer) handlers.onData(new Uint8Array(d));
      };
      socket.onerror = () => {
        // onclose always follows; handled there.
      };
      socket.onclose = () => {
        if (!opened) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new TransportError('connect-failed', `Could not reach ${url}`));
          return;
        }
        if (!closedByUs) handlers.onDisconnect();
      };
      socket.onopen = () => {
        if (settled) return;
        settled = true;
        opened = true;
        clearTimeout(timer);
        resolve({
          device,
          async write(data: Uint8Array) {
            if (socket.readyState !== OPEN)
              throw new TransportError('write-failed', 'Not connected');
            try {
              socket.send(decoder.decode(data));
            } catch (e) {
              throw new TransportError('write-failed', e instanceof Error ? e.message : String(e));
            }
          },
          async disconnect() {
            closedByUs = true;
            socket.close();
          },
          async describe(): Promise<ServiceDescription[]> {
            return [];
          },
        });
      };
    });
  }
}
