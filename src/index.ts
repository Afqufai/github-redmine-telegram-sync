import "dotenv/config";
import { commands, createBot } from "./bot.js";
import { ConfigurationError, readConfig } from "./config.js";

try {
  const bot = createBot(readConfig(process.env));
  await bot.api.setMyCommands(commands);
  await bot.start({ onStart: () => console.log("DevProgress Monitor is running.") });
} catch (error) {
  console.error(error instanceof ConfigurationError ? error.message : "Telegram startup or polling failed.");
  process.exitCode = 1;
}
