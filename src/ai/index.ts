import { spawnSync } from "node:child_process";
import type { Client } from "discord.js";
import ffmpegStatic from "ffmpeg-static";
import { resolveMemberName } from "../config";
import {
  executeModAction,
  tryHandleNaturalModCommand,
  type ModAction,
} from "../admin/mod";
import type { SpeechHandler, VoiceUtterance } from "../types";
import {
  clearMusicQueue,
  playTrackByQuery,
  setMusicPausedState,
  skipTrackNow,
} from "../music";
import {
  getSavedGuildSettings,
  updateSavedGuildSettings,
} from "../storage/settings";
import { recordSongPlayed } from "../storage/stats";
import {
  getGuildVolume,
  leaveVoiceChannel,
  onVoiceSessionCleanup,
  setBargeInChecker,
  setGuildVolume,
  setOnVoiceReady,
  startLiveVoiceStream,
  stopMusicPlayback,
  stopVoicePlayback,
} from "../voice";
import {
  closeLiveSession,
  interruptLiveTurn,
  streamLiveAudioReply,
  streamLiveReply,
  warmLiveSession,
  type LiveToolExecutor,
} from "./live";
import { generateReply, searchWebAndAnswer } from "./llm";
import { transcribeAudio } from "./stt";
import { synthesizeSpeech } from "./tts";

export {
  transcribeAudio,
  AVAILABLE_STT_LANGUAGES,
  getGuildSttLanguage,
  setGuildSttLanguage,
} from "./stt";
export {
  AVAILABLE_AI_MODELS,
  generateReply,
  getAiModelConfig,
  setAiModelConfig,
  clearChannelMemory,
  setChannelPersona,
  getChannelPersona,
  summarizeConversation,
  searchWebAndAnswer,
  type ImageAttachmentInput,
} from "./llm";
export {
  synthesizeSpeech,
  AVAILABLE_TTS_VOICES,
  getGuildVoice,
  setGuildVoice,
} from "./tts";
export { generateImage, type ImageAspectRatio } from "./image";
export {
  addMemory,
  clearMemories,
  listMemories,
  removeMemory,
  type MemoryEntry,
} from "./memory";

export const DEFAULT_WAKE_WORD = "OK JARVIS";
const CONVERSATION_WINDOW_MS = 18_000;

const guildWakeWords = new Map<string, string | null>();
const activeConversations = new Map<string, number>();
// Cache Charon 48kHz stereo PCM wake acknowledgments per user+lang for instant 0ms replies
const wakeAckCache = new Map<string, { pcm: Buffer; text: string }>();
// Cache 48kHz stereo PCM search fillers ("Araştırıyorum." / "Searching.") for instant 0ms playback
const searchFillerCache = new Map<string, Buffer>();
// Cache 48kHz stereo PCM startup announcement ("Warming up systems. Online and ready.")
let cachedStartupPcm: Buffer | null = null;
let aiClientRef: Client | null = null;

async function getSearchFillerPcm(
  lang: string,
  guildId: string
): Promise<Buffer | null> {
  const key = lang === "tr" ? "tr" : "en";
  const cached = searchFillerCache.get(key);
  if (cached) return cached;
  if (!ffmpegStatic) return null;

  try {
    const phrase = key === "tr" ? "Araştırıyorum." : "Searching.";
    const audioBuf = await synthesizeSpeech(phrase, guildId);
    if (!audioBuf.length) return null;
    const decoded = spawnSync(
      ffmpegStatic as string,
      ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "s16le", "-ar", "48000", "-ac", "2", "pipe:1"],
      { input: audioBuf, maxBuffer: 4 * 1024 * 1024 }
    );
    if (decoded.stdout && decoded.stdout.length > 0) {
      searchFillerCache.set(key, decoded.stdout);
      return decoded.stdout;
    }
  } catch {
    // ignore filler failure
  }
  return null;
}

// Only treat as a side conversation when the speaker explicitly opens by addressing another friend by name
const FRIEND_ADDRESS_PATTERN =
  /^(?:hey\s+|ey\s+)?(?:umut|arda|paşa|pasa|yiğit|yigit|berke|deniz|demiral|alp|uras|ege|özker|ozker|utku|kubi|kubilay|hakan|kaan|rüzgar|ruzgar|doğu|dogu|oğulcan|ogulcan|ulaş|ulas|batu|öykü|oyku)\b/i;

async function announceVoiceReady(guildId: string): Promise<void> {
  const useLive =
    Boolean(process.env.GEMINI_API_KEY) &&
    (process.env.VOICE_LIVE_MODE ?? "on").toLowerCase() !== "off";

  if (!useLive) {
    return;
  }

  // If we already cached the Charon startup PCM, play it immediately while pre-warming the socket in parallel!
  if (cachedStartupPcm) {
    const liveStream = startLiveVoiceStream(guildId);
    void warmLiveSession(guildId);
    if (liveStream) {
      liveStream.pushPcm(cachedStartupPcm);
      await liveStream.finish();
    }
    return;
  }

  // First join: warm up Gemini 3.8 Live, speak "Warming up systems. Online and ready." in Charon, and cache it
  await warmLiveSession(guildId);
  const liveStream = startLiveVoiceStream(guildId);
  if (!liveStream) return;

  const chunks: Buffer[] = [];
  try {
    await streamLiveReply(
      guildId,
      "System",
      'You just joined the voice channel. Say ONLY this short status line crisply: "Warming up systems. Online and ready."',
      (chunk) => {
        chunks.push(chunk);
        liveStream.pushPcm(chunk);
      }
    );
    await liveStream.finish();
    if (chunks.length > 0) {
      const full = Buffer.concat(chunks);
      if (full.length > 19200 && full.length < 48000 * 4 * 5) {
        cachedStartupPcm = full;
      }
    }
  } catch (err) {
    await liveStream.finish();
    console.warn(
      "[AI] Startup voice announcement skipped:",
      (err as Error).message
    );
  }
}

export function setAiClient(client: Client): void {
  aiClientRef = client;
  setBargeInChecker(
    (guildId, userId) =>
      !getWakeWord(guildId) || hasActiveConversation(guildId, userId)
  );
  setOnVoiceReady(announceVoiceReady);
  onVoiceSessionCleanup((guildId) => {
    closeLiveSession(guildId);
  });
}

export interface VoiceEventPayload {
  guildId: string;
  username: string;
  transcript: string;
  reply: string;
  sttMs: number;
  llmMs: number;
  ttsMs: number;
}

const voiceEventListeners: Array<(ev: VoiceEventPayload) => void> = [];

export function onVoiceUtteranceProcessed(
  listener: (ev: VoiceEventPayload) => void
): void {
  voiceEventListeners.push(listener);
}

const END_CONVERSATION_PATTERN =
  /^(?:thanks?|thank you|goodbye|bye|see you|never\s*mind|teşekkür(?:ler| ederim)?|sağ\s*ol|eyvallah|görüşürüz|tamam\s+sağ\s*ol|gracias|adiós|grazie|ciao)[.!?\s]*$/i;

// Immediately close the listening window AND stay completely silent
const SILENCE_COMMAND_PATTERN =
  /(?:seninle\s+konuşmuyorum|seninle\s+konusmuyorum|not\s+talking\s+to\s+you|\bsus\b|bir\s+dur|konuşma|konusma|kapa\s+çeneni|be\s+quiet|shut\s+up|stop\s+talking)/i;

// Short backchannel sounds inside an open window should not trigger a reply
const BACKCHANNEL_PATTERN =
  /^(?:mm-?hmm?|h+m+|uh+|oh+|ah+|eh+|ha+|hı+|evet|tamam|ok|okay|okey|yeah|yep|nope|ya)[.!?\s]*$/i;

// Laughter / chuckles / exclamations should NEVER cut J.A.R.V.I.S. off while he is speaking
const LAUGHTER_PATTERN =
  /^(?:(?:[ahoeıiuü]*h+[ahoeıiuü]+)+|ha+h+a*|he+h+e*|hi+h+i*|ho+h+o*|pu+ha+h*a*|mu+ha+|a+ha+|o+ha+|wo+w+|lo+l+|ay+|of+|uf+|lan|bro|kanka|aynen|harbi)[.!?\s,]*$/i;

// Explicit single-word interruption commands allowed to cut J.A.R.V.I.S. off
const INTERRUPT_WORD_PATTERN =
  /\b(?:dur|durdur|sus|kes|yeter|bekle|pardon|stop|wait|hold|shut|quiet|pause|skip|jarvis|hey|ok|okay|okey)\b/i;

function getConversationKey(guildId: string, userId: string): string {
  return `${guildId}:${userId}`;
}

function hasActiveConversation(guildId: string, userId: string): boolean {
  const expiresAt = activeConversations.get(getConversationKey(guildId, userId));
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    activeConversations.delete(getConversationKey(guildId, userId));
    return false;
  }
  return true;
}

function refreshConversation(guildId: string, userId: string): void {
  activeConversations.set(
    getConversationKey(guildId, userId),
    Date.now() + CONVERSATION_WINDOW_MS
  );
}

function endConversation(guildId: string, userId: string): void {
  activeConversations.delete(getConversationKey(guildId, userId));
}

function getDefaultWakeWord(): string | null {
  const envWord = process.env.WAKE_WORD?.trim();
  if (!envWord) {
    return DEFAULT_WAKE_WORD;
  }
  if (["off", "none", "disable"].includes(envWord.toLowerCase())) {
    return null;
  }
  return envWord;
}

export function getWakeWord(guildId: string): string | null {
  if (guildWakeWords.has(guildId)) {
    return guildWakeWords.get(guildId) ?? null;
  }
  const saved = getSavedGuildSettings(guildId);
  if ("wakeWord" in saved) {
    const val = saved.wakeWord ?? null;
    guildWakeWords.set(guildId, val);
    return val;
  }
  return getDefaultWakeWord();
}

export function setWakeWord(guildId: string, word: string | null): void {
  const cleaned = word?.trim() ?? "";
  const val = cleaned.length > 0 ? cleaned : null;
  guildWakeWords.set(guildId, val);
  updateSavedGuildSettings(guildId, { wakeWord: val });
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildWakeWordPattern(wakeWord: string): string {
  return wakeWord
    .trim()
    .split(/\s+/)
    .map((token) => {
      const lower = token.toLowerCase();
      if (
        lower === "ok" ||
        lower === "okay" ||
        lower === "okey" ||
        lower === "hey" ||
        lower === "tamam"
      ) {
        return "(?:o\\.?k\\.?|o\\s+key|okay|okey|oké|oki|hey|ey|he|tamam)";
      }
      if (lower === "jarvis") {
        // Match common Whisper English/Turkish phonetic spellings of "Jarvis"
        return "(?:j[ae]rv[iıİeuo]s[h]?|jarv[iıİ]z|jaros|jarus|carv[iıİ]s|çarv[iıİ]s|cerv[iıİ]s)";
      }
      return escapeRegExp(token);
    })
    .join("[\\s,.:;!?-]+");
}

function normalizePhoneticJarvis(word: string): string {
  return word
    .toLowerCase()
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ı/g, "i")
    .replace(/İ/g, "i")
    .replace(/ö/g, "o")
    .replace(/ç/g, "j")
    .replace(/^ch/, "j")
    .replace(/^c/, "j")
    .replace(/^y/, "j")
    .replace(/z/g, "s")
    .replace(/w/g, "v")
    .replace(/[^a-z]/g, "");
}

function editDistance(a: string, b: string): number {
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

function matchWakeWord(
  transcript: string,
  wakeWord: string
): { matched: true; remainder: string } | null {
  const core = buildWakeWordPattern(wakeWord);
  const pattern = new RegExp(
    `(?:^|[\\s,.:;!?'"()-])${core}(?=$|[\\s,.:;!?'"()-])`,
    "i"
  );
  if (pattern.test(transcript)) {
    const leadingPattern = new RegExp(
      `^(?:(?:ya|şey|sey|uh+|um+|ee+|well|hey)[\\s,]+)?${core}[,:!?.\\s]*`,
      "i"
    );
    const stripped = transcript.replace(leadingPattern, "").trim();
    return { matched: true, remainder: stripped };
  }

  // Fuzzy phonetic fallback: if wake word ends with "jarvis" and STT misheard the word
  // right after "OK/Okey/Hey/Tamam" (e.g. "Okey carısı", "Okey Jaros", "Hey yavis", "OK harvis"),
  // auto-correct it when phonetically within edit distance <= 2 of "jarvis".
  if (/\bjarvis\b/i.test(wakeWord)) {
    const fuzzyRegex =
      /(?:^|[\s,.:;!?'"()-])(?:(?:ya|şey|sey|uh+|um+|ee+|well)[\s,]+)?(?:o\.?k\.?|o\s+key|okay|okey|oké|oki|hey|ey|he|tamam)[\s,.:;!?-]+([A-Za-zÇĞİÖŞÜçğıöşü]{4,10})(?=$|[\s,.:;!?'"()-])/gi;
    for (const m of transcript.matchAll(fuzzyRegex)) {
      const candidate = m[1];
      const phon = normalizePhoneticJarvis(candidate);
      if (phon.length >= 4 && editDistance(phon, "jarvis") <= 2) {
        const matchEnd = (m.index ?? 0) + m[0].length;
        const remainder = transcript
          .slice(matchEnd)
          .replace(/^[,:!?\.\s]+/, "")
          .trim();
        return { matched: true, remainder };
      }
    }
  }

  return null;
}

/**
 * Hands-free voice commands for music playback ("play ...", "skip", "pause", "resume", "volume 50").
 * Returns a short confirmation reply if handled, or null to fall through to LLM.
 */
async function tryHandleVoiceMusicCommand(
  utterance: VoiceUtterance,
  prompt: string
): Promise<string | null> {
  const cleaned = prompt.trim();
  const isTurkish = /[çğıöşüİ]|(?:çal|cal|aç|ac|geç|gec|durdur|devam|sesi|müziği|muzigi|kıs|kis)/i.test(
    cleaned
  );

  // Volume: "volume 50" / "sesi 50 yap" / "sesi kıs" / "sesi aç"
  const volNumMatch =
    cleaned.match(/(?:volume|sesi?|ses)\s+(?:to\s+)?(\d{1,3})\s*%?/i) ??
    cleaned.match(/(?:yüzde|yuzde)\s+(\d{1,3})/i);
  if (volNumMatch) {
    const updated = setGuildVolume(utterance.guildId, Number(volNumMatch[1]));
    return isTurkish
      ? `Ses seviyesi yüzde ${updated} olarak ayarlandı.`
      : `Volume set to ${updated} percent.`;
  }
  if (/^(?:sesi kıs|sesi kis|turn down|quieter|volume down)[.!?\s]*$/i.test(cleaned)) {
    const updated = setGuildVolume(
      utterance.guildId,
      getGuildVolume(utterance.guildId) - 15
    );
    return isTurkish
      ? `Sesi yüzde ${updated} seviyesine kıstım.`
      : `Lowered volume to ${updated} percent.`;
  }
  if (/^(?:sesi aç|sesi ac|turn up|louder|volume up)[.!?\s]*$/i.test(cleaned)) {
    const updated = setGuildVolume(
      utterance.guildId,
      getGuildVolume(utterance.guildId) + 15
    );
    return isTurkish
      ? `Sesi yüzde ${updated} seviyesine çıkardım.`
      : `Raised volume to ${updated} percent.`;
  }

  // Pause
  if (
    /^(?:pause(?:\s+(?:the\s+)?music)?|müziği duraklat|muzigi duraklat|duraklat|müziği durdur|muzigi durdur)[.!?\s]*$/i.test(
      cleaned
    )
  ) {
    const ok = setMusicPausedState(utterance.guildId, true);
    return ok
      ? isTurkish
        ? "Müzik duraklatıldı."
        : "Music paused."
      : isTurkish
        ? "Şu an çalan bir müzik yok."
        : "Nothing is currently playing.";
  }

  // Resume
  if (
    /^(?:resume(?:\s+(?:the\s+)?music)?|devam et|müziğe devam|muzige devam|devam)[.!?\s]*$/i.test(
      cleaned
    )
  ) {
    const ok = setMusicPausedState(utterance.guildId, false);
    return ok
      ? isTurkish
        ? "Müziğe devam ediyorum."
        : "Resuming playback."
      : isTurkish
        ? "Duraklatılmış bir müzik yok."
        : "Playback is not paused.";
  }

  // Leave voice channel hands-free ("sesten çık", "voice chatten çık", "çık çık", "leave")
  if (
    /(?:(?:ses(?:ten|liden|li\s+sohbetten|siz\s+sohbetten)|odadan|kanaldan|vc(?:'?den|den)?|sohbetten|voice(?:\s*chat)?[^\s]*)\s+(?:çık|cik|ayrıl|ayril)(?:ar\s*mısın|ar\s*misin|sana)?|^(?:tamam[,\s]+)?(?:çık|cik)(?:\s+(?:çık|cik))?$|^(?:leave|disconnect)(?:\s+(?:vc|voice|the\s+call))?$)/i.test(
      cleaned
    )
  ) {
    endConversation(utterance.guildId, utterance.userId);
    setTimeout(() => {
      leaveVoiceChannel(utterance.guildId);
    }, 1800);
    return isTurkish ? "Elbette, hoşça kalın." : "Very well. Disconnecting now.";
  }

  // Stop music
  if (
    /^(?:stop(?:\s+(?:the\s+)?music)?|müziği kapat|muzigi kapat|kapat)[.!?\s]*$/i.test(
      cleaned
    )
  ) {
    stopMusicPlayback(utterance.guildId);
    clearMusicQueue(utterance.guildId);
    return isTurkish ? "Müzik durduruldu." : "Music stopped.";
  }

  // Skip
  if (
    /^(?:skip(?:\s+(?:this\s+)?(?:song|track))?|next(?:\s+(?:song|track))?|şarkıyı geç|sarkiyi gec|geç|gec|sonraki şarkı|sonraki sarki)[.!?\s]*$/i.test(
      cleaned
    )
  ) {
    const skipped = await skipTrackNow(utterance.guildId);
    return skipped
      ? isTurkish
        ? "Anlaşıldı, sıradaki parçaya geçiyorum."
        : "Understood. Skipping to the next track."
      : isTurkish
        ? "Şu an çalan bir parça yok."
        : "Nothing is currently playing.";
  }

  // Check if user mentioned a specific artist/song even inside a multi-sentence request like
  // "Bize güzel bir şarkı çalar mısın? Böyle Kanye West'ten olsun."
  const artistFromTr = cleaned.match(
    /(?:böyle\s+)?([A-Za-zÇĞİÖŞÜçğıöşü0-9\s]{2,40}?)(?:'(?:ten|tan|den|dan)|(?:ten|tan|den|dan))\s+(?:olsun|çal|cal|aç|ac)/i
  );
  if (artistFromTr?.[1]) {
    const artistQuery = artistFromTr[1].trim();
    const result = await playTrackByQuery(
      utterance.guildId,
      artistQuery,
      utterance.username
    );
    if (result) {
      recordSongPlayed(utterance.guildId, utterance.userId, 1);
      return isTurkish
        ? `Elbette, sizin için ${result.track.title} çalıyorum.`
        : `Right away. Playing ${result.track.title}.`;
    }
  }

  // Random / generic music request ONLY when no specific artist/song was named
  if (
    /^(?:(?:hah|hadi|lütfen|lutfen|tamam)[,\s]+)*(?:(?:bana|bize)\s+)?(?:(?:rastgele|güzel|guzel|herhangi)\s+)?(?:bir\s+)?(?:müzik|muzik|şarkı|sarki)\s+(?:çal|cal|aç|ac)(?:ar\s*mısın|ar\s*misin|sana)?(?:\s+(?:rastgele|lütfen|lutfen))?[.!?\s]*$/i.test(
      cleaned
    ) ||
    /^play\s+(?:a\s+)?(?:random\s+)?(?:song|music|something)[.!?\s]*$/i.test(
      cleaned
    )
  ) {
    const randomPicks = [
      "The Weeknd Blinding Lights",
      "Daft Punk Instant Crush",
      "Kanye West Flashing Lights",
      "Tame Impala The Less I Know The Better",
      "Arctic Monkeys Do I Wanna Know",
      "Mor ve Ötesi Bir Derdim Var",
      "Duman Senden Daha Güzel",
      "Manga Bir Kadın Çizeceksin",
    ];
    const pick = randomPicks[Math.floor(Math.random() * randomPicks.length)];
    const result = await playTrackByQuery(
      utterance.guildId,
      pick,
      utterance.username
    );
    if (result) {
      recordSongPlayed(utterance.guildId, utterance.userId, 1);
      return isTurkish
        ? `Elbette, sizin için ${result.track.title} çalıyorum.`
        : `Right away. Playing ${result.track.title}.`;
    }
  }

  // Play: "play <song>" or "<song> çal" / "<song> aç"
  const playEnMatch = cleaned.match(/^play\s+(?:me\s+)?(?:a\s+)?(.+)$/i);
  const playTrMatch = cleaned.match(
    /^(?:(?:hah|hadi|lütfen|lutfen|tamam)[,\s]+)*(?:bana\s+)?(?:bir\s+)?(.+?)\s+(?:şarkısı|sarkisi|şarkısını|sarkisini|müziği|muzigi|müzik|muzik)?\s*(?:çal|cal|aç|ac)(?:ar\s*mısın|ar\s*misin|sana)?(?:\s+(?:rastgele|lütfen|lutfen))?[.!?\s]*$/i
  );
  const songQuery = (playEnMatch?.[1] ?? playTrMatch?.[1])
    ?.replace(/\b(?:şarkısı|sarkisi|şarkısını|sarkisini|müzik|muzik|rastgele|güzel|guzel|song|track)\b/gi, "")
    .trim();

  if (songQuery && songQuery.length >= 2) {
    const result = await playTrackByQuery(
      utterance.guildId,
      songQuery,
      utterance.username
    );
    if (result) {
      recordSongPlayed(utterance.guildId, utterance.userId, 1);
      return isTurkish
        ? result.startedNow
          ? `Elbette, ${result.track.title} çalıyorum.`
          : `${result.track.title} sıraya eklendi.`
        : result.startedNow
          ? `Right away. Playing ${result.track.title}.`
          : `Added ${result.track.title} to the queue.`;
    }
    return isTurkish
      ? "Bu parçayı bulamadım."
      : "I could not find that track.";
  }

  return null;
}

const RANDOM_VOICE_PICKS = [
  "The Weeknd Blinding Lights",
  "Daft Punk Instant Crush",
  "Kanye West Flashing Lights",
  "Tame Impala The Less I Know The Better",
  "Arctic Monkeys Do I Wanna Know",
  "Mor ve Ötesi Bir Derdim Var",
  "Duman Senden Daha Güzel",
  "Manga Bir Kadın Çizeceksin",
];

function createLiveToolExecutor(
  utterance: VoiceUtterance,
  pushPcm?: (chunk: Buffer) => void
): LiveToolExecutor {
  return async (name, args, ctx) => {
    const guild = aiClientRef?.guilds.cache.get(utterance.guildId);

    if (name === "search_web") {
      const query = String(args.query ?? "").trim();
      const lang = String(args.language ?? "").toLowerCase() || (/[çğıöşüİ]/i.test(query) ? "tr" : "en");
      console.log(
        `[AI] Gemini 3.8 Live tool search_web("${query}", lang=${lang}, alreadySpoke=${ctx.alreadySpoke})`
      );

      // Play "Araştırıyorum." / "Searching." immediately in parallel if Gemini didn't speak it before toolCall
      const fillerTask =
        !ctx.alreadySpoke && pushPcm
          ? getSearchFillerPcm(lang, utterance.guildId).then((pcm) => {
              if (pcm) pushPcm(pcm);
            })
          : Promise.resolve();

      const [answer] = await Promise.all([
        searchWebAndAnswer(query, utterance.channelId),
        fillerTask,
      ]);

      return {
        result:
          answer ||
          (lang === "tr"
            ? "Güncel bilgi bulunamadı."
            : "No current web results were found."),
      };
    }

    if (name === "stay_silent") {
      endConversation(utterance.guildId, utterance.userId);
      console.log(
        `[AI] Gemini Live invoked stay_silent for ${utterance.username} — closing window silently`
      );
      return { result: "Conversation closed silently.", silent: true };
    }

    if (name === "leave_voice_channel") {
      endConversation(utterance.guildId, utterance.userId);
      setTimeout(() => {
        leaveVoiceChannel(utterance.guildId);
      }, 1800);
      return { result: "Disconnecting J.A.R.V.I.S. from the voice channel now." };
    }

    if (name === "mod_member") {
      if (!guild) {
        return { result: "Server context unavailable." };
      }
      const action = String(args.action ?? "disconnect") as ModAction;
      const target = String(args.target ?? "").trim();
      const channelQuery = args.channel ? String(args.channel) : "";
      const outcome = await executeModAction(
        guild,
        utterance.userId,
        action,
        target,
        { channelQuery, turkish: false }
      );
      console.log(
        `[AI] Gemini Live tool mod_member(${action}, ${target}) => ${outcome}`
      );
      return { result: outcome };
    }

    if (name === "play_music") {
      const rawQuery = String(args.query ?? "").trim();
      const query =
        !rawQuery || rawQuery.toLowerCase() === "random"
          ? RANDOM_VOICE_PICKS[
              Math.floor(Math.random() * RANDOM_VOICE_PICKS.length)
            ]
          : rawQuery;
      const played = await playTrackByQuery(
        utterance.guildId,
        query,
        utterance.username
      );
      if (played) {
        recordSongPlayed(utterance.guildId, utterance.userId, 1);
        console.log(
          `[AI] Gemini Live tool play_music("${query}") => ${played.track.title}`
        );
        return {
          result: played.startedNow
            ? `Now playing ${played.track.title}.`
            : `Added ${played.track.title} to the queue.`,
        };
      }
      return { result: `Could not find a playable track for "${query}".` };
    }

    if (name === "control_music") {
      const action = String(args.action ?? "");
      if (action === "pause") {
        const ok = setMusicPausedState(utterance.guildId, true);
        return {
          result: ok ? "Music paused." : "Nothing is currently playing.",
        };
      }
      if (action === "resume") {
        const ok = setMusicPausedState(utterance.guildId, false);
        return {
          result: ok ? "Resumed playback." : "Playback is not paused.",
        };
      }
      if (action === "skip") {
        const skipped = await skipTrackNow(utterance.guildId);
        return {
          result: skipped
            ? "Skipped to the next track."
            : "Nothing is currently playing.",
        };
      }
      if (action === "stop") {
        stopMusicPlayback(utterance.guildId);
        clearMusicQueue(utterance.guildId);
        return { result: "Stopped music and cleared the queue." };
      }
      if (action === "volume_up") {
        const v = setGuildVolume(
          utterance.guildId,
          getGuildVolume(utterance.guildId) + 15
        );
        return { result: `Volume raised to ${v} percent.` };
      }
      if (action === "volume_down") {
        const v = setGuildVolume(
          utterance.guildId,
          getGuildVolume(utterance.guildId) - 15
        );
        return { result: `Volume lowered to ${v} percent.` };
      }
      if (action === "set_volume") {
        const targetVol = Number(args.volume ?? getGuildVolume(utterance.guildId));
        const v = setGuildVolume(utterance.guildId, targetVol);
        return { result: `Volume set to ${v} percent.` };
      }
      return { result: `Unknown music control action: ${action}` };
    }

    return { result: `Unknown tool: ${name}` };
  };
}

function getCurrentVcMemberNames(guildId: string, channelId: string): string[] {
  const guild = aiClientRef?.guilds.cache.get(guildId);
  if (!guild) return [];
  const names: string[] = [];
  for (const vs of guild.voiceStates.cache.values()) {
    if (vs.channelId !== channelId) continue;
    if (vs.id === guild.client.user?.id) {
      names.push("J.A.R.V.I.S.");
      continue;
    }
    const fallback = vs.member?.displayName ?? vs.id;
    names.push(resolveMemberName(vs.id, fallback));
  }
  return names;
}

export const handleVoiceUtterance: SpeechHandler = async (
  utterance: VoiceUtterance
): Promise<Buffer | null> => {
  const totalStart = performance.now();

  try {
    const activeWakeWord = getWakeWord(utterance.guildId);
    const inActiveWindow =
      !activeWakeWord ||
      hasActiveConversation(utterance.guildId, utterance.userId);
    const useLive =
      Boolean(process.env.GEMINI_API_KEY) &&
      (process.env.VOICE_LIVE_MODE ?? "on").toLowerCase() !== "off";
    const useDeepgramStt = Boolean(process.env.DEEPGRAM_API_KEY?.trim());
    const vcMembers = getCurrentVcMemberNames(
      utterance.guildId,
      utterance.channelId
    );

    // FAST PATH: When Deepgram Nova-3 is NOT configured, send raw 16kHz PCM directly to
    // Gemini 3.8 Live inside the active window (bypassing Whisper).
    // Never bypass STT when utterance happened duringBotSpeech — we must verify via transcript
    // that it is real speech and NOT laughter before cutting J.A.R.V.I.S. off!
    if (
      useLive &&
      !useDeepgramStt &&
      !utterance.duringBotSpeech &&
      inActiveWindow &&
      utterance.durationMs >= 550 &&
      utterance.pcm16kMono.length > 0
    ) {
      const liveStream = startLiveVoiceStream(utterance.guildId);
      if (liveStream) {
        try {
          const liveResult = await streamLiveAudioReply(
            utterance.guildId,
            utterance.username,
            utterance.pcm16kMono,
            liveStream.pushPcm,
            createLiveToolExecutor(utterance, liveStream.pushPcm),
            getCurrentVcMemberNames(utterance.guildId, utterance.channelId)
          );
          await liveStream.finish();
          const totalMs = Math.round(performance.now() - totalStart);
          const heard = liveResult.inputTranscript || "(Native Live Audio)";
          console.log(
            `[AI] Gemini 3.8 Live Audio (${utterance.username}) in="${heard}" tools=[${liveResult.toolNames.join(",")}] ` +
              `(first audio: ${liveResult.firstAudioMs}ms, total: ${totalMs}ms): "${liveResult.transcript}"`
          );

          if (liveResult.stayedSilent || liveResult.interrupted) {
            if (liveResult.interrupted) {
              console.log(
                `[AI] Gemini 3.8 Live turn interrupted cleanly by barge-in`
              );
            }
            return null;
          }

          if (activeWakeWord) {
            if (
              liveResult.inputTranscript &&
              END_CONVERSATION_PATTERN.test(liveResult.inputTranscript)
            ) {
              endConversation(utterance.guildId, utterance.userId);
            } else if (
              hasActiveConversation(utterance.guildId, utterance.userId)
            ) {
              refreshConversation(utterance.guildId, utterance.userId);
            }
          }

          for (const listener of voiceEventListeners) {
            try {
              listener({
                guildId: utterance.guildId,
                username: utterance.username,
                transcript: heard,
                reply: liveResult.transcript || "(Live Audio)",
                sttMs: 0,
                llmMs: liveResult.firstAudioMs,
                ttsMs: Math.max(0, liveResult.totalMs - liveResult.firstAudioMs),
              });
            } catch {
              // ignore
            }
          }

          return null;
        } catch (err) {
          await liveStream.finish();
          console.warn(
            "[AI] Gemini 3.8 Live native audio failed, falling back to Whisper pipeline:",
            (err as Error).message
          );
        }
      }
    }

    const sttStart = performance.now();
    const transcript = await transcribeAudio(
      utterance.wavBuffer,
      utterance.guildId
    );
    const sttMs = Math.round(performance.now() - sttStart);

    if (!transcript) {
      console.log(
        `[AI] Ignored empty/noise utterance from ${utterance.username} (${utterance.durationMs}ms audio, STT ${sttMs}ms)`
      );
      return null;
    }

    console.log(
      `[AI] STT (${sttMs}ms) ${utterance.username}: "${transcript}"`
    );

    // Semantic (laugh-proof) barge-in check: if the user made noise while J.A.R.V.I.S. was
    // speaking, ignore laughter / backchannels / random single words so laughing NEVER cuts him off.
    if (utterance.duringBotSpeech) {
      const words = transcript
        .trim()
        .split(/\s+/)
        .filter((w) => /[\p{L}\p{N}]/u.test(w))
        .filter((w) => !LAUGHTER_PATTERN.test(w));
      const isLaughOrFiller =
        LAUGHTER_PATTERN.test(transcript) ||
        BACKCHANNEL_PATTERN.test(transcript) ||
        (words.length < 2 && !INTERRUPT_WORD_PATTERN.test(transcript));

      if (isLaughOrFiller) {
        console.log(
          `[AI] Ignored laughter/filler during speech from ${utterance.username}: "${transcript}"`
        );
        return null;
      }

      // Verified real interruption — NOW stop J.A.R.V.I.S. cleanly and handle the user's request!
      stopVoicePlayback(utterance.guildId);
      interruptLiveTurn(utterance.guildId);
      console.log(
        `[AI] Verified barge-in by ${utterance.username}: "${transcript}" — interrupted J.A.R.V.I.S.`
      );
    }

    let prompt = transcript;
    let wakeWordOnly = false;
    if (activeWakeWord) {
      const wakeMatch = matchWakeWord(transcript, activeWakeWord);
      const inWindow = hasActiveConversation(
        utterance.guildId,
        utterance.userId
      );

      if (wakeMatch) {
        refreshConversation(utterance.guildId, utterance.userId);
        if (wakeMatch.remainder.length === 0) {
          wakeWordOnly = true;
        } else {
          prompt = wakeMatch.remainder;
        }
      } else if (inWindow) {
        prompt = transcript;

        // If user says "sus" / "seninle konuşmuyorum" / "bir dur", close window & stay completely silent
        if (SILENCE_COMMAND_PATTERN.test(transcript)) {
          endConversation(utterance.guildId, utterance.userId);
          console.log(
            `[AI] User asked for silence ("${transcript}") — closing window silently`
          );
          return null;
        }

        // Ignore tiny backchannels ("Mm-hmm", "Oh", "Hmm") without resetting timer or interrupting
        if (BACKCHANNEL_PATTERN.test(transcript)) {
          console.log(
            `[AI] Ignored backchannel ("${transcript}") inside active window`
          );
          return null;
        }

        // If the speaker starts talking to a friend in VC (without saying Jarvis), close window silently
        const looksLikeMod =
          /(?:sesten\s+at|voice\s*chat.*at|sunucudan\s+at|sustur|sağırlaştır|sagirlastir|taşı|tasi|çıkar|cikar|\bat(?:ar|sana)?\b|disconnect|kick|move|mute|deafen)/i.test(
            transcript
          );
        if (
          !looksLikeMod &&
          !/\bjarvis\b/i.test(transcript) &&
          FRIEND_ADDRESS_PATTERN.test(transcript)
        ) {
          endConversation(utterance.guildId, utterance.userId);
          console.log(
            `[AI] Detected side conversation ("${transcript}") — staying silent`
          );
          return null;
        }

        if (END_CONVERSATION_PATTERN.test(transcript)) {
          endConversation(utterance.guildId, utterance.userId);
        } else {
          refreshConversation(utterance.guildId, utterance.userId);
        }
      } else {
        console.log(
          `[AI] Wake word "${activeWakeWord}" not detected — ignoring utterance`
        );
        return null;
      }
    }

    const llmStart = performance.now();
    let reply = "";

    // If user woke J.A.R.V.I.S. AND gave a full command/question in one breath,
    // use raw audio only when Deepgram Nova-3 is not configured.
    if (
      useLive &&
      !useDeepgramStt &&
      !wakeWordOnly &&
      utterance.pcm16kMono.length > 0
    ) {
      const liveStream = startLiveVoiceStream(utterance.guildId);
      if (liveStream) {
        try {
          const liveResult = await streamLiveAudioReply(
            utterance.guildId,
            utterance.username,
            utterance.pcm16kMono,
            liveStream.pushPcm,
            createLiveToolExecutor(utterance, liveStream.pushPcm),
            getCurrentVcMemberNames(utterance.guildId, utterance.channelId)
          );
          await liveStream.finish();
          const totalMs = Math.round(performance.now() - totalStart);
          console.log(
            `[AI] Gemini 3.8 Live Wake+Audio (${utterance.username}) tools=[${liveResult.toolNames.join(",")}] ` +
              `(first audio: ${liveResult.firstAudioMs}ms, total: ${totalMs}ms): "${liveResult.transcript}"`
          );

          if (liveResult.interrupted) {
            console.log(
              `[AI] Gemini 3.8 Live wake+audio turn interrupted cleanly by barge-in`
            );
            return null;
          }

          if (
            !liveResult.stayedSilent &&
            activeWakeWord &&
            hasActiveConversation(utterance.guildId, utterance.userId)
          ) {
            refreshConversation(utterance.guildId, utterance.userId);
          }

          for (const listener of voiceEventListeners) {
            try {
              listener({
                guildId: utterance.guildId,
                username: utterance.username,
                transcript: liveResult.inputTranscript || transcript,
                reply: liveResult.transcript || "(Live Audio)",
                sttMs,
                llmMs: liveResult.firstAudioMs,
                ttsMs: Math.max(0, liveResult.totalMs - liveResult.firstAudioMs),
              });
            } catch {
              // ignore
            }
          }

          return null;
        } catch (err) {
          await liveStream.finish();
          console.warn(
            "[AI] Gemini 3.8 Live wake+audio failed, falling back to text pipeline:",
            (err as Error).message
          );
        }
      }
    }

    const guild = aiClientRef?.guilds.cache.get(utterance.guildId);
    const modReply =
      !wakeWordOnly && guild
        ? await tryHandleNaturalModCommand(guild, utterance.userId, prompt)
        : null;
    const musicReply =
      !wakeWordOnly
        ? (modReply ?? (await tryHandleVoiceMusicCommand(utterance, prompt)))
        : null;

    if (musicReply && !useLive) {
      reply = musicReply;
    } else if (useLive) {
      // Instant 0ms Charon wake-word ack from RAM cache on repeat wake calls!
      const shortSpeaker = utterance.username.split(" (")[0].trim();
      const wakeIsTurkish = /\b(?:tamam|okey|ey)\b/i.test(transcript);
      const wakeCacheKey = `${utterance.userId}:${wakeIsTurkish ? "tr" : "en"}`;

      if (!musicReply && wakeWordOnly && wakeAckCache.has(wakeCacheKey)) {
        const cached = wakeAckCache.get(wakeCacheKey)!;
        const liveStream = startLiveVoiceStream(utterance.guildId);
        if (liveStream) {
          liveStream.pushPcm(cached.pcm);
          void warmLiveSession(utterance.guildId);
          await liveStream.finish();
          const totalMs = Math.round(performance.now() - totalStart);
          console.log(
            `[AI] Cached Charon Wake Ack (${utterance.username}, 0ms LLM/TTS, total: ${totalMs}ms): "${cached.text}"`
          );
          if (
            activeWakeWord &&
            hasActiveConversation(utterance.guildId, utterance.userId)
          ) {
            refreshConversation(utterance.guildId, utterance.userId);
          }
          for (const listener of voiceEventListeners) {
            try {
              listener({
                guildId: utterance.guildId,
                username: utterance.username,
                transcript,
                reply: cached.text,
                sttMs,
                llmMs: 0,
                ttsMs: 0,
              });
            } catch {
              // ignore
            }
          }
          return null;
        }
      }

      // Use Gemini Live (same Charon voice!) for wake-word ack, mod/music confirmations, & replies
      const livePrompt = musicReply
        ? `An action was just executed with this exact result: "${musicReply}". Speak ONLY this brief confirmation naturally in the same language (do not call any tool).`
        : wakeWordOnly
          ? wakeIsTurkish
            ? `The current speaker is ${shortSpeaker} and they just called your name ("${transcript}"). Reply immediately with ONLY "Efendim, ${shortSpeaker}?" in natural Turkish.`
            : `The current speaker is ${shortSpeaker} and they just called your name ("${transcript}"). Reply immediately with ONLY "Yes, ${shortSpeaker}?" in crisp English.`
          : prompt;
      const liveStream = startLiveVoiceStream(utterance.guildId);
      if (liveStream) {
        const ackChunks: Buffer[] = [];
        try {
          const liveResult = await streamLiveReply(
            utterance.guildId,
            utterance.username,
            livePrompt,
            (chunk) => {
              if (!musicReply && wakeWordOnly) ackChunks.push(chunk);
              liveStream.pushPcm(chunk);
            },
            musicReply
              ? undefined
              : createLiveToolExecutor(utterance, liveStream.pushPcm),
            vcMembers
          );
          await liveStream.finish();

          if (liveResult.interrupted) {
            console.log(
              `[AI] Gemini Live reply interrupted cleanly by barge-in`
            );
            return null;
          }

          if (wakeWordOnly && ackChunks.length > 0 && !liveResult.interrupted) {
            const fullAck = Buffer.concat(ackChunks);
            // Only cache short clean wake acks (< 3 seconds of 48kHz stereo PCM)
            if (fullAck.length > 19200 && fullAck.length < 48000 * 4 * 3) {
              wakeAckCache.set(wakeCacheKey, {
                pcm: fullAck,
                text:
                  liveResult.transcript ||
                  (wakeIsTurkish
                    ? `Efendim, ${shortSpeaker}?`
                    : `Yes, ${shortSpeaker}?`),
              });
            }
          }

          const totalMs = Math.round(performance.now() - totalStart);
          console.log(
            `[AI] Gemini Live (first audio: ${liveResult.firstAudioMs}ms, turn: ${liveResult.totalMs}ms, total: ${totalMs}ms): "${liveResult.transcript}"`
          );

          if (
            activeWakeWord &&
            hasActiveConversation(utterance.guildId, utterance.userId)
          ) {
            refreshConversation(utterance.guildId, utterance.userId);
          }

          for (const listener of voiceEventListeners) {
            try {
              listener({
                guildId: utterance.guildId,
                username: utterance.username,
                transcript,
                reply: liveResult.transcript || "(Live Audio)",
                sttMs,
                llmMs: liveResult.firstAudioMs,
                ttsMs: Math.max(0, liveResult.totalMs - liveResult.firstAudioMs),
              });
            } catch {
              // ignore
            }
          }

          return null;
        } catch (err) {
          await liveStream.finish();
          console.warn(
            "[AI] Gemini Live failed, falling back to Groq + Edge TTS:",
            (err as Error).message
          );
        }
      }
    }

    if (!reply && musicReply) {
      reply = musicReply;
    }
    if (!reply) {
      if (wakeWordOnly) {
        const shortName = utterance.username.split(" (")[0].trim();
        reply = `Yes, ${shortName}?`;
      } else {
        reply = await generateReply(
          utterance.channelId,
          utterance.username,
          prompt,
          {
            fastVoice: true,
            guildId: utterance.guildId,
          }
        );
      }
    }
    const llmMs = Math.round(performance.now() - llmStart);

    if (!reply) {
      console.log(`[AI] LLM returned empty reply (${llmMs}ms)`);
      return null;
    }

    console.log(`[AI] LLM (${llmMs}ms): "${reply}"`);

    const ttsStart = performance.now();
    const audioBuffer = await synthesizeSpeech(reply, utterance.guildId);
    const ttsMs = Math.round(performance.now() - ttsStart);
    const totalMs = Math.round(performance.now() - totalStart);

    if (
      activeWakeWord &&
      hasActiveConversation(utterance.guildId, utterance.userId)
    ) {
      refreshConversation(utterance.guildId, utterance.userId);
    }

    console.log(
      `[AI] TTS (${ttsMs}ms, ${audioBuffer.length} bytes) | Total: ${totalMs}ms`
    );

    for (const listener of voiceEventListeners) {
      try {
        listener({
          guildId: utterance.guildId,
          username: utterance.username,
          transcript,
          reply,
          sttMs,
          llmMs,
          ttsMs,
        });
      } catch {
        // ignore
      }
    }

    return audioBuffer.length > 0 ? audioBuffer : null;
  } catch (err) {
    const totalMs = Math.round(performance.now() - totalStart);
    const status = (err as { status?: number })?.status;
    if (status === 429) {
      console.warn(
        `[AI] Groq STT rate limit hit (20 RPM free tier) — skipping utterance (${totalMs}ms)`
      );
    } else {
      console.error(`[AI] Voice pipeline failed after ${totalMs}ms:`, err);
    }
    return null;
  }
};
