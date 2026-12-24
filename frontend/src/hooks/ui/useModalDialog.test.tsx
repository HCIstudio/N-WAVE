import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import Modal from "../../components/common/dialogs/Modal";

const Page = () => {
  const [first, setFirst] = useState(false);
  const [second, setSecond] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setFirst(true)}>
        Open
      </button>
      <button type="button">Behind</button>
      <Modal isOpen={first} onClose={() => setFirst(false)} title="First">
        <button type="button" onClick={() => setSecond(true)}>
          Ask
        </button>
      </Modal>
      <Modal isOpen={second} onClose={() => setSecond(false)} title="Second">
        <p>Sure?</p>
      </Modal>
    </>
  );
};

describe("the keyboard in a modal dialog", () => {
  it("goes in, stays in, and comes back", async () => {
    const user = userEvent.setup();
    render(<Page />);
    const opener = screen.getByRole("button", { name: "Open" });
    await user.click(opener);
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "First" }));

    // Around the dialog's two buttons, never to the page behind.
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask" }));

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("closes the dialog on top first", async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(screen.getByRole("button", { name: "Open" }));
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Second" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "First" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask" }));
  });
});
