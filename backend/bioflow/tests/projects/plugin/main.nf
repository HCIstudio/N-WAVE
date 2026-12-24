// Includes a plugin, which the parser would look up on the network.
include { samplesheetToList } from 'plugin/nf-schema'

process A {
    input:
    val x

    output:
    stdout

    script:
    "echo ${x}"
}

workflow {
    A(channel.fromList(samplesheetToList(params.input, "schema.json")))
}
