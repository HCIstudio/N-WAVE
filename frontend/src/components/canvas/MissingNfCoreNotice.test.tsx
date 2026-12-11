import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { NodePackImportOptions } from "../../api/nodePacks";

const importPackNodes = vi.fn();
vi.mock("../../api/nodePacks", () => ({
  importPackNodes: (...args: unknown[]) => importPackNodes(...args),
}));

const { default: MissingNfCoreNotice } = await import("./MissingNfCoreNotice");
const { default: InstallComponentsDialog } = await import("./InstallComponentsDialog");
const { useNfCoreInstall } = await import("../../pages/workflow/useNfCoreInstall");

/** The notice and the dialog over one install, as on the workflow page. */
const Harness: React.FC<{ initial: string[]; onInstalled?: () => void }> = ({ initial, onInstalled = () => {} }) => {
  const [components, setComponents] = useState(initial);
  const [open, setOpen] = useState(true);
  const install = useNfCoreInstall(components, () => {
    onInstalled();
    setComponents((current) => current.filter((id) => id === "nf-core/broken"));
  });
  return (
    <>
      <MissingNfCoreNotice install={install} />
      <InstallComponentsDialog need={open ? { kind: "run" } : null} install={install} onClose={() => setOpen(false)} />
    </>
  );
};

describe("MissingNfCoreNotice", () => {
  it("shows what it installs and can be cancelled", async () => {
    let options: NodePackImportOptions = {};
    let finish: () => void = () => {};
    importPackNodes.mockImplementation(
      (_nodes: unknown, _missing: unknown, given: NodePackImportOptions) =>
        new Promise((resolve) => {
          options = given;
          given.onInstalling?.("nf-core/fastqc", 1, 2);
          finish = () => resolve({ saved: [], installedComponents: [], failures: [], cancelled: true });
        }),
    );
    const onInstalled = vi.fn();
    render(<MissingNfCoreNoticeAlone components={["nf-core/fastqc", "nf-core/multiqc"]} onInstalled={onInstalled} />);
    fireEvent.click(screen.getByRole("button", { name: "Install them" }));
    expect(await screen.findByText("Installing nf-core/fastqc (1 of 2)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(options.signal?.aborted).toBe(true);
    await act(async () => finish());
    expect(screen.getByRole("region", { name: "Missing nf-core components" }).textContent).toContain(
      "Installing was cancelled",
    );
    expect(screen.getByRole("button", { name: "Install them" })).toBeTruthy();
    expect(onInstalled).toHaveBeenCalled();
  });

  it("says what failed and offers to try again, in a dialog that can be closed", async () => {
    importPackNodes.mockResolvedValue({
      saved: [],
      installedComponents: ["nf-core/fastqc"],
      failures: ["nf-core/broken: could not be installed"],
    });
    render(<Harness initial={["nf-core/broken", "nf-core/fastqc"]} />);
    const dialog = screen.getByRole("dialog", { name: "Install nf-core components?" });
    expect(dialog.textContent).toContain("can't run until");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Install them" })[1]);
    });
    expect(screen.getAllByRole("alert")[0].textContent).toContain("nf-core/broken wasn't installed: could not be installed");
    expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // The notice (in the workflow check) still offers it.
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("closes the dialog by itself once everything is installed", async () => {
    importPackNodes.mockResolvedValue({ saved: [], installedComponents: ["nf-core/fastqc"], failures: [] });
    render(<Harness initial={["nf-core/fastqc"]} />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Install it" })[1]);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

const MissingNfCoreNoticeAlone: React.FC<{ components: string[]; onInstalled: () => void }> = ({
  components,
  onInstalled,
}) => <MissingNfCoreNotice install={useNfCoreInstall(components, onInstalled)} />;
