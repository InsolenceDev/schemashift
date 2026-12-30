import base from '../examples/base.yaml'
import proposed from '../examples/proposed.yaml'
import { formatReport, headline, valueText } from './report.js'

const $ = (id) => document.getElementById(id)
const sample = [
  { name: 'base.yaml', source: base },
  { name: 'proposed.yaml', source: proposed },
]
const inputs = ['base', 'proposed']
const narrow = matchMedia('(max-width: 800px)')
const filterButtons = [...document.querySelectorAll('[data-filter]')]
const levels = { breaking: 'Breaking', review: 'Review', compatible: 'Compatible' }
const batch = 60
let files = sample,
  report,
  worker,
  timer,
  sourceVersion = 0
let filter = 'all',
  matches = [],
  selected = 0,
  shown = batch,
  loading = 0
const short = (value, n = 180) => (value.length > n ? value.slice(0, n) + '…' : value)

function status(value) {
  $('status').textContent = value
}
function message(text = '') {
  const target = $($('editor').open ? 'error' : 'app-error')
  target.hidden = !text
  target.textContent = text
}
function busy(state) {
  $('compare').disabled = state || loading > 0
  $('compare').textContent = state ? 'Checking…' : 'Compare'
  for (const id of ['reverse', 'edit', 'export', 'left', 'right'])
    $(id).disabled = state || (!report && id !== 'edit')
  for (const id of [...inputs, 'reset', 'load-base', 'load-proposed']) $(id).disabled = state
  document.querySelectorAll('.side button').forEach((button) => (button.disabled = state))
}
function stop() {
  clearTimeout(timer)
  worker?.terminate()
  worker = null
  busy(false)
}
function compare(next) {
  stop()
  message()
  busy(true)
  status('Comparing documents')
  function fail(text) {
    stop()
    status('Comparison failed')
    message(text)
  }
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    worker.onerror = () => fail('Could not load the checker. Reload this page and try again.')
    timer = setTimeout(
      () => fail('Comparison took too long. Split large contracts into smaller files.'),
      30000,
    )
    worker.onmessage = ({ data }) => {
      if (data.error) return fail(data.error)
      files = next
      report = data.report
      stop()
      $('editor').close()
      $('app-error').hidden = true
      render()
    }
    worker.postMessage(next)
  } catch {
    fail('Could not start the checker. Use the CLI guide for local comparison.')
  }
}

function render() {
  const { baseline, candidate, findings, counts } = report
  $('sources').hidden = false
  $('report').hidden = false
  $('sample').hidden = !files.every(
    (file, i) => file.source === sample[i].source && file.name === sample[i].name,
  )
  $('title').textContent = short(candidate.title || baseline.title || 'OpenAPI comparison', 90)
  for (const [id, spec, side] of [
    ['left', baseline, 'Baseline'],
    ['right', candidate, 'Candidate'],
  ]) {
    const button = $(id)
    button.querySelector('span').textContent = short(spec.name, 60)
    button.querySelector('b').textContent = short(spec.version, 24)
    button.title = side + ' · ' + spec.name + ' · ' + spec.operations + ' operations'
    button.setAttribute('aria-description', 'Edit ' + button.title)
  }
  for (const button of filterButtons) {
    button.querySelector('b').textContent = counts[button.dataset.filter] ?? findings.length
  }
  $('search').value = ''
  refresh('all')
  status(headline(report))
}
function marker(level) {
  return document.querySelector('[data-filter="' + level + '"] svg').cloneNode(true)
}
function refresh(level = filter) {
  filter = level
  for (const button of filterButtons)
    button.setAttribute('aria-pressed', button.dataset.filter === level)
  selected = 0
  shown = batch
  const query = $('search').value.trim().toLowerCase()
  matches = report.findings.filter(
    (entry) =>
      (level === 'all' || entry.severity === level) &&
      (!query ||
        [
          entry.title,
          entry.scope,
          entry.path,
          entry.method + ' ' + entry.path,
          entry.rule,
          entry.message,
          entry.before.pointer,
          entry.after.pointer,
          valueText(entry.before.value),
          valueText(entry.after.value),
        ].some((s) => s.toLowerCase().includes(query))),
  )
  // The narrow view puts the inspector between rows. Preserve it before replacing the list.
  if ($('list').contains($('inspector')))
    document.querySelector('.workspace').append($('inspector'))
  $('list').replaceChildren()
  $('inspector').hidden = !matches.length
  $('empty').hidden = !!matches.length
  $('more').hidden = matches.length <= shown
  $('empty').textContent = report.findings.length
    ? 'No matching findings. Try another filter or search.'
    : 'No changes found in the checked rules. See coverage and limits before you ship.'
  document.querySelector('.workspace').classList.toggle('no-results', !matches.length)
  renderRows(0)
  if (matches.length) select(0)
  status(matches.length + ' matching findings')
}
function renderRows(start) {
  const fragment = document.createDocumentFragment()
  matches.slice(start, shown).forEach((entry, i) => {
    const row = $('row').content.firstElementChild.cloneNode(true)
    row.id = 'finding-' + (i + start)
    row.classList.add(entry.severity)
    const label = document.createElement('span')
    label.className = 'sr-only'
    label.textContent = levels[entry.severity] + ', ' + entry.scope
    row.prepend(label)
    row.querySelector('.marker').append(marker(entry.severity))
    row.querySelector('strong').textContent = short(entry.title)
    row.querySelector('b').textContent = entry.method
    row.querySelector('.endpoint span').textContent = short(entry.path)
    row.addEventListener('click', () => select(i + start, true))
    fragment.append(row)
  })
  $('list').append(fragment)
  $('more').hidden = matches.length <= shown
}
function addRows(focus) {
  const first = shown
  shown += batch
  renderRows(first)
  if (focus) $('finding-' + first).focus()
}
function place() {
  const row = $('finding-' + selected)
  if (!row) return
  if (narrow.matches) row.after($('inspector'))
  else document.querySelector('.workspace').append($('inspector'))
}
function select(index, scroll = false, focus = false) {
  if (index < 0 || index >= matches.length) return
  if (index >= shown) addRows(false)
  $('finding-' + selected)?.removeAttribute('aria-current')
  selected = index
  const item = matches[index],
    row = $('finding-' + index)
  row.setAttribute('aria-current', 'true')
  $('severity').className = 'severity ' + item.severity
  $('severity').replaceChildren(marker(item.severity), levels[item.severity])
  $('position').textContent = index + 1 + ' of ' + matches.length
  $('prev').disabled = index === 0
  $('next').disabled = index === matches.length - 1
  $('route').textContent = (item.method ? item.method + ' ' : '') + item.path
  $('finding').textContent = item.title
  $('scope').textContent = item.scope
  $('impact').textContent = item.message
  $('pointers').open = false
  for (const [i, key] of ['before', 'after'].entries()) {
    const node = item[key],
      other = item[i === 0 ? 'after' : 'before']
    const pre = $(key).querySelector('pre')
    pre.replaceChildren()
    if (Array.isArray(node.value) && node.value.length > 0 && node.value.length <= 1000) {
      const unchanged = new Set(
        Array.isArray(other.value) ? other.value.map((v) => JSON.stringify(v)) : [],
      )
      for (const value of node.value) {
        const line = document.createElement('span')
        const changed = !unchanged.has(JSON.stringify(value))
        line.textContent = (changed ? (i ? '+ ' : '− ') : '  ') + JSON.stringify(value)
        if (changed) line.className = 'delta'
        pre.append(line)
      }
    } else {
      pre.textContent = valueText(node.value)
    }
    pre.scrollTop = 0
    if (pre.scrollHeight > pre.clientHeight) pre.tabIndex = 0
    else pre.removeAttribute('tabindex')
    const source = $('source-' + key)
    const label = files[i].name + ':' + node.line
    source.querySelector('span').textContent = label
    source.title = 'Edit ' + label + (node.missing ? ' (nearest parent)' : '')
    source.setAttribute('aria-label', source.title)
    $('pointer-' + key).textContent = '#' + node.pointer + (node.missing ? ' (absent)' : '')
  }
  place()
  if (scroll) {
    status(levels[item.severity] + ', ' + item.title + ', ' + item.path)
    if (focus && narrow.matches) $('inspector').focus({ preventScroll: true })
    if (narrow.matches) row.scrollIntoView({ block: 'start' })
    else {
      if (focus) row.scrollIntoView({ block: 'nearest' })
      const top = $('inspector').getBoundingClientRect().top
      if (top < 0 || top > window.innerHeight / 2) $('inspector').scrollIntoView({ block: 'start' })
    }
  }
}
function setDraft(i, file) {
  const id = inputs[i]
  $(id).value = file.source
  $('name-' + id).textContent = file.name
}
function edit(index = 0, line) {
  sourceVersion++
  loading = 0
  files.forEach((file, i) => setDraft(i, file))
  $('editor').showModal()
  message()
  busy(false)
  const field = $(inputs[index])
  field.focus()
  if (line) {
    const lines = field.value.split('\n')
    const start = lines.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0)
    field.setSelectionRange(start, start + (lines[line - 1]?.length || 0))
    field.scrollTop = Math.max(0, (line - 4) * parseFloat(getComputedStyle(field).lineHeight))
  } else field.setSelectionRange(0, 0)
  field.scrollIntoView({ block: 'nearest' })
}
for (const [index, id] of inputs.entries()) {
  const input = $('file-' + id)
  $('load-' + id).onclick = () => input.click()
  input.onchange = async () => {
    const file = input.files[0]
    if (!file) return
    input.value = ''
    const generation = sourceVersion
    loading++
    $('compare').disabled = true
    $(id).disabled = true
    $('load-' + id).disabled = true
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('Maximum file size is 2 MiB.')
      const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (sourceVersion !== generation) return
      setDraft(index, { name: file.name, source })
      message()
    } catch (error) {
      if (sourceVersion === generation) message(file.name + ' — ' + error.message)
    } finally {
      if (sourceVersion === generation) {
        loading--
        $(id).disabled = false
        $('load-' + id).disabled = false
        $('compare').disabled = loading > 0
      }
    }
  }
  $(id).oninput = () => {
    const original = files[index]
    const name = $('name-' + id)
    if ($(id).value === original.source) name.textContent = original.name
    else if (name.textContent === original.name)
      name.textContent = index ? 'candidate.yaml' : 'baseline.yaml'
  }
}
$('editor').addEventListener('close', () => {
  sourceVersion++
  loading = 0
  stop()
})
$('edit').onclick = () => edit()
$('left').onclick = () => edit(0)
$('right').onclick = () => edit(1)
$('reverse').onclick = () => compare([files[1], files[0]])
$('source-before').onclick = () => edit(0, matches[selected].before.line)
$('source-after').onclick = () => edit(1, matches[selected].after.line)
$('reset').onclick = () => {
  sourceVersion++
  loading = 0
  busy(false)
  sample.forEach((file, i) => setDraft(i, file))
  message()
}
$('compare').onclick = () =>
  compare(inputs.map((id) => ({ name: $('name-' + id).textContent, source: $(id).value })))
for (const button of document.querySelectorAll('.close'))
  button.onclick = () => button.closest('dialog').close()
for (const button of filterButtons) button.onclick = () => refresh(button.dataset.filter)
$('search').oninput = () => refresh()
$('more').onclick = () => addRows(true)
$('prev').onclick = () => select(selected - 1, true, true)
$('next').onclick = () => select(selected + 1, true, true)
narrow.addEventListener('change', place)
$('cli').onclick = () => $('guide').showModal()
$('export').onclick = () => {
  $('included').textContent = 'The full comparison includes ' + headline(report) + '.'
  $('download').showModal()
}
for (const format of ['json', 'markdown']) {
  $(format).onclick = () => {
    const blob = new Blob([formatReport(report, format)], {
      type: format === 'json' ? 'application/json' : 'text/markdown',
    })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = 'schemashift.' + (format === 'json' ? 'json' : 'md')
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    $('download').close()
  }
}
compare(sample)
