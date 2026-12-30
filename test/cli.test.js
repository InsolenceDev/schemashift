import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const cli = (args, input = '') => {
  const result = spawnSync(process.execPath, ['bin/schemashift.js', ...args], {
    cwd,
    input,
    encoding: 'utf8',
    timeout: 10000,
  })
  if (result.error) throw result.error
  return result
}
const baseline = 'examples/base.yaml',
  proposed = 'examples/proposed.yaml'
const source = readFileSync(new URL('../examples/base.yaml', import.meta.url), 'utf8')

test('Default gate exits 1 for the sample and still writes a complete report', () => {
  const { status, stdout, stderr } = cli([baseline, proposed])
  assert.equal(status, 1)
  assert.equal(stderr, '')
  assert.match(stdout, /4 breaking, 1 to review, 3 compatible/)
  assert.match(stdout, /proposed.yaml:64/)
  assert.doesNotMatch(stdout, /examples[\\/]/)
})

test('Pipe one input, use JSON for automation, and opt out of the gate', () => {
  const { status, stdout } = cli(['-', proposed, '--format', 'json', '--fail-on', 'never'], source)
  assert.equal(status, 0)
  const report = JSON.parse(stdout)
  assert.equal(report.baseline.name, 'stdin')
  assert.equal(report.findings.length, 8)
  assert.equal(report.candidate.name, 'proposed.yaml')
})

test('The gate reports an exact int64 request limit and rejects ambiguous notation', () => {
  const change = (min) => source.replace('minimum: 1, maximum: 100', 'minimum: ' + min)
  const args = [baseline, '-', '--format', 'json']
  const { status, stdout, stderr } = cli(args, change('9223372036854775807'))
  assert.equal(status, 1)
  assert.equal(stderr, '')
  assert.match(stdout, /"value": 9223372036854775807\s*\}/)
  assert.equal(JSON.parse(stdout).counts.breaking, 1)
  const error = cli([...args, '--fail-on', 'never'], change('9.223372036854776e18'))
  assert.equal(error.status, 2)
  assert.equal(error.stdout, '')
  assert.match(error.stderr, /stdin.*Line \d+.*integer literal/)
})

test('Review-only change passes by default and fails the stricter gate', () => {
  const next = source.replace('getOrder', 'readOrder')
  assert.equal(cli([baseline, '-'], next).status, 0)
  const { status, stdout } = cli(
    [baseline, '-', '--format', 'markdown', '--fail-on', 'review'],
    next,
  )
  assert.equal(status, 1)
  assert.match(stdout, /^## Schemashift — 0 breaking, 1 to review, 0 compatible/)
})

test('Invalid syntax, invalid options, missing file and repeated stdin exit 2', () => {
  for (const args of [
    [baseline, '-', '--fail-on', 'never'],
    [baseline, proposed, '--format', 'csv'],
    ['-', '-'],
    ['missing.yaml', baseline],
    [baseline, proposed, '--fail-on', 'off'],
    [baseline, proposed, '--fail-on=breaking', '--fail-on', 'never'],
    [baseline, proposed, '--format', 'json', '--format', 'markdown'],
  ]) {
    const { status, stderr, stdout } = cli(args, 'not a document')
    assert.equal(status, 2)
    assert.equal(stdout, '')
    assert.match(stderr, /schemashift:/)
  }
})

test('Help is standalone and cannot bypass a comparison or a threshold', () => {
  for (const args of [
    [baseline, proposed, '--help'],
    ['-h', '--fail-on=breaking'],
  ]) {
    const { status, stdout, stderr } = cli(args)
    assert.equal(status, 2)
    assert.equal(stdout, '')
    assert.match(stderr, /--help/)
  }
})

test('Help and unchanged inputs succeed', () => {
  for (const option of ['--help', '-h']) {
    const { stdout, status } = cli([option])
    assert.equal(status, 0)
    assert.match(stdout, /Usage:/)
  }
  const { status, stdout } = cli([baseline, baseline])
  assert.equal(status, 0)
  assert.match(stdout, /No changes/)
})
