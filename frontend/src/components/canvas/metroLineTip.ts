// What a line of the metro map carries, said beside the pointer (MetroLayer):
// from which step to which, by which output into which input, and through
// which channel code. Built as DOM nodes (textContent only), not by React: it
// changes with every move of the pointer.

import type { Carried, MetroLine, Station } from "../../canvas/metroMap";

/** At most this many channels are listed; the rest are counted. */
const LISTED = 4;

const nameOf = (station: Station | undefined): string =>
  !station ? "?" : station.junction ? `channel code ${station.label || ""}`.trim() : station.label || "a step";

/** A channel as words: "reads → reads", through "map, join". */
export const describeCarried = (carried: Carried): string => {
  const ports = [carried.out, carried.in].filter((port): port is string => Boolean(port));
  const what = ports.length === 2 && ports[0] !== ports[1] ? `${ports[0]} → ${ports[1]}` : (ports[0] ?? "data");
  const named = carried.channel && carried.channel !== what ? `${carried.channel}: ${what}` : what;
  return carried.via.length > 0 ? `${named}, through ${carried.via.join(", ")}` : named;
};

const element = (tag: string, text: string, className?: string): HTMLElement => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
};

/** The tooltip's content for `line`. */
export const lineTip = (line: MetroLine, stations: Map<string, Station>): HTMLElement[] => {
  const nodes: HTMLElement[] = [element("p", `${nameOf(stations.get(line.from))} → ${nameOf(stations.get(line.to))}`, "font-semibold")];
  const channels = line.carries.slice(0, LISTED).map(describeCarried);
  const more = line.carries.length - LISTED;
  if (channels.length > 0) {
    const list = document.createElement("ul");
    list.className = "mt-0.5 text-text-light";
    for (const text of [...channels, ...(more > 0 ? [`and ${more} more`] : [])]) list.append(element("li", text));
    nodes.push(list);
  }
  const notes = [
    line.code && "A connection made in the code (dashed).",
    line.broadcast && !line.code && "A shared input: many steps read it, so its line is drawn as stubs at its ends.",
  ].filter((note): note is string => Boolean(note));
  for (const note of notes) nodes.push(element("p", note, "mt-0.5 text-text-light"));
  return nodes;
};
