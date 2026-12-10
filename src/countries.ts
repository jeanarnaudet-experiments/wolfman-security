// Country names and flags for two-letter country codes ("DE" → "Germany", 🇩🇪).

let names: Intl.DisplayNames | null = null;

export function countryName(cc: string | null | undefined): string {
  if (!cc) return "Unknown country";
  try {
    names ??= new Intl.DisplayNames([navigator.language || "en"], { type: "region" });
    return names.of(cc.toUpperCase()) ?? cc;
  } catch {
    return cc;
  }
}

/** The flag emoji, made of two regional indicator letters. */
export function flag(cc: string | null | undefined): string {
  if (!cc || !/^[A-Za-z]{2}$/.test(cc)) return "🌐";
  return String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** "Feodo Tracker: servers that …" → "Feodo Tracker". */
export function listName(bad: string): string {
  return bad.split(":")[0];
}

/** What a list means, in plain words. */
export function listMeaning(bad: string): string {
  const i = bad.indexOf(": ");
  return i > 0 ? bad.slice(i + 2) : bad;
}
