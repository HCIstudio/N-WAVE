import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { autoLayout, estimatedSize } from "./autoLayout";

const node = (id: string, type = "process", x = 0, y = 0, data: Record<string, unknown> = {}): Node => ({
  id,
  type,
  position: { x, y },
  data: { label: id, ...data },
});
const link = (source: string, target: string): Edge => ({ id: `${source}-${target}`, source, target });

/** Each node's box as the layout sized it. */
const box = (entry: Node) => ({ ...entry.position, ...estimatedSize(entry) });
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("autoLayout", () => {
  it("puts steps in columns by how many steps come before, notes above", () => {
    const nodes = [node("a"), node("b"), node("c"), node("n", "note")];
    autoLayout(nodes, [link("a", "b"), link("a", "c")]);
    const [a, b, c, note] = nodes;
    expect(a.position.x).toBe(0);
    expect(b.position.x).toBeGreaterThan(a.position.x + estimatedSize(a).width);
    expect(c.position.x).toBe(b.position.x);
    expect(c.position.y).toBeGreaterThanOrEqual(b.position.y + estimatedSize(b).height);
    expect(note.position.y).toBeLessThan(0);
  });

  it("makes room for a node's ports", () => {
    const ports = Array.from({ length: 12 }, (_, index) => ({ name: `p${index}` }));
    const tall = node("tall", "process", 0, 0, { inputs: ports });
    const nodes = [tall, node("next")];
    autoLayout(nodes, []);
    expect(nodes[1].position.y).toBeGreaterThanOrEqual(56 + 12 * 32);
  });

  it("places a group's steps together, apart from the steps around them", () => {
    // in → A1 → A2 → out, and in → B1 → out: group A's frame mustn't take in B1.
    const nodes = [
      node("in"),
      node("a1", "process", 0, 0, { group: "A" }),
      node("b1", "process", 0, 0, { group: "B" }),
      node("a2", "process", 0, 0, { group: "A" }),
      node("out"),
    ];
    autoLayout(nodes, [link("in", "a1"), link("a1", "a2"), link("a2", "out"), link("in", "b1"), link("b1", "out")]);
    const frame = (ids: string[]) => {
      const members = nodes.filter((entry) => ids.includes(entry.id)).map(box);
      const x = Math.min(...members.map((member) => member.x)) - 20;
      const y = Math.min(...members.map((member) => member.y)) - 50;
      return {
        x,
        y,
        width: Math.max(...members.map((member) => member.x + member.width)) + 20 - x,
        height: Math.max(...members.map((member) => member.y + member.height)) + 20 - y,
      };
    };
    const a = frame(["a1", "a2"]);
    for (const other of nodes.filter((entry) => !["a1", "a2"].includes(entry.id))) {
      expect(overlap(a, box(other)), other.id).toBe(false);
    }
    expect(overlap(a, frame(["b1"]))).toBe(false);
    // Still left to right: in, then the groups, then out.
    const out = nodes[4];
    expect(out.position.x).toBeGreaterThan(Math.max(a.x + a.width, nodes[2].position.x));
  });

  it("stacks steps nothing connects in one column, without overlaps", () => {
    const nodes = Array.from({ length: 60 }, (_, index) => node(`n${index}`));
    autoLayout(nodes, []);
    expect(new Set(nodes.map((entry) => entry.position.x)).size).toBe(1);
    const boxes = nodes.map(box);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) expect(overlap(boxes[i], boxes[j])).toBe(false);
    }
  });

  it("puts an input just before the step that reads it, not in the first column", () => {
    // a → b → c → d, and an input read only by d.
    const nodes = [node("a"), node("b"), node("c"), node("d"), node("input")];
    autoLayout(nodes, [link("a", "b"), link("b", "c"), link("c", "d"), link("input", "d")]);
    const [, , c, d, input] = nodes;
    expect(input.position.x).toBe(c.position.x);
    expect(input.position.x).toBeLessThan(d.position.x);
  });

  it("doesn't leave the width of a column's widest node as a gap after the narrow ones", () => {
    // wide → after, and narrow → next: next sits right after narrow, not after wide's width.
    const wide = node("wide", "operator", 0, 0, { subtitle: "x".repeat(150) });
    const nodes = [wide, node("after"), node("narrow"), node("before"), node("next")];
    autoLayout(nodes, [link("wide", "after"), link("before", "narrow"), link("narrow", "next")]);
    const narrow = box(nodes[2]);
    const next = box(nodes[4]);
    expect(next.x).toBeLessThan(box(wide).x + box(wide).width);
    expect(next.x).toBeGreaterThanOrEqual(narrow.x + narrow.width);
  });

  it("makes room in a branch for the parameters it is chosen by, which wrap", () => {
    // Conditions of the same length: one parameter for all, or one each.
    const one = estimatedSize(node("if", "branch", 0, 0, { conditions: Array.from({ length: 8 }, () => "params.reference_taxon_0") }));
    const each = estimatedSize(node("if", "branch", 0, 0, { conditions: Array.from({ length: 8 }, (_, i) => `params.reference_taxon_${i}`) }));
    expect(each.height).toBeGreaterThan(one.height);
    // An if / else if chain of an nf-core pipeline (ampliseq's taxonomy), drawn 621 high.
    const chain = [
      "params.skip_taxonomy",
      "params.multiregion",
      "params.pplace_tree && params.pplace_taxonomy",
      "params.dada_ref_taxonomy && !params.skip_dada_taxonomy",
      "params.sintax_ref_taxonomy || params.sintax_ref_tax_custom",
      "params.kraken2_ref_taxonomy || params.kraken2_ref_tax_custom",
      "params.qiime_ref_taxonomy || params.qiime_ref_tax_custom || params.qiime_classifier",
      "params.vsearch_lca_ref_tax_custom || params.vsearch_lca_ref_taxonomy",
    ];
    expect(estimatedSize(node("if", "branch", 0, 0, { conditions: chain })).height).toBeGreaterThanOrEqual(621);
  });

  it("sizes a node by its longest line of text, and a branch by its conditions", () => {
    expect(estimatedSize(node("op", "operator", 0, 0, { subtitle: "channel.from → map → ".repeat(4) })).width).toBeGreaterThan(400);
    const short = estimatedSize(node("if", "branch", 0, 0, { conditions: ["a"] }));
    const long = estimatedSize(node("if", "branch", 0, 0, { conditions: ["params.a && params.b ".repeat(6)] }));
    expect(short.width).toBe(256);
    expect(long.height).toBeGreaterThan(short.height);
  });

  it("lays a long pipeline out in one line, left to right, each step level with the one before", () => {
    // A chain of 40 steps, each with an input of its own.
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    for (let index = 0; index < 40; index += 1) {
      nodes.push(node(`s${index}`), node(`in${index}`, "operator", 0, 0, { subtitle: "channel.fromPath(params.input)" }));
      edges.push(link(`in${index}`, `s${index}`));
      if (index > 0) edges.push(link(`s${index - 1}`, `s${index}`));
    }
    autoLayout(nodes, edges);
    const boxes = nodes.map(box);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) expect(overlap(boxes[i], boxes[j]), `${nodes[i].id} ${nodes[j].id}`).toBe(false);
    }
    // Every connection runs to the right; the chain is one straight line.
    const at = new Map(nodes.map((entry) => [entry.id, box(entry)]));
    for (const edge of edges) {
      const from = at.get(edge.source) as ReturnType<typeof box>;
      expect((at.get(edge.target) as ReturnType<typeof box>).x).toBeGreaterThan(from.x + from.width);
    }
    const steps = nodes.filter((entry) => entry.id.startsWith("s"));
    expect(new Set(steps.map((entry) => entry.position.y)).size).toBe(1);
  });

  it("puts a step level with what it connects to where there is room", () => {
    // a feeds b and c; c's own chain c → d stays level with c.
    const nodes = [node("a"), node("b"), node("c"), node("d")];
    autoLayout(nodes, [link("a", "b"), link("a", "c"), link("c", "d")]);
    const [a, b, c, d] = nodes;
    // a between the two it feeds, d level with c.
    expect(c.position.y).toBeGreaterThan(b.position.y);
    expect(a.position.y).toBeGreaterThan(b.position.y);
    expect(a.position.y).toBeLessThan(c.position.y);
    expect(d.position.y).toBe(c.position.y);
  });

  it("puts nodes nothing connects in rows below the line, not in its first column", () => {
    const nodes = [node("a"), node("b"), node("loose", "channelOperator")];
    autoLayout(nodes, [link("a", "b")]);
    const [a, b, loose] = nodes;
    expect(loose.position.y).toBeGreaterThanOrEqual(Math.max(a.position.y + estimatedSize(a).height, b.position.y + estimatedSize(b).height));
  });

  it("where data leaves a group and comes back, keeps the group after what it reads first", () => {
    // in → G.a → out → G.b: the group G can't be both before and after out; it goes after in, before the end.
    const nodes = [
      node("in"),
      node("ga", "process", 0, 0, { group: "G" }),
      node("out"),
      node("gb", "process", 0, 0, { group: "G" }),
      node("end"),
    ];
    autoLayout(nodes, [link("in", "ga"), link("ga", "out"), link("out", "gb"), link("gb", "end")]);
    const [input, ga, , , end] = nodes;
    expect(ga.position.x).toBeGreaterThan(input.position.x);
    expect(end.position.x).toBeGreaterThan(ga.position.x);
  });

  it("keeps placed nodes and doesn't put others on them", () => {
    const nodes = [node("placed", "process", 0, 0), node("new")];
    autoLayout(nodes, [], new Set(["placed"]));
    expect(nodes[0].position).toEqual({ x: 0, y: 0 });
    expect(nodes[1].position).toEqual({ x: 0, y: 150 });
  });
});
