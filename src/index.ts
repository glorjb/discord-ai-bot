import "dotenv/config";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { handleVoiceUtterance } from "./ai";
import { registerTextHandlers } from "./text";
import { registerVoiceHandlers } from "./voice";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
});

registerTextHandlers(client);
registerVoiceHandlers(client, handleVoiceUtterance);

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("Missing DISCORD_TOKEN in environment variables.");
  process.exit(1);
}

client.login(token).catch((err) => {
  console.error("Failed to log in to Discord:", err);
  process.exit(1);
});
