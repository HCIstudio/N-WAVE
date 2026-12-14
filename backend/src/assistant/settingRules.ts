/** Values the canvas can actually apply for assistant-editable settings. */
const OPTIONS: Record<string, readonly string[]> = {
  filterMode: ["contains", "startsWith", "endsWith", "matches"],
  mapOperation: ["changeCase", "replaceText"],
  mapChangeCase: ["toUpperCase", "toLowerCase"],
  mergeOperation: ["join"],
};

const BOOLEAN_SETTINGS = new Set(["filterNegate", "pipelineTestProfile", "overrideResources", "nfcorePublish"]);

export const settingOptions = (editableSettings: string[]): Record<string, readonly string[]> =>
  Object.fromEntries(Object.entries(OPTIONS).filter(([key]) => editableSettings.includes(key)));

export const settingValueProblem = (key: string, value: string | number | boolean | null): string | null => {
  if (value === null) return null;
  if (typeof value === "string") {
    const options = OPTIONS[key];
    if (options && !options.includes(value)) return `${key} must be ${options.map((option) => JSON.stringify(option)).join(" or ")}`;
    if (key === "memory" && !/^\d+(?:\.\d+)?\s*\.?\s*[KMGT]?B$/i.test(value)) return "memory must be a size such as 4 GB";
    if (key === "timeLimit" && !/^\d+(?:\.\d+)?\s*\.?\s*[smhd]$/i.test(value)) return "timeLimit must be a duration such as 2h";
    return null;
  }
  if (typeof value === "boolean") return BOOLEAN_SETTINGS.has(key) ? null : `${key} does not accept a boolean`;
  if (typeof value === "number") return key === "cpus" && Number.isInteger(value) && value >= 1 && value <= 256
    ? null : `${key} does not accept that number`;
  return `${key} has an unsupported value`;
};
