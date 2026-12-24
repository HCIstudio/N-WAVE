import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Panel from "./Panel";

/** The window is 1024 × 768 (jsdom); a run panel at the bottom right. */
const withRunPanel = (rect: { left: number; top: number }) => {
  const run = document.createElement("section");
  run.setAttribute("data-run-panel", "");
  run.getBoundingClientRect = () => new DOMRect(rect.left, rect.top, 1008 - rect.left, 700 - rect.top);
  document.body.append(run);
};
const opened = () => {
  render(
    <Panel title="Settings" panelId="n1" onClose={vi.fn()} initialSize={{ width: 400, height: 400 }}>
      <p>Inside</p>
    </Panel>,
  );
  let element = screen.getByText("Inside").parentElement;
  while (element && !element.style.left) element = element.parentElement;
  return { left: element?.style.left, top: element?.style.top };
};

describe("Panel", () => {
  afterEach(() => {
    for (const run of document.querySelectorAll("[data-run-panel]")) run.remove();
  });

  it("opens from the middle of the window", () => {
    expect(opened()).toEqual({ left: "512px", top: "60px" });
  });

  it("opens beside the open run panel, not under it", () => {
    withRunPanel({ left: 500, top: 300 });
    expect(opened()).toEqual({ left: "88px", top: "60px" });
  });

  it("stays in the window where there is no room beside it, and where it isn't covered", () => {
    withRunPanel({ left: 200, top: 300 });
    expect(opened().left).toBe("8px");
    document.body.innerHTML = "";
    withRunPanel({ left: 500, top: 600 });
    expect(opened().left).toBe("512px");
  });
});
