// Tool versions collected a line at a time, after each step, as pipelines do:
// one node collects them, written back as one mix. The `if` that adds to
// them stays an if.
params.reads = 'reads/*.fastq'
params.trim = true

process FASTQC {
    input:
    path reads

    output:
    path 'fastqc.html', emit: html
    path 'versions.yml', emit: versions

    script:
    "touch fastqc.html versions.yml"
}

process TRIM {
    input:
    path reads

    output:
    path 'trimmed.fastq', emit: reads
    path 'versions.yml', emit: versions

    script:
    "cp ${reads} trimmed.fastq; touch versions.yml"
}

process ALIGN {
    input:
    path reads

    output:
    path 'aligned.bam', emit: bam
    path 'versions.yml', emit: versions

    script:
    "touch aligned.bam versions.yml"
}

process REPORT {
    input:
    path versions

    output:
    path 'versions.txt'

    script:
    "cat ${versions} > versions.txt"
}

workflow {
    ch_versions = channel.empty()
    ch_reads = channel.fromPath(params.reads)

    FASTQC(ch_reads)
    ch_versions = ch_versions.mix(FASTQC.out.versions)

    if (params.trim) {
        TRIM(ch_reads)
        ch_versions = ch_versions.mix(TRIM.out.versions)
    }

    ALIGN(ch_reads)
    ch_versions = ch_versions.mix(ALIGN.out.versions.first())

    REPORT(ch_versions.collect())
}
