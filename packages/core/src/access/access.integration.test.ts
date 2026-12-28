import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasSignedInBrowser, openAccess, type Access } from "./access.js";
import { accessPlaces, accessStateFolder } from "./access-places.js";
import { DEFAULT_UNUSED_LIMIT_MS } from "./access-state.js";
import { createPairing, PAIRING_MS } from "./pairing.js";
import { readProgramKey } from "./program-key.js";

const HOST = "127.0.0.1:6436";
const from = (visitor = "local") => ({
  visitor,
  browser: "Chrome on Mac",
  origin: `http://${HOST}`,
  host: HOST,
});
const testModes = process.platform === "win32" ? it.skip : it;

let base: string;
let folder: string;
let time: number;
const now = () => time;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "nido-access-"));
  folder = join(base, "access");
  time = Date.parse("2030-01-01T00:00:00Z");
});
afterEach(() => rm(base, { recursive: true, force: true }));

const recorded = async () =>
  (await readFile(accessPlaces(folder).record, "utf8"))
    .trim()
    .split("\n")
    .map((line): { event: string } => JSON.parse(line));

async function signedIn() {
  const access = await openAccess(folder, { now });
  const { link } = await createPairing(folder, time);
  const result = await access.signIn({ proof: { link }, ...from() });
  if (result.status !== "signed-in") throw new Error(result.status);
  return { access, token: result.token };
}

describe("signing in", () => {
  it("ends the link and the code together once either is used", async () => {
    const access = await openAccess(folder, { now });
    const first = await createPairing(folder, time);
    expect((await access.signIn({ proof: { link: first.link }, ...from() })).status).toBe(
      "signed-in",
    );
    expect((await access.signIn({ proof: { link: first.link }, ...from() })).status).toBe(
      "wrong-link",
    );
    expect((await access.signIn({ proof: { code: first.code }, ...from() })).status).toBe(
      "wrong-code",
    );
    const second = await createPairing(folder, time);
    expect((await access.signIn({ proof: { code: second.code }, ...from() })).status).toBe(
      "signed-in",
    );
    expect((await access.signIn({ proof: { link: second.link }, ...from() })).status).toBe(
      "wrong-link",
    );
  });

  it("signs in one browser when two use a link at the same moment", async () => {
    const access = await openAccess(folder, { now });
    const other = await openAccess(folder, { now });
    const { link, code } = await createPairing(folder, time);
    const results = await Promise.all([
      access.signIn({ proof: { link }, ...from() }),
      other.signIn({ proof: { link }, ...from() }),
      other.signIn({ proof: { code }, ...from() }),
    ]);
    expect(results.filter(({ status }) => status === "signed-in")).toHaveLength(1);
  });

  it("takes a code in small letters, without the dash and with spaces", async () => {
    const access = await openAccess(folder, { now });
    for (const typed of [
      (code: string) => code.toLowerCase(),
      (code: string) => code.replace("-", ""),
      (code: string) => ` ${code.replace("-", " – ")}\n`,
    ]) {
      const { code } = await createPairing(folder, time);
      const result = await access.signIn({ proof: { code: typed(code) }, ...from() });
      expect(result.status).toBe("signed-in");
    }
  });

  it("refuses a link and a code after 10 minutes", async () => {
    const access = await openAccess(folder, { now });
    const { link, code } = await createPairing(folder, time);
    time += PAIRING_MS;
    expect((await access.signIn({ proof: { link }, ...from() })).status).toBe("wrong-link");
    expect((await access.signIn({ proof: { code }, ...from() })).status).toBe("wrong-code");
  });

  it("pauses a visitor for a minute after 5 wrong codes, even for the right one", async () => {
    const access = await openAccess(folder, { now });
    const { code } = await createPairing(folder, time);
    const wrong = { proof: { code: "AAAA-AAAA" }, ...from("a") };
    const statuses = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await access.signIn(wrong)).status);
    expect(statuses).toEqual([...Array(4).fill("wrong-code"), "too-many-tries"]);
    const right = { proof: { code }, ...from("a") };
    time += 59_000;
    expect(await access.signIn(right)).toEqual({ status: "too-many-tries", retryAfterMs: 1000 });
    time += 1000;
    expect((await access.signIn(right)).status).toBe("signed-in");
  });

  it("checks at most 5 codes a visitor sends at once", async () => {
    const access = await openAccess(folder, { now });
    const { code } = await createPairing(folder, time);
    const wrong = Array.from({ length: 5 }, () => ({ code: "AAAA-AAAA" }));
    const results = await Promise.all(
      [...wrong, { code }].map((proof) => access.signIn({ proof, ...from("a") })),
    );
    expect(results.at(-1)?.status).toBe("too-many-tries");
  });

  it("ends a waiting code after 20 wrong ones from anywhere, but not its link", async () => {
    const access = await openAccess(folder, { now });
    const { link, code } = await createPairing(folder, time);
    for (let i = 0; i < 20; i += 1) {
      await access.signIn({ proof: { code: "AAAA-AAAA" }, ...from(`visitor-${i}`) });
    }
    expect((await access.signIn({ proof: { code }, ...from("b") })).status).toBe("wrong-code");
    expect((await access.signIn({ proof: { link }, ...from("b") })).status).toBe("signed-in");
    expect((await recorded()).map(({ event }) => event)).toContain("code-ended");
  });

  it("keeps no link, code, session or key in its files, apart from the key file", async () => {
    const access = await openAccess(folder, { now });
    const { link, code } = await createPairing(folder, time);
    await access.signIn({ proof: { code: "AAAA-AAAA" }, ...from() });
    const { state, record } = accessPlaces(folder);
    const before = await readFile(state, "utf8");
    const result = await access.signIn({ proof: { link }, ...from() });
    const token = result.status === "signed-in" ? result.token : "";
    const kept = before + (await readFile(state, "utf8")) + (await readFile(record, "utf8"));
    const key = await readProgramKey(folder);
    for (const secret of [link, code, code.replace("-", ""), token, key, "AAAA-AAAA"]) {
      expect(kept).not.toContain(secret);
    }
  });
});

describe("a session", () => {
  it("works only at the address it was made on", async () => {
    const { access, token } = await signedIn();
    expect(await access.sessionFor(token, HOST)).toMatchObject({ browser: "Chrome on Mac" });
    expect(await access.sessionFor(token, "nido.example.com")).toBeNull();
    expect(await access.sessionFor("made-up", HOST)).toBeNull();
  });

  it("ends when unused for 30 days, and each use starts the time again", async () => {
    const { access, token } = await signedIn();
    time += DEFAULT_UNUSED_LIMIT_MS - 1;
    const session = await access.sessionFor(token, HOST);
    access.use(session!);
    await access.saveUses();
    time += DEFAULT_UNUSED_LIMIT_MS - 1;
    const restarted = await openAccess(folder, { now });
    expect(await restarted.sessionFor(token, HOST)).not.toBeNull();
    expect(await hasSignedInBrowser(folder, time)).toBe(true);
    time += 1;
    expect(await restarted.sessionFor(token, HOST)).toBeNull();
    expect(await hasSignedInBrowser(folder, time)).toBe(false);
  });

  it("is refused as soon as another process takes it out of the file", async () => {
    const { access, token } = await signedIn();
    expect(await access.sessionFor(token, HOST)).not.toBeNull();
    const { state } = accessPlaces(folder);
    await writeFile(state, JSON.stringify({ version: 1, sessions: [], pairings: [] }));
    expect(await access.sessionFor(token, HOST)).toBeNull();
  });

  testModes("is refused once others could have written the file", async () => {
    for (const loosen of [
      () => chmod(accessPlaces(folder).state, 0o666),
      () => chmod(folder, 0o777),
    ]) {
      const { access, token } = await signedIn();
      await loosen();
      expect(await access.sessionFor(token, HOST)).toBeNull();
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
      expect((await recorded()).at(-1)).toMatchObject({ event: "browsers-signed-out" });
      expect(await access.sessionFor(token, HOST)).toBeNull();
    }
  });
});

describe("when other accounts can write to the access folder", () => {
  const openFolder = () => chmod(folder, 0o777);

  testModes("signs browsers out and rejects the old key on restart", async () => {
    const { token } = await signedIn();
    const key = await readProgramKey(folder);
    await openFolder();
    const restarted = await openAccess(folder, { now });
    expect(await restarted.sessionFor(token, HOST)).toBeNull();
    expect(await restarted.isProgramKey(key)).toBe(false);
    const events = (await recorded()).map(({ event }) => event);
    expect(events.filter((event) => event === "browsers-signed-out")).toHaveLength(1);
    expect(events.filter((event) => event === "key-replaced")).toHaveLength(1);
  });

  testModes("invalidates sessions on a key check and the key on pairing", async () => {
    const { access, token } = await signedIn();
    const key = await readProgramKey(folder);
    await openFolder();
    expect(await access.isProgramKey("made-up")).toBe(false);
    expect(await access.sessionFor(token, HOST)).toBeNull();
    const next = await readProgramKey(folder);
    expect(next).not.toBe(key);
    await openFolder();
    await createPairing(folder, time);
    expect(await access.isProgramKey(next)).toBe(false);
  });
});

it("uses the same sign-in folder with or without XDG_STATE_HOME", () => {
  const env = { HOME: base, LOCALAPPDATA: base };
  const service = accessStateFolder(base, { env });
  expect(service).not.toBeNull();
  expect(accessStateFolder(base, { env: { ...env, XDG_STATE_HOME: folder } })).toBe(service);
});

describe("the key for Nido's own programs", () => {
  testModes("is made again, and recorded, when its file or folder was loosened", async () => {
    const access = await openAccess(folder, { now });
    const { programKey } = accessPlaces(folder);
    let key = await readProgramKey(folder);
    expect((await stat(programKey)).mode & 0o777).toBe(0o600);
    expect(await access.isProgramKey(key)).toBe(true);
    for (const loosen of [() => chmod(programKey, 0o640), () => chmod(folder, 0o755)]) {
      await loosen();
      expect(await access.isProgramKey(key)).toBe(false);
      expect((await recorded()).at(-1)).toMatchObject({ event: "key-replaced" });
      const next = await readProgramKey(folder);
      expect(next).not.toBe(key);
      expect(await access.isProgramKey(next)).toBe(true);
      expect((await stat(programKey)).mode & 0o777).toBe(0o600);
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
      key = next;
    }
  });
});

describe("the time without use that signs a browser out", () => {
  const DAY = 24 * 60 * 60_000;
  const isIn = async (access: Access, token: string) =>
    (await access.sessionFor(token, HOST)) !== null;

  it("ends a browser at the chosen time, and keeps one used a moment before", async () => {
    const { access, token } = await signedIn();
    await access.setUnusedLimit(7);
    time += 7 * DAY - 1;
    const session = await access.sessionFor(token, HOST);
    access.use(session!);
    time += 7 * DAY - 1;
    expect(await isIn(access, token)).toBe(true);
    time += 1;
    expect(await isIn(access, token)).toBe(false);
  });

  it("never ends one with no limit, also after a restart", async () => {
    const { access, token } = await signedIn();
    await access.setUnusedLimit(null);
    time += 4000 * DAY;
    expect(await isIn(access, token)).toBe(true);
    expect(await hasSignedInBrowser(folder, time)).toBe(true);
    expect(await isIn(await openAccess(folder, { now }), token)).toBe(true);
  });

  it("ends the ones past a shorter time at once, and a longer time brings none back", async () => {
    const { access, token } = await signedIn();
    time += 10 * DAY;
    await access.setUnusedLimit(7);
    expect(await isIn(access, token)).toBe(false);
    await access.setUnusedLimit(null);
    expect(await isIn(access, token)).toBe(false);
    expect(await recorded()).toContainEqual(
      expect.objectContaining({ event: "sign-out-time-changed", days: 7, ended: 1 }),
    );
  });

  it("records one change for two saves at once", async () => {
    const { access } = await signedIn();
    await Promise.all([access.setUnusedLimit(90), access.setUnusedLimit(90)]);
    const changes = (await recorded()).filter(({ event }) => event === "sign-out-time-changed");
    expect(changes).toHaveLength(1);
  });

  it("brings none back when the time was lengthened while Nido was stopped", async () => {
    const { token } = await signedIn();
    time += 31 * DAY;
    const later = await openAccess(folder, { now });
    await later.setUnusedLimit(90);
    expect(await isIn(later, token)).toBe(false);
  });
});

describe("signing a browser out", () => {
  it("refuses it from then on, and ends the codes it made", async () => {
    const { access, token } = await signedIn();
    const [device] = await access.devices();
    expect(device).toEqual({ id: expect.any(String), browser: "Chrome on Mac", lastUsedAt: time });
    const { link } = (await access.pair(device!.id))!;
    expect(await access.signOut(device!.id)).toBe(true);
    expect(await access.sessionFor(token, HOST)).toBe(null);
    expect((await access.signIn({ proof: { link }, ...from() })).status).toBe("wrong-link");
    expect(await access.devices()).toEqual([]);
    expect(await access.signOut(device!.id)).toBe(false);
    expect((await recorded()).map(({ event }) => event)).toContain("signed-out");
  });

  it("leaves no usable link when a browser requests a code during sign-out", async () => {
    const { access } = await signedIn();
    const { id } = (await access.devices())[0]!;
    const [, ...made] = await Promise.all([access.signOut(id), access.pair(id), access.pair(id)]);
    for (const pairing of made) {
      if (!pairing) continue;
      const answer = await access.signIn({ proof: { link: pairing.link }, ...from() });
      expect(answer.status).toBe("wrong-link");
    }
    const recordedBefore = (await recorded()).length;
    expect(await access.pair(id)).toBe(null);
    expect(await recorded()).toHaveLength(recordedBefore);
  });

  it("isn't undone by a use counted before it", async () => {
    const { access, token } = await signedIn();
    access.use((await access.sessionFor(token, HOST))!);
    await access.signOut((await access.devices())[0]!.id);
    await access.saveUses();
    expect(await access.sessionFor(token, HOST)).toBe(null);
  });
});

describe("a code made for another device", () => {
  it("tracks code status and keeps the link valid after 20 wrong guesses", async () => {
    const { access } = await signedIn();
    const { id } = (await access.devices())[0]!;
    const pair = async () => (await access.pair(id))!;
    const first = await pair();
    expect(await access.pairingStatus(first.id)).toEqual({ status: "waiting", codeWorks: true });
    await access.signIn({ proof: { code: first.code }, ...from() });
    expect(await access.pairingStatus(first.id)).toEqual({
      status: "used",
      browser: "Chrome on Mac",
    });
    const second = await pair();
    await access.endPairing(second.id);
    expect(await access.pairingStatus(second.id)).toEqual({ status: "ended" });
    const third = await pair();
    time += PAIRING_MS;
    expect(await access.pairingStatus(third.id)).toEqual({ status: "ended" });
    const fourth = await pair();
    for (let i = 0; i < 20; i += 1) {
      await access.signIn({ proof: { code: "AAAA-AAAA" }, ...from(`visitor ${i}`) });
    }
    expect(await access.pairingStatus(fourth.id)).toEqual({ status: "waiting", codeWorks: false });
    await access.signIn({ proof: { link: fourth.link }, ...from() });
    expect((await access.pairingStatus(fourth.id)).status).toBe("used");
  });
});
