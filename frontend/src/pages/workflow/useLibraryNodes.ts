// Register installed nf-core modules and custom nodes, so saved workflows
// that use them generate code without opening the node menu.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Node } from "@xyflow/react";
import { migrateLegacyCustomNodes, refreshCustomNodes } from "../../api/customNodes";
import { refreshInstalledNfCoreNodes, registerProjectNfCoreNodes } from "../../api/nfcore";
import type { NodeData } from "../../components/nodes/BaseNode";
import { getMissingNfCoreComponents, projectOwnComponents } from "../../registry/nfcore/missingComponents";
import { unregisterDynamicNodeDefinitions } from "../../registry/nodeDefinitions";

export const useLibraryNodes = (nodes: Node<NodeData>[]) => {
  // Bumped when installed nf-core nodes are (re)loaded into the registry.
  const [nfCoreRegistryVersion, setNfCoreRegistryVersion] = useState(0);

  const reloadInstalledNfCore = useCallback(() => {
    refreshInstalledNfCoreNodes()
      .catch(() => 0)
      .finally(() => setNfCoreRegistryVersion((version) => version + 1));
  }, []);

  // nf-core components the canvas uses but that aren't installed; known
  // only once the installed ones were loaded.
  const missing = useMemo(
    () => (nfCoreRegistryVersion > 0 ? getMissingNfCoreComponents(nodes) : []),
    [nodes, nfCoreRegistryVersion],
  );

  // An imported project's own copies need no install: their nodes get what they are from the catalog.
  const own = useMemo(() => projectOwnComponents(nodes, missing), [nodes, missing]);
  const [ownFailed, setOwnFailed] = useState<string | null>(null);
  const ownKey = own.join(" ");
  const registered = useRef(new Set<string>());
  const closed = useRef(false);
  useEffect(() => {
    if (!ownKey) return;
    let left = false;
    registerProjectNfCoreNodes(ownKey.split(" "))
      .then((ids) => {
        for (const id of ids) registered.current.add(id);
        if (closed.current) unregisterDynamicNodeDefinitions(ids);
        if (left) return;
        // One the catalog doesn't have would be asked for again and again.
        if (ids.length < ownKey.split(" ").length) setOwnFailed(ownKey);
        setNfCoreRegistryVersion((version) => version + 1);
      })
      .catch(() => {
        if (!left) setOwnFailed(ownKey);
      });
    return () => {
      left = true;
    };
  }, [ownKey]);
  // Other workflows don't have them.
  useEffect(() => {
    const ids = registered.current;
    closed.current = false;
    return () => {
      closed.current = true;
      unregisterDynamicNodeDefinitions(Array.from(ids));
    };
  }, []);
  const missingNfCoreComponents = useMemo(
    () => (ownKey && ownFailed !== ownKey ? missing.filter((id) => !own.includes(id)) : missing),
    [missing, own, ownKey, ownFailed],
  );

  useEffect(() => {
    reloadInstalledNfCore();
    migrateLegacyCustomNodes()
      .catch(() => 0)
      .finally(() => {
        refreshCustomNodes().catch(() => 0);
      });
  }, [reloadInstalledNfCore]);

  return { missingNfCoreComponents, reloadInstalledNfCore };
};
