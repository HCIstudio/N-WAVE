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

  it("keeps placed nodes and doesn't put others on them", () => {
    const nodes = [node("placed", "process", 0, 0), node("new")];
    autoLayout(nodes, [], new Set(["placed"]));
    expect(nodes[0].position).toEqual({ x: 0, y: 0 });
    expect(nodes[1].position).toEqual({ x: 0, y: 150 });
  });
});
