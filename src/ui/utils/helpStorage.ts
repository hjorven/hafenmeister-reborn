const STORAGE_KEY = 'hmr.seenHelp';

export type HelpViewKey = 'economy' | 'logistics' | 'management' | 'world' | 'construction';

function readSeenSet(): Set<string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string'));
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return new Set();
}

function writeSeenSet(seen: Set<string>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(seen)));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function isHelpSeen(view: HelpViewKey): boolean {
  return readSeenSet().has(view);
}

export function markHelpSeen(view: HelpViewKey): void {
  const seen = readSeenSet();
  seen.add(view);
  writeSeenSet(seen);
}

export function resetSeenHelp(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}
