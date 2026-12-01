import {
  Events,
  MessageFlags,
  SlashCommandBuilder,
  type Client,
  type Message,
} from "discord.js";
import { clearChannelMemory, generateReply } from "../ai";

const AUTO_REPLY_CHANNEL_NAME = "bot-test";
const DISCORD_MAX_MESSAGE_LENGTH = 2000;

export const resetCommand = new SlashCommandBuilder()
  .setName("reset")
  .setDescription("Clear the AI conversation memory for this channel");

export const textSlashCommands = [resetCommand];

function isBotTestChannel(message: Message): boolean {
  return (
    "name" in message.channel &&
    message.channel.name === AUTO_REPLY_CHANNEL_NAME
  );
}

function stripBotMention(content: string, botId: string): string {
  const mentionRegex = new RegExp(`<@!?${botId}>`, "g");
  return content.replace(mentionRegex, "").trim();
}

function splitForDiscord(text: string): string[] {
  if (text.length <= DISCORD_MAX_MESSAGE_LENGTH) {
    return [text];
  }

  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > DISCORD_MAX_MESSAGE_LENGTH) {
    let splitAt = remaining.lastIndexOf("\n", DISCORD_MAX_MESSAGE_LENGTH);
    if (splitAt <= 0) {
      splitAt = remaining.lastIndexOf(" ", DISCORD_MAX_MESSAGE_LENGTH);
    }
    if (splitAt <= 0) {
      splitAt = DISCORD_MAX_MESSAGE_LENGTH;
    }
    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  return chunks;
}

export function registerTextHandlers(client: Client): void {
  client.once(Events.ClientReady, async (readyClient) => {
    try {
      for (const command of textSlashCommands) {
        await readyClient.application.commands.create(command);
      }
      console.log("[Text] Registered slash command: /reset");
    } catch (err) {
      console.error("[Text] Failed to register /reset slash command:", err);
    }
  });

  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;
    if (!client.user) return;

    const mentioned = message.mentions.has(client.user);
    const inBotTest = isBotTestChannel(message);

    if (!mentioned && !inBotTest) return;

    const prompt = mentioned
      ? stripBotMention(message.content, client.user.id)
      : message.content.trim();

    if (!prompt) return;

    try {
      if ("sendTyping" in message.channel) {
        await message.channel.sendTyping();
      }

      const username = message.member?.displayName ?? message.author.username;
      const reply = await generateReply(message.channelId, username, prompt);

      if (!reply) return;

      const chunks = splitForDiscord(reply);
      await message.reply(chunks[0]);
      for (let i = 1; i < chunks.length; i++) {
        if ("send" in message.channel) {
          await message.channel.send(chunks[i]);
        }
      }
    } catch (err) {
      console.error("[Text] Error handling message:", err);
      try {
        await message.reply(
          "Sorry, I ran into an error generating a response. Please try again."
        );
      } catch {
        // Ignore follow-up reply failures (e.g. missing permissions)
      }
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== "reset") return;

    clearChannelMemory(interaction.channelId);
    await interaction.reply({
      content: "Conversation memory for this channel has been cleared.",
      flags: MessageFlags.Ephemeral,
    });
  });
}
