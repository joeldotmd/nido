import { expect, test } from "bun:test";
import { isSensitivePath } from "./sensitive-files";

test(".env files, keys, certificates and the listed folders are sensitive", () => {
  for (const file of [
    "/work/repo/.env",
    "/work/repo/.env.local",
    "/work/repo/config/production.env",
    "/work/repo/.ENV",
    "/work/repo/certs/server.pem",
    "/work/repo/certs/server.key",
    "/work/repo/certs/site.crt",
    "/work/repo/store.p12",
    "/home/user/.ssh/config",
    "/home/user/.ssh/id_ed25519",
    "/work/repo/deploy/id_rsa",
    "/home/user/.aws/credentials",
    "/home/user/.gnupg/pubring.kbx",
    "/work/repo/.git/config",
    "/work/repo/.git/hooks/pre-commit",
    "C:\\work\\repo\\.git\\config",
  ]) {
    expect(isSensitivePath(file), file).toBe(true);
  }
});

test("ordinary files are not, even with a name close to a sensitive one", () => {
  for (const file of [
    "/work/repo/answer.ts",
    "/work/repo/.envrc.md",
    "/work/repo/environment.ts",
    "/work/repo/.gitignore",
    "/work/repo/.github/workflows/check.yml",
    "/work/repo/docs/keys.md",
    "/work/repo/id_rsa.pub.md",
    "/work/repo/ssh/notes.md",
    "/",
  ]) {
    expect(isSensitivePath(file), file).toBe(false);
  }
});
