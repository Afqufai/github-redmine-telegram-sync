import test from "node:test";
import assert from "node:assert/strict";
import { readConfig } from "../src/config.js";
import { createRedmine } from "../src/redmine.js";
import { createBot, commands, formatList } from "../src/bot.js";

const telegram = { BOT_TOKEN: "mock", TELEGRAM_ALLOWED_USER_IDS: " 01, 2,1 " };
const settings = { ...telegram, REDMINE_URL: "https://example.invalid/", REDMINE_API_KEY: "dummy" };
const config = readConfig(settings).redmine!;
const projects = { projects: [{ name: "Demo", identifier: "demo" }], total_count: 42 };

test("mandatory settings fail closed and normalize duplicates", () => {
  assert.deepEqual([...readConfig(telegram).allowedIds], [1, 2]);
  assert.throws(() => readConfig({ ...telegram, BOT_TOKEN: " " }));
  for (const ids of [undefined, "", "1,", "1, x", "0", "-1", "1.1", "1e2", "9007199254740992"]) {
    assert.throws(() => readConfig({ ...telegram, TELEGRAM_ALLOWED_USER_IDS: ids }));
  }
});

test("Redmine configuration is optional and timeout defaults to ten seconds", () => {
  assert.equal(config.timeoutMs, 10000);
  for (const env of [telegram, { ...telegram, REDMINE_URL: settings.REDMINE_URL },
    { ...settings, REDMINE_URL: "bad" }, { ...settings, REDMINE_TIMEOUT_MS: "-1" }]) {
    assert.equal(readConfig(env).redmine, undefined);
  }
});

test("timeout aborts a pending request", async () => {
  const short = readConfig({ ...settings, REDMINE_TIMEOUT_MS: "10" }).redmine!;
  const client = createRedmine(short, async (_, options) => new Promise<Response>((_, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout missing")), 1000);
    options!.signal!.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    });
  }));
  await assert.rejects(client.projects(), { kind: "timeout" });
});

test("HTTP and network failures are classified without leaking details", async () => {
  for (const [status, kind] of [[401,"authentication"], [403,"permission"], [404,"missing"],
    [429,"limit"], [503,"http"], [302,"http"], [0,"network"]] as const) {
    const client = createRedmine(config, async () => {
      if (!status) throw new Error("private detail");
      return new Response("private detail", { status });
    });
    await assert.rejects(client.projects(), (error: any) =>
      error.kind === kind && !error.message.includes("private detail"));
  }
});

test("invalid JSON, pagination and nested fields fail validation", async () => {
  for (const body of ["{", "null", '{"projects":[]}', JSON.stringify({ ...projects, total_count: 0 }),
    JSON.stringify({ projects: [{}], total_count: 1 })]) {
    await assert.rejects(createRedmine(config, async () => new Response(body)).projects(), { kind: "invalid" });
  }
  const client = createRedmine(config, async () => Response.json({ issues: [{ id: 1 }], total_count: 1 }));
  await assert.rejects(client.issues("demo"), { kind: "invalid" });
});

function harness(env: NodeJS.ProcessEnv = settings, failDelivery = false, unavailable = false) {
  const replies: string[] = [];
  const requests: URL[] = [];
  const bot = createBot(readConfig(env), async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    if (unavailable) throw new Error("private detail");
    return Response.json(url.pathname === "/issues.json" ? { issues: [], total_count: 0 } : projects);
  });
  bot.botInfo = {
    id: 10, first_name: "Test", username: "test_bot", is_bot: true,
    can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
    can_connect_to_business: false, has_main_web_app: false,
  } as typeof bot.botInfo;
  bot.api.config.use(async (_, method, payload) => {
    assert.equal(method, "sendMessage");
    if (failDelivery && replies.length) throw new Error("delivery failed");
    replies.push((payload as { text: string }).text);
    return { ok: true, result: true as never };
  });
  async function send(text: string, id = 1, group = false) {
    await bot.handleUpdate({ update_id: 1, message: {
      date: 1, message_id: 1, text,
      chat: group ? { type: "group", title: "Test", id: -1 } : { type: "private", id, first_name: "User" },
      from: { id, first_name: "User", is_bot: false },
      entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }],
    } });
  }
  return { send, replies, requests };
}

test("middleware silently blocks strangers and groups before any API call", async () => {
  const h = harness();
  await h.send("/redmine", 3);
  await h.send("/status", 2, true);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.replies, []);
  await h.send("/redmine", 2);
  assert.match(h.replies.at(-1)!, /Showing 1 of 42 \(1 returned\)/);
  await h.send("/status");
  assert.match(h.replies.at(-1)!, /Redmine Projects: 42/);
});

test("independent commands work without Redmine", async () => {
  const h = harness(telegram);
  await h.send("/help");
  for (const { command } of commands) assert.ok(h.replies[0]!.includes("/" + command));
  for (const command of ["/status", "/redmine", "/issues demo"]) {
    await h.send(command);
    assert.match(h.replies.at(-1)!, /not configured/i);
  }
  assert.deepEqual(h.requests, []);
});

test("issues request stays limited and scoped", async () => {
  const h = harness();
  await h.send("/issues demo");
  const params = h.requests[0]!.searchParams;
  assert.equal(params.get("limit"), "20");
  assert.equal(params.get("project_id"), "demo");
  assert.equal(params.get("status_id"), "open");
});

test("delivery failure propagates outside retrieval handling", async () => {
  const h = harness(settings, true);
  await assert.rejects(h.send("/redmine"), /delivery failed/);
  assert.equal(h.requests.length, 1);
});

test("oversized output keeps only complete rows", () => {
  const text = formatList("Issues", ["short", "😀".repeat(3000)], 30);
  assert.ok(text.length <= 4096);
  assert.match(text, /Showing 1 of 30 \(2 returned\)/);
});

test("configured but unreachable Redmine does not expose underlying errors", async () => {
  const h = harness(settings, false, true);
  await h.send("/status");
  assert.match(h.replies.at(-1)!, /Configured, unavailable/);
  assert.doesNotMatch(h.replies.at(-1)!, /private detail|Redmine Projects: 0/);
});

test("valid unassigned issues retain pagination metadata", async () => {
  const item = { id: 12, subject: "Demo", done_ratio: 50, status: { name: "Open" }, tracker: { name: "Task" } };
  const client = createRedmine(config, async () => Response.json({ issues: [item], total_count: 21 }));
  assert.deepEqual(await client.issues("demo"), { items: [item], total: 21 });
});
