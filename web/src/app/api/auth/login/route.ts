import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDiscordAuthUrl, isDiscordOAuthConfigured } from "@/lib/auth";

export async function GET() {
  if (!isDiscordOAuthConfigured()) {
    return NextResponse.json(
      { error: "Discord OAuth2 is not configured in web/.env.local" },
      { status: 503 }
    );
  }

  const state = crypto.randomBytes(16).toString("hex");
  const authUrl = getDiscordAuthUrl(state);
  const res = NextResponse.redirect(authUrl);

  res.cookies.set("jarvis_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 10,
  });

  return res;
}
