import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Header from "./Header";

vi.mock("../common", () => ({ ProcessDropdown: () => <p>the menu</p> }));

describe("the add-node menu", () => {
  afterEach(() => document.querySelector("[aria-modal]")?.remove());

  it("closes with Escape and gives the focus back to its button", () => {
    render(<Header onProcessSelect={() => {}} />);
    const button = screen.getByRole("button", { name: "Add node" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByText("the menu")).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
  });

  it("closes before a node's panel that is open", () => {
    render(<Header onProcessSelect={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Add node" }));
    const panel = document.createElement("div");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("data-floating-panel", "");
    document.body.append(panel);
    const closesPanel = vi.fn();
    document.addEventListener("keydown", closesPanel);
    fireEvent.keyDown(document.body, { key: "Escape" });
    document.removeEventListener("keydown", closesPanel);
    panel.remove();
    expect(screen.queryByText("the menu")).toBeNull();
    expect(closesPanel).not.toHaveBeenCalled();
  });

  it("stays while Escape closes a dialog opened from it", () => {
    render(<Header onProcessSelect={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Add node" }));
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByText("the menu")).not.toBeNull();
  });
});
