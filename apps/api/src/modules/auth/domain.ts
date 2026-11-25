export function matchesEmailDomain(domain: string, allowed: string): boolean {
  return domain === allowed || domain.endsWith("." + allowed);
}

const freeMailDomains = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "yahoo.co.in",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "mail.com",
  "rediffmail.com",
  "yandex.com",
]);

export function isCompanyDomain(domain: string) {
  return ![...freeMailDomains].some((provider) =>
    matchesEmailDomain(domain, provider),
  );
}

const nitSilcharDepartments: ReadonlyMap<string, string> = new Map([
  ["cse", "Computer Science and Engineering"],
  ["ee", "Electrical Engineering"],
  ["ei", "Electronics and Instrumentation Engineering"],
  ["ece", "Electronics and Communication Engineering"],
  ["civil", "Civil Engineering"],
  ["me", "Mechanical Engineering"],
]);

export function suggestDepartment(domain: string): string | null {
  const root = "nits.ac.in";
  if (!matchesEmailDomain(domain, root) || domain === root) return null;
  const labels = domain.slice(0, -(root.length + 1)).split(".");
  return nitSilcharDepartments.get(labels.at(-1) ?? "") ?? null;
}
