import { NextRequest, NextResponse } from "next/server";
import {
  isBotAdmin,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth";

interface DiscordTokenResponse {
  access_token?: string;
  token_type?: string;
}

interface DiscordUserResponse {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expectedState = request.cookies.get("jarvis_oauth_state")?.value;

  const baseUrl = new URL("/", url.origin);

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(new URL("/?authError=failed", baseUrl));
  }

  try {
    const tokenBody = new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID ?? "",
      client_secret: process.env.DISCORD_CLIENT_SECRET ?? "",
      grant_type: "authorization_code",
      code,
      redirect_uri: process.env.DISCORD_REDIRECT_URI ?? "",
    });

    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenBody.toString(),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(new URL("/?authError=failed", baseUrl));
    }

    const tokenData = (await tokenRes.json()) as DiscordTokenResponse;
    if (!tokenData.access_token) {
      return NextResponse.redirect(new URL("/?authError=failed", baseUrl));
    }

    const userRes = await fetch("https://discord.com/api/users/@me", {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
      },
    });

    if (!userRes.ok) {
      return NextResponse.redirect(new URL("/?authError=failed", baseUrl));
    }

    const discordUser = (await userRes.json()) as DiscordUserResponse;

    if (!isBotAdmin(discordUser.id)) {
      const denied = NextResponse.redirect(
        new URL("/?authError=forbidden", baseUrl)
      );
      denied.cookies.delete("jarvis_oauth_state");
      return denied;
    }

    const avatarUrl = discordUser.avatar
      ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png?size=128`
      : null;

    const sessionToken = signSessionToken({
      id: discordUser.id,
      username: discordUser.username,
      globalName: discordUser.global_name ?? null,
      avatarUrl,
    });

    const response = NextResponse.redirect(baseUrl);
    response.cookies.delete("jarvis_oauth_state");
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });

    return response;
  } catch {
    return NextResponse.redirect(new URL("/?authError=failed", baseUrl));
  }
}
