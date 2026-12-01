import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { AdminUser } from "./types";

export const BOT_ADMIN_IDS = new Set<string>([
  "675994735793537025",
  "1495913226750132224",
]);

export const SESSION_COOKIE_NAME = "jarvis_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export function isBotAdmin(userId: string): boolean {
  return BOT_ADMIN_IDS.has(userId);
}

export function isDiscordOAuthConfigured(): boolean {
  return Boolean(
    process.env.DISCORD_CLIENT_ID?.trim() &&
      process.env.DISCORD_CLIENT_SECRET?.trim() &&
      process.env.DISCORD_REDIRECT_URI?.trim()
  );
}

function getSessionSecret(): string {
  return (
    process.env.SESSION_SECRET?.trim() ||
    "dev-fallback-session-secret-change-me"
  );
}

interface SessionPayload {
  user: AdminUser;
  exp: number;
}

export function signSessionToken(user: AdminUser): string {
  const payload: SessionPayload = {
    user,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): AdminUser | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, providedSig] = token.split(".");
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf-8")
    ) as SessionPayload;

    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    if (!parsed.user?.id || !isBotAdmin(parsed.user.id)) {
      return null;
    }

    return parsed.user;
  } catch {
    return null;
  }
}

export async function getSessionUser(): Promise<AdminUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export function getDiscordAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID ?? "",
    redirect_uri: process.env.DISCORD_REDIRECT_URI ?? "",
    response_type: "code",
    scope: "identify",
    state,
    prompt: "none",
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}
