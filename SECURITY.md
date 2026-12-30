# Security

## Report a vulnerability

Report security problems privately: open this repository's **Security and quality** tab and choose **Report a vulnerability**. The report stays private between you and the maintainers.

Don't report them in public: not in a pull request, a comment or anywhere else. No other channel is watched for security reports.

## What to include

- What the problem is, and what someone could do with it.
- Steps to reproduce it, or a proof of concept.
- The commit or version of Nido, and your operating system.
- Anything you know about how to fix it.

## How Nido is meant to run

The API listens on `127.0.0.1`. It checks the hostname on every request, including requests through [a domain or tunnel](docs/development.md#reach-nido-through-your-own-domain-or-tunnel). Anyone at an allowed address can load the Web app, check its health, or submit a sign-in link or code. Reading or changing the Home requires a signed-in browser or the local program key.

Treat a sign-in link, QR code, or 8-character code like a key to the whole Home. A signed-in browser can also start an installed coding agent through Chats and approve requests to run programs as your account. Programs running as the account that owns the Home, including agents started by Chats, can read the key and run `nido web pair` in a terminal.

The pairing check never follows redirects. A valid reply doesn't tell you which program is listening on the port. Another program on this computer can take a dev port and relay the pairing challenge to the real API. If you run programs you don't trust, use `nido web pair --port <n>` with the port printed by `nido web`. Without `--port`, an installed copy checks only port 6436.

Serve nothing else under the same hostname, even on another port. Browsers send cookies across ports. Another server that receives the cookie can reuse it by supplying its own request headers.

Open **Settings › Devices** to see which browsers are signed in, add a device, or sign out a browser you no longer trust. Keep the QR code and 8-character code in the **Add a device** dialog private.

Only a signed-in browser can request a code through the API. Otherwise, someone with a leaked API key could stay signed in after you replace the key. Programs with the key can still list browsers, sign them out, and cancel codes.

Signing out a browser cancels its unused links and codes and closes its live update streams immediately. The API closes a stream within 30s if its browser session ends for any other reason or if the API key used to open it is replaced.

On Unix, if other accounts could write to the sign-in folder, Nido signs all browsers out and replaces the local program key, even if the API restarts first.

When a browser makes a change that Nido records in `.nido/audit/`, its name and sign-in ID sync with the Nest. Anyone who can read those records can see both. The records contain no cookies, API keys, sign-in links, or codes.

If you have no signed-in browser available and need to sign out every browser, delete `access.json` from your Home's sign-in folder. This also cancels all unused links and codes. Look for the folder under the account that runs the Web app.

- Linux: `~/.local/state/nido/access/<home key>/`
- macOS: `~/Library/Application Support/nido/access/<home key>/`
- Windows: `%LOCALAPPDATA%\nido\access\<home key>\`

The 16-character folder name matches the one the background monitor uses for the same Home. Nido ignores `XDG_STATE_HOME` for sign-ins.

Run `nido web pair` in a terminal as the account that owns the Home and [sign in again](docs/development.md#sign-a-browser-in). Report ways to bypass the address or sign-in checks.
