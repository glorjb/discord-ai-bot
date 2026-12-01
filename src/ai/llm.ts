import { GoogleGenAI } from "@google/genai";
import Groq from "groq-sdk";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const MAX_HISTORY_MESSAGES = 15;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

const DEFAULT_SYSTEM_PROMPT = [
  "You are a helpful, friendly AI assistant in a Discord server.",
  "Messages may come from either text channels or live voice channels, prefixed with the speaker's username.",
  "Keep replies short, natural, and conversational (1-3 sentences) so they sound great when spoken aloud in voice chat.",
  "Avoid markdown tables, bullet lists, or code blocks unless explicitly asked.",
].join(" ");

const channelHistories = new Map<string, ChatMessage[]>();
const channelPersonas = new Map<string, string>();

let geminiClient: GoogleGenAI | null = null;
let groqClient: Groq | null = null;

function getGeminiClient(): GoogleGenAI {
  if (!geminiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("Missing GEMINI_API_KEY environment variable.");
    }
    geminiClient = new GoogleGenAI({ apiKey });
  }
  return geminiClient;
}

function getGroqClient(): Groq {
  if (!groqClient) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error("Missing GROQ_API_KEY environment variable.");
    }
    groqClient = new Groq({ apiKey });
  }
  return groqClient;
}

function getChannelHistory(channelId: string): ChatMessage[] {
  let history = channelHistories.get(channelId);
  if (!history) {
    history = [];
    channelHistories.set(channelId, history);
  }
  return history;
}

function trimHistory(history: ChatMessage[]): void {
  if (history.length > MAX_HISTORY_MESSAGES) {
    history.splice(0, history.length - MAX_HISTORY_MESSAGES);
  }
}

export function clearChannelMemory(channelId: string): void {
  channelHistories.delete(channelId);
}

export function setChannelPersona(
  channelId: string,
  persona: string | null
): void {
  const cleaned = persona?.trim() ?? "";
  if (cleaned.length === 0) {
    channelPersonas.delete(channelId);
  } else {
    channelPersonas.set(channelId, cleaned);
  }
}

export function getChannelPersona(channelId: string): string | null {
  return channelPersonas.get(channelId) ?? null;
}

function buildSystemPrompt(channelId: string): string {
  const custom = channelPersonas.get(channelId);
  if (!custom) {
    return DEFAULT_SYSTEM_PROMPT;
  }
  return `${DEFAULT_SYSTEM_PROMPT}\n\nCustom persona instructions for this channel: ${custom}`;
}

async function generateWithGemini(
  history: ChatMessage[],
  systemInstruction: string
): Promise<string> {
  const ai = getGeminiClient();
  const contents = history.map((msg) => ({
    role: msg.role === "assistant" ? "model" : "user",
    parts: [{ text: msg.content }],
  }));

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents,
    config: {
      systemInstruction,
    },
  });

  return (response.text ?? "").trim();
}

async function generateWithGroq(
  history: ChatMessage[],
  systemInstruction: string
): Promise<string> {
  const groq = getGroqClient();
  const completion = await groq.chat.completions.create({
    model: GROQ_MODEL,
    messages: [
      { role: "system", content: systemInstruction },
      ...history.map((msg) => ({
        role: msg.role,
        content: msg.content,
      })),
    ],
  });

  return (completion.choices[0]?.message?.content ?? "").trim();
}

async function runProvider(
  messages: ChatMessage[],
  systemInstruction: string
): Promise<string> {
  const provider = (process.env.LLM_PROVIDER ?? "gemini").toLowerCase();
  if (provider === "groq") {
    try {
      return await generateWithGroq(messages, systemInstruction);
    } catch (err) {
      if (process.env.GEMINI_API_KEY) {
        console.warn("[AI] Groq LLM failed, falling back to Gemini:", (err as Error).message);
        return await generateWithGemini(messages, systemInstruction);
      }
      throw err;
    }
  }
  if (provider === "gemini") {
    try {
      return await generateWithGemini(messages, systemInstruction);
    } catch (err) {
      if (process.env.GROQ_API_KEY) {
        console.warn("[AI] Gemini LLM failed, falling back to Groq:", (err as Error).message);
        return await generateWithGroq(messages, systemInstruction);
      }
      throw err;
    }
  }
  throw new Error(
    `Unsupported LLM_PROVIDER "${provider}". Expected "gemini" or "groq".`
  );
}

export async function generateReply(
  channelId: string,
  username: string,
  message: string
): Promise<string> {
  const cleanedMessage = message.trim();
  if (!cleanedMessage) {
    return "";
  }

  const history = getChannelHistory(channelId);
  const userEntry: ChatMessage = {
    role: "user",
    content: `${username}: ${cleanedMessage}`,
  };
  history.push(userEntry);
  trimHistory(history);

  let reply: string;
  try {
    reply = await runProvider(history, buildSystemPrompt(channelId));
  } catch (err) {
    const idx = history.lastIndexOf(userEntry);
    if (idx !== -1) {
      history.splice(idx, 1);
    }
    throw err;
  }

  if (reply) {
    history.push({ role: "assistant", content: reply });
    trimHistory(history);
  }

  return reply;
}

export async function summarizeConversation(
  transcriptLines: string[]
): Promise<string> {
  if (transcriptLines.length === 0) {
    return "There were no recent messages to summarize.";
  }

  const systemInstruction =
    "Summarize the following Discord channel conversation into concise, clear bullet points highlighting key topics, decisions, and questions. Keep it under 1,500 characters.";

  const prompt = transcriptLines.join("\n");
  return await runProvider([{ role: "user", content: prompt }], systemInstruction);
}
