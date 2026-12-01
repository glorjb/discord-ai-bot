import "dotenv/config";
import {
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { modCommand, registerModHandlers } from "./admin/mod";
import {
  AVAILABLE_STT_LANGUAGES,
  AVAILABLE_TTS_VOICES,
  DEFAULT_WAKE_WORD,
  addMemory,
  clearMemories,
  getGuildSttLanguage,
  getGuildVoice,
  getWakeWord,
  handleVoiceUtterance,
  listMemories,
  removeMemory,
  setAiClient,
  setGuildSttLanguage,
  setGuildVoice,
  setWakeWord,
  synthesizeSpeech,
} from "./ai";
import { startDashboardApi } from "./api/server";
import { isBotAdmin, resolveMemberName } from "./config";
import {
  getNowPlaying,
  musicSlashCommands,
  registerMusicHandlers,
} from "./music";
import {
  formatDurationCompact,
  getGuildLeaderboard,
  registerStatsTracker,
} from "./storage/stats";
import { registerTextHandlers, textSlashCommands } from "./text";
import {
  ensureVoiceConnection,
  getGuildVolume,
  getVoiceSessionInfo,
  isBotSpeaking,
  isGreetingsEnabled,
  playAudioBuffer,
  registerVoiceHandlers,
  setGreetingsEnabled,
  voiceSlashCommands,
} from "./voice";

const wakewordCommand = new SlashCommandBuilder()
  .setName("wakeword")
  .setDescription(
    "Toggle or configure the wake word required for voice replies (admins only)"
  )
  .addStringOption((option) =>
    option
      .setName("word")
      .setDescription(
        'Wake word to require, or "off" to disable (omit to toggle)'
      )
      .setRequired(false)
  );

const voiceSelectCommand = new SlashCommandBuilder()
  .setName("voice")
  .setDescription("Change the bot's Edge TTS voice for this server (admins only)")
  .addStringOption((option) =>
    option
      .setName("name")
      .setDescription("Choose a neural voice (or Auto to match reply language)")
      .setRequired(true)
      .addChoices(...AVAILABLE_TTS_VOICES)
  );

const languageCommand = new SlashCommandBuilder()
  .setName("language")
  .setDescription("Set Whisper speech recognition language (admins only)")
  .addStringOption((option) =>
    option
      .setName("mode")
      .setDescription("Choose Hybrid TR+EN, Auto, or a specific language")
      .setRequired(true)
      .addChoices(...AVAILABLE_STT_LANGUAGES)
  );

const sayCommand = new SlashCommandBuilder()
  .setName("say")
  .setDescription("Make J.A.R.V.I.S. speak a message in voice chat (admins only)")
  .addStringOption((option) =>
    option
      .setName("text")
      .setDescription("What J.A.R.V.I.S. should say aloud")
      .setRequired(true)
  );

const greetingsCommand = new SlashCommandBuilder()
  .setName("greetings")
  .setDescription("Toggle VC arrival announcements on/off (admins only)")
  .addBooleanOption((option) =>
    option
      .setName("enabled")
      .setDescription("Enable or disable entrance announcements")
      .setRequired(false)
  );

const statusCommand = new SlashCommandBuilder()
  .setName("status")
  .setDescription("Show bot status, active AI providers, and voice/music state");

const statsCommand = new SlashCommandBuilder()
  .setName("stats")
  .setDescription("Show VC time & music leaderboard (or stats for one member)")
  .addUserOption((opt) =>
    opt
      .setName("user")
      .setDescription("Optional member to inspect")
      .setRequired(false)
  );

const memoryCommand = new SlashCommandBuilder()
  .setName("memory")
  .setDescription("Manage J.A.R.V.I.S. persistent server memory")
  .addSubcommand((sub) =>
    sub.setName("list").setDescription("View stored long-term facts")
  )
  .addSubcommand((sub) =>
    sub
      .setName("add")
      .setDescription("Add a verified fact to memory (admins only)")
      .addStringOption((opt) =>
        opt
          .setName("fact")
          .setDescription("Short factual note (max 200 chars)")
          .setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("remove")
      .setDescription("Remove a memory entry by ID (admins only)")
      .addIntegerOption((opt) =>
        opt
          .setName("id")
          .setDescription("Memory entry ID from /memory list")
          .setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("clear")
      .setDescription("Clear all persistent memory entries (admins only)")
  );

const allSlashCommands = [
  ...voiceSlashCommands,
  ...musicSlashCommands,
  ...textSlashCommands,
  wakewordCommand,
  voiceSelectCommand,
  languageCommand,
  sayCommand,
  greetingsCommand,
  statusCommand,
  statsCommand,
  memoryCommand,
  modCommand,
];

function formatUptime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}h ${minutes}m ${seconds}s`;
}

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

  startDashboardApi(client);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "wakeword") {
    if (!isBotAdmin(interaction.user.id)) {
      await interaction.reply({
        content: "You don't have permission to edit the wake word.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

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
        const envWord = process.env.WAKE_WORD?.trim();
        const fallback =
          envWord && !["off", "none", "disable"].includes(envWord.toLowerCase())
            ? envWord
            : DEFAULT_WAKE_WORD;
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
    return;
  }

  if (interaction.commandName === "voice") {
    if (!isBotAdmin(interaction.user.id)) {
      await interaction.reply({
        content: "You don't have permission to change the bot's voice.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.guildId) {
      await interaction.reply({
        content: "This command can only be used in a server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const voiceName = interaction.options.getString("name", true);
    setGuildVoice(interaction.guildId, voiceName);
    await interaction.reply(`TTS voice updated to **${voiceName}**.`);
    return;
  }

  if (interaction.commandName === "language") {
    if (!isBotAdmin(interaction.user.id)) {
      await interaction.reply({
        content: "You don't have permission to change the STT language.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.guildId) return;
    const mode = interaction.options.getString("mode", true);
    const saved = setGuildSttLanguage(interaction.guildId, mode);
    const label =
      AVAILABLE_STT_LANGUAGES.find((l) => l.value === (saved ?? "auto"))
        ?.name ?? (saved ?? "auto");
    await interaction.reply(`Speech recognition language set to **${label}**.`);
    return;
  }

  if (interaction.commandName === "say") {
    if (!isBotAdmin(interaction.user.id)) {
      await interaction.reply({
        content: "You don't have permission to use `/say`.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.guild || !(interaction.member instanceof GuildMember)) {
      await interaction.reply({
        content: "This command can only be used in a server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const text = interaction.options.getString("text", true).trim();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const voiceInfo = getVoiceSessionInfo(interaction.guild.id);
      if (!voiceInfo.connected) {
        const vc = interaction.member.voice.channel;
        if (!vc) {
          await interaction.editReply(
            "Join a voice channel first (or have J.A.R.V.I.S. already in one)."
          );
          return;
        }
        await ensureVoiceConnection(client, vc);
      }

      const mp3 = await synthesizeSpeech(text, interaction.guild.id);
      if (mp3.length > 0) {
        await playAudioBuffer(interaction.guild.id, mp3);
      }
      await interaction.editReply(`Spoke in VC: "${text}"`);
    } catch (err) {
      console.error("[Bot] /say error:", err);
      await interaction.editReply("Failed to speak that message in VC.");
    }
    return;
  }

  if (interaction.commandName === "greetings") {
    if (!isBotAdmin(interaction.user.id)) {
      await interaction.reply({
        content: "You don't have permission to change VC greetings.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.guildId) return;
    const explicit = interaction.options.getBoolean("enabled");
    const next =
      explicit !== null ? explicit : !isGreetingsEnabled(interaction.guildId);
    setGreetingsEnabled(interaction.guildId, next);
    await interaction.reply({
      content: `VC arrival greetings **${next ? "enabled" : "disabled"}**.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.commandName === "status") {
    const guildId = interaction.guildId ?? "";
    const voiceInfo = guildId
      ? getVoiceSessionInfo(guildId)
      : { connected: false, channelId: null, speaking: false };
    const nowPlaying = guildId ? getNowPlaying(guildId) : null;
    const wakeWord = guildId ? getWakeWord(guildId) : null;
    const llmProvider = (process.env.LLM_PROVIDER ?? "gemini").toLowerCase();
    const imageProvider = (
      process.env.IMAGE_PROVIDER ?? "pollinations"
    ).toLowerCase();

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("J.A.R.V.I.S. Status")
      .addFields(
        {
          name: "Uptime",
          value: formatUptime(client.uptime ?? 0),
          inline: true,
        },
        { name: "Ping", value: `${Math.round(client.ws.ping)}ms`, inline: true },
        { name: "LLM Provider", value: llmProvider, inline: true },
        {
          name: "TTS Voice",
          value: getGuildVoice(guildId || undefined),
          inline: true,
        },
        { name: "Image Provider", value: imageProvider, inline: true },
        {
          name: "Wake Word",
          value: wakeWord ? `"${wakeWord}"` : "Off",
          inline: true,
        },
        {
          name: "Volume",
          value: guildId ? `${getGuildVolume(guildId)}%` : "35%",
          inline: true,
        },
        {
          name: "VC Greetings",
          value: guildId && isGreetingsEnabled(guildId) ? "On" : "Off",
          inline: true,
        },
        {
          name: "Voice Channel",
          value: voiceInfo.connected
            ? `<#${voiceInfo.channelId}>`
            : "Not connected",
          inline: true,
        },
        {
          name: "Now Playing",
          value: nowPlaying ? nowPlaying.title : "None",
          inline: false,
        }
      );

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }

  if (interaction.commandName === "stats") {
    if (!interaction.guildId) {
      await interaction.reply({
        content: "This command can only be used in a server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetUser = interaction.options.getUser("user");
    const board = getGuildLeaderboard(interaction.guildId);

    if (targetUser) {
      const entry = board.find((b) => b.userId === targetUser.id);
      const name = resolveMemberName(targetUser.id, targetUser.username);
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`Stats for ${name}`)
        .addFields(
          {
            name: "Total VC Time",
            value: formatDurationCompact(entry?.voiceSeconds ?? 0),
            inline: true,
          },
          {
            name: "Songs Played",
            value: String(entry?.songsPlayed ?? 0),
            inline: true,
          },
          {
            name: "Chat Messages to J.A.R.V.I.S.",
            value: String(entry?.messagesSent ?? 0),
            inline: true,
          }
        );
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (board.length === 0) {
      await interaction.reply({
        content: "No VC or music stats recorded yet — join a voice channel or play a song!",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const lines = board
      .slice(0, 12)
      .map(
        (u, idx) =>
          `**${idx + 1}. ${u.displayName}** — VC: \`${formatDurationCompact(u.voiceSeconds)}\` • Songs: \`${u.songsPlayed}\` • Chats: \`${u.messagesSent}\``
      );

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("Server VC & Music Leaderboard")
      .setDescription(lines.join("\n"));

    await interaction.reply({ embeds: [embed] });
    return;
  }

  if (interaction.commandName === "memory") {
    const sub = interaction.options.getSubcommand();

    if (sub === "list") {
      const entries = listMemories();
      if (entries.length === 0) {
        await interaction.reply({
          content: "No persistent memories are currently stored.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const lines = entries.map((e) => `\`#${e.id}\` ${e.fact}`);
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`J.A.R.V.I.S. Memory (${entries.length})`)
        .setDescription(lines.join("\n").slice(0, 4096));

      await interaction.reply({
        embeds: [embed],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!isBotAdmin(interaction.user.id)) {
      await interaction.reply({
        content: "You do not have permission to modify J.A.R.V.I.S. memory.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === "add") {
      const fact = interaction.options.getString("fact", true);
      const author = resolveMemberName(
        interaction.user.id,
        interaction.user.username
      );
      const result = addMemory(fact, author);
      if (!result.ok || !result.entry) {
        await interaction.reply({
          content: result.reason ?? "Could not add memory entry.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.reply({
        content: `Stored memory \`#${result.entry.id}\`: ${result.entry.fact}`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === "remove") {
      const id = interaction.options.getInteger("id", true);
      const removed = removeMemory(id);
      await interaction.reply({
        content: removed
          ? `Removed memory \`#${id}\`.`
          : `No memory entry found with ID \`#${id}\`.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === "clear") {
      const count = clearMemories();
      await interaction.reply({
        content: `Cleared ${count} persistent memory ${count === 1 ? "entry" : "entries"}.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  }
});

setAiClient(client);
registerStatsTracker(client);
registerModHandlers(client);
registerTextHandlers(client);
registerMusicHandlers(client);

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
