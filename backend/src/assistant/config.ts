const numberSetting = (name: string, fallback: number, min: number, max: number): number => {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;
};

/** The assistant is deliberately configured only by the installation, not a browser user. */
export const assistantConfig = () => ({
  baseUrl: (process.env.NWAVE_OLLAMA_URL ?? "http://host.docker.internal:11434").replace(/\/$/, ""),
  model: (process.env.NWAVE_OLLAMA_MODEL ?? "").trim(),
  timeoutMs: numberSetting("NWAVE_OLLAMA_TIMEOUT_MS", 120_000, 1_000, 300_000),
  numCtx: numberSetting("NWAVE_OLLAMA_NUM_CTX", 16_384, 4_096, 65_536),
  maxContextChars: numberSetting("NWAVE_OLLAMA_MAX_CONTEXT_CHARS", 24_000, 1_000, 100_000),
  maxOutputChars: numberSetting("NWAVE_OLLAMA_MAX_OUTPUT_CHARS", 8_000, 500, 30_000),
});

export type AssistantConfig = ReturnType<typeof assistantConfig>;
