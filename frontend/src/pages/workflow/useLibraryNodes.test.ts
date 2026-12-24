import type { Node } from "@xyflow/react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NodeData } from "../../components/nodes/BaseNode";
import catalog from "../../registry/nfcore/catalog.json";
import { getNodeDefinitionByProcessType } from "../../registry/nodeDefinitions";

const get = vi.fn();
vi.mock("../../api", () => ({ default: { get: (...args: unknown[]) => get(...args) }, isDemoMode: false }));
vi.mock("../../api/customNodes", () => ({ migrateLegacyCustomNodes: async () => 0, refreshCustomNodes: async () => 0 }));

const { useLibraryNodes } = await import("./useLibraryNodes");

const node = (id: string, component: string, processType: string, own: boolean): Node<NodeData> => ({
  id,
  type: "process",
  position: { x: 0, y: 0 },
  data: { label: id, icon: "", processType, nwaveNfCoreModuleId: component, ...(own ? { nfcoreCopyDir: component } : {}) } as unknown as NodeData,
});
const PLUGIN = "nfcore_subworkflow_utils_nfschema_plugin";
const plugin = node("a", "nf-core/subworkflows/utils_nfschema_plugin", PLUGIN, true);
const fastqc = node("b", "nf-core/fastqc", "nfcore_fastqc", false);

describe("useLibraryNodes", () => {
  beforeEach(() => {
    get.mockReset();
    get.mockImplementation(async (url: string) => ({ data: url === "/nfcore/catalog" ? catalog : { installed: [] } }));
  });

  it("asks to install only what the imported project has no copy of", async () => {
    const nodes = [plugin, fastqc];
    const { result, unmount } = renderHook(() => useLibraryNodes(nodes));
    await waitFor(() => expect(getNodeDefinitionByProcessType(PLUGIN)).toBeDefined());
    expect(result.current.missingNfCoreComponents).toEqual(["nf-core/fastqc"]);
    // Not offered for other workflows, and gone with this one.
    expect(getNodeDefinitionByProcessType(PLUGIN)?.hiddenFromPalette).toBe(true);
    unmount();
    expect(getNodeDefinitionByProcessType(PLUGIN)).toBeUndefined();
  });

  it("asks for all of them when the catalog can't be loaded", async () => {
    get.mockImplementation(async (url: string) => {
      if (url === "/nfcore/catalog") throw new Error("offline");
      return { data: { installed: [] } };
    });
    const nodes = [plugin, fastqc];
    const { result } = renderHook(() => useLibraryNodes(nodes));
    await waitFor(() => expect(result.current.missingNfCoreComponents).toHaveLength(2));
    await act(async () => {});
  });
});
