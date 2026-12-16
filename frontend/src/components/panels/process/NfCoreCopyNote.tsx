// Which version of an nf-core component an imported step runs: the
// project's own copy (the version it pins, its patches in place) or
// N-WAVE's catalog version.

import type React from "react";
import type { NodeData } from "../../nodes/BaseNode";

const NfCoreCopyNote: React.FC<{ data: NodeData }> = ({ data }) => {
  const copy = (data as Record<string, unknown>).nfcoreCopy;
  const dir = (data as Record<string, unknown>).nfcoreCopyDir;
  if (copy !== "project" && copy !== "catalog") return null;
  return (
    <p data-nfcore-copy={copy} className="mt-1 text-xs text-text-light">
      {copy === "project" ? (
        <>
          Runs the imported project&apos;s own copy{typeof dir === "string" && <> (<code>{dir}</code>)</>}: the version it
          pins, with its patches. The export keeps it.
        </>
      ) : (
        <>
          Runs N-WAVE&apos;s catalog version: the project&apos;s own copy
          {typeof dir === "string" && <> (<code>{dir}</code>)</>} takes other inputs, lacks an output the workflow
          reads, or is no module.
        </>
      )}
    </p>
  );
};

export default NfCoreCopyNote;
