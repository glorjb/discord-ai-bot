import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { Client } from "discord.js";
import {
  AVAILABLE_AI_MODELS,
  AVAILABLE_TTS_VOICES,
  addMemory,
  clearChannelMemory,
  getAiModelConfig,
  getChannelPersona,
  getGuildVoice,
  getWakeWord,
  listMemories,
  onVoiceUtteranceProcessed,
  removeMemory,
  setAiModelConfig,
  setChannelPersona,
  setGuildVoice,
  setWakeWord,
  synthesizeSpeech,
} from "../ai";
import {
  clearMusicQueue,
  getMusicSnapshot,
  getNowPlaying,
  onMusicStateChange,
  playTrackByQuery,
  removeQueuedTrack,
  setMusicPausedState,
  skipTrackNow,
} from "../music";
import { resolveMemberName } from "../config";
import { getGuildLeaderboard } from "../storage/stats";
import {
  ensureVoiceConnection,
  getGuildVolume,
  getVoiceSessionInfo,
  isGreetingsEnabled,
  leaveVoiceChannel,
  playAudioBuffer,
  setGreetingsEnabled,
  setGuildVolume,
  stopPlayback,
} from "../voice";

const sseClients = new Set<ServerResponse>();

function broadcastEvent(event: string, data: unknown): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of [...sseClients]) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": process.env.DASHBOARD_CORS_ORIGIN || "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(
  req: IncomingMessage
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function isAuthorized(req: IncomingMessage): boolean {
  const secret = process.env.DASHBOARD_API_SECRET?.trim();
  if (!secret) return true; // Local dev convenience when secret is unset
  const auth = req.headers.authorization ?? "";
  return auth === `Bearer ${secret}`;
}

export function startDashboardApi(client: Client): http.Server {
  const port = Number(process.env.DASHBOARD_API_PORT || 3001);

  onVoiceUtteranceProcessed((ev) => {
    broadcastEvent("voice:utterance", ev);
  });

  onMusicStateChange((guildId) => {
    broadcastEvent("music:update", {
      guildId,
      ...getMusicSnapshot(guildId),
    });
  });

  const server = http.createServer(async (req, res) => {
    // Handle CORS preflight
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": process.env.DASHBOARD_CORS_ORIGIN || "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods":
          "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      });
      res.end();
      return;
    }

    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    try {
      // SSE live event stream
      if (method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "Access-Control-Allow-Origin":
            process.env.DASHBOARD_CORS_ORIGIN || "*",
        });
        res.write(`event: connected\ndata: {"ok":true}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }

      // Bot status
      if (method === "GET" && pathname === "/api/status") {
        sendJson(res, 200, {
          online: client.isReady(),
          tag: client.user?.tag ?? null,
          avatarUrl: client.user?.displayAvatarURL() ?? null,
          uptimeMs: client.uptime ?? 0,
          pingMs: Math.round(client.ws.ping),
          llmProvider: (process.env.LLM_PROVIDER ?? "gemini").toLowerCase(),
          imageProvider: (
            process.env.IMAGE_PROVIDER ?? "pollinations"
          ).toLowerCase(),
          models: getAiModelConfig(),
          availableModels: AVAILABLE_AI_MODELS,
          guildCount: client.guilds.cache.size,
        });
        return;
      }

      // Runtime AI providers & models configuration
      if (method === "PATCH" && pathname === "/api/config/providers") {
        const body = await readJsonBody(req);
        if (body.llmProvider === "gemini" || body.llmProvider === "groq") {
          process.env.LLM_PROVIDER = body.llmProvider;
        }
        if (
          body.imageProvider === "pollinations" ||
          body.imageProvider === "gemini"
        ) {
          process.env.IMAGE_PROVIDER = body.imageProvider;
        }
        const models = setAiModelConfig({
          geminiModel:
            typeof body.geminiModel === "string" ? body.geminiModel : undefined,
          groqModel:
            typeof body.groqModel === "string" ? body.groqModel : undefined,
          groqVoiceModel:
            typeof body.groqVoiceModel === "string"
              ? body.groqVoiceModel
              : undefined,
        });
        sendJson(res, 200, {
          llmProvider: (process.env.LLM_PROVIDER ?? "gemini").toLowerCase(),
          imageProvider: (
            process.env.IMAGE_PROVIDER ?? "pollinations"
          ).toLowerCase(),
          models,
        });
        return;
      }

      // List guilds
      if (method === "GET" && pathname === "/api/guilds") {
        const guilds = client.guilds.cache.map((g) => {
          const voice = getVoiceSessionInfo(g.id);
          const vc = voice.channelId
            ? g.channels.cache.get(voice.channelId)
            : null;
          return {
            id: g.id,
            name: g.name,
            iconUrl: g.iconURL(),
            voiceConnected: voice.connected,
            voiceChannelId: voice.channelId,
            voiceChannelName: vc && "name" in vc ? vc.name : null,
            nowPlaying: getNowPlaying(g.id),
          };
        });
        sendJson(res, 200, { guilds });
        return;
      }

      // Persistent memory endpoints
      if (method === "GET" && pathname === "/api/memory") {
        sendJson(res, 200, { entries: listMemories() });
        return;
      }
      if (method === "POST" && pathname === "/api/memory") {
        const body = await readJsonBody(req);
        const fact = String(body.fact ?? "");
        const addedBy = String(body.addedBy ?? "Dashboard Admin");
        const result = addMemory(fact, addedBy);
        sendJson(res, result.ok ? 201 : 400, result);
        return;
      }
      const memDel = pathname.match(/^\/api\/memory\/(\d+)$/);
      if (method === "DELETE" && memDel) {
        const removed = removeMemory(Number(memDel[1]));
        sendJson(res, removed ? 200 : 404, { removed });
        return;
      }

      // Channel persona & memory reset
      const chanPersona = pathname.match(/^\/api\/channels\/(\d+)\/persona$/);
      if (chanPersona) {
        const channelId = chanPersona[1];
        if (method === "GET") {
          sendJson(res, 200, { persona: getChannelPersona(channelId) });
          return;
        }
        if (method === "PUT") {
          const body = await readJsonBody(req);
          const persona =
            body.persona === null || body.persona === undefined
              ? null
              : String(body.persona);
          setChannelPersona(channelId, persona);
          sendJson(res, 200, { persona: getChannelPersona(channelId) });
          return;
        }
      }
      const chanReset = pathname.match(/^\/api\/channels\/(\d+)\/reset$/);
      if (method === "POST" && chanReset) {
        clearChannelMemory(chanReset[1]);
        sendJson(res, 200, { ok: true });
        return;
      }

      // Guild-scoped endpoints
      const guildMatch = pathname.match(/^\/api\/guilds\/(\d+)(\/.*)?$/);
      if (guildMatch) {
        const guildId = guildMatch[1];
        const sub = guildMatch[2] ?? "";
        const guild = client.guilds.cache.get(guildId);
        if (!guild) {
          sendJson(res, 404, { error: "Guild not found" });
          return;
        }

        if (method === "GET" && sub === "") {
          const channels = guild.channels.cache
            .filter((c) => c.isTextBased() || c.isVoiceBased())
            .map((c) => ({
              id: c.id,
              name: c.name,
              type: c.isVoiceBased() ? "voice" : "text",
            }));
          const voiceMembers: Array<{
            id: string;
            name: string;
            channelId: string;
            mute: boolean;
            deaf: boolean;
          }> = [];
          for (const ch of guild.channels.cache.values()) {
            if (!ch.isVoiceBased()) continue;
            for (const m of ch.members.values()) {
              if (m.user.bot) continue;
              voiceMembers.push({
                id: m.id,
                name: resolveMemberName(m.id, m.displayName),
                channelId: ch.id,
                mute: Boolean(m.voice.mute),
                deaf: Boolean(m.voice.deaf),
              });
            }
          }
          sendJson(res, 200, {
            id: guild.id,
            name: guild.name,
            channels,
            voiceMembers,
            voice: getVoiceSessionInfo(guildId),
            ttsVoice: getGuildVoice(guildId),
            availableVoices: AVAILABLE_TTS_VOICES,
            wakeWord: getWakeWord(guildId),
            volume: getGuildVolume(guildId),
            greetings: isGreetingsEnabled(guildId),
            music: getMusicSnapshot(guildId),
          });
          return;
        }

        if (method === "GET" && sub === "/stats") {
          sendJson(res, 200, { leaderboard: getGuildLeaderboard(guildId) });
          return;
        }

        if (method === "POST" && sub === "/mod") {
          const body = await readJsonBody(req);
          const action = String(body.action ?? "").toLowerCase();
          const userId = String(body.userId ?? "");
          if (!userId) {
            sendJson(res, 400, { error: "Missing userId" });
            return;
          }
          const member = await guild.members.fetch(userId).catch(() => null);
          if (!member) {
            sendJson(res, 404, { error: "Member not found" });
            return;
          }

          if (action === "disconnect") {
            await member.voice.disconnect("Disconnected via Dashboard");
          } else if (action === "move") {
            const channelId = String(body.channelId ?? "");
            if (!channelId) {
              sendJson(res, 400, { error: "Missing channelId for move" });
              return;
            }
            await member.voice.setChannel(channelId, "Moved via Dashboard");
          } else if (action === "mute" || action === "unmute") {
            await member.voice.setMute(action === "mute");
          } else if (action === "deafen" || action === "undeafen") {
            await member.voice.setDeaf(action === "deafen");
          } else if (action === "kick") {
            const reason = String(body.reason ?? "Kicked via Dashboard");
            await member.kick(reason);
          } else {
            sendJson(res, 400, { error: `Unsupported mod action "${action}"` });
            return;
          }

          sendJson(res, 200, { ok: true, action, userId });
          return;
        }

        if (method === "PATCH" && sub === "/wakeword") {
          const body = await readJsonBody(req);
          const word =
            body.wakeWord === null || body.wakeWord === undefined
              ? null
              : String(body.wakeWord);
          setWakeWord(guildId, word);
          sendJson(res, 200, { wakeWord: getWakeWord(guildId) });
          return;
        }

        if (method === "PATCH" && sub === "/voice") {
          const body = await readJsonBody(req);
          const voice = String(body.voice ?? "auto");
          setGuildVoice(guildId, voice);
          sendJson(res, 200, { ttsVoice: getGuildVoice(guildId) });
          return;
        }

        if (method === "PATCH" && sub === "/volume") {
          const body = await readJsonBody(req);
          const percent = setGuildVolume(guildId, Number(body.volume ?? 35));
          sendJson(res, 200, { volume: percent });
          return;
        }

        if (method === "PATCH" && sub === "/greetings") {
          const body = await readJsonBody(req);
          setGreetingsEnabled(guildId, Boolean(body.enabled));
          sendJson(res, 200, { greetings: isGreetingsEnabled(guildId) });
          return;
        }

        if (method === "POST" && sub === "/voice/join") {
          const body = await readJsonBody(req);
          const channelId = String(body.channelId ?? "");
          const ch = guild.channels.cache.get(channelId);
          if (!ch || !ch.isVoiceBased()) {
            sendJson(res, 400, { error: "Invalid voice channelId" });
            return;
          }
          await ensureVoiceConnection(client, ch);
          sendJson(res, 200, { ok: true, voice: getVoiceSessionInfo(guildId) });
          return;
        }

        if (method === "POST" && sub === "/voice/leave") {
          const left = leaveVoiceChannel(guildId);
          sendJson(res, 200, { left });
          return;
        }

        if (method === "POST" && sub === "/voice/stop") {
          const stopped = stopPlayback(guildId);
          clearMusicQueue(guildId);
          sendJson(res, 200, { stopped });
          return;
        }

        if (method === "POST" && sub === "/voice/say") {
          const body = await readJsonBody(req);
          const text = String(body.text ?? "").trim();
          if (!text) {
            sendJson(res, 400, { error: "Missing text" });
            return;
          }
          if (!getVoiceSessionInfo(guildId).connected) {
            sendJson(res, 400, { error: "Bot is not in a voice channel" });
            return;
          }
          const mp3 = await synthesizeSpeech(text, guildId);
          if (mp3.length > 0) {
            void playAudioBuffer(guildId, mp3);
          }
          sendJson(res, 200, { ok: true });
          return;
        }

        if (method === "POST" && sub === "/music/play") {
          const body = await readJsonBody(req);
          const query = String(body.query ?? "").trim();
          if (!query) {
            sendJson(res, 400, { error: "Missing query" });
            return;
          }
          if (body.channelId) {
            const ch = guild.channels.cache.get(String(body.channelId));
            if (ch && ch.isVoiceBased()) {
              await ensureVoiceConnection(client, ch);
            }
          }
          if (!getVoiceSessionInfo(guildId).connected) {
            sendJson(res, 400, { error: "Join a voice channel first" });
            return;
          }
          const result = await playTrackByQuery(guildId, query, "Dashboard");
          sendJson(res, result ? 200 : 404, { result });
          return;
        }

        if (method === "POST" && sub === "/music/skip") {
          const skipped = await skipTrackNow(guildId);
          sendJson(res, 200, { skipped });
          return;
        }

        if (method === "POST" && sub === "/music/pause") {
          sendJson(res, 200, { paused: setMusicPausedState(guildId, true) });
          return;
        }

        if (method === "POST" && sub === "/music/resume") {
          sendJson(res, 200, { resumed: setMusicPausedState(guildId, false) });
          return;
        }

        const queueDel = sub.match(/^\/music\/queue\/(\d+)$/);
        if (method === "DELETE" && queueDel) {
          const removed = removeQueuedTrack(guildId, Number(queueDel[1]));
          sendJson(res, removed ? 200 : 404, { removed });
          return;
        }
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      console.error("[API] Request error:", err);
      sendJson(res, 500, { error: (err as Error).message });
    }
  });

  server.listen(port, () => {
    console.log(`[API] Control Panel API listening on http://localhost:${port}`);
  });

  return server;
}
