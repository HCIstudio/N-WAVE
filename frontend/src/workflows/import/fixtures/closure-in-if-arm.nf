// Closures an arm defines and reads later in the same arm: written back under
// their own names, so the code that reads them still finds them.
params.reads = 'reads/*.fastq'
params.qc = true

process QC {
    input:
    path reads

    output:
    path '*.txt', emit: reports

    script:
    "touch ${reads}.txt"
}

workflow {
    ch_reads = channel.fromPath(params.reads)
    if (params.qc) {
        // Keeps only the reports
        def keep = { f -> f.name.endsWith('.txt') }
        def pick = { files -> files.findAll(keep) }
        QC(ch_reads)
        ch_reports = QC.out.reports.collect().map(pick)
        ch_reports.view()
    }
}
