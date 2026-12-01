import { NextResponse } from "next/server";
import { getSessionUser, isDiscordOAuthConfigured } from "@/lib/auth";

export async function GET() {
  const user = await getSessionUser();
  return NextResponse.json({
    authenticated: Boolean(user),
    user,
    oauthConfigured: isDiscordOAuthConfigured(),
  });
}
