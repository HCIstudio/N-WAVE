include { COUNT } from '../../../modules/local/steps'

// Called twice, under two names.
workflow QC {
    take:
    files

    main:
    COUNT(files)

    emit:
    counts = COUNT.out.counts
}
