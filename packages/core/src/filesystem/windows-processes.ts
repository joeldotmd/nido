/// <reference types="@types/bun" />
import { Buffer } from "node:buffer";

// Native queries avoid starting PowerShell for each lookup. Load `bun:ffi` lazily so other Core
// code can run without it.

// Where `SYSTEM_PROCESS_INFORMATION` keeps the next entry's distance, the create time and the ID,
// on 64-bit Windows.
const NEXT_ENTRY = 0x00;
const CREATE_TIME = 0x20;
const PROCESS_ID = 0x50;

const SYSTEM_PROCESS_INFORMATION = 5;
const PROCESS_COMMAND_LINE_INFORMATION = 60;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const STILL_ACTIVE = 259;
// NTSTATUS codes as the signed 32-bit numbers the calls return.
const STATUS_INFO_LENGTH_MISMATCH = 0xc0000004 | 0;
const STATUS_BUFFER_OVERFLOW = 0x80000005 | 0;
const STATUS_BUFFER_TOO_SMALL = 0xc0000023 | 0;

async function loadWindows() {
  const { dlopen, FFIType, ptr } = await import("bun:ffi");
  const kernel32 = dlopen("kernel32.dll", {
    OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
    GetExitCodeProcess: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
  });
  const ntdll = dlopen("ntdll.dll", {
    NtQuerySystemInformation: {
      args: [FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr],
      returns: FFIType.i32,
    },
    NtQueryInformationProcess: {
      args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr],
      returns: FFIType.i32,
    },
  });
  return { ...kernel32.symbols, ...ntdll.symbols, ptr };
}

let windows: ReturnType<typeof loadWindows> | undefined;

/** Retry with larger buffers until the result fits. Return null on failure. */
function queryIntoBuffer(
  query: (buffer: Uint8Array, needed: Uint32Array) => number,
  size: number,
): Uint8Array | null {
  const needed = new Uint32Array(1);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const buffer = new Uint8Array(size);
    const status = query(buffer, needed);
    if (status >= 0) return buffer;
    if (
      status !== STATUS_INFO_LENGTH_MISMATCH &&
      status !== STATUS_BUFFER_OVERFLOW &&
      status !== STATUS_BUFFER_TOO_SMALL
    ) {
      return null;
    }
    // Processes can start between two calls, so leave room for a few more.
    size = Math.max(size * 2, (needed[0] ?? 0) + 64 * 1024);
  }
  return null;
}

/** Truncate file time to microseconds to match WMI creation dates. Return null for absent PIDs. */
export function startTimeInProcessList(list: DataView, pid: number): string | null {
  let entry = 0;
  while (entry + PROCESS_ID + 8 <= list.byteLength) {
    if (Number(list.getBigUint64(entry + PROCESS_ID, true)) === pid) {
      const createTime = list.getBigUint64(entry + CREATE_TIME, true);
      return ((createTime / 10n) * 10n).toString();
    }
    const next = list.getUint32(entry + NEXT_ENTRY, true);
    if (next === 0) return null;
    entry += next;
  }
  return null;
}

/**
 * `address` is where `buffer` sits in memory. Returns null when the string's characters lie
 * outside the buffer.
 */
export function unicodeStringInBuffer(buffer: Uint8Array, address: number): string | null {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (buffer.byteLength < 16) return null;
  const length = view.getUint16(0, true);
  const start = Number(view.getBigUint64(8, true)) - address;
  if (start < 16 || start + length > buffer.byteLength) return null;
  return Buffer.from(buffer.buffer, buffer.byteOffset + start, length).toString("utf16le");
}

/** When process `pid` started, as {@link startTimeInProcessList} gives it. */
export async function windowsProcessStartTime(pid: number): Promise<string | null> {
  const native = await (windows ??= loadWindows());
  const list = queryIntoBuffer(
    (buffer, needed) =>
      native.NtQuerySystemInformation(SYSTEM_PROCESS_INFORMATION, buffer, buffer.length, needed),
    1024 * 1024,
  );
  return list === null ? null : startTimeInProcessList(new DataView(list.buffer), pid);
}

/**
 * The command line process `pid` was started with, quotes included, or null when the process is
 * gone or can't be read.
 */
export async function windowsProcessCommandLine(pid: number): Promise<string | null> {
  const native = await (windows ??= loadWindows());
  const handle = native.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (handle === null) return null;
  try {
    // A process that ended stays open while something holds it, but it's gone all the same.
    const exitCode = new Uint32Array(1);
    if (!native.GetExitCodeProcess(handle, exitCode) || exitCode[0] !== STILL_ACTIVE) return null;
    const answer = queryIntoBuffer(
      (buffer, needed) =>
        native.NtQueryInformationProcess(
          handle,
          PROCESS_COMMAND_LINE_INFORMATION,
          buffer,
          buffer.length,
          needed,
        ),
      4096,
    );
    return answer === null ? null : unicodeStringInBuffer(answer, native.ptr(answer));
  } finally {
    native.CloseHandle(handle);
  }
}
