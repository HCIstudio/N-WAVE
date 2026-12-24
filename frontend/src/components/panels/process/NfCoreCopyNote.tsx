// Which version of an nf-core component an imported step runs: the
// project's own copy (the version it pins, its patches in place), or
// N-WAVE's catalog version in a project that can't run as written.

import type React from "react";
import type { NodeData } from "../../nodes/BaseNode";

const NfCoreCopyNote: React.FC<{ data: NodeData }> = ({ data }) => {
  const copy = (data as Record<string, unknown>).nfcoreCopy;
  const dir = (data as Record<string, unknown>).nfcoreCopyDir;
  const asWritten = (data as Record<string, unknown>).nfcoreAsWritten === true;
  if (copy !== "project" && copy !== "catalog") return null;
  return (
    <p data-nfcore-copy={copy} className="mt-1 text-xs text-text-light">
      {copy === "project" || asWritten ? (
        <>
          Runs the imported project&apos;s own copy{typeof dir === "string" && <> (<code>{dir}</code>)</>}: the version it
          pins, with its patches. The export keeps it.
          {asWritten && " The settings here are of N-WAVE's catalog version, which has other inputs or outputs."}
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
