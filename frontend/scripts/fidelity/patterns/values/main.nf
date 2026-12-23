#!/usr/bin/env nextflow
// Patterns the import has to show and export as the code has them (fidelity checks, #403 and #407).

include { PREP                          } from './subworkflows/local/prep'
include { QC as QC_RAW; QC as QC_TRIMMED } from './subworkflows/local/qc'
include { ALIGN; DEDUP; FILTER; STATS   } from './modules/local/steps'

params.input     = "${projectDir}/data/*.txt"
params.skip_trim = false
params.dedup     = true
params.filter    = true
params.mapping   = [status: 'strict']
params.mode      = null
params.outdir    = 'results'

workflow {
    ch_reads = channel.fromPath(params.input)
    QC_RAW(ch_reads)
    PREP(ch_reads, params.skip_trim, params.mapping)

    // Set in if blocks one after another: each block that runs takes over from the one before.
    ALIGN(PREP.out.reads)
    ch_bam = ALIGN.out.bam
    if (params.dedup) {
        DEDUP(ch_bam)
        ch_bam = DEDUP.out.bam
    }
    if (params.filter) {
        FILTER(ch_bam)
        ch_bam = FILTER.out.bam
    }

    // A step's setting from a variable set in several places.
    def mode = 'fast'
    if (params.mode) {
        mode = params.mode
    } else if (params.dedup) {
        mode = 'careful'
    }
    STATS(ch_bam, mode)
    QC_TRIMMED(STATS.out.txt)
}
