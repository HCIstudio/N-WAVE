/** Nextflow's error line; a download's message may stand in front of it on the same line. */
const ERROR_LINE = /^.*?\[ERROR\]\s*(?:ERROR ~\s*)?|^ERROR ~\s*/;

/**
 * One line that says why a Nextflow run failed, for the run history.
 *
 * Nextflow reports a failure as `ERROR ~ <what>`, often followed by
 * `Caused by:` and the cause. A workflow's own `error()` prints only its
 * message, as the last line. Newer versions put `[ERROR]` in front of both.
 * Parameters nf-schema finds invalid are listed below the error, as `* <what>`.
 */
export const summarizeFailure = (output: string): string | undefined => {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const errorAt = lines.findIndex((line) => ERROR_LINE.test(line));
  let summary: string | undefined;
  if (errorAt >= 0) {
    summary = (lines[errorAt] ?? "").replace(ERROR_LINE, "");
    const causeAt = lines.indexOf("Caused by:", errorAt);
    if (causeAt >= 0 && lines[causeAt + 1]) {
      summary = `${summary}: ${lines[causeAt + 1]}`;
    }
    if (/^Validation of /.test(summary)) {
      const invalid = lines.slice(errorAt + 1).filter((line) => line.startsWith("* "));
      if (invalid.length > 0) summary = `${summary} ${invalid.map((line) => line.slice(2)).join("; ")}`;
    }
  } else {
    summary = lines.pop();
  }
  return summary?.slice(0, 300) || undefined;
};
