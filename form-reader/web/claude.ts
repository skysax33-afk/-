// claude.ai がページに用意する機能（window.claude）のうち、ここで使う部分の型と取り出し方。
// 使えない場所（claude.ai の外で開いたときなど）では null になる。

export interface Sample {
  /** Claude に尋ね、返事をJSONとして読んで返す */
  json(
    input: string,
    options: { images?: Blob[]; signal?: AbortSignal; modelTier?: "quick" | "default" | "complex"; cache?: boolean },
  ): Promise<unknown>;
  limits(): Promise<{ images?: { maxCount: number } }>;
}

export interface DocumentSnapshot {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface Database {
  doc(path: string): {
    get(): Promise<DocumentSnapshot>;
    set(data: Record<string, unknown>): Promise<void>;
    delete(): Promise<void>;
  };
  collection(path: string): { get(): Promise<{ docs: DocumentSnapshot[] }> };
}

export interface Assets {
  upload(blob: Blob): Promise<{ id: string }>;
  delete(id: string): Promise<unknown>;
}

export interface Downloads {
  save(request: { filename: string; data: Blob }): Promise<unknown>;
}

interface Capabilities {
  sample: Sample;
  db: Database;
  assets: Assets;
  downloads: Downloads;
}

/** どの機能も、失敗すると { code, message } を投げる（Error ではない） */
export const errorCode = (error: unknown) => String((error as { code?: unknown } | null)?.code ?? "unknown");

export async function capability<Name extends keyof Capabilities>(name: Name): Promise<Capabilities[Name] | null> {
  const { claude } = window as { claude?: { use(name: string): Promise<unknown> } };
  return ((await claude?.use(name)) ?? null) as Capabilities[Name] | null;
}
