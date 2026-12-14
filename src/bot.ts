import { Bot, GrammyError, HttpError, type Context } from "grammy";
import type { Config } from "./config.js";
import { createRedmine, RedmineError } from "./redmine.js";

export const commands = [
  { command: "start", description: "Show the welcome message" },
  { command: "help", description: "Show available commands" },
  { command: "status", description: "Check bot and Redmine status" },
  { command: "redmine", description: "List accessible Redmine projects (first page)" },
  { command: "issues", description: "Show up to 20 recently updated open issues for a project" },
];

const unconfigured = "Redmine is not configured. Ask the operator to check the settings.";

// Keep one bounded reply per list and count only complete entries.
export function formatList(title: string, rows: string[], total: number) {
  const visible: string[] = [];
  let length = title.length + 100; // Reserve space for counts and truncation notice.
  for (const row of rows) {
    length += row.length + 2;
    if (length > 4096) break;
    visible.push(row);
  }
  const count = `Showing ${visible.length} of ${total} (${rows.length} returned)`;
  const note = visible.length < rows.length ? "\nOutput shortened to fit Telegram." : "";
  return [title + "\n" + count + note, ...visible].join("\n\n");
}

function failure(error: unknown) {
  return error instanceof RedmineError ? error.message : "Redmine request failed.";
}

export function createBot(config: Config, request = fetch) {
  const bot = new Bot(config.token);
  const redmine = config.redmine && createRedmine(config.redmine, request);

  bot.use(async (ctx, next) => {
    if (ctx.chat?.type === "private" && ctx.from && !ctx.from.is_bot &&
        config.allowedIds.has(ctx.from.id) && ctx.chat.id === ctx.from.id) {
      await next();
    }
  });

  bot.command("start", async (ctx) => {
    await ctx.reply("Hello! 👋\n\nI'm DevProgress Monitor.\n\nUse /help to see the available commands.");
  });

  bot.command("help", async (ctx) => {
    const lines = commands.map(({ command, description }) => {
      const argument = command === "issues" ? " <project_identifier>" : "";
      return `/${command}${argument} - ${description}`;
    });
    await ctx.reply(["📖 DevProgress Monitor — Help", "", ...lines].join("\n"));
  });

  bot.command("status", async (ctx) => {
    await ctx.reply("🔄 Checking system status...");
    let status = "Not configured";
    if (redmine) {
      try {
        const projects = await redmine.projects();
        status = `Configured, connected\nRedmine Projects: ${projects.total}`;
      } catch (error) {
        status = "Configured, unavailable — " + failure(error);
      }
    }
    await ctx.reply([
      "🖥️ DevProgress System Status",
      "Telegram Bot: 🟢 Online",
      "Redmine API: " + status,
      "GitHub API: Not implemented",
      "Monitoring Engine: Not implemented",
    ].join("\n"));
  });

  async function report(ctx: Context, loading: string, retrieve: (client: ReturnType<typeof createRedmine>) => Promise<string>) {
    if (!redmine) {
      await ctx.reply(unconfigured);
      return;
    }
    await ctx.reply(loading);
    const message = await retrieve(redmine).catch(failure);
    await ctx.reply(message);
  }

  bot.command("redmine", (ctx) =>
    report(ctx, "🔄 Connecting to Redmine...", async (client) => {
      const { items, total } = await client.projects();
      if (!total) return "Connection successful, but no projects were found.";
      return formatList("🟢 Redmine Projects",
        items.map((p) => `• ${p.name} (${p.identifier})`), total);
    })
  );

  bot.command("issues", async (ctx) => {
    const identifier = ctx.match.trim();
    if (!/^[a-zA-Z0-9_-]{1,255}$/.test(identifier)) {
      await ctx.reply("Usage: /issues <project_identifier>\nExample: /issues sandbox-project");
      return;
    }
    await report(ctx, "🔄 Fetching open issues from Redmine...", async (client) => {
      const { items, total } = await client.issues(identifier);
      if (!total) return `No open issues found in project "${identifier}".`;
      const rows = items.map((issue) => [
        `#${issue.id} ${issue.subject}`,
        "Type: " + issue.tracker.name,
        "Status: " + issue.status.name,
        "Assignee: " + (issue.assigned_to?.name ?? "Unassigned"),
        "Progress: " + issue.done_ratio + "%",
      ].join("\n"));
      return formatList("📋 Redmine — Open Issues\nProject: " + identifier, rows, total);
    });
  });

  bot.on("message:text", async (ctx) => {
    await ctx.reply("I'm not sure how to process that message. Try /help to see the available commands.");
  });

  bot.catch(({ error }) => {
    console.error(error instanceof GrammyError || error instanceof HttpError
      ? "Telegram message delivery failed." : "Telegram update handling failed.");
  });
  return bot;
}
