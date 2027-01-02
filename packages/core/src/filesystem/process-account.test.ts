import { expect, test } from "bun:test";
import { userInfo } from "node:os";
import { processAccount } from "./process-account.js";

test.skipIf(process.platform === "win32")("names the account of a running process", async () => {
  const { uid: id, username: name } = userInfo();
  expect(await processAccount(process.pid)).toEqual({ id, name });
  expect(await processAccount(2 ** 30)).toBeNull();
});
