import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function proxyToBot(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { path } = await context.params;
  const botApiBase = (
    process.env.BOT_API_URL ?? "http://127.0.0.1:3001"
  ).replace(/\/+$/, "");
  const targetPath = path.join("/");
  const search = request.nextUrl.search ?? "";
  const targetUrl = `${botApiBase}/api/${targetPath}${search}`;

  const headers = new Headers();
  const secret = process.env.DASHBOARD_API_SECRET?.trim();
  if (secret) {
    headers.set("Authorization", `Bearer ${secret}`);
  }

  const contentType = request.headers.get("content-type");
  if (contentType) {
    headers.set("Content-Type", contentType);
  }

  const isStream = targetPath === "events";
  if (isStream) {
    headers.set("Accept", "text/event-stream");
  }

  const method = request.method;
  const body =
    method !== "GET" && method !== "HEAD" ? await request.text() : undefined;

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers,
      body,
      cache: "no-store",
    });

    if (isStream && upstream.body) {
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    const responseText = await upstream.text();
    return new Response(responseText, {
      status: upstream.status,
      headers: {
        "Content-Type":
          upstream.headers.get("content-type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to reach bot API";
    return NextResponse.json(
      { error: "Bot API unreachable", details: message },
      { status: 502 }
    );
  }
}

export const GET = proxyToBot;
export const POST = proxyToBot;
export const PUT = proxyToBot;
export const PATCH = proxyToBot;
export const DELETE = proxyToBot;
