import { describe, expect, it } from "vitest";
import { crc16, dotCommand, kindOf, parseBookoo, parseTimemore, readDot } from "../ble-scale";

/** A BOOKOO weight frame with its XOR checksum */
function bookoo(grams: number): Uint8Array {
  const b = new Uint8Array(20);
  b[0] = 0x03; b[1] = 0x0b;
  const raw = Math.round(Math.abs(grams) * 100);
  b[6] = grams < 0 ? 0x2d : 0x2b;
  b[7] = raw >> 16; b[8] = (raw >> 8) & 0xff; b[9] = raw & 0xff;
  b[19] = b.subarray(0, 19).reduce((x, y) => x ^ y, 0);
  return b;
}

/** A Dot report frame carrying a weight */
function dot(grams: number): Uint8Array {
  const p = new Uint8Array(8);
  new DataView(p.buffer).setInt32(0, Math.round(grams * 10), false);
  const head = [0xa5, 0x5a, 0x01, 0x01, 0x00, 0x08, ...p];
  const crc = crc16(new Uint8Array(head));
  return new Uint8Array([...head, crc >> 8, crc & 0xff]);
}

describe("Bluetooth scales", () => {
  it("knows the scales by their names", () => {
    expect(kindOf("BOOKOO_SC 1234")).toBe("bookoo");
    expect(kindOf("Timemore Scale")).toBe("timemore");
    expect(kindOf("TIMEMORE_Dot")).toBe("timemore-dot");
    expect(kindOf("Basic3-TES017")).toBe("timemore-dot");
    expect(kindOf("basic3")).toBe("timemore-dot");
    expect(kindOf("TIMEMORE Basic 3")).toBe("timemore-dot");
    expect(kindOf("Timemore Basic3 Link")).toBe("timemore-dot");
    expect(kindOf("ACAIA")).toBeNull();
  });

  it("reads BOOKOO grams, the sign, and refuses a broken checksum", () => {
    expect(parseBookoo(bookoo(216.85))).toBeCloseTo(216.85);
    expect(parseBookoo(bookoo(-1.2))).toBeCloseTo(-1.2);
    const bad = bookoo(10); bad[19] ^= 1;
    expect(parseBookoo(bad)).toBeNull();
    expect(parseBookoo(new Uint8Array(10))).toBeNull();
  });

  it("reads the Timemore scale weight (the library's own example: 216.8 g)", () => {
    expect(parseTimemore(new Uint8Array([0x10, 0x78, 0x08, 0, 0, 0x78, 0x08, 0, 0]))).toBeCloseTo(216.8);
    expect(parseTimemore(new Uint8Array([0x10, 0, 0, 0, 0, 0xf6, 0xff, 0xff, 0xff]))).toBeCloseTo(-1);
    expect(parseTimemore(new Uint8Array([0x11, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });

  it("splits Dot frames across packets and skips noise", () => {
    const a = dot(15.3), b = dot(-0.4);
    const stream = new Uint8Array([0x00, 0x11, ...a, ...b.subarray(0, 5)]);
    const first = readDot(stream);
    expect(first.weights).toEqual([15.3]);
    const joined = new Uint8Array([...first.rest, ...b.subarray(5)]);
    expect(readDot(joined).weights).toEqual([-0.4]);
  });

  it("builds Dot commands with a MODBUS CRC", () => {
    expect(crc16(new TextEncoder().encode("123456789"))).toBe(0x4b37);
    const c = dotCommand(0x06, [0x00]);
    expect(Array.from(c.subarray(0, 7))).toEqual([0xa5, 0x5a, 0x03, 0x06, 0x00, 0x01, 0x00]);
    expect(c.length).toBe(9);
  });
});
