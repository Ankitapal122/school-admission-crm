import { useEffect, useState } from 'react';

export const DEFAULT_BOARDS = ['CBSE', 'ICSE', 'IB', 'IGCSE', 'State Board'];
const STORAGE_KEY = 'crm_custom_boards_v1';
const EVENT_NAME = 'crm-boards-updated';

export function getBoardOptions(): string[] {
  if (typeof window === 'undefined') return [...DEFAULT_BOARDS];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_BOARDS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((b) => String(b || '').trim()).filter(Boolean);
    }
  } catch {
    // ignore storage errors
  }
  return [...DEFAULT_BOARDS];
}

export function saveBoardOptions(boards: string[]): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const b of boards) {
    const clean = String(b || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(clean);
    }
  }
  const finalList = unique.length > 0 ? unique : [...DEFAULT_BOARDS];
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(finalList));
      window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: finalList }));
    } catch {
      // ignore storage errors
    }
  }
  return finalList;
}

export function addBoardOption(boardName: string): { boards: string[]; added: boolean } {
  const clean = String(boardName || '').trim();
  const current = getBoardOptions();
  if (!clean) return { boards: current, added: false };
  if (current.some((b) => b.toLowerCase() === clean.toLowerCase())) {
    return { boards: current, added: false };
  }
  const updated = saveBoardOptions([...current, clean]);
  return { boards: updated, added: true };
}

export function removeBoardOption(boardName: string): string[] {
  const current = getBoardOptions();
  const filtered = current.filter((b) => b.toLowerCase() !== boardName.toLowerCase());
  return saveBoardOptions(filtered.length > 0 ? filtered : [...DEFAULT_BOARDS]);
}

export function resetBoardOptions(): string[] {
  return saveBoardOptions([...DEFAULT_BOARDS]);
}

export function useBoardOptions(): string[] {
  const [boards, setBoards] = useState<string[]>(() => getBoardOptions());

  useEffect(() => {
    const sync = () => setBoards(getBoardOptions());
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return boards;
}
