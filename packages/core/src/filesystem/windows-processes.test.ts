import { describe, expect, test } from "bun:test";
import { startTimeInProcessList, unicodeStringInBuffer } from "./windows-processes.js";

/** A process list laid out as Windows gives it: entries of `size` bytes, the last one with no next. */
function processList(entries: { pid: number; createTime: bigint }[], size = 0x100): DataView {
  const list = new DataView(new ArrayBuffer(entries.length * size + 64));
  entries.forEach(({ pid, createTime }, index) => {
    const entry = index * size;
    list.setUint32(entry, index === entries.length - 1 ? 0 : size, true);
    list.setBigUint64(entry + 0x20, createTime, true);
    list.setBigUint64(entry + 0x50, BigInt(pid), true);
  });
  return list;
}

describe("startTimeInProcessList", () => {
  const list = processList([
    { pid: 0, createTime: 0n },
    { pid: 4, createTime: 134_090_000_000_000_000n },
    { pid: 9216, createTime: 134_091_234_567_891_237n },
  ]);

  test("gives a listed process's create time, to the microsecond", () => {
    expect(startTimeInProcessList(list, 9216)).toBe("134091234567891230");
    expect(startTimeInProcessList(list, 4)).toBe("134090000000000000");
  });

  test("gives nothing for a process that isn't listed", () => {
    expect(startTimeInProcessList(list, 1234)).toBeNull();
  });
});

describe("unicodeStringInBuffer", () => {
  const address = 0x7ff0_0000_1000;

  /** A `UNICODE_STRING` whose characters follow it at `offset`, as Windows fills the buffer. */
  function answer(text: string, offset = 16, length = text.length * 2): Uint8Array {
    const buffer = new Uint8Array(offset + text.length * 2);
    const view = new DataView(buffer.buffer);
    view.setUint16(0, length, true);
    view.setUint16(2, length, true);
    view.setBigUint64(8, BigInt(address + offset), true);
    buffer.set(Buffer.from(text, "utf16le"), offset);
    return buffer;
  }

  test("reads the characters that follow the string", () => {
    const line = '"C:\\Program Files\\Nido\\bun.exe" run --home "D:\\Fotos Ñandú"';
    expect(unicodeStringInBuffer(answer(line), address)).toBe(line);
    expect(unicodeStringInBuffer(answer(""), address)).toBe("");
  });

  test("reads nothing that lies outside the buffer", () => {
    expect(unicodeStringInBuffer(answer("bun", 16, 64), address)).toBeNull();
    const intoItsOwnHeader = answer("bun");
    new DataView(intoItsOwnHeader.buffer).setBigUint64(8, BigInt(address + 2), true);
    expect(unicodeStringInBuffer(intoItsOwnHeader, address)).toBeNull();
    expect(unicodeStringInBuffer(new Uint8Array(8), address)).toBeNull();
  });
});
