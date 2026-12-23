process TRIM {
    input:
    path reads
    val status

    output:
    path "${reads.baseName}.trim", emit: reads

    script:
    """
    sed "s/^/${status} /" ${reads} > ${reads.baseName}.trim
    """

    stub:
    """
    touch ${reads.baseName}.trim
    """
}

process COUNT {
    input:
    path files

    output:
    path "${files.baseName}.count", emit: counts

    script:
    """
    wc -l < ${files} > ${files.baseName}.count
    """

    stub:
    """
    touch ${files.baseName}.count
    """
}

process ALIGN {
    input:
    path reads

    output:
    path "${reads.baseName}.bam", emit: bam

    script:
    """
    sort ${reads} > ${reads.baseName}.bam
    """

    stub:
    """
    touch ${reads.baseName}.bam
    """
}

process DEDUP {
    input:
    path bam

    output:
    path "${bam.baseName}.dedup.bam", emit: bam

    script:
    """
    uniq ${bam} > ${bam.baseName}.dedup.bam
    """

    stub:
    """
    touch ${bam.baseName}.dedup.bam
    """
}

process FILTER {
    input:
    path bam

    output:
    path "${bam.baseName}.filtered.bam", emit: bam

    script:
    """
    grep -v '^\$' ${bam} > ${bam.baseName}.filtered.bam || true
    """

    stub:
    """
    touch ${bam.baseName}.filtered.bam
    """
}

process STATS {
    input:
    path bam
    val mode

    output:
    path "${bam.baseName}.txt", emit: txt

    script:
    """
    echo "${mode} \$(wc -l < ${bam})" > ${bam.baseName}.txt
    """

    stub:
    """
    touch ${bam.baseName}.txt
    """
}
