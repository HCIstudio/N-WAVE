// The settings an imported project's config gives a step that N-WAVE can't
// take into the step (closures, `task.attempt`): shown as written, read-only.
// Runs and the export use the project's config as written, so they apply.

import type React from "react";
import type { NodeData } from "../../nodes/BaseNode";

const ProjectConfigSettings: React.FC<{ data: NodeData }> = ({ data }) => {
  const settings = (data as Record<string, unknown>).projectConfigSettings;
  if (!Array.isArray(settings) || settings.length === 0) return null;
  return (
    <section aria-label="Settings from the project's config" className="space-y-1">
      <h4 className="text-sm font-medium text-text">Settings from the project&apos;s config</h4>
      <p className="text-xs text-text-light">
        Runs and the export use these as the project wrote them. A setting changed above is written as your value.
      </p>
      <pre className="overflow-x-auto rounded-md border border-accent bg-background/60 p-2 font-mono text-xs text-text">
        {settings.map(String).join("\n")}
      </pre>
    </section>
  );
};

export default ProjectConfigSettings;
