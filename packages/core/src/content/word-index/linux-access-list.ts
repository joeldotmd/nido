/// <reference types="@types/bun" />
import { Buffer } from "node:buffer";

// Use libc because access list utilities may be missing.
// Load `bun:ffi` only on Linux.

const ACCESS = "system.posix_acl_access";
const DEFAULT = "system.posix_acl_default";

/** Each entry after the version header holds a tag, permissions, and an ID. */
const HEADER_BYTES = 4;
const ENTRY_BYTES = 8;
const USER_OBJ = 0x01;
const USER = 0x02;
const GROUP_OBJ = 0x04;
const GROUP = 0x08;
const MASK = 0x10;
const OTHER = 0x20;
const READ_WRITE = 0o6;

const MAX_LIST_BYTES = 65_536;

async function loadLinux() {
  const { dlopen, FFIType, ptr } = await import("bun:ffi");
  const { symbols } = dlopen("libc.so.6", {
    listxattr: { args: [FFIType.ptr, FFIType.ptr, FFIType.u64], returns: FFIType.i64_fast },
    getxattr: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64],
      returns: FFIType.i64_fast,
    },
    setxattr: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64, FFIType.i32],
      returns: FFIType.i32,
    },
    removexattr: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  });
  return { ...symbols, ptr };
}

let linux: ReturnType<typeof loadLinux> | undefined;

const text = (value: string) => Buffer.from(`${value}\0`);

async function attributeNames(path: string): Promise<string[] | null> {
  const { listxattr, ptr } = await (linux ??= loadLinux());
  const buffer = Buffer.alloc(MAX_LIST_BYTES);
  const size = Number(listxattr(ptr(text(path)), ptr(buffer), buffer.length));
  if (size < 0) return null;
  return buffer.toString("utf8", 0, size).split("\0").filter(Boolean);
}

/** An empty list means no entries. Null means we can't determine access. */
export async function readAccessList(path: string): Promise<Uint8Array | null> {
  try {
    const names = await attributeNames(path);
    // Network drives can have access lists of another kind.
    if (!names || names.some((name) => /acl/iu.test(name) && name !== ACCESS && name !== DEFAULT)) {
      return null;
    }
    if (!names.includes(ACCESS)) return new Uint8Array();
    const { getxattr, ptr } = await (linux ??= loadLinux());
    const buffer = Buffer.alloc(MAX_LIST_BYTES);
    const size = Number(getxattr(ptr(text(path)), ptr(text(ACCESS)), ptr(buffer), buffer.length));
    if (size < HEADER_BYTES || (size - HEADER_BYTES) % ENTRY_BYTES !== 0) return null;
    return Uint8Array.from(buffer.subarray(0, size));
  } catch {
    return null;
  }
}

export type People = {
  /** Users and groups with all required permissions, such as `user 1000`. */
  allowed: Set<string>;
  /** Only grants to named users and groups or the file's group. */
  namedOrGroup: Set<string>;
  refused: Set<string>;
  everyone: boolean;
};

/** Use the mode bits when the file has no access list. */
export function peopleIn(
  list: Uint8Array,
  { mode, owner, group }: { mode: number; owner: number; group: number },
  needed: number,
): People {
  const people: People = {
    allowed: new Set(),
    namedOrGroup: new Set(),
    refused: new Set(),
    everyone: true,
  };
  const note = (person: string, rights: number) => {
    const has = (rights & needed) === needed;
    if (!has) people.everyone = false;
    (has ? people.allowed : people.refused).add(person);
    return has;
  };
  const entries: { tag: number; rights: number; id: number }[] = [];
  const bytes = Buffer.from(list);
  for (let at = HEADER_BYTES; at < bytes.length; at += ENTRY_BYTES) {
    entries.push({
      tag: bytes.readUInt16LE(at),
      rights: bytes.readUInt16LE(at + 2),
      id: bytes.readUInt32LE(at + 4),
    });
  }
  if (entries.length === 0) {
    entries.push(
      { tag: USER_OBJ, rights: mode >> 6, id: 0 },
      { tag: GROUP_OBJ, rights: mode >> 3, id: 0 },
      { tag: OTHER, rights: mode, id: 0 },
    );
  }
  // The mask applies to named users and all group entries.
  const mask = entries.find(({ tag }) => tag === MASK)?.rights ?? 0o7;
  for (const { tag, rights, id } of entries) {
    if (tag === USER_OBJ) note(`user ${owner}`, rights);
    else if (tag === OTHER) people.everyone &&= (rights & needed) === needed;
    else if (tag !== MASK) {
      const person = tag === USER ? `user ${id}` : `group ${tag === GROUP ? id : group}`;
      if (note(person, rights & mask)) people.namedOrGroup.add(person);
    }
  }
  return people;
}

/** Copy the Nest's group permissions only if the index belongs to that group. */
export async function writeAccessList(
  path: string,
  list: Uint8Array,
  { sameGroup }: { sameGroup: boolean },
): Promise<void> {
  const copy = Buffer.from(list);
  for (let at = HEADER_BYTES; at < copy.length; at += ENTRY_BYTES) {
    const tag = copy.readUInt16LE(at);
    const closed = tag === OTHER || (tag === GROUP_OBJ && !sameGroup);
    copy.writeUInt16LE(closed ? 0 : copy.readUInt16LE(at + 2) & READ_WRITE, at + 2);
  }
  const { setxattr, ptr } = await (linux ??= loadLinux());
  if (setxattr(ptr(text(path)), ptr(text(ACCESS)), ptr(copy), copy.length, 0) !== 0) {
    throw new Error("Couldn't set the access list for the word index.");
  }
}

/** Remove inherited entries before granting group access. */
export async function removeAccessList(path: string): Promise<void> {
  const names = await attributeNames(path);
  if (names && !names.includes(ACCESS)) return;
  const { removexattr, ptr } = await (linux ??= loadLinux());
  if (removexattr(ptr(text(path)), ptr(text(ACCESS))) !== 0) {
    throw new Error("Couldn't remove the access list from the word index.");
  }
}
