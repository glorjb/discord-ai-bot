import { GoogleGenAI } from "@google/genai";
import Groq from "groq-sdk";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const MAX_HISTORY_MESSAGES = 15;
const GEMINI_MODEL = "gemini-2.5-flash";
const GROQ_MODEL = "llama-3.3-70b-versatile";

const SYSTEM_PROMPT = [
  "You are a helpful, friendly AI assistant in a Discord server.",
  "Messages may come from either text channels or live voice channels, prefixed with the speaker's username.",
  "Keep replies short, natural, and conversational (1-3 sentences) so they sound great when spoken aloud in voice chat.",
  "Avoid markdown tables, bullet lists, or code blocks unless explicitly asked.",
].join(" ");

const channelHistories = new Map<string, ChatMessage[]>();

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

async function generateWithGemini(history: ChatMessage[]): Promise<string> {
  const ai = getGeminiClient();
  const contents = history.map((msg) => ({
    role: msg.role === "assistant" ? "model" : "user",
    parts: [{ text: msg.content }],
  }));

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents,
    config: {
      systemInstruction: SYSTEM_PROMPT,
    },
  });

  return (response.text ?? "").trim();
}

async function generateWithGroq(history: ChatMessage[]): Promise<string> {
  const groq = getGroqClient();
  const completion = await groq.chat.completions.create({
    model: GROQ_MODEL,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      ...history.map((msg) => ({
        role: msg.role,
        content: msg.content,
      })),
    ],
  });

  return (completion.choices[0]?.message?.content ?? "").trim();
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

  const provider = (process.env.LLM_PROVIDER ?? "gemini").toLowerCase();

  let reply: string;
  try {
    if (provider === "groq") {
      reply = await generateWithGroq(history);
    } else if (provider === "gemini") {
      reply = await generateWithGemini(history);
    } else {
      throw new Error(
        `Unsupported LLM_PROVIDER "${provider}". Expected "gemini" or "groq".`
      );
    }
  } catch (err) {
    // Roll back the failed user message so history stays consistent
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
