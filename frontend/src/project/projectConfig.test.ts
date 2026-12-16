import { describe, expect, it } from "vitest";
import { configIncludes, configParameters, configProfiles, isTestConfig, resolvedConfig, schemaParameters } from "./projectConfig";

describe("projectConfig", () => {
  const known = (paths: string[]) => (path: string) => paths.includes(path);

  it("lists what a config includes: plain, under a profile, chosen by a condition", () => {
    const text = [
      "includeConfig 'conf/base.config'",
      "profiles {",
      "    test { includeConfig 'conf/test.config' }",
      "}",
      "includeConfig !params.igenomes_ignore ? 'conf/igenomes.config' : 'conf/igenomes_ignored.config'",
      "includeConfig params.custom_config_base ? \"${params.custom_config_base}/nfcore_custom.config\" : '/dev/null'",
    ].join("\n");
    const includes = configIncludes(text, "nextflow.config", known(["conf/base.config", "conf/test.config", "conf/igenomes.config", "conf/igenomes_ignored.config"]));
    expect(includes).toEqual([
      { paths: ["conf/base.config"], profile: undefined, conditional: false },
      { paths: ["conf/test.config"], profile: "test", conditional: false },
      { paths: ["conf/igenomes.config", "conf/igenomes_ignored.config"], profile: undefined, conditional: true },
      { paths: [], profile: undefined, conditional: true },
    ]);
  });

  it("resolves a path from the including file's folder, and never one outside the project", () => {
    expect(configIncludes("includeConfig '../shared.config'", "conf/a.config", known(["shared.config"]))[0].paths).toEqual(["shared.config"]);
    expect(configIncludes("includeConfig '../../x.config'", "conf/a.config", () => true)).toEqual([]);
  });

  it("puts included files in place, nested, and stops at a cycle", () => {
    const config = resolvedConfig({
      "nextflow.config": "a = 1\nincludeConfig 'conf/b.config'\nz = 26",
      "conf/b.config": "b = 2\nincludeConfig 'c.config'",
      "conf/c.config": "c = 3\nincludeConfig '../nextflow.config'",
    });
    expect(config.indexOf("a = 1")).toBeLessThan(config.indexOf("b = 2"));
    expect(config.indexOf("c = 3")).toBeLessThan(config.indexOf("z = 26"));
    expect(config.match(/a = 1/g)).toHaveLength(1);
  });

  it("reads the parameters a config sets, not those of a profile", () => {
    const text = `params {
    input = null   // a samplesheet
    genomes = [
        GRCh38: [ fasta: 'x' ]
    ]
    skip_qc = false
}
params.extra = 'yes'
profiles {
    test { params.input = 'test.csv' }
}
`;
    expect(configParameters(text, "nextflow.config")).toEqual([
      { name: "extra", value: "'yes'", file: "nextflow.config" },
      { name: "input", value: "null", file: "nextflow.config" },
      { name: "genomes", value: "[…]", file: "nextflow.config" },
      { name: "skip_qc", value: "false", file: "nextflow.config" },
    ]);
  });

  it("lists the profiles", () => {
    expect(configProfiles("profiles {\n  docker { docker.enabled = true }\n  test {\n    includeConfig 'conf/test.config'\n  }\n}\n")).toEqual(["docker", "test"]);
  });

  it("reads the descriptions of nextflow_schema.json, in either layout", () => {
    const schema = schemaParameters(
      JSON.stringify({
        $defs: { input_output_options: { properties: { input: { type: "string", description: "The samplesheet." } } } },
        definitions: { other: { properties: { skip_qc: { type: "boolean", default: false } } } },
      }),
    );
    expect(schema.get("input")).toEqual({ description: "The samplesheet.", type: "string", defaultValue: undefined });
    expect(schema.get("skip_qc")?.defaultValue).toBe("false");
    expect(schemaParameters("not json").size).toBe(0);
  });

  it("tells nf-test configs apart", () => {
    expect(isTestConfig("nf-test.config")).toBe(true);
    expect(isTestConfig("subworkflows/local/x/tests/nextflow.config")).toBe(true);
    expect(isTestConfig("conf/test.config")).toBe(false);
  });
});
