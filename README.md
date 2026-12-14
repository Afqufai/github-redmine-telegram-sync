# DevProgress Monitor

This undergraduate thesis prototype lets authorized Telegram users inspect Redmine projects and open issues. GitHub integration, contribution profiling and automated monitoring are future work.

## Setup

Use Node.js 24 LTS or Node.js 26 and npm. Run `npm ci` on a fresh checkout with the package files present. The start script uses the development dependency `tsx`, so include development dependencies.

Provide settings through the process environment or a private local `.env` file. Use `.env.example` as a template only when creating a new file. Keep credentials out of shell history, screenshots and version control. Restrict file access to the operator. Restart the bot after changing settings.

| Variable | Required | Meaning |
| --- | --- | --- |
| `BOT_TOKEN` | Yes | Token from Telegram's official BotFather. |
| `TELEGRAM_ALLOWED_USER_IDS` | Yes | Comma-separated numeric Telegram user IDs. Whitespace and duplicates are normalized. Empty entries, non-decimal values, zero, negative or unsafe integers stop startup. |
| `REDMINE_URL` | For Redmine | Direct server base URL, including any installation subpath. Use HTTPS outside isolated local development. Redirects are rejected. |
| `REDMINE_API_KEY` | For Redmine | API key for a dedicated account with read access only to intended projects. |
| `REDMINE_TIMEOUT_MS` | No | Request deadline in milliseconds, default 10000. Accepts integers from 1 through 2147483647. |

### Find your own Telegram ID

In the official Telegram Desktop client, open Settings → Advanced → Export Telegram data. Select personal account information, deselect chats and media, and choose machine-readable JSON. Inspect the exported result.json locally for the user_id in personal_information. Use the numeric value, not your phone number, username or bot ID. Keep the export private and remove it when finished. Never send the export or bot token to an ID lookup service.

Only allowlisted human senders in their own private bot chat receive replies. Group messages and unauthorized senders are ignored. All authorized users share the same Redmine permissions. Only add users trusted to see everything the service account can read.

Missing or partial Redmine settings, unsupported URLs or invalid timeouts disable the integration. Invalid credentials are detected when a command contacts Redmine.

## Commands

| Command | Behavior |
| --- | --- |
| `/start` | Welcome and help prompt |
| `/help` | Command list and usage |
| `/status` | Redmine configuration, connectivity and total project count when reachable. GitHub and the monitoring engine are marked as unimplemented. |
| `/redmine` | First page of accessible project names and identifiers |
| `/issues <project_identifier>` | Up to 20 open issues, most recently updated first. Use 1–255 letters (ASCII), digits, underscores or hyphens. |

Lists distinguish displayed rows, rows returned by Redmine and the total available. Long lists stop at the last complete entry that fits one message. A single oversized first entry may leave only the counts and truncation notice. There is no next-page command yet.

## Verification

Run `npm run typecheck` and `npm test`. The tests use synthetic Telegram updates, intercepted replies and injected mock HTTP responses. They do not load local credentials or start polling.

For a separate live operator check, use a dedicated test bot and test Redmine project. Run only one polling process per token.

1. With Telegram settings only, run `npm start`. Check `/start`, `/help` and `/status` in an authorized private chat. Check that `/redmine` and `/issues demo` report missing configuration.
2. Confirm a second, unauthorized account and an authorized sender in a group receive no response.
3. Stop the test process before restarting with both Redmine settings. Verify the project total against Redmine with the same account. Use an identifier from `/redmine` to check `/issues`.
4. In the isolated test configuration, verify that an invalid allowlist prevents startup and an unreachable Redmine server yields a configured but unavailable status.

## Architecture

One Node.js process runs grammY long polling. `src/index.ts` loads settings, registers commands and starts polling. `src/config.ts` validates settings. `src/bot.ts` applies access control and formats replies. `src/redmine.ts` handles authenticated requests, timeouts, error classification and runtime response checks. Project selection remains per request.
