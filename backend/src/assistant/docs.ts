/** Optional, bounded reading of fixed official documentation pages. No user URL is fetched. */
const NEXTFLOW_PAGES = [
  { words: /\b(process|task|script|input|output|resource)s?\b/i, url: "https://docs.seqera.io/nextflow/process" },
  { words: /\b(channel|queue|value)\b/i, url: "https://docs.seqera.io/nextflow/reference/stdlib-namespaces/channel" },
  { words: /\b(operator|map|filter|join|mix|collect)\b/i, url: "https://docs.seqera.io/nextflow/reference/operator" },
  { words: /\b(workflow|dsl2|emit|take)\b/i, url: "https://docs.seqera.io/nextflow/workflow" },
  { words: /\b(config|profile|container|executor)\b/i, url: "https://docs.seqera.io/nextflow/config" },
];

const htmlText = (html: string): string => {
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? html;
  return main.replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|#160);/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ").trim().slice(0, 7_000);
};

export interface OfficialDoc { id: string; url: string; text: string }

const fetchPage = async (url: string): Promise<OfficialDoc | null> => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !["docs.seqera.io", "nf-co.re"].includes(parsed.hostname)) return null;
    const response = await fetch(url, { signal: AbortSignal.timeout(6_000), redirect: "manual",
      headers: { accept: "text/html" } });
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html") || !response.body) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < 100_000) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 100_000) break;
      chunks.push(value);
    }
    await reader.cancel().catch(() => undefined);
    const combined = new Uint8Array(chunks.reduce((count, chunk) => count + chunk.byteLength, 0));
    let offset = 0;
    for (const chunk of chunks) { combined.set(chunk, offset); offset += chunk.byteLength; }
    const content = htmlText(new TextDecoder().decode(combined));
    return content ? { id: `doc:${parsed.pathname.slice(0, 65)}`, url, text: content } : null;
  } catch { return null; }
};

/** Fixed Nextflow topics plus at most one catalog-identified nf-core page. */
export const lookupOfficialDocs = async (question: string, relevantNfCoreIds: string[]): Promise<OfficialDoc[]> => {
  const pages = NEXTFLOW_PAGES.filter((page) => page.words.test(question)).slice(0, 1).map((page) => page.url);
  const moduleId = relevantNfCoreIds.find((id) => /^nf-core\/(?:subworkflows\/)?[a-z0-9_/-]+$/.test(id));
  if (moduleId) {
    const subworkflow = moduleId.startsWith("nf-core/subworkflows/");
    const name = moduleId.replace(subworkflow ? "nf-core/subworkflows/" : "nf-core/", "").replace(/\//g, "_");
    pages.push(`https://nf-co.re/${subworkflow ? "subworkflows" : "modules"}/${name}`);
  }
  return (await Promise.all(pages.slice(0, 2).map(fetchPage))).filter((doc): doc is OfficialDoc => doc !== null);
};
