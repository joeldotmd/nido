import { once } from "node:events";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { expect, servedTest as test } from "../support/fixtures.js";

const heading = "Sign in to Nido";

test("signs a new browser in with a link, once, and opens Nido", async ({ browser, nido }) => {
  const { link } = await nido.pair();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(nido.webUrl);
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  await expect(page.getByText("Personal")).toHaveCount(0);

  await page.goto(link);
  await expect(page).toHaveURL(`${nido.webUrl}${nido.nestPath}`);
  await expect(page.getByRole("heading", { name: "Personal" }).first()).toBeVisible();
  expect(await page.evaluate(() => document.cookie)).toBe("");

  const stranger = await browser.newContext();
  const refused = await stranger.newPage();
  await refused.goto(link);
  await expect(refused.getByRole("alert")).toHaveText(
    "The link didn't work. Get a new code below.",
  );
  await expect(refused.getByText("On the computer")).toBeVisible();
  expect(refused.url()).toBe(`${nido.webUrl}/signin`);
  await context.close();
  await stranger.close();
});

test("signs in with a code at the address that was asked for", async ({ browser, nido }) => {
  const { code } = await nido.pair();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${nido.webUrl}${nido.nestPath}/trash`);
  await page.getByLabel("8-character code").fill("AAAAAAAA");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("That code didn't work. Please try again.");
  await page.getByLabel("8-character code").fill(code.toLowerCase().replace("-", " "));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${nido.webUrl}${nido.nestPath}/trash`);
  await expect(page.getByRole("heading", { name: "Trash" }).first()).toBeVisible();
  await context.close();
});

test("never sends a signed-in browser to another site", async ({ browser, nido }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const { code } = await nido.pair();
  await page.goto(`${nido.webUrl}/signin?next=https://example.com/&return=//example.com`);
  await page.getByLabel("8-character code").fill(code);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Personal" }).first()).toBeVisible();
  expect(new URL(page.url()).origin).toBe(nido.webUrl);
  await context.close();
});

test("gives a page on another port of this computer nothing", async ({ page, nido }) => {
  await page.goto(nido.nestPath);
  await expect(page.getByRole("heading", { name: "Personal" }).first()).toBeVisible();

  const received: string[] = [];
  const server = createServer((request, response) => {
    received.push(request.headers.cookie ?? "");
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><title>Another program</title>");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("No port.");
  try {
    const other = await page.context().newPage();
    await other.goto(`http://127.0.0.1:${address.port}/`);
    // The browser does hand the cookie over: a cookie belongs to a name, not to a port.
    expect(received[0]).toContain("nido-");

    const api = `${nido.webUrl}/v1/nests/${nido.personal.id}`;
    const picture = `${api}/raw?path=resources/samples/sample.png`;
    expect((await page.request.get(picture)).status()).toBe(200);
    const outcome = await other.evaluate(
      async ({ api, web, picture: address }) => {
        const reached = (request: Promise<Response>) =>
          request.then(
            (answer) => `${answer.type} ${answer.status}`,
            () => "blocked",
          );
        const form = new FormData();
        form.append("folder", "inbox");
        form.append("file", new File(["planted"], "planted.txt"));
        const picture = await new Promise<string>((resolve) => {
          const image = new Image();
          image.onload = () => resolve("shown");
          image.onerror = () => resolve("refused");
          image.src = address;
        });
        const frame = document.createElement("iframe");
        frame.src = web;
        const framed = new Promise<void>((resolve) => (frame.onload = () => resolve()));
        document.body.append(frame);
        await framed;
        return {
          read: await reached(fetch(`${api}/items?path=.`, { credentials: "include" })),
          upload: await reached(
            fetch(`${api}/uploads`, {
              method: "POST",
              body: form,
              mode: "no-cors",
              credentials: "include",
            }),
          ),
          picture,
        };
      },
      { api, web: nido.webUrl, picture },
    );
    expect(outcome.read).toBe("blocked");
    expect(outcome.picture).toBe("refused");
    // Whatever the browser let out, nothing came of it.
    await expect(readFile(nido.at("inbox", "planted.txt"), "utf8")).rejects.toThrow("ENOENT");
    // Chromium shows its own error page in place of Nido, which a script can't read.
    const nidoFrames = other.frames().filter((frame) => frame.url().startsWith(nido.webUrl));
    for (const frame of nidoFrames) {
      await expect(frame.getByRole("heading", { name: "Personal" })).toHaveCount(0);
    }
  } finally {
    server.close();
  }
});

test("blocks shortcuts even without focus until another tab signs in", async ({
  browser,
  nido,
}) => {
  const context = await browser.newContext();
  const first = await context.newPage();
  await first.goto((await nido.pair()).link);
  await expect(first.getByRole("heading", { name: "Personal" }).first()).toBeVisible();
  const second = await context.newPage();
  await second.goto(`${nido.webUrl}${nido.nestPath}/trash`);
  await expect(second.getByRole("heading", { name: "Trash" }).first()).toBeVisible();
  const tabs = second.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  const openTabs = await tabs.count();
  expect(openTabs).toBeGreaterThan(0);

  await context.clearCookies();
  await first.reload();
  await expect(first.getByRole("heading", { name: heading })).toBeVisible();
  // The sign-in dialog may already block the click that would trigger a request.
  const folder = second.getByRole("button", { name: "inbox", exact: true }).first();
  await folder.click({ timeout: 2_000 }).catch(() => undefined);
  await expect(second.getByRole("heading", { name: heading })).toBeVisible();
  await second.getByLabel("8-character code").press("Alt+w");
  // Alt+W must leave the tab open even after the code field loses focus.
  await second.getByLabel("8-character code").blur();
  await second.keyboard.press("Alt+w");

  const { code } = await nido.pair();
  await first.getByLabel("8-character code").fill(code);
  await first.keyboard.press("Enter");
  await expect(first.getByRole("heading", { name: "Personal" }).first()).toBeVisible();
  await expect(second.getByRole("heading", { name: heading })).toHaveCount(0);
  await expect(tabs).toHaveCount(openTabs);
  await context.close();
});

test("rejects the old code after reload, adds a device, then signs it out remotely", async ({
  browser,
  page,
  nido,
}) => {
  const settings = page.getByRole("dialog", { name: "Settings" });
  const adding = page.getByRole("dialog", { name: "Add a device" });
  const newCode = async () => {
    await page.goto(nido.nestPath);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await settings.getByRole("button", { name: "Devices", exact: true }).click();
    await expect(settings.getByText("Current device")).toBeVisible();
    await settings.getByRole("button", { name: "Add a device" }).click();
    return adding.getByText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/).textContent();
  };
  // The second call reloads the page while the first dialog is still open.
  const canceled = await newCode();
  const code = await newCode();
  await expect(adding.getByRole("img", { name: "QR code" })).toHaveCount(0);
  await expect(adding.getByText(/^Expires in 9m \d+s$/)).toBeVisible();

  const phone = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
  });
  const phonePage = await phone.newPage();
  await phonePage.goto(`${nido.webUrl}${nido.nestPath}`);
  await phonePage.getByLabel("8-character code").fill(canceled!);
  await phonePage.keyboard.press("Enter");
  await expect(phonePage.getByRole("alert")).toHaveText("That code didn't work. Please try again.");
  await phonePage.getByLabel("8-character code").fill(code!);
  await phonePage.keyboard.press("Enter");
  await expect(phonePage.getByRole("heading", { name: "Personal" }).first()).toBeVisible();

  await expect(page.getByText("iPhone added")).toBeVisible();
  await expect(adding).toBeHidden();
  await settings.getByRole("button", { name: "Sign out of Safari on iPhone" }).click();
  const asking = page.getByRole("dialog", { name: "Sign out" });
  await expect(asking).toContainText(
    "Sign out of Safari on iPhone? You'll need a new code to sign in again.",
  );
  await asking.getByRole("button", { name: "Sign out" }).click();
  await expect(settings.getByText("Safari on iPhone")).toHaveCount(0);
  // Leave the second browser idle. Closing its streams should trigger sign-in.
  await expect(phonePage.getByRole("heading", { name: heading })).toBeVisible();
  await phone.close();
});

test("signs the browser in use out, back to the sign-in page", async ({ browser, nido }) => {
  const { link } = await nido.pair();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Personal" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Devices", exact: true }).click();
  await settings
    .getByRole("button", { name: /^Sign out of/ })
    .first()
    .click();
  await page
    .getByRole("dialog", { name: "Sign out" })
    .getByRole("button", { name: "Sign out" })
    .click();
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  expect(await context.cookies()).toEqual([]);
  await context.close();
});
