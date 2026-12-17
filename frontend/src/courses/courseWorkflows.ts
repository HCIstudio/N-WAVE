// The workflows courses start from, imported from Nextflow when the course
// starts: one whose second step fails (When a run fails), one with a choice
// between two aligners (Read a workflow's structure), and one with two aligners
// and no choice yet (Choices in a workflow).

/** Two steps; SHOUT has a typo (`trr` for `tr`), a program that doesn't exist. */
export const FAILING_SCRIPT = `process SAY_HELLO {
    output:
    path 'greeting.txt'

    script:
    """
    echo 'Hello from N-WAVE' > greeting.txt
    """
}

process SHOUT {
    input:
    path greeting

    output:
    path 'shout.txt'

    script:
    """
    trr a-z A-Z < \${greeting} > shout.txt
    """
}

workflow {
    SAY_HELLO()
    SHOUT(SAY_HELLO.out)
}
`;

/**
 * Trimming, a check, one of two aligners (by params.aligner) and a report of
 * whichever ran: the way nf-core pipelines choose a tool (a channel set in
 * each arm of an if/else). It imports as a Branch node with the aligners in it.
 */
export const STRUCTURE_SCRIPT = `params.aligner = 'star'

process TRIM {
    output:
    path 'trimmed.txt'

    script:
    """
    echo 'ACGT' > trimmed.txt
    """
}

process QC {
    input:
    path reads

    output:
    path 'qc.txt'

    script:
    """
    wc -c < \${reads} > qc.txt
    """
}

process ALIGN_STAR {
    input:
    path reads

    output:
    path 'aligned.txt'

    script:
    """
    echo 'star' > aligned.txt
    """
}

process ALIGN_HISAT {
    input:
    path reads

    output:
    path 'aligned.txt'

    script:
    """
    echo 'hisat2' > aligned.txt
    """
}

process REPORT {
    input:
    path aligned
    path qc

    output:
    path 'report.txt'

    script:
    """
    cat \${aligned} \${qc} > report.txt
    """
}

workflow {
    TRIM()
    QC(TRIM.out)
    ch_aligned = channel.empty()
    if (params.aligner == 'star') {
        ALIGN_STAR(TRIM.out)
        ch_aligned = ALIGN_STAR.out
    } else {
        ALIGN_HISAT(TRIM.out)
        ch_aligned = ALIGN_HISAT.out
    }
    REPORT(ch_aligned, QC.out)
}
`;

/**
 * Two aligners after TRIM, both mixed into REPORT, which then runs for each.
 * The course Choices in a workflow puts them in a Branch, so one runs.
 */
export const BRANCHES_SCRIPT = `params.aligner = 'star'

process TRIM {
    output:
    path 'trimmed.txt'

    script:
    """
    echo 'ACGT' > trimmed.txt
    """
}

process ALIGN_STAR {
    input:
    path reads

    output:
    path 'aligned.txt'

    script:
    """
    echo 'star' > aligned.txt
    """
}

process ALIGN_HISAT {
    input:
    path reads

    output:
    path 'aligned.txt'

    script:
    """
    echo 'hisat2' > aligned.txt
    """
}

process REPORT {
    input:
    path aligned

    output:
    path 'report.txt'

    script:
    """
    cat \${aligned} > report.txt
    """
}

workflow {
    TRIM()
    ALIGN_STAR(TRIM.out)
    ALIGN_HISAT(TRIM.out)
    REPORT(ALIGN_STAR.out.mix(ALIGN_HISAT.out))
}
`;

/**
 * Four samples, each made, then counted, then summed up in one report:
 * counting works hard on every line it reads, so it sets the runtime (the
 * course Run Insight).
 */
export const INSIGHT_SCRIPT = `// Four samples: each is made, then counted, then all are summed up in one
// report. Counting reads each sample line by line and works hard on it, so
// it is the step that sets the runtime: the course Run Insight points at it.
// Each step runs in a container of its own, as nf-core's do: the I/O
// monitor tells steps apart by their containers.

params.samples = 4

process MAKE_SAMPLE {
    container 'ubuntu:24.04'

    input:
    val id

    output:
    path "sample_\${id}.txt"

    script:
    """
    for i in \\$(seq 1 200000); do echo "read_\\\${i} ACGTACGTTGCAACGTACGTTGCAACGT"; done > sample_\${id}.txt
    """
}

process COUNT_BASES {
    container 'ubuntu:24.04'

    input:
    path sample

    output:
    path "\${sample.baseName}.counts"

    script:
    """
    awk '{ for (r = 0; r < 40; r++) for (i = 1; i <= length(\\$2); i++) n[substr(\\$2, i, 1)]++ } END { for (b in n) print b, n[b] / 40 }' \${sample} > \${sample.baseName}.counts
    """
}

process REPORT {
    container 'ubuntu:24.04'

    input:
    path counts

    output:
    path 'report.txt'

    script:
    """
    cat \${counts} | awk '{ n[\\$1] += \\$2 } END { for (b in n) print b, n[b] }' | sort > report.txt
    """
}

workflow {
    samples = Channel.of(1..params.samples)
    MAKE_SAMPLE(samples)
    COUNT_BASES(MAKE_SAMPLE.out)
    REPORT(COUNT_BASES.out.collect())
}
`;

/**
 * Greetings, with what the course Beside the flow shows in the Project panel:
 * parameters (two set as values, one in code), code outside the flow (a log
 * line after the steps, onComplete), and the project's files: a bin/ script
 * GREET runs, a lib/ class the log line calls, the assets/ file of names.
 */
export const PROJECT_SCRIPT = `params.greeting = 'Hello'
params.shout = false
params.names = "\${projectDir}/assets/names.txt"

process GREET {
    input:
    val name

    output:
    stdout

    script:
    """
    greet.sh '\${params.greeting}' '\${name}'
    """
}

process LOUD {
    input:
    val text

    output:
    stdout

    script:
    """
    if [ '\${params.shout}' = 'true' ]; then echo '\${text}' | tr a-z A-Z; else echo '\${text}'; fi
    """
}

workflow {
    ch_names = channel.fromPath(params.names).splitText().map { line -> line.trim() }
    GREET(ch_names)
    LOUD(GREET.out)
    Banner.print(params.greeting)
}

workflow.onComplete {
    log.info "Greeted everyone"
}
`;

/** The project files of PROJECT_SCRIPT, by path. */
export const PROJECT_FILES: Record<string, string> = {
  "bin/greet.sh": "#!/usr/bin/env bash\necho \"$1, $2!\"\n",
  "lib/Banner.groovy": "class Banner {\n    static void print(String greeting) {\n        println \"== ${greeting} ==\"\n    }\n}\n",
  "assets/names.txt": "Ada\nGrace\nKatherine\n",
  "nextflow.config":
    "params {\n    greeting = 'Hello'\n    shout    = false\n    outdir   = 'results'\n}\n\nincludeConfig 'conf/base.config'\n\nprofiles {\n    test { includeConfig 'conf/test.config' }\n}\n",
  "conf/base.config": "process {\n    cpus   = 1\n    memory = '1.GB'\n}\n",
  "conf/test.config": "params {\n    greeting = 'Hi'\n}\n",
};
