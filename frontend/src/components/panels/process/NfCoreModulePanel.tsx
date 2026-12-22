import NfCoreCopyNote from "./NfCoreCopyNote";
import ProjectConfigSettings from "./ProjectConfigSettings";
import React, { useState, useId } from "react";
import type { Node } from "@xyflow/react";
import type { NodeData } from "../../nodes/BaseNode";
import { MemoryInput, TimeInput } from "../../common/forms";
import type { NfCoreValueInput } from "../../../registry/nfcore/inputChannels";
import NfCoreValueInputs from "./NfCoreValueInputs";
import SaveOutputsToggle from "./SaveOutputsToggle";
import Term from "../../common/ui/Term";

interface NfCoreModulePanelProps {
  node: Node<NodeData>;
  onSave: (nodeId: string, data: Partial<NodeData>) => void;
}

const NfCoreModulePanel: React.FC<NfCoreModulePanelProps> = ({
  node,
  onSave,
}) => {
  // Prefix for label/input id pairs, unique per component instance.
  const fieldId = useId();
  const supportsExtArgs = Boolean(node.data.nwaveNfCoreSupportsExtArgs);
  const supportsResources = node.data.nwaveNfCoreSupportsResources !== false;
  const extArgNames = Array.isArray(node.data.nwaveNfCoreExtArgNames)
    ? node.data.nwaveNfCoreExtArgNames
    : [];
  const argumentReferences = Array.isArray(
    node.data.nwaveNfCoreArgumentReferences
  )
    ? node.data.nwaveNfCoreArgumentReferences
    : [];
  const [extArgs, setExtArgs] = useState(node.data.nfcoreExtArgs ?? "");
  const [extPrefix, setExtPrefix] = useState(node.data.nfcoreExtPrefix ?? "");
  const [cpus, setCpus] = useState(node.data.cpus ?? 1);
  const [memory, setMemory] = useState(node.data.memory ?? "2.GB");
  const [timeLimit, setTimeLimit] = useState(node.data.timeLimit ?? "2.h");
  const [overrideResources, setOverrideResources] = useState(
    Boolean(node.data.overrideResources)
  );
  // A value input with a port of its own (an imported pipeline gives it a channel) is set by its connection.
  const ports = new Set((node.data.inputs ?? []).map((input) => input.name));
  const valueInputs: NfCoreValueInput[] = (Array.isArray(node.data.nfcoreValueInputs) ? node.data.nfcoreValueInputs : []).filter(
    (input: NfCoreValueInput) => !ports.has(input.name),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: node.data is only read to compare; saving changes it.
  React.useEffect(() => {
    const next: Partial<NodeData> = {
      nfcoreExtArgs: supportsExtArgs ? extArgs : undefined,
      nfcoreExtPrefix: extPrefix.trim() ? extPrefix : undefined,
      overrideResources: supportsResources ? overrideResources : false,
      cpus: supportsResources && overrideResources ? cpus : undefined,
      memory: supportsResources && overrideResources ? memory : undefined,
      timeLimit:
        supportsResources && overrideResources ? timeLimit : undefined,
      subtitle: node.data.nwaveNfCoreNeedsReview
        ? "nf-core module - review adapter"
        : "nf-core module",
    };
    // Save only real changes: opening the panel mustn't edit the node (a
    // read-only example would be copied).
    // "", false and missing all mean "not set".
    const unset = (value: unknown) =>
      value === "" || value === false || value === null ? undefined : value;
    const changed = (Object.keys(next) as Array<keyof NodeData>).some(
      (key) => unset(next[key]) !== unset(node.data[key])
    );
    if (changed) onSave(node.id, next);
  }, [
    cpus,
    extArgs,
    extPrefix,
    memory,
    node.data.nwaveNfCoreNeedsReview,
    node.id,
    onSave,
    overrideResources,
    supportsExtArgs,
    supportsResources,
    timeLimit,
  ]);

  return (
    <div className="space-y-4">
      <div>
        <h3 className="flex items-center gap-1 text-lg font-semibold text-text">
          nf-core Settings <Term id="module" />
        </h3>
        <p className="mt-1 text-sm text-text-light">
          {node.data.nwaveNfCoreModuleId || "Installed nf-core module"}
        </p>
        <NfCoreCopyNote data={node.data} />
      </div>

      {node.data.nwaveNfCoreNeedsReview && (
        <div className="rounded-md border border-yellow-500/40 bg-yellow-900/20 p-3 text-sm text-yellow-100">
          This adapter was generated from module metadata and should be reviewed
          before production use.
        </div>
      )}

      {node.data.nwaveNfCoreOutdated && (
        <div className="rounded-md border border-yellow-500/40 bg-yellow-900/20 p-3 text-sm text-yellow-100">
          This module was installed from an older nf-core/modules version.
          Reinstall it from the nf-core Library to use the current input
          layout.
        </div>
      )}

      <NfCoreValueInputs
        inputs={valueInputs}
        values={node.data.nfcoreValues ?? {}}
        expressions={node.data.nfcoreExpressions as string[] | undefined}
        onChange={(nfcoreValues) => onSave(node.id, { nfcoreValues })}
      />

      {supportsExtArgs && (
        <div className="space-y-2">
          <div className="mb-1 flex items-center gap-1">
            <label htmlFor={`${fieldId}-extra-arguments`} className="block text-sm font-medium text-text">
              Extra arguments
            </label>
            <Term id="ext-args" />
          </div>
          {extArgNames.length > 0 && (
            <p className="text-xs text-text-light">
              Supported nf-core extension fields: {extArgNames.join(", ")}
            </p>
          )}
          <textarea
            id={`${fieldId}-extra-arguments`}
            value={extArgs}
            onChange={(event) => setExtArgs(event.target.value)}
            rows={4}
            className="w-full rounded-md border border-accent bg-background p-2 font-mono text-sm text-text focus:border-nextflow-green focus:ring-nextflow-green"
            placeholder="Arguments passed to task.ext.args"
          />
          {argumentReferences.length > 0 && (
            <div className="rounded-md border border-accent bg-background/60 p-2">
              <p className="text-xs font-medium text-text">
                Argument references
              </p>
              <div className="mt-1 flex flex-wrap gap-2">
                {argumentReferences.map(
                  (reference: { type?: string; url?: string }) => (
                    <a
                      key={`${reference.type}-${reference.url}`}
                      href={reference.url}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-md border border-accent px-2 py-1 text-xs text-nextflow-green hover:bg-accent"
                    >
                      {toReferenceLabel(reference.type)}
                    </a>
                  )
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <SaveOutputsToggle node={node} onSave={onSave} />

      <div className="space-y-1">
        <label
          htmlFor={`${fieldId}-output-prefix`}
          className="block text-sm font-medium text-text"
        >
          Output prefix
        </label>
        <input
          id={`${fieldId}-output-prefix`}
          value={extPrefix}
          onChange={(event) => setExtPrefix(event.target.value)}
          className="w-full rounded-md border border-accent bg-background p-2 font-mono text-sm text-text focus:border-nextflow-green focus:ring-nextflow-green"
          placeholder="Default: the sample id"
        />
        <p className="text-xs text-text-light">
          Names the output files (task.ext.prefix). Use{" "}
          <Term id="meta">{"${meta.id}"}</Term> for the sample id, e.g.{" "}
          {"${meta.id}.filtered"}.
        </p>
      </div>

      {supportsResources && (
        <div className="border-t border-accent pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-text">Resources</h4>
            <label className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={overrideResources}
                onChange={(event) => setOverrideResources(event.target.checked)}
                className="rounded-sm border-accent"
              />
              Override defaults
            </label>
          </div>

          {overrideResources && (
            <div className="space-y-3">
              <div className="flex flex-row flex-wrap gap-2">
                <div className="flex-1 min-w-[120px]">
                  <label htmlFor={`${fieldId}-cpus`} className="block text-sm font-medium text-text mb-1">
                    CPUs
                  </label>
                  <input
                    id={`${fieldId}-cpus`}
                    type="number"
                    min="1"
                    value={cpus}
                    onChange={(event) =>
                      setCpus(Number.parseInt(event.target.value, 10) || 1)
                    }
                    className="w-full p-2 border border-accent rounded-md bg-background focus:ring-2 focus:ring-nextflow-green focus:border-transparent"
                  />
                </div>
                <div className="flex-1 min-w-[120px]">
                  <label htmlFor={`${fieldId}-memory`} className="block text-sm font-medium text-text mb-1">
                    Memory
                  </label>
                  <MemoryInput
                    id={`${fieldId}-memory`} value={memory} onChange={setMemory} />
                </div>
              </div>

              <div>
                <label htmlFor={`${fieldId}-time-limit`} className="block text-sm font-medium text-text mb-1">
                  Time limit
                </label>
                <TimeInput
                  id={`${fieldId}-time-limit`} value={timeLimit} onChange={setTimeLimit} />
              </div>
            </div>
          )}
        </div>
      )}

      <ProjectConfigSettings data={node.data} />
    </div>
  );
};

const toReferenceLabel = (type?: string): string => {
  if (type === "documentation") return "Documentation";
  if (type === "tool_dev_url") return "Source";
  if (type === "homepage") return "Homepage";
  return "Reference";
};

export default NfCoreModulePanel;
