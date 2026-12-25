import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatsServicePlaces, chatsStatePlaces, readChatsServiceHealth } from "@nido/core";
import { ChatsServiceRunningError } from "./lock.js";
import { startChatsService, type ChatsService, type ChatsServiceOptions } from "./service.js";

const folders: string[] = [];
const services: ChatsService[] = [];

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.stop()));
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

// Short, so the socket path stays under macOS's limit.
async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "nc-"));
  folders.push(folder);
  return folder;
}

async function start(
  stateFolder: string,
  options: Partial<ChatsServiceOptions> = {},
): Promise<ChatsService> {
  const service = await startChatsService({ homePath: stateFolder, stateFolder, ...options });
  services.push(service);
  return service;
}

function placesOf(stateFolder: string) {
  return chatsServicePlaces(chatsStatePlaces(stateFolder).service);
}

// Plain HTTP over `node:net`, which reaches a Windows named pipe as well as a socket file.
function get(
  socket: string,
  path: string,
): Promise<{ status: number; body: unknown; headers: string[] }> {
  return new Promise((resolve, reject) => {
    let text = "";
    // Written, not ended: a named pipe has no half-close, and the server closes after it answers.
    const connection = connect(socket, () =>
      connection.write(`GET ${path} HTTP/1.1\r\nHost: chats\r\nConnection: close\r\n\r\n`),
    );
    connection.setEncoding("utf8");
    connection.on("data", (chunk: string) => (text += chunk));
    connection.on("error", reject);
    connection.on("close", () => {
      const [head = "", body = ""] = text.split("\r\n\r\n");
      const [statusLine = "", ...headers] = head.split("\r\n");
      const status = Number(statusLine.split(" ")[1]);
      if (!text) return reject(new Error("The service closed the connection without answering."));
      try {
        resolve({ status, body: JSON.parse(body), headers });
      } catch (error) {
        reject(error);
      }
    });
  });
}

describe("Chats service", () => {
  test("starts, answers over its socket, and stops cleanly", async () => {
    const stateFolder = await tempFolder();
    const places = placesOf(stateFolder);
    const service = await start(stateFolder);
    expect(service.socket).toBe(places.socket);

    const health = await readChatsServiceHealth(places.health);
    expect(health).toMatchObject({ pid: process.pid, socket: places.socket });
    expect(await get(service.socket, "/v1/health")).toMatchObject({ status: 200, body: health });
    expect((await get(service.socket, "/v1/nothing")).status).toBe(404);

    await service.stop();
    expect(existsSync(places.health)).toBe(false);
    expect(existsSync(places.lock)).toBe(false);
    if (process.platform !== "win32") expect(existsSync(places.socket)).toBe(false);
    await expect(get(service.socket, "/v1/health")).rejects.toThrow();
  });

  test("leaves out the Date header when asked", async () => {
    const dated = (headers: string[]) => headers.some((line) => /^date:/i.test(line));
    const withDates = await start(await tempFolder());
    expect(dated((await get(withDates.socket, "/v1/health")).headers)).toBe(true);
    const withoutDates = await start(await tempFolder(), { dateHeader: false });
    expect(dated((await get(withoutDates.socket, "/v1/health")).headers)).toBe(false);
    expect(dated((await get(withoutDates.socket, "/v1/nothing")).headers)).toBe(false);
  });

  test("refuses a second copy for the same Home", async () => {
    const stateFolder = await tempFolder();
    const first = await start(stateFolder);

    const second = startChatsService({ homePath: stateFolder, stateFolder });
    await expect(second).rejects.toBeInstanceOf(ChatsServiceRunningError);
    await expect(second).rejects.toThrow(`already running (pid ${process.pid})`);

    // The first keeps its files and keeps answering.
    expect((await get(first.socket, "/v1/health")).status).toBe(200);
    expect(await readChatsServiceHealth(placesOf(stateFolder).health)).not.toBeNull();
  });

  test("takes over a lock and a socket left by a service that's gone", async () => {
    const stateFolder = await tempFolder();
    const places = placesOf(stateFolder);
    const gone = Bun.spawn([process.execPath, "-e", ""]);
    await gone.exited;
    await mkdir(chatsStatePlaces(stateFolder).service, { recursive: true });
    await writeFile(places.lock, JSON.stringify({ pid: gone.pid, startedAt: null }));
    if (process.platform !== "win32") await writeFile(places.socket, "");

    const service = await start(stateFolder);
    expect((await get(service.socket, "/v1/health")).status).toBe(200);
  });

  test.skipIf(process.platform === "win32")("runs by hand until it's told to stop", async () => {
    const stateFolder = await tempFolder();
    const places = placesOf(stateFolder);
    const main = join(import.meta.dir, "main.ts");
    const args = [process.execPath, main, "--home", stateFolder, "--state-dir", stateFolder];
    const running = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });

    const reader = running.stdout.getReader();
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toBe(`Chats running on ${places.socket}\n`);
    expect((await get(places.socket, "/v1/health")).status).toBe(200);

    const again = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
    expect(await again.exited).toBe(1);
    expect(await new Response(again.stderr).text()).toContain("already running");

    running.kill("SIGTERM");
    expect(await running.exited).toBe(0);
    expect(existsSync(places.lock)).toBe(false);
    expect(existsSync(places.health)).toBe(false);
    expect(existsSync(places.socket)).toBe(false);
  });
});
