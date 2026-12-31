#!/usr/bin/env -S bun --no-env-file --tsconfig-override=/dev/null --config=/dev/null\c --config=nul --tsconfig-override=nul --conditions=" --config=/dev/null --tsconfig-override=/dev/null --conditions="
// Keep the first line in sync with apps/cli/src/index.ts so Bun ignores local
// configuration and .env files before the monitor starts.
import { fileURLToPath } from "node:url";
import { daemonDisplayState, daemonStateLabel } from "@nido/core";
import {
  getDaemonStatus,
  installDaemonForHome,
  runServiceMonitor,
  stopDaemon,
  uninstallDaemonForHome,
} from "./api.js";
import { chatsServiceLaunch } from "./chats-service.js";
import { wordIndexLaunch } from "./word-index.js";

const COMMANDS = ["run", "install", "uninstall", "stop", "status"];

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function requiredHome(command: string): string {
  const homePath = option("--home");
  if (!homePath)
    throw new Error(`Unable to run \`nido-daemon ${command}\`: it needs \`--home <path>\`.`);
  return homePath;
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? "run";
  if (!COMMANDS.includes(command)) {
    throw new Error(`Unable to run \`nido-daemon ${command}\`: there's no such command.`);
  }
  const homePath = requiredHome(command);
  const entryPath = fileURLToPath(import.meta.url);
  // The service passes the folder `install` resolved, as it may start without the shell's env.
  const stateFolder = option("--state-dir");

  if (command === "run") {
    const debounceMs = Number(option("--debounce-ms") ?? 250);
    const integrityIntervalMs = Number(option("--integrity-ms") ?? 300000);
    const trashPurgeIntervalMs = Number(option("--purge-ms") ?? 3600000);
    const heartbeat = option("--heartbeat-ms");
    const heartbeatMs = heartbeat === undefined ? undefined : Number(heartbeat);
    // The service starts this: a monitor that pauses while a dev build holds the monitor.
    await runServiceMonitor({
      homePath,
      stateFolder,
      debounceMs,
      integrityIntervalMs,
      trashPurgeIntervalMs,
      heartbeatMs,
      chatsService: chatsServiceLaunch(homePath),
      wordIndex: wordIndexLaunch(homePath),
    });
    return;
  }
  if (command === "install") {
    const plan = await installDaemonForHome(homePath);
    console.log(`Background monitor installed and running: ${plan.targetPath}`);
    return;
  }
  if (command === "uninstall") {
    const plan = await uninstallDaemonForHome(homePath);
    console.log(`Background monitor autostart removed: ${plan.targetPath}`);
    return;
  }
  if (command === "stop") {
    console.log(
      (await stopDaemon(homePath))
        ? "Stopping Nido background monitor."
        : "Nido background monitor is not running.",
    );
    return;
  }
  if (command === "status") {
    const status = await getDaemonStatus(homePath);
    const label = daemonStateLabel(daemonDisplayState(status.state, status.catchingUpSince));
    console.log(`Background monitor: ${label}`);
    if (!status.health) return;
    console.log(`PID: ${status.health.pid}`);
    console.log(`Updated: ${status.health.updatedAt}`);
    for (const nest of status.health.nests) {
      if (nest.pendingSince) console.log(`${nest.slug}: pending since ${nest.pendingSince}`);
      else if (nest.lastReconcileAt)
        console.log(`${nest.slug}: last cataloged ${nest.lastReconcileAt}`);
    }
    return;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
