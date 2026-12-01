export const BOT_ADMIN_IDS = new Set<string>([
  "675994735793537025",
  "1495913226750132224",
]);

export function isBotAdmin(userId: string): boolean {
  return BOT_ADMIN_IDS.has(userId);
}

export const KNOWN_MEMBERS: Record<string, string> = {
  "1495913226750132224": "Umut",
  "825394730938269696": "Yiğit",
  "675994735793537025": "Arda (Paşa)",
  "753883108872552460": "Berke",
  "608617686838018059": "Deniz (Demiral)",
  "629359436493750290": "Deniz Ali",
  "543857782303096835": "Alp",
  "916848475579219969": "Uras",
  "663363612987097098": "Ege (Özker)",
  "1164589142043271319": "Utku",
  "1066795516874203286": "Kubi (Kubilay)",
  "691524704003162154": "Hakan",
  "793059670746988554": "Kaan (Kaan Şahin)",
  "723808951581278229": "Rüzgar",
  "760198204771008532": "Doğu",
  "730086108695887884": "Oğulcan",
  "825707078995542047": "Ulaş",
  "711920014797570148": "Batu",
  "876160175965347912": "Öykü",
};

export function resolveMemberName(userId: string, fallback: string): string {
  return KNOWN_MEMBERS[userId] ?? fallback;
}

export function getKnownMembersRoster(): string {
  return Object.values(KNOWN_MEMBERS).join(", ");
}
