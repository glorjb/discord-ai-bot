import { getSessionUser, isDiscordOAuthConfigured } from "@/lib/auth";
import { DashboardShell } from "@/components/DashboardShell";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ authError?: string }>;
}) {
  const user = await getSessionUser();
  const oauthConfigured = isDiscordOAuthConfigured();
  const params = await searchParams;

  return (
    <DashboardShell
      initialUser={user}
      oauthConfigured={oauthConfigured}
      initialAuthError={params.authError ?? null}
    />
  );
}
