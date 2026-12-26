/**
 * V-model core contracts.
 * 不依赖 DOM，不依赖 SillyTavern。
 */

export type HostRole = "user" | "assistant" | "system";

export interface HostMessage {
  id: string;
  role: HostRole;
  text: string;
  createdAt: number;
  raw?: unknown;
}

export interface HostAdapter {
  id: string;
  getChatId(): string;
  getMessages(): Promise<HostMessage[]>;
  onMessage(callback: (message: HostMessage) => void): () => void;
  sendMessage?(text: string): Promise<void>;
  loadState<T>(key: string): Promise<T | null>;
  saveState<T>(key: string, value: T): Promise<void>;
}

export interface Fact {
  id: string;
  text: string;
}

export interface Beat {
  id: string;
  goal: string;
  exit?: string;
}

export interface ChapterMeta {
  id: string;
  title: string;
  location: string;
  time: string;
  totalPages: number;
}

export interface Chapter {
  meta: ChapterMeta;
  facts: Fact[];
  beats: Beat[];
  prose: string;
  ui?: unknown;
}

export interface LoreEntry {
  id: string;
  keys: string[];
  content: string;
  enabled: boolean;
  order?: number;
}

export interface LoreSnapshot {
  entries: LoreEntry[];
  hash: string;
}

export interface LoreProvider {
  list(): Promise<LoreEntry[]>;
  get(ids: string[]): Promise<LoreEntry[]>;
  snapshot(ids: string[]): Promise<LoreSnapshot>;
}
