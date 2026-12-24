// What nf-core pipelines have and the bundled parser doesn't know: a plugin
// under another name, a class in lib/, a class inside another and one of
// Nextflow's own.
include { samplesheetToList as readSheet; validateParameters } from 'plugin/nf-schema'
include { paramsSummaryLog } from 'plugin/nf-schema'

def asJson(value) {
    def options = new groovy.json.JsonGenerator.Options().excludeNulls()
    return options.build().toJson(value)
}

process CHECK {
    input:
    val sample

    output:
    val sample

    exec:
    if (!sample) throw new nextflow.exception.ProcessFailedException("No sample")
}

process ALIGN {
    input:
    val sample

    output:
    stdout

    script:
    """
    echo ${sample} ${task.ext.LABEL}
    """
}

workflow {
    validateParameters()
    log.info(paramsSummaryLog(workflow))
    CHECK(channel.fromList(readSheet(params.input, "schema.json")))
    if (Checks.paired(params)) {
        ALIGN(CHECK.out)
    }
}
