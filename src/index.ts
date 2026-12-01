import "dotenv/config";
import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { getWakeWord, handleVoiceUtterance, setWakeWord } from "./ai";
import { registerTextHandlers, textSlashCommands } from "./text";
import {
  isBotSpeaking,
  playAudioBuffer,
  registerVoiceHandlers,
  voiceSlashCommands,
} from "./voice";

const wakewordCommand = new SlashCommandBuilder()
  .setName("wakeword")
  .setDescription("Toggle or configure the wake word required for voice replies")
  .addStringOption((option) =>
    option
      .setName("word")
      .setDescription(
        'Wake word to require, or "off" to disable (omit to toggle)'
      )
      .setRequired(false)
  );

const allSlashCommands = [
  ...voiceSlashCommands,
  ...textSlashCommands,
  wakewordCommand,
];

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);

  try {
    await readyClient.application.commands.set(allSlashCommands);
    const names = allSlashCommands.map((cmd) => `/${cmd.name}`).join(", ");
    console.log(`[Bot] Registered slash commands: ${names}`);
  } catch (err) {
    console.error("[Bot] Failed to register slash commands:", err);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName !== "wakeword") return;

  if (!interaction.guildId) {
    await interaction.reply({
      content: "This command can only be used in a server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const input = interaction.options.getString("word")?.trim();
  const current = getWakeWord(interaction.guildId);

  if (!input) {
    if (current) {
      setWakeWord(interaction.guildId, null);
      await interaction.reply({
        content: "Wake word **disabled**. I will respond to all voice speech.",
        flags: MessageFlags.Ephemeral,
      });
    } else {
      const fallback =
        process.env.WAKE_WORD?.trim() || client.user?.username || "assistant";
      setWakeWord(interaction.guildId, fallback);
      await interaction.reply({
        content: `Wake word **enabled**: say **"${fallback}"** to trigger voice replies.`,
        flags: MessageFlags.Ephemeral,
      });
    }
    return;
  }

  if (["off", "none", "disable"].includes(input.toLowerCase())) {
    setWakeWord(interaction.guildId, null);
    await interaction.reply({
      content: "Wake word **disabled**. I will respond to all voice speech.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  setWakeWord(interaction.guildId, input);
  await interaction.reply({
    content: `Wake word set to **"${input}"**.`,
    flags: MessageFlags.Ephemeral,
  });
});

registerTextHandlers(client);

registerVoiceHandlers(client, async (utterance) => {
  if (isBotSpeaking(utterance.guildId)) {
    return null;
  }

  const mp3Buffer = await handleVoiceUtterance(utterance);
  if (mp3Buffer && !isBotSpeaking(utterance.guildId)) {
    await playAudioBuffer(utterance.guildId, mp3Buffer);
  }

  return null;
});

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("Missing DISCORD_TOKEN in environment variables.");
  process.exit(1);
}

client.login(token).catch((err) => {
  console.error("Failed to log in to Discord:", err);
  process.exit(1);
});
