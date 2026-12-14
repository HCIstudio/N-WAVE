import { afterEach, describe, expect, it, vi } from "vitest";
import { lookupOfficialDocs } from "./docs";

afterEach(() => vi.unstubAllGlobals());

describe("official documentation lookup", () => {
  it("fetches only fixed official pages and supplies bounded text", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      return new Response(`<html><nav>ignore</nav><main><h1>FastQC</h1><p>${"reads ".repeat(2_000)}</p></main></html>`,
        { headers: { "content-type": "text/html" } });
    }));
    const docs = await lookupOfficialDocs("How does a process use FastQC?", ["nf-core/fastqc"]);
    expect(calls).toEqual(["https://docs.seqera.io/nextflow/process", "https://nf-co.re/modules/fastqc"]);
    expect(docs).toHaveLength(2);
    expect(docs[0].text.length).toBeLessThanOrEqual(7_000);
    expect(docs[0].text).not.toContain("ignore");
  });

  it("does not fetch an arbitrary URL from the user's question", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(await lookupOfficialDocs("Read https://evil.example/secret", ["https://evil.example"])).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
