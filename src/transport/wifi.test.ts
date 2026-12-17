// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isSavedCar } from '../store/garage';
import { LineAssembler, parseLine, firmwareAtLeast } from '../protocol/telemetry';
import { transportFor } from './index';
import {
  normalizeWifiAddress,
  wifiAddressLabel,
  WifiTransport,
  type SocketLike,
} from './WifiTransport';
import { TransportError } from './types';

class FakeSocket implements SocketLike {
  readyState = 0;
  binaryType = 'blob';
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.({});
  }
  // test helpers
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const transport = new WifiTransport((url) => {
    const s = new FakeSocket(url);
    sockets.push(s);
    return s;
  });
  return { transport, sockets };
}

describe('normalizeWifiAddress', () => {
  it('accepts plain IPs, host names, ports and ws:// URLs', () => {
    expect(normalizeWifiAddress('192.168.4.1')).toBe('ws://192.168.4.1:81');
    expect(normalizeWifiAddress(' 192.168.4.1:82 ')).toBe('ws://192.168.4.1:82');
    expect(normalizeWifiAddress('ws://10.0.0.7:81/')).toBe('ws://10.0.0.7:81');
    expect(normalizeWifiAddress('Robot.local')).toBe('ws://robot.local:81');
  });

  it('rejects anything that is not a host and port', () => {
    for (const bad of [
      '',
      '999.1.1.1',
      '1.2.3',
      'http://192.168.4.1',
      '192.168.4.1/path',
      'a b',
      'x:99999',
      'wss://192.168.4.1',
    ]) {
      expect(normalizeWifiAddress(bad), bad).toBeNull();
    }
  });

  it('hides the default port in labels', () => {
    expect(wifiAddressLabel('ws://192.168.4.1:81')).toBe('192.168.4.1');
    expect(wifiAddressLabel('ws://192.168.4.1:82')).toBe('192.168.4.1:82');
  });
});

describe('WifiTransport', () => {
  it('connects, writes text lines and passes replies on as bytes', async () => {
    const { transport, sockets } = setup();
    const chunks: string[] = [];
    let lost = 0;
    const p = transport.connect('192.168.4.1', {
      onData: (c) => chunks.push(new TextDecoder().decode(c)),
      onDisconnect: () => (lost += 1),
    });
    const sock = sockets[0]!;
    expect(sock.url).toBe('ws://192.168.4.1:81');
    sock.open();
    const conn = await p;
    expect(conn.device.id).toBe('ws://192.168.4.1:81');
    await conn.write(new TextEncoder().encode('w700\n'));
    expect(sock.sent).toEqual(['w700\n']);
    sock.onmessage?.({ data: 'C:esp1.0,0,0,0,0\n' });
    expect(chunks).toEqual(['C:esp1.0,0,0,0,0\n']);
    sock.drop();
    expect(lost).toBe(1);
  });

  it('does not report a loss for a disconnect we asked for', async () => {
    const { transport, sockets } = setup();
    let lost = 0;
    const p = transport.connect('192.168.4.1', {
      onData: () => undefined,
      onDisconnect: () => (lost += 1),
    });
    sockets[0]!.open();
    const conn = await p;
    await conn.disconnect();
    expect(sockets[0]!.closed).toBe(true);
    expect(lost).toBe(0);
  });

  it('fails cleanly when the robot is not there', async () => {
    const { transport, sockets } = setup();
    const p = transport.connect('192.168.4.1', {
      onData: () => undefined,
      onDisconnect: () => undefined,
    });
    sockets[0]!.drop();
    await expect(p).rejects.toBeInstanceOf(TransportError);
  });

  it('refuses writes after the link dropped', async () => {
    const { transport, sockets } = setup();
    const p = transport.connect('192.168.4.1', {
      onData: () => undefined,
      onDisconnect: () => undefined,
    });
    sockets[0]!.open();
    const conn = await p;
    sockets[0]!.drop();
    await expect(conn.write(new Uint8Array([120, 10]))).rejects.toMatchObject({
      code: 'write-failed',
    });
  });

  it('is picked for wifi cars only', () => {
    expect(transportFor('wifi').kind).toBe('wifi');
    expect(transportFor('mock').kind).toBe('mock');
  });
});

describe('ESP firmware replies', () => {
  it('capability line hides every micro:bit-only feature and keeps app-side wheel swapping', () => {
    const parsed = parseLine('C:esp1.0,0,0,0,0');
    expect(parsed.type).toBe('capabilities');
    if (parsed.type !== 'capabilities') return;
    expect(parsed.value).toMatchObject({
      hasUltrasonic: false,
      hasHorn: false,
      hasCompass: false,
      hasMic: false,
    });
    // Not a numeric 2.2+ version: the app never sends r1 or steps to the ESP robot.
    expect(firmwareAtLeast(parsed.value, 2.2)).toBe(false);
  });

  it('telemetry line parses as no echo, not lifted', () => {
    const lines = new LineAssembler().push('D:0,0,0,0\n');
    const parsed = parseLine(lines[0]!);
    expect(parsed).toEqual({
      type: 'telemetry',
      value: { distanceCm: null, irLeftNoFloor: false, irRightNoFloor: false, lifted: false },
    });
  });
});

describe('saved Wi-Fi robots', () => {
  it('survive a reload (the garage validator accepts them)', () => {
    const car = {
      id: 'x',
      name: 'Robot A',
      color: 'cyan',
      speed: 600,
      reversed: false,
      deviceId: 'ws://192.168.4.1:81',
      source: 'wifi',
      drops: [],
    };
    expect(isSavedCar(car)).toBe(true);
    expect(isSavedCar({ ...car, source: 'other' })).toBe(false);
  });
});
