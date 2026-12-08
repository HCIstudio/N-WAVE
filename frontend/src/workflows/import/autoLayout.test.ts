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
  it("in a large workflow, puts channel code below the steps, each group's apart", () => {
    // 70 steps in two groups, joined through channel code.
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    for (let index = 0; index < 70; index += 1) {
      nodes.push(node(`s${index}`, "process", 0, 0, { group: index < 35 ? "A" : "B" }));
      if (index > 0 && index % 5 === 0) {
        const code = `c${index}`;
        nodes.push(node(code, "channelOperator", 0, 0, { group: index < 35 ? "A" : "B" }));
        edges.push(link(`s${index - 1}`, code), link(code, `s${index}`));
      } else if (index > 0) edges.push(link(`s${index - 1}`, `s${index}`));
    }
    autoLayout(nodes, edges);
    const steps = nodes.filter((entry) => entry.type === "process");
    const code = nodes.filter((entry) => entry.type === "channelOperator");
    const stepsEnd = Math.max(...steps.map((entry) => entry.position.y + estimatedSize(entry).height));
    for (const entry of code) expect(entry.position.y).toBeGreaterThan(stepsEnd);
    // Steps still in order of what comes before, through the code.
    expect(nodes.find((entry) => entry.id === "s6")?.position.x).toBeGreaterThan(nodes.find((entry) => entry.id === "s4")?.position.x ?? 0);
    for (const [index, entry] of nodes.entries()) for (const other of nodes.slice(index + 1)) expect(overlap(box(entry), box(other))).toBe(false);
  });

  it("keeps channel code among the steps in a small workflow", () => {
    const nodes = [node("a"), node("c", "channelOperator"), node("b")];
    autoLayout(nodes, [link("a", "c"), link("c", "b")]);
    expect(nodes[1].position.x).toBeGreaterThan(nodes[0].position.x);
    expect(nodes[2].position.x).toBeGreaterThan(nodes[1].position.x);
  });

  it("puts steps in columns by how many steps come before, notes above", () => {
    const nodes = [node("a"), node("b"), node("c"), node("n", "note")];
    autoLayout(nodes, [link("a", "b"), link("a", "c")]);
    const [a, b, c, note] = nodes;
    expect(a.position).toEqual({ x: 0, y: 0 });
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

  it("goes on in another column where one would be much taller than the layout is wide", () => {
    const nodes = Array.from({ length: 60 }, (_, index) => node(`n${index}`));
    autoLayout(nodes, []);
    const columns = new Set(nodes.map((entry) => entry.position.x));
    expect(columns.size).toBeGreaterThan(1);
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

  it("sizes a node by its longest line of text, and a branch by its conditions", () => {
    expect(estimatedSize(node("op", "operator", 0, 0, { subtitle: "channel.from → map → ".repeat(4) })).width).toBeGreaterThan(400);
    const short = estimatedSize(node("if", "branch", 0, 0, { conditions: ["a"] }));
    const long = estimatedSize(node("if", "branch", 0, 0, { conditions: ["params.a && params.b ".repeat(6)] }));
    expect(short.width).toBe(256);
    expect(long.height).toBeGreaterThan(short.height);
  });

  it("lays a long pipeline out in bands, about as wide as a screen, without overlaps", () => {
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
    const width = Math.max(...boxes.map((entry) => entry.x + entry.width));
    const height = Math.max(...boxes.map((entry) => entry.y + entry.height));
    expect(width / height).toBeGreaterThan(0.8);
    expect(width / height).toBeLessThan(4);
  });

  it("keeps placed nodes and doesn't put others on them", () => {
    const nodes = [node("placed", "process", 0, 0), node("new")];
    autoLayout(nodes, [], new Set(["placed"]));
    expect(nodes[0].position).toEqual({ x: 0, y: 0 });
    expect(nodes[1].position).toEqual({ x: 0, y: 150 });
  });
});
