include { TRIM } from '../../../modules/local/steps'

// A channel take, a value take, a take read only by a field, and an emit set through an if block.
workflow PREP {
    take:
    reads       // channel: [ path ]
    skip_trim   // value: boolean
    mapping     // value: map

    main:
    ch_trimmed = reads
    if (!skip_trim) {
        TRIM(reads, mapping.status)
        ch_trimmed = TRIM.out.reads
    }

    emit:
    reads = ch_trimmed
}
