export const BOT_ADMIN_IDS = new Set<string>([
  "675994735793537025",
  "1495913226750132224",
]);

export function isBotAdmin(userId: string): boolean {
  return BOT_ADMIN_IDS.has(userId);
}
