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

Nido has no sign-in yet. Its local API, and the Web app an installed copy serves, accept requests only for `localhost`, `127.0.0.1` and `[::1]`, plus any addresses the owner lists in `NIDO_TRUSTED_HOSTS` (see [how to use your own domain or tunnel](docs/development.md#reach-nido-through-your-own-domain-or-tunnel)). In a checkout, the Web app's dev server also answers any IP address and any `*.localhost` name, but it passes API requests on with the same address, and the API refuses them.

Any program on the computer, and anyone who can reach a listed address, can read and change the Home. Through Chats, with a coding agent installed, they can also start the agent in any folder and allow what it asks to do, so they can run programs as the person running Nido. That's by design for now, so it isn't a vulnerability on its own. A way past the API's address check is.
