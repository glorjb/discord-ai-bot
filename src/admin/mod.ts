import {
  ChannelType,
  Events,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type Client,
  type Guild,
  type VoiceBasedChannel,
} from "discord.js";
import { KNOWN_MEMBERS, isBotAdmin, resolveMemberName } from "../config";
import { leaveVoiceChannel } from "../voice";

function normalizeName(input: string): string {
  return input
    .toLowerCase()
    .replace(/['’`´](?:i|ı|u|ü|yi|yı|yu|yü|e|a|ye|ya|den|dan|ten|tan)?\b/g, "")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ı/g, "i")
    .replace(/İ/g, "i")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getKnownMemberAliases(): Array<{ userId: string; aliases: string[] }> {
  return Object.entries(KNOWN_MEMBERS).map(([userId, label]) => {
    const rawParts = label
      .replace(/[()]/g, " ")
      .split(/[\s/]+/)
      .filter(Boolean);
    const full = normalizeName(label);
    const aliases = new Set<string>([full]);
    for (const part of rawParts) {
      const norm = normalizeName(part);
      if (norm.length >= 2) aliases.add(norm);
    }
    return { userId, aliases: [...aliases] };
  });
}

const KNOWN_ALIASES = getKnownMemberAliases();

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      dp[j] =
        a[i - 1] === b[j - 1]
          ? prev
          : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[n];
}

export async function findTargetMember(
  guild: Guild,
  query: string
): Promise<GuildMember | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  // 1. Direct mention or snowflake ID
  const idMatch = trimmed.match(/^<@!?(\d{17,20})>$|^(\d{17,20})$/);
  if (idMatch) {
    const userId = idMatch[1] ?? idMatch[2];
    try {
      return await guild.members.fetch(userId);
    } catch {
      return null;
    }
  }

  const normQuery = normalizeName(trimmed);
  if (!normQuery) return null;

  // Strip common Turkish accusative/dative endings ("ugrasi" -> "ugras", "berkeyi" -> "berke")
  const stemQuery = normQuery.replace(/(?:yi|yı|yu|yü|i|ı|u|ü)$/i, "");

  // 2. Match against KNOWN_MEMBERS roster (exact, prefix, or 1-edit phonetic match like "ugras" -> "uras")
  for (const { userId, aliases } of KNOWN_ALIASES) {
    for (const alias of aliases) {
      const exactOrPrefix =
        normQuery === alias ||
        stemQuery === alias ||
        normQuery.startsWith(`${alias} `) ||
        (alias.length >= 3 &&
          normQuery.startsWith(alias) &&
          normQuery.length <= alias.length + 3);
      const phoneticMatch =
        alias.length >= 4 &&
        (levenshtein(stemQuery, alias) <= 1 ||
          levenshtein(normQuery, alias) <= 1);

      if (exactOrPrefix || phoneticMatch) {
        try {
          return await guild.members.fetch(userId);
        } catch {
          // Member might not be in this guild
        }
      }
    }
  }

  // 3. Search members currently in any VC via guild.voiceStates.cache (works without GuildMembers intent)
  for (const vs of guild.voiceStates.cache.values()) {
    if (!vs.channelId) continue;
    const m =
      vs.member ?? (await guild.members.fetch(vs.id).catch(() => null));
    if (!m) continue;
    const candidates = [
      normalizeName(resolveMemberName(m.id, m.displayName)),
      normalizeName(m.displayName),
      normalizeName(m.user.username),
      normalizeName(m.user.globalName ?? ""),
    ].filter(Boolean);

    for (const cand of candidates) {
      if (
        cand === normQuery ||
        cand === stemQuery ||
        cand.includes(stemQuery) ||
        (stemQuery.length >= 3 && cand.startsWith(stemQuery)) ||
        (cand.length >= 4 && levenshtein(stemQuery, cand) <= 1)
      ) {
        return m;
      }
    }
  }

  // 4. Fallback: search guild cache by displayName / username
  const cached = guild.members.cache.find((m) => {
    const d = normalizeName(m.displayName);
    const u = normalizeName(m.user.username);
    return (
      d === normQuery ||
      u === normQuery ||
      d === stemQuery ||
      u === stemQuery ||
      d.includes(stemQuery)
    );
  });
  if (cached) return cached;

  // 5. Final fallback: Discord REST member search (works even without GuildMembers intent)
  try {
    const found = await guild.members.search({
      query: stemQuery || normQuery,
      limit: 5,
    });
    if (found.size > 0) {
      return found.first() ?? null;
    }
  } catch {
    // ignore search errors
  }

  return null;
}

async function diagnoseModPermissionFailure(
  guild: Guild,
  target: GuildMember,
  action: ModAction,
  detail: string,
  tr: boolean,
  destChannel?: VoiceBasedChannel | null
): Promise<string> {
  const targetName = resolveMemberName(target.id, target.displayName);
  const me =
    guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
  const isOwner = target.id === guild.ownerId;
  const botRole = me?.roles.highest;
  const targetRole = target.roles.highest;
  const vc = target.voice.channel;
  const permsInVc = me && vc ? vc.permissionsFor(me) : me?.permissions;
  const permsInDest =
    me && destChannel ? destChannel.permissionsFor(me) : null;

  const hasAdmin =
    permsInVc?.has(PermissionFlagsBits.Administrator) ?? false;
  const hasMove = permsInVc?.has(PermissionFlagsBits.MoveMembers) ?? false;
  const hasMute = permsInVc?.has(PermissionFlagsBits.MuteMembers) ?? false;
  const hasDeaf = permsInVc?.has(PermissionFlagsBits.DeafenMembers) ?? false;
  const hasKick =
    me?.permissions.has(PermissionFlagsBits.KickMembers) ?? false;
  const hasDestConnect = permsInDest
    ? permsInDest.has(PermissionFlagsBits.Connect) &&
      permsInDest.has(PermissionFlagsBits.MoveMembers)
    : true;
  const roleTooLow =
    Boolean(botRole && targetRole) &&
    botRole!.position <= targetRole!.position;

  console.error(
    `[Mod] Action=${action} target=${targetName}(${target.id}) failed: ${detail} | ` +
      `owner=${isOwner} botRole=${botRole?.name ?? "?"}(#${botRole?.position ?? "?"}) ` +
      `targetRole=${targetRole?.name ?? "?"}(#${targetRole?.position ?? "?"}) ` +
      `vc=${vc?.name ?? "none"} perms(admin=${hasAdmin},move=${hasMove},mute=${hasMute},deaf=${hasDeaf},kick=${hasKick},destOk=${hasDestConnect})`
  );

  if ((action === "disconnect" || action === "move") && !hasMove) {
    return tr
      ? `J.A.R.V.I.S. rolünün "${vc?.name ?? "bu"}" ses kanalında Üyeleri Taşı (Move Members) yetkisi yok.`
      : `J.A.R.V.I.S. lacks the Move Members permission in "${vc?.name ?? "this"}" voice channel.`;
  }

  if (action === "move" && destChannel && !hasDestConnect) {
    return tr
      ? `J.A.R.V.I.S. rolünün hedef kanal "${destChannel.name}" için Bağlan (Connect) veya Üyeleri Taşı (Move Members) yetkisi yok.`
      : `J.A.R.V.I.S. lacks Connect or Move Members permission in destination channel "${destChannel.name}".`;
  }

  if ((action === "mute" || action === "unmute") && !hasMute) {
    return tr
      ? `J.A.R.V.I.S. rolünün "${vc?.name ?? "bu"}" ses kanalında Üyeleri Sustur (Mute Members) yetkisi yok.`
      : `J.A.R.V.I.S. lacks the Mute Members permission in "${vc?.name ?? "this"}" voice channel.`;
  }

  if ((action === "deafen" || action === "undeafen") && !hasDeaf) {
    return tr
      ? `J.A.R.V.I.S. rolünün "${vc?.name ?? "bu"}" ses kanalında Üyeleri Sağırlaştır (Deafen Members) yetkisi yok.`
      : `J.A.R.V.I.S. lacks the Deafen Members permission in "${vc?.name ?? "this"}" voice channel.`;
  }

  if (action === "kick" && !hasKick) {
    return tr
      ? "J.A.R.V.I.S. rolünün sunucuda Üyeleri At (Kick Members) yetkisi yok."
      : "J.A.R.V.I.S. lacks the Kick Members permission in this server.";
  }

  if (isOwner) {
    return tr
      ? `${targetName} sunucu sahibi (Server Owner) olduğu için Discord bu işleme (${action}) izin vermiyor.`
      : `${targetName} is the server owner, so Discord does not permit bots to ${action} them.`;
  }

  if (roleTooLow && botRole && targetRole) {
    return tr
      ? `J.A.R.V.I.S. rolü ("${botRole.name}") rol sırasında ${targetName} üyesinin "${targetRole.name}" rolünün altında veya aynı sırada. Yönetici yetkisi olsa bile Sunucu Ayarları > Roller bölümünden J.A.R.V.I.S. rolünü "${targetRole.name}" rolünün üstüne sürüklemelisiniz.`
      : `J.A.R.V.I.S.'s highest role ("${botRole.name}") is at or below ${targetName}'s highest role ("${targetRole.name}"). Even with Administrator, drag J.A.R.V.I.S. above "${targetRole.name}" in Server Settings > Roles.`;
  }

  return tr
    ? `İşlem başarısız (${action} → ${targetName}: ${detail}). Bot rolü: "${botRole?.name ?? "?"}" (#${botRole?.position ?? "?"}), hedef rolü: "${targetRole?.name ?? "?"}" (#${targetRole?.position ?? "?"}).`
    : `Action failed (${action} -> ${targetName}: ${detail}). Bot role: "${botRole?.name ?? "?"}" (#${botRole?.position ?? "?"}), target role: "${targetRole?.name ?? "?"}" (#${targetRole?.position ?? "?"}).`;
}

export function findVoiceChannelByName(
  guild: Guild,
  query: string
): VoiceBasedChannel | null {
  const norm = normalizeName(query);
  if (!norm) return null;
  const channels = guild.channels.cache.filter(
    (c): c is VoiceBasedChannel => c.isVoiceBased()
  );
  return (
    channels.find((c) => normalizeName(c.name) === norm) ??
    channels.find((c) => normalizeName(c.name).includes(norm)) ??
    null
  );
}

export type ModAction =
  | "disconnect"
  | "move"
  | "mute"
  | "unmute"
  | "deafen"
  | "undeafen"
  | "kick";

function hasDiscordModPermission(
  actor: GuildMember | null,
  action: ModAction
): boolean {
  if (!actor) return false;
  if (isBotAdmin(actor.id)) return true;
  if (actor.permissions.has(PermissionFlagsBits.Administrator)) return true;

  switch (action) {
    case "disconnect":
    case "move":
      return actor.permissions.has(PermissionFlagsBits.MoveMembers);
    case "mute":
    case "unmute":
      return actor.permissions.has(PermissionFlagsBits.MuteMembers);
    case "deafen":
    case "undeafen":
      return actor.permissions.has(PermissionFlagsBits.DeafenMembers);
    case "kick":
      return actor.permissions.has(PermissionFlagsBits.KickMembers);
  }
}

export const modCommand = new SlashCommandBuilder()
  .setName("mod")
  .setDescription("Voice & server moderation (requires matching Discord permission)")
  .addSubcommand((sub) =>
    sub
      .setName("disconnect")
      .setDescription("Disconnect a member from voice chat")
      .addUserOption((opt) =>
        opt.setName("user").setDescription("Member to disconnect").setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("move")
      .setDescription("Move a member to another voice channel")
      .addUserOption((opt) =>
        opt.setName("user").setDescription("Member to move").setRequired(true)
      )
      .addChannelOption((opt) =>
        opt
          .setName("channel")
          .setDescription("Destination voice channel")
          .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
          .setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("mute")
      .setDescription("Server-mute a member in voice chat")
      .addUserOption((opt) =>
        opt.setName("user").setDescription("Member to mute").setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("unmute")
      .setDescription("Server-unmute a member in voice chat")
      .addUserOption((opt) =>
        opt.setName("user").setDescription("Member to unmute").setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("deafen")
      .setDescription("Server-deafen a member in voice chat")
      .addUserOption((opt) =>
        opt.setName("user").setDescription("Member to deafen").setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("undeafen")
      .setDescription("Server-undeafen a member in voice chat")
      .addUserOption((opt) =>
        opt.setName("user").setDescription("Member to undeafen").setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("kick")
      .setDescription("Kick a member from the Discord server")
      .addUserOption((opt) =>
        opt.setName("user").setDescription("Member to kick").setRequired(true)
      )
      .addStringOption((opt) =>
        opt.setName("reason").setDescription("Optional reason").setRequired(false)
      )
  );

function looksTurkish(text: string): boolean {
  return /[çğıöşüİ]|\b(?:sesten|odadan|at|atar|atsana|cikar|cikarir|tasi|sustur|sagir|sunucudan|kanalina|susturmayi|kaldir|buradan)\b/i.test(
    text
  );
}

/**
 * Natural-language admin moderation handler for both text chat and live voice.
 * Strictly restricted to BOT_ADMIN_IDS. Returns a J.A.R.V.I.S. reply string if
 * a moderation command was matched, or null to let normal chat/AI continue.
 */
export async function tryHandleNaturalModCommand(
  guild: Guild,
  actorUserId: string,
  text: string
): Promise<string | null> {
  const cleaned = text.trim();
  if (!cleaned) return null;

  const tr = looksTurkish(cleaned);

  // Detect intent + target
  let action:
    | "disconnect"
    | "move"
    | "mute"
    | "unmute"
    | "deafen"
    | "undeafen"
    | "kick"
    | null = null;
  let targetQuery = "";
  let channelQuery = "";

  // Strip optional polite English/Turkish prefixes & suffixes ("can you", "please", "jarvis", "now")
  const coreText = cleaned
    .replace(
      /^(?:(?:hey\s+|ok\s+|okay\s+)?jarvis[,\s]+|(?:please|pls|can\s+you|could\s+you|lütfen|lutfen)[,\s]+)+/i,
      ""
    )
    .replace(
      /(?:[,\s]+(?:please|pls|now|right\s+now|bro|man|lütfen|lutfen|kanka))+[.!?\s]*$/i,
      ""
    )
    .trim();

  // 1. KICK FROM SERVER (explicitly mentions "server" / "sunucudan")
  const kickServerEn = coreText.match(
    /^kick\s+(.+?)\s+(?:from|out\s+of)\s+(?:the\s+|this\s+)?server[.!?\s]*$/i
  );
  const kickServerTr = coreText.match(
    /^(.+?)\s+(?:sunucudan|serverdan)\s+(?:at(?:ar\s*mısın|ar\s*misin|sana)?|kov(?:ar\s*mısın)?)[.!?\s]*$/i
  );

  // 2. DISCONNECT FROM VC (English: "disconnect X", "dc X", "kick X from/out of (the/this) vc/voice/voice chat/voice channel/call")
  const dcEnVoice = coreText.match(
    /^(?:disconnect|dc|kick|remove)\s+(.+?)\s+(?:from|out\s+of)\s+(?:the\s+|this\s+)?(?:vc|voice\s*channel|voice\s*chat|voice|channel|call)[.!?\s]*$/i
  );
  const dcEnSimple = coreText.match(
    /^(?:disconnect|dc)\s+(.+?)[.!?\s]*$/i
  );
  const kickEnBare = coreText.match(/^kick\s+(.+?)[.!?\s]*$/i);

  // DISCONNECT FROM VC (Turkish: "X'i sesten / vc'den / voice chatten / odadan at/çıkar" OR short "umutu çıkar" / "yiğiti at")
  const dcTr = coreText.match(
    /^(.+?)\s+(?:sesten|vc(?:\s*'?den|'?den|den)?|sesliden|sesli(?:den|\s+sohbetten|\s+kanaldan)|odadan|buradan|voice\s*chat(?:'?ten|ten)?|voice(?:'?tan|tan|'?ten|ten)?)\s+(?:at(?:ar\s*mısın|ar\s*misin|sana)?|çıkar(?:ır\s*mısın|ir\s*misin|sana)?|cikar(?:ir\s*misin|sana)?|kov(?:ar\s*mısın)?)[.!?\s]*$/i
  );
  const dcTrBare = coreText.match(
    /^(\S+(?:\s+\S+)?)\s+(?:çıkar(?:ır\s*mısın|ir\s*misin|sana)?|cikar(?:ir\s*misin|sana)?|at(?:ar\s*mısın|ar\s*misin|sana)?)[.!?\s]*$/i
  );

  // 3. MOVE TO ANOTHER VC ("move X to Y" or "X'i Y kanalına taşı")
  const moveEn = coreText.match(/^move\s+(.+?)\s+to\s+(.+?)[.!?\s]*$/i);
  const moveTr = coreText.match(
    /^(.+?)\s+(.+?)\s+(?:kanalına|kanalina|odasına|odasina)\s*(?:taşı|tasi|at)(?:r\s*mısın|r\s*misin|sana)?[.!?\s]*$/i
  );
  const moveTrExplicit = coreText.match(
    /^(.+?)\s+(.+?)\s+(?:taşı|tasi)(?:r\s*mısın|r\s*misin|sana)?[.!?\s]*$/i
  );

  // 4. MUTE / UNMUTE
  const muteEn = coreText.match(/^(unmute|mute)\s+(.+?)[.!?\s]*$/i);
  const muteTr = coreText.match(
    /^(.+?)\s+(?:sustur|mutele)(?:ur\s*musun|ar\s*mısın|sana)?[.!?\s]*$/i
  );
  const unmuteTr = coreText.match(
    /^(.+?)\s+(?:susturmayı kaldır|susturmayi kaldir|mutesini aç|mutesini ac|sesini aç|sesini ac)[.!?\s]*$/i
  );

  // 5. DEAFEN / UNDEAFEN
  const deafEn = coreText.match(/^(undeafen|deafen)\s+(.+?)[.!?\s]*$/i);
  const deafTr = coreText.match(
    /^(.+?)\s+(?:sağırlaştır|sagirlastir)(?:ır\s*mısın|ir\s*misin|sana)?[.!?\s]*$/i
  );

  if (kickServerEn) {
    action = "kick";
    targetQuery = kickServerEn[1];
  } else if (kickServerTr) {
    action = "kick";
    targetQuery = kickServerTr[1];
  } else if (dcEnVoice) {
    action = "disconnect";
    targetQuery = dcEnVoice[1];
  } else if (dcEnSimple) {
    action = "disconnect";
    targetQuery = dcEnSimple[1];
  } else if (dcTr) {
    action = "disconnect";
    targetQuery = dcTr[1];
  } else if (moveEn) {
    action = "move";
    targetQuery = moveEn[1];
    channelQuery = moveEn[2];
  } else if (moveTr) {
    action = "move";
    targetQuery = moveTr[1];
    channelQuery = moveTr[2];
  } else if (moveTrExplicit) {
    action = "move";
    targetQuery = moveTrExplicit[1];
    channelQuery = moveTrExplicit[2];
  } else if (dcTrBare) {
    // Only treat bare "<word> çıkar/at" as disconnect if <word> isn't a leave-channel noun
    const candidate = normalizeName(dcTrBare[1]);
    const isChannelWord =
      /^(?:ses|sesten|vc|odadan|kanaldan|sohbetten|buradan|sesliden|voice|muzik|sarki|cik)$/.test(
        candidate
      );
    if (!isChannelWord) {
      action = "disconnect";
      targetQuery = dcTrBare[1];
    }
  } else if (kickEnBare) {
    // Bare "kick <user>" / "kick me" disconnects from voice chat.
    // Server kick requires explicitly saying "from server" / "sunucudan" or /mod kick.
    action = "disconnect";
    targetQuery = kickEnBare[1];
  } else if (unmuteTr) {
    action = "unmute";
    targetQuery = unmuteTr[1];
  } else if (muteEn) {
    action = muteEn[1].toLowerCase() === "unmute" ? "unmute" : "mute";
    targetQuery = muteEn[2];
  } else if (muteTr) {
    action = "mute";
    targetQuery = muteTr[1];
  } else if (deafEn) {
    action = deafEn[1].toLowerCase() === "undeafen" ? "undeafen" : "deafen";
    targetQuery = deafEn[2];
  } else if (deafTr) {
    action = "deafen";
    targetQuery = deafTr[1];
  }

  if (!action) return null;

  return executeModAction(guild, actorUserId, action, targetQuery, {
    channelQuery,
    turkish: tr,
  });
}

/**
 * Shared moderation executor used by both natural-language commands and Gemini 3.8 Live tool calls.
 */
export async function executeModAction(
  guild: Guild,
  actorUserId: string,
  action: ModAction,
  targetQuery: string,
  options?: { channelQuery?: string; turkish?: boolean }
): Promise<string> {
  const tr = options?.turkish ?? false;
  const channelQuery = options?.channelQuery ?? "";

  const actorMember =
    guild.members.cache.get(actorUserId) ??
    (await guild.members.fetch(actorUserId).catch(() => null));

  const normTarget = normalizeName(targetQuery);
  const targetsActor = ["me", "myself", "beni", "kendimi", "kendime"].includes(
    normTarget
  );

  // Anyone may ask J.A.R.V.I.S. to disconnect themselves from VC ("kick me" / "beni çıkar")
  const allowedSelfDisconnect = targetsActor && action === "disconnect";
  if (!allowedSelfDisconnect && !hasDiscordModPermission(actorMember, action)) {
    return tr
      ? "Üzgünüm, bu işlem için sunucuda gerekli Discord yetkiniz bulunmuyor."
      : "I am afraid you do not have the required Discord permission for that action.";
  }

  // If the target is J.A.R.V.I.S. himself ("jarvis", "yourself", "kendini"):
  // cleanly leave VC on disconnect instead of kicking himself; refuse kick/mute/deafen.
  const targetsSelf =
    ["jarvis", "yourself", "self", "kendini", "kendin"].includes(normTarget) ||
    targetQuery.replace(/[<@!>]/g, "") === guild.client.user?.id;

  if (targetsSelf) {
    if (action === "disconnect") {
      const left = leaveVoiceChannel(guild.id);
      return left
        ? tr
          ? "Elbette, ses kanalından ayrıldım."
          : "Very well. I have left the voice channel."
        : tr
          ? "Zaten bir ses kanalında değilim."
          : "I am not currently in a voice channel.";
    }
    return tr
      ? "Kendime bu işlemi uygulayamam."
      : "I would rather not perform that action on myself.";
  }

  const target = targetsActor
    ? actorMember
    : await findTargetMember(guild, targetQuery);
  if (!target) {
    return tr
      ? `"${targetQuery}" isimli üyeyi bulamadım.`
      : `I could not locate a member matching "${targetQuery}".`;
  }

  if (target.id === guild.client.user?.id) {
    if (action === "disconnect") {
      const left = leaveVoiceChannel(guild.id);
      return left
        ? tr
          ? "Elbette, ses kanalından ayrıldım."
          : "Very well. I have left the voice channel."
        : tr
          ? "Zaten bir ses kanalında değilim."
          : "I am not currently in a voice channel.";
    }
    return tr
      ? "Kendime bu işlemi uygulayamam."
      : "I would rather not perform that action on myself.";
  }

  const targetName = resolveMemberName(target.id, target.displayName);

  let moveDest: VoiceBasedChannel | null = null;

  try {
    if (action === "disconnect") {
      if (!target.voice.channel) {
        return tr
          ? `${targetName} şu an bir ses kanalında değil.`
          : `${targetName} is not currently in a voice channel.`;
      }
      await target.voice.disconnect("Disconnected by J.A.R.V.I.S. admin");
      return tr
        ? `Anlaşıldı. ${targetName} ses kanalından çıkarıldı.`
        : `Understood. ${targetName} has been disconnected from voice.`;
    }

    if (action === "move") {
      if (!target.voice.channel) {
        return tr
          ? `${targetName} şu an bir ses kanalında değil.`
          : `${targetName} is not currently in a voice channel.`;
      }
      const dest = findVoiceChannelByName(guild, channelQuery);
      if (!dest) {
        return tr
          ? `"${channelQuery}" isimli bir ses kanalı bulamadım.`
          : `I could not find a voice channel named "${channelQuery}".`;
      }
      moveDest = dest;
      await target.voice.setChannel(dest, "Moved by J.A.R.V.I.S. admin");
      return tr
        ? `Anlaşıldı. ${targetName}, ${dest.name} kanalına taşındı.`
        : `Understood. ${targetName} has been moved to ${dest.name}.`;
    }

    if (action === "mute" || action === "unmute") {
      if (!target.voice.channel) {
        return tr
          ? `${targetName} şu an bir ses kanalında değil.`
          : `${targetName} is not currently in a voice channel.`;
      }
      await target.voice.setMute(action === "mute");
      return action === "mute"
        ? tr
          ? `${targetName} seslide susturuldu.`
          : `${targetName} has been server-muted.`
        : tr
          ? `${targetName} için susturma kaldırıldı.`
          : `${targetName} has been unmuted.`;
    }

    if (action === "deafen" || action === "undeafen") {
      if (!target.voice.channel) {
        return tr
          ? `${targetName} şu an bir ses kanalında değil.`
          : `${targetName} is not currently in a voice channel.`;
      }
      await target.voice.setDeaf(action === "deafen");
      return action === "deafen"
        ? tr
          ? `${targetName} sağırlaştırıldı.`
          : `${targetName} has been server-deafened.`
        : tr
          ? `${targetName} için sağırlaştırma kaldırıldı.`
          : `${targetName} has been undeafened.`;
    }

    if (action === "kick") {
      await target.kick("Kicked by J.A.R.V.I.S. admin");
      return tr
        ? `Anlaşıldı. ${targetName} sunucudan atıldı.`
        : `Understood. ${targetName} has been kicked from the server.`;
    }
  } catch (err) {
    const detail = (err as Error).message || String(err);
    return diagnoseModPermissionFailure(
      guild,
      target,
      action,
      detail,
      tr,
      moveDest
    );
  }

  return tr ? "İşlem tamamlanamadı." : "Action could not be completed.";
}

export function registerModHandlers(client: Client): void {
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== "mod") return;

    if (!interaction.guild || !(interaction.member instanceof GuildMember)) {
      await interaction.reply({
        content: "This command can only be used in a server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const sub = interaction.options.getSubcommand() as ModAction;
    if (!hasDiscordModPermission(interaction.member, sub)) {
      await interaction.reply({
        content:
          "You do not have the required Discord permission for that moderation command.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const user = interaction.options.getUser("user", true);
    let member: GuildMember;
    try {
      member = await interaction.guild.members.fetch(user.id);
    } catch {
      await interaction.reply({
        content: "Could not find that member in this server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetName = resolveMemberName(member.id, member.displayName);

    try {
      if (sub === "disconnect") {
        if (!member.voice.channel) {
          await interaction.reply({
            content: `${targetName} is not in a voice channel.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await member.voice.disconnect("Disconnected via /mod");
        await interaction.reply(`Disconnected **${targetName}** from voice.`);
        return;
      }

      if (sub === "move") {
        const channel = interaction.options.getChannel("channel", true);
        if (!member.voice.channel) {
          await interaction.reply({
            content: `${targetName} is not in a voice channel.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await member.voice.setChannel(channel.id, "Moved via /mod");
        await interaction.reply(
          `Moved **${targetName}** to **${channel.name}**.`
        );
        return;
      }

      if (sub === "mute" || sub === "unmute") {
        if (!member.voice.channel) {
          await interaction.reply({
            content: `${targetName} is not in a voice channel.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await member.voice.setMute(sub === "mute");
        await interaction.reply(
          sub === "mute"
            ? `Server-muted **${targetName}**.`
            : `Unmuted **${targetName}**.`
        );
        return;
      }

      if (sub === "deafen" || sub === "undeafen") {
        if (!member.voice.channel) {
          await interaction.reply({
            content: `${targetName} is not in a voice channel.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await member.voice.setDeaf(sub === "deafen");
        await interaction.reply(
          sub === "deafen"
            ? `Server-deafened **${targetName}**.`
            : `Undeafened **${targetName}**.`
        );
        return;
      }

      if (sub === "kick") {
        const reason =
          interaction.options.getString("reason") ?? "Kicked via /mod";
        await member.kick(reason);
        await interaction.reply(
          `Kicked **${targetName}** from the server.`
        );
      }
    } catch (err) {
      const detail = (err as Error).message || String(err);
      const destChan =
        sub === "move"
          ? (interaction.options.getChannel("channel") as VoiceBasedChannel | null)
          : null;
      const msg = await diagnoseModPermissionFailure(
        interaction.guild,
        member,
        sub,
        detail,
        false,
        destChan
      );
      await interaction.reply({
        content: msg,
        flags: MessageFlags.Ephemeral,
      });
    }
  });
}
