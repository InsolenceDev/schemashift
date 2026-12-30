// Emit exact integer tokens. Quoting them would conflate enum numbers with strings.
export function json(value, space) {
  return JSON.stringify(
    value,
    (_, item) => {
      if (typeof item !== 'bigint') return item
      if (!JSON.rawJSON)
        throw new Error('Use a browser with JSON.rawJSON support or the CLI for large integers')
      return JSON.rawJSON(item.toString())
    },
    space,
  )
}

export function valueText(value) {
  return typeof value === 'string' ? value : json(value)
}

export function headline(report) {
  const { breaking, review, compatible } = report.counts
  return breaking + ' breaking, ' + review + ' to review, ' + compatible + ' compatible'
}

// Keep user-supplied content inside a single line, including terminal control characters.
function plain(input) {
  return valueText(input).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
}

function markdown(input) {
  return plain(input)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/([\\`*_{}\[\]()#+.!|~-])/g, '\\$1')
    .replaceAll('@', '&#64;')
}

export function formatReport(report, format = 'text') {
  if (format === 'json') return json(report, 2) + '\n'
  const md = format === 'markdown'
  const render = md ? markdown : plain
  const lines = [
    (md ? '## ' : '') + 'Schemashift — ' + headline(report),
    '',
    render(report.baseline.name) + ' → ' + render(report.candidate.name),
  ]
  for (const entry of report.findings) {
    const { severity, method, path, title, message, scope, before, after } = entry
    const where = method ? method + ' ' + path : path
    lines.push(
      '',
      (md ? '### ' : '') + severity + ' · ' + render(where) + ' · ' + render(title),
      '',
      render(scope) + ' — ' + render(message),
      '',
    )
    for (const [label, node, name] of [
      ['Before', before, report.baseline.name],
      ['After', after, report.candidate.name],
    ]) {
      lines.push(
        '- ' +
          label +
          ' (' +
          render(name) +
          ':' +
          node.line +
          ') ' +
          render(node.value) +
          '  ' +
          render('#' + node.pointer),
      )
    }
  }
  if (!report.findings.length) lines.push('', 'No changes found in the checked rules.')
  return lines.join('\n') + '\n'
}

export function shouldFail(report, threshold) {
  return (
    threshold !== 'never' &&
    (report.counts.breaking > 0 || (threshold === 'review' && report.counts.review > 0))
  )
}
