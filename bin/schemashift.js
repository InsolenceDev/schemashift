#!/usr/bin/env node
import { closeSync, openSync, readSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { compare } from '../src/compare.js'
import { maxBytes } from '../src/parse.js'
import { formatReport, shouldFail } from '../src/report.js'

const help = `Usage: schemashift BASELINE CANDIDATE [options]

Read two OpenAPI 3.0 or 3.1 YAML or JSON files. Use - once to read stdin.

  --format text|json|markdown    Report format (default text)
  --fail-on breaking|review|never
                                Default breaking. Review includes breaking.
  -h, --help                   Show help (use alone)

Exit 0 when the threshold passes, 1 for findings, 2 on invalid input.`

function load(file) {
  const fd = file === '-' ? 0 : openSync(file, 'r')
  const buffer = Buffer.alloc(maxBytes + 1)
  try {
    let size = 0
    while (size <= maxBytes) {
      const n = readSync(fd, buffer, size, buffer.length - size, null)
      if (n === 0) return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))
      size += n
    }
    throw new Error('Maximum file size is 2 MiB')
  } finally {
    if (file !== '-') closeSync(fd)
  }
}

function main() {
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      format: { type: 'string', default: 'text' },
      'fail-on': { type: 'string', default: 'breaking' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const flags = tokens.filter((token) => token.kind === 'option').map((token) => token.name)
  if (new Set(flags).size !== flags.length) throw new Error('Supply each option only once.')
  if (values.help) {
    if (tokens.length !== 1) throw new Error('Use --help on its own.')
    return console.log(help)
  }
  if (positionals.length !== 2 || positionals.every((file) => file === '-')) throw new Error(help)
  if (!['text', 'json', 'markdown'].includes(values.format))
    throw new Error('Choose --format text, json or markdown')
  if (!['breaking', 'review', 'never'].includes(values['fail-on']))
    throw new Error('Choose --fail-on breaking, review or never')
  const [baseline, candidate] = positionals.map(load)
  const names = positionals.map((file) => (file === '-' ? 'stdin' : basename(file)))
  const report = compare(baseline, candidate, names)
  process.stdout.write(formatReport(report, values.format))
  if (shouldFail(report, values['fail-on'])) process.exitCode = 1
}

try {
  main()
} catch (error) {
  console.error(
    'schemashift: ' + error.message.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' '),
  )
  process.exitCode = 2
}
