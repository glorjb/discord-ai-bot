import {
  AttachmentBuilder,
  EmbedBuilder,
  Events,
  MessageFlags,
  SlashCommandBuilder,
  type Client,
  type Message,
} from "discord.js";
import {
  clearChannelMemory,
  generateImage,
  generateReply,
  getChannelPersona,
  searchWebAndAnswer,
  setChannelPersona,
  summarizeConversation,
  type ImageAspectRatio,
  type ImageAttachmentInput,
} from "../ai";
import { tryHandleNaturalModCommand } from "../admin/mod";
import { isBotAdmin, resolveMemberName } from "../config";
import { clearMusicQueue, playTrackByQuery } from "../music";
import { recordMessageSent, recordSongPlayed } from "../storage/stats";
import {
  ensureVoiceConnection,
  leaveVoiceChannel,
  stopPlayback,
} from "../voice";

const AUTO_REPLY_CHANNEL_NAME = "bot-test";
const DISCORD_MAX_MESSAGE_LENGTH = 2000;
const MAX_VISION_IMAGE_BYTES = 8 * 1024 * 1024;

const JOIN_VC_PATTERN =
  /^(?:(?:please|pls|lütfen|lutfen|hadi|jarvis|ok jarvis)[,\s]+)*(?:(?:come|join|hop in|get in)(?:\s+(?:to|into|in))?(?:\s+(?:the\s+)?(?:vc|voice|voice chat|voice channel|call))?|(?:vc(?:'?ye|ye|e)?|ses(?:e|li(?:ye)?|li sohbete|li kanala)?|voice(?:\s*chat)?(?:'?e|e)?|odaya|kanala)\s+(?:gel(?:ir\s*misin|sene)?|katıl(?:ır\s*mısın)?|gir(?:er\s*misin)?)|(?:gel(?:ir\s*misin|sene)?)\s+(?:vc(?:'?ye|ye|e)?|ses(?:e|li(?:ye)?|li sohbete)?|voice(?:\s*chat)?)|gel|sese gel|vc gel|ven(?:\s+al\s+(?:canal|voz|vc))?|vieni(?:\s+in\s+(?:vocale|vc))?)[?!.\s]*$/i;

const LEAVE_VC_PATTERN =
  /^(?:(?:please|pls|lütfen|lutfen|hadi|jarvis|ok jarvis)[,\s]+)*(?:(?:leave|disconnect|exit|get out)(?:\s+(?:the\s+)?(?:vc|voice|voice chat|voice channel|call))?|(?:vc(?:'?den|den)?|ses(?:ten|liden|li sohbetten)?|voice(?:\s*chat)?(?:'?ten|ten)?|odadan|kanaldan)\s+(?:çık(?:ar\s*mısın)?|cik(?:ar\s*misin)?|ayrıl(?:ır\s*mısın)?|git)|sesten çık|vc çık|sal(?:ir)?(?:\s+del\s+canal)?|esci(?:\s+dal\s+vocale)?)[?!.\s]*$/i;

const STOP_AUDIO_PATTERN =
  /^(?:(?:please|pls|lütfen|lutfen|hadi|jarvis|ok jarvis)[,\s]+)*(?:stop(?:\s+(?:talking|speaking|playing|music|audio))?|shut up|be quiet|quiet|sus|dur|durdur|müziği durdur|muzigi durdur|konuşmayı durdur|kapa)[?!.\s]*$/i;

function looksTurkish(text: string): boolean {
  return /[çğıöşüİ]|(?:gel|çık|cik|ses|dur|sus|lütfen|lutfen|müziği|muzigi|katıl|odaya|kanala|misin|mısın)/i.test(
    text
  );
}

async function tryHandleNaturalVoiceAction(
  client: Client,
  message: Message,
  prompt: string
): Promise<boolean> {
  if (!message.guild) return false;
  const tr = looksTurkish(prompt);

  if (JOIN_VC_PATTERN.test(prompt)) {
    const voiceChannel = message.member?.voice.channel;
    if (!voiceChannel) {
      await message.reply(
        tr
          ? "Önce bir ses kanalına katılın, hemen arkanızdan gelirim."
          : "Join a voice channel first, and I shall follow immediately."
      );
      return true;
    }

    try {
      await ensureVoiceConnection(client, voiceChannel);
      await message.reply(
        tr
          ? `Elbette, **${voiceChannel.name}** kanalına katıldım.`
          : `Right away. I have joined **${voiceChannel.name}**.`
      );
    } catch (err) {
      console.error("[Text] Natural /join failed:", err);
      await message.reply(
        tr
          ? "Ses kanalına bağlanırken bir sorun oluştu, lütfen tekrar deneyin."
          : "I was unable to establish a voice connection. Please try again."
      );
    }
    return true;
  }

  if (LEAVE_VC_PATTERN.test(prompt)) {
    const left = leaveVoiceChannel(message.guild.id);
    await message.reply(
      left
        ? tr
          ? "Ses kanalından ayrıldım."
          : "I have disconnected from the voice channel."
        : tr
          ? "Zaten herhangi bir ses kanalında değilim."
          : "I am not currently in a voice channel."
    );
    return true;
  }

  if (STOP_AUDIO_PATTERN.test(prompt)) {
    const stopped = stopPlayback(message.guild.id);
    clearMusicQueue(message.guild.id);
    if (stopped) {
      await message.reply(
        tr ? "Anlaşıldı, durdurdum." : "Understood. Playback stopped."
      );
      return true;
    }
    return false;
  }

  return false;
}

async function extractImageAttachments(
  message: Message
): Promise<ImageAttachmentInput[]> {
  const images: ImageAttachmentInput[] = [];
  for (const attachment of message.attachments.values()) {
    if (images.length >= 3) break;
    const contentType = attachment.contentType ?? "";
    if (!contentType.startsWith("image/")) continue;
    if (attachment.size > MAX_VISION_IMAGE_BYTES) continue;

    try {
      const res = await fetch(attachment.url, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      images.push({
        mimeType: contentType.split(";")[0],
        dataBase64: buf.toString("base64"),
      });
    } catch {
      // Skip failed attachment download
    }
  }
  return images;
}

export const resetCommand = new SlashCommandBuilder()
  .setName("reset")
  .setDescription("Clear the AI conversation memory for this channel (admins only)");

export const imagineCommand = new SlashCommandBuilder()
  .setName("imagine")
  .setDescription("Generate an AI image from a text prompt (100% free)")
  .addStringOption((opt) =>
    opt
      .setName("prompt")
      .setDescription("Describe the image you want to generate")
      .setRequired(true)
  )
  .addStringOption((opt) =>
    opt
      .setName("aspect")
      .setDescription("Aspect ratio (default: square)")
      .setRequired(false)
      .addChoices(
        { name: "Square (1:1)", value: "square" },
        { name: "Landscape (16:9)", value: "landscape" },
        { name: "Portrait (9:16)", value: "portrait" }
      )
  );

export const searchCommand = new SlashCommandBuilder()
  .setName("search")
  .setDescription("Search the live web and answer with up-to-date information")
  .addStringOption((opt) =>
    opt
      .setName("query")
      .setDescription("What do you want J.A.R.V.I.S. to look up?")
      .setRequired(true)
  );

export const featuresCommand = new SlashCommandBuilder()
  .setName("features")
  .setDescription("List all J.A.R.V.I.S. features and slash commands");

export const personaCommand = new SlashCommandBuilder()
  .setName("persona")
  .setDescription("Set or view a custom AI personality for this channel")
  .addStringOption((opt) =>
    opt
      .setName("prompt")
      .setDescription(
        'Personality instructions, or "reset" to restore default (admins only)'
      )
      .setRequired(false)
  );

export const summarizeCommand = new SlashCommandBuilder()
  .setName("summarize")
  .setDescription("Summarize recent messages in this text channel")
  .addIntegerOption((opt) =>
    opt
      .setName("count")
      .setDescription(
        "Number of recent messages to summarize (5-100, default 25)"
      )
      .setMinValue(5)
      .setMaxValue(100)
      .setRequired(false)
  );

export const textSlashCommands = [
  resetCommand,
  imagineCommand,
  searchCommand,
  featuresCommand,
  personaCommand,
  summarizeCommand,
];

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

function buildFeaturesEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle("J.A.R.V.I.S. Capabilities & Commands")
    .setDescription(
      "Here is everything I can assist with across text and voice channels."
    )
    .addFields(
      {
        name: "Live Voice AI (DAVE E2EE)",
        value: [
          "- `/join`, `/leave`, `/stop` (or say *come* / *sese gel* / *sesten çık* in chat)",
          "- Wake word **`OK JARVIS`** with a **20-second** follow-up window",
          "- Auto-language native voice (Turkish, English, Spanish, Italian)",
          "- Smoothly ducks music while speaking or announcing VC arrivals",
          "- Auto-leaves after 2 minutes in an empty voice channel",
        ].join("\n"),
      },
      {
        name: "Music Player",
        value: [
          "- `/play <query|youtube|playlist|spotify>` — 3-song picker, YouTube & Spotify playlists, direct audio URLs",
          "- `/skip` (undeafened VC majority vote), `/queue`, `/pause`, `/resume`, `/volume`, `/shuffle`, `/remove`, `/lyrics`, `/radio`",
          "- Interactive **Pause / Vote Skip / Loop / Stop** buttons",
          "- Hands-free voice commands: *OK JARVIS, play / skip / pause / resume / volume*",
        ].join("\n"),
      },
      {
        name: "AI, Vision & Utilities",
        value: [
          "- `@mention`, reply, or chat in `#bot-test` (supports attached images/screenshots via Vision)",
          "- `/search <query>` — Live web search",
          "- `/imagine <prompt> [aspect]` — Free AI image generation",
          "- `/summarize [count]` — Summarize text channels (text only)",
          "- `/stats [user]` — Server VC & music leaderboard (J.A.R.V.I.S. knows these stats too)",
          "- `/features`, `/status`, `/memory list`, `/persona` (view)",
        ].join("\n"),
      },
      {
        name: "Admin-Only Controls",
        value:
          "`/mod`, `/say`, `/memory add|remove|clear`, `/persona <prompt>`, `/wakeword`, `/voice`, `/greetings`, `/reset`, plus built-in Control Panel API.",
      }
    );
}

async function executeReplyActionTags(
  client: Client,
  message: Message,
  rawReply: string
): Promise<string> {
  const tagRegex =
    /\[\[ACTION:(JOIN_VC|LEAVE_VC|STOP_AUDIO|PLAY:([^\]]+)|SEARCH:([^\]]+)|MOD:(disconnect|mute|unmute|deafen|undeafen|kick):([^\]]+))\]\]/gi;
  const matches = [...rawReply.matchAll(tagRegex)];
  let cleanReply = rawReply.replace(tagRegex, "").trim();

  if (matches.length === 0 || !message.guild) {
    return cleanReply;
  }

  const tr = looksTurkish(message.content) || looksTurkish(cleanReply);

  for (const match of matches) {
    const fullAction = match[1].toUpperCase();
    const playQuery = match[2]?.trim();
    const searchQuery = match[3]?.trim();
    const modAction = match[4]?.toLowerCase();
    const modTarget = match[5]?.trim();

    if (fullAction.startsWith("SEARCH:") && searchQuery) {
      try {
        const answer = await searchWebAndAnswer(searchQuery, message.channelId);
        if (answer) return answer;
      } catch (err) {
        console.error("[Text] Action SEARCH failed:", err);
      }
      continue;
    }

    if (modAction && modTarget) {
      const synthetic =
        modAction === "disconnect"
          ? `disconnect ${modTarget}`
          : modAction === "kick"
            ? `kick ${modTarget} from the server`
            : `${modAction} ${modTarget}`;
      const modResult = await tryHandleNaturalModCommand(
        message.guild,
        message.author.id,
        synthetic
      );
      if (modResult) {
        return modResult;
      }
      continue;
    }

    if (fullAction === "JOIN_VC") {
      const vc = message.member?.voice.channel;
      if (!vc) {
        return tr
          ? "Önce bir ses kanalına katılın, hemen arkanızdan gelirim."
          : "Join a voice channel first, and I shall follow immediately.";
      }
      try {
        await ensureVoiceConnection(client, vc);
        if (!cleanReply) {
          cleanReply = tr
            ? `Elbette, **${vc.name}** kanalına katıldım.`
            : `Right away. I have joined **${vc.name}**.`;
        }
      } catch (err) {
        console.error("[Text] Action JOIN_VC failed:", err);
        return tr
          ? "Ses kanalına bağlanırken bir sorun oluştu."
          : "I was unable to connect to the voice channel.";
      }
    } else if (fullAction === "LEAVE_VC") {
      const left = leaveVoiceChannel(message.guild.id);
      if (!left) {
        return tr
          ? "Zaten herhangi bir ses kanalında değilim."
          : "I am not currently in a voice channel.";
      }
      if (!cleanReply) {
        cleanReply = tr
          ? "Ses kanalından ayrıldım."
          : "I have disconnected from the voice channel.";
      }
    } else if (fullAction === "STOP_AUDIO") {
      stopPlayback(message.guild.id);
      clearMusicQueue(message.guild.id);
      if (!cleanReply) {
        cleanReply = tr ? "Anlaşıldı, durdurdum." : "Understood. Playback stopped.";
      }
    } else if (fullAction.startsWith("PLAY:") && playQuery) {
      const vc = message.member?.voice.channel;
      if (!vc) {
        return tr
          ? "Şarkıyı çalabilmem için önce bir ses kanalına katılın."
          : "Join a voice channel first so I can play that for you.";
      }
      try {
        await ensureVoiceConnection(client, vc);
        const requester = resolveMemberName(
          message.author.id,
          message.member?.displayName ?? message.author.username
        );
        const res = await playTrackByQuery(message.guild.id, playQuery, requester);
        if (res) {
          recordSongPlayed(message.guild.id, message.author.id, 1);
          cleanReply = tr
            ? res.startedNow
              ? `Elbette, **${res.track.title}** çalıyorum.`
              : `**${res.track.title}** sıraya eklendi.`
            : res.startedNow
              ? `Right away. Playing **${res.track.title}**.`
              : `Added **${res.track.title}** to the queue.`;
        }
      } catch (err) {
        console.error("[Text] Action PLAY failed:", err);
      }
    }
  }

  return cleanReply;
}

export function registerTextHandlers(client: Client): void {
  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;
    if (!client.user) return;

    const mentioned = message.mentions.has(client.user);
    const inBotTest = isBotTestChannel(message);

    if (!mentioned && !inBotTest) return;

    const prompt = mentioned
      ? stripBotMention(message.content, client.user.id)
      : message.content.trim();

    const images = await extractImageAttachments(message);
    if (!prompt && images.length === 0) return;

    try {
      if (prompt) {
        const handledAction = await tryHandleNaturalVoiceAction(
          client,
          message,
          prompt
        );
        if (handledAction) return;

        if (message.guild) {
          const modReply = await tryHandleNaturalModCommand(
            message.guild,
            message.author.id,
            prompt
          );
          if (modReply) {
            await message.reply(modReply);
            return;
          }
        }
      }

      if ("sendTyping" in message.channel) {
        await message.channel.sendTyping();
      }

      if (message.guildId) {
        recordMessageSent(message.guildId, message.author.id);
      }

      const fallbackName =
        message.member?.displayName ?? message.author.username;
      const username = resolveMemberName(message.author.id, fallbackName);
      const rawReply = await generateReply(
        message.channelId,
        username,
        prompt,
        {
          images: images.length > 0 ? images : undefined,
          guildId: message.guildId ?? undefined,
        }
      );

      if (!rawReply) return;

      const reply = await executeReplyActionTags(client, message, rawReply);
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
        // Ignore follow-up reply failures
      }
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === "features") {
      await interaction.reply({ embeds: [buildFeaturesEmbed()] });
      return;
    }

    if (interaction.commandName === "search") {
      const query = interaction.options.getString("query", true);
      await interaction.deferReply();
      try {
        const answer = await searchWebAndAnswer(query, interaction.channelId);
        const embed = new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(`Web Search: ${query.slice(0, 200)}`)
          .setDescription(answer.slice(0, 4096));
        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        console.error("[Text] /search error:", err);
        await interaction.editReply(
          "I was unable to complete that web search. Please try again."
        );
      }
      return;
    }

    if (interaction.commandName === "reset") {
      if (!isBotAdmin(interaction.user.id)) {
        await interaction.reply({
          content: "You don't have permission to reset conversation memory.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      clearChannelMemory(interaction.channelId);
      await interaction.reply({
        content: "Conversation memory for this channel has been cleared.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.commandName === "imagine") {
      const prompt = interaction.options.getString("prompt", true);
      const aspect =
        (interaction.options.getString("aspect") as ImageAspectRatio | null) ??
        "square";

      await interaction.deferReply();

      try {
        const result = await generateImage(prompt, aspect);
        const attachment = new AttachmentBuilder(result.buffer, {
          name: result.filename,
        });

        const embed = new EmbedBuilder()
          .setColor(0x57f287)
          .setTitle("Generated Image")
          .setDescription(`**Prompt:** ${prompt}`)
          .setImage(`attachment://${result.filename}`)
          .setFooter({ text: `Generated with ${result.provider} • ${aspect}` });

        await interaction.editReply({ embeds: [embed], files: [attachment] });
      } catch (err) {
        console.error("[Text] /imagine error:", err);
        await interaction.editReply(
          "Sorry, image generation failed. Please try again in a moment."
        );
      }
      return;
    }

    if (interaction.commandName === "persona") {
      const prompt = interaction.options.getString("prompt")?.trim();

      if (!prompt) {
        const current = getChannelPersona(interaction.channelId);
        await interaction.reply({
          content: current
            ? `Current persona for this channel:\n> ${current}`
            : "This channel is using the **default** J.A.R.V.I.S. persona.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (!isBotAdmin(interaction.user.id)) {
        await interaction.reply({
          content: "You don't have permission to edit the bot's persona.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (["reset", "default", "off", "clear"].includes(prompt.toLowerCase())) {
        setChannelPersona(interaction.channelId, null);
        await interaction.reply(
          "Restored the **default** J.A.R.V.I.S. persona for this channel."
        );
        return;
      }

      setChannelPersona(interaction.channelId, prompt);
      await interaction.reply(
        `Updated AI persona for this channel:\n> ${prompt}`
      );
      return;
    }

    if (interaction.commandName === "summarize") {
      if (
        !interaction.channel ||
        interaction.channel.isVoiceBased() ||
        !("messages" in interaction.channel)
      ) {
        await interaction.reply({
          content:
            "`/summarize` only works in text channels (not voice channels).",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const count = interaction.options.getInteger("count") ?? 25;
      await interaction.deferReply();

      try {
        const fetched = await interaction.channel.messages.fetch({
          limit: count,
        });
        const lines = [...fetched.values()]
          .reverse()
          .filter((m) => m.content.trim().length > 0)
          .map(
            (m) =>
              `${resolveMemberName(m.author.id, m.member?.displayName ?? m.author.username)}: ${m.content.trim()}`
          );

        const summary = await summarizeConversation(lines);
        const embed = new EmbedBuilder()
          .setColor(0xfee75c)
          .setTitle(`Summary of last ${lines.length} messages`)
          .setDescription(summary.slice(0, 4096));

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        console.error("[Text] /summarize error:", err);
        await interaction.editReply(
          "Could not summarize this channel. Make sure I have permission to read message history."
        );
      }
    }
  });
}
