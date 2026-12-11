import { describe, expect, it } from "vitest";
import type { MetroLine, Station } from "../../canvas/metroMap";
import { describeCarried, lineTip } from "./metroLineTip";

describe("describeCarried", () => {
  it("says which output goes into which input, by which channel and through which code", () => {
    expect(describeCarried({ out: "bam", in: "reads", via: [] })).toBe("bam → reads");
    expect(describeCarried({ out: "bam", in: "bam", via: [] })).toBe("bam");
    expect(describeCarried({ out: "bam", in: "reads", via: [], channel: "ch_bam" })).toBe("ch_bam: bam → reads");
    expect(describeCarried({ out: "bam", in: null, via: ["map", "join"] })).toBe("bam, through map, join");
    expect(describeCarried({ out: null, in: null, via: [] })).toBe("data");
  });
});

describe("lineTip", () => {
  const station = (id: string, label: string): Station => ({ id, label }) as Station;
  const stations = new Map([["a", station("a", "ALIGN")], ["b", station("b", "SORT")]]);
  const line = (carries: MetroLine["carries"], extra: Partial<MetroLine> = {}) => ({ id: "a>b", from: "a", to: "b", carries, ...extra }) as MetroLine;

  it("names the two steps and lists at most four channels", () => {
    const carries = Array.from({ length: 6 }, (_, index) => ({ out: `o${index}`, in: `i${index}`, via: [] }));
    const text = lineTip(line(carries), stations).map((node) => node.textContent);
    expect(text[0]).toBe("ALIGN → SORT");
    expect(text[1]).toBe("o0 → i0o1 → i1o2 → i2o3 → i3and 2 more");
  });

  it("explains a shared input's faint line and a connection in the code", () => {
    expect(lineTip(line([], { broadcast: true }), stations).at(-1)?.textContent).toMatch(/shared input/);
    expect(lineTip(line([], { code: true }), stations).at(-1)?.textContent).toMatch(/in the code/);
  });
});
