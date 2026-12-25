// Test support: a stand-in for the Chats service, started as the monitor starts the real one
// (`--state-dir <folder>`). It notes each start in `FAKE_CHATS_STARTS`. With `FAKE_CHATS_CRASH=1`
// it exits at once with code 1; otherwise it takes the lock, writes its health file, logs a line to
// stderr and runs until SIGTERM, then removes them. With `FAKE_CHATS_TURN_MS`, a running turn holds it that long after
// SIGTERM, and it notes in `FAKE_CHATS_STOPS` when the turn ended.

import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  chatsServicePlaces,
  chatsStatePlaces,
  currentProcessIdentity,
  type ChatsServiceHealth,
} from "@nido/core";

const stateFolder = process.argv[process.argv.indexOf("--state-dir") + 1] ?? "";
const places = chatsServicePlaces(chatsStatePlaces(stateFolder).service);

const starts = process.env.FAKE_CHATS_STARTS;
if (starts) await appendFile(starts, `${process.pid} ${Date.now()}\n`);
if (process.env.FAKE_CHATS_CRASH === "1") process.exit(1);

const health: ChatsServiceHealth = {
  schema: "nido.chats-service-health.v1",
  pid: process.pid,
  startedAt: new Date().toISOString(),
  socket: places.socket,
};
const idle = setInterval(() => undefined, 1 << 30);
// Before the health file, which tells a test it runs: a SIGTERM sent straight after must find the
// turn, not end the process at once.
process.once("SIGTERM", () => {
  void (async () => {
    await new Promise((done) => setTimeout(done, Number(process.env.FAKE_CHATS_TURN_MS ?? 0)));
    const stops = process.env.FAKE_CHATS_STOPS;
    if (stops) await appendFile(stops, `${process.pid} turn ended\n`);
    clearInterval(idle);
    await rm(places.health, { force: true });
    await rm(places.lock, { force: true });
    process.exit(0);
  })();
});
await mkdir(dirname(places.health), { recursive: true });
await writeFile(places.lock, JSON.stringify(await currentProcessIdentity()));
await writeFile(places.health, JSON.stringify(health));
process.stderr.write(`${process.pid} started\n`);
