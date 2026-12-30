import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'

export const maxBytes = 2 * 1024 * 1024
export const object = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
export const escapeToken = (key) => String(key).replaceAll('~', '~0').replaceAll('/', '~1')

export function child(node, ...keys) {
  let { value, pointer } = node
  for (const key of keys) {
    value = value != null && Object.hasOwn(value, key) ? value[key] : undefined
    pointer += '/' + escapeToken(key)
  }
  return { doc: node.doc, value, pointer }
}

export function location(node) {
  let { pointer } = node
  while (pointer && !node.doc.lines.has(pointer))
    pointer = pointer.slice(0, pointer.lastIndexOf('/'))
  return {
    pointer: node.pointer,
    line: node.doc.lines.get(pointer) ?? 1,
    missing: node.value === undefined,
  }
}

export function invalid(node, message) {
  throw new Error(node.doc.name + ' (line ' + location(node).line + ') ' + message)
}

export function mapping(node, optional = false) {
  if (optional && node.value === undefined) return {}
  if (!object(node.value)) invalid(node, 'Expected an object at #' + node.pointer)
  return node.value
}

// Keep the location of a key even when its value starts on the next line.
function index(node, pointer, doc, counter, depth = 0, key = node) {
  if (depth > 120 || doc.lines.size >= 125000)
    throw new Error('Document exceeds nesting or size limits')
  if (isAlias(node)) throw new Error('Expand YAML aliases before comparing these documents')
  if (key?.range) doc.lines.set(pointer, counter.linePos(key.range[0]).line)
  if (isMap(node)) {
    const seen = new Set()
    for (const pair of node.items) {
      const name = String(pair.key?.value)
      if (!isScalar(pair.key) || name === '<<' || seen.has(name))
        throw new Error('Use unique, scalar keys and expand YAML merges before comparison')
      seen.add(name)
      index(pair.value, pointer + '/' + escapeToken(name), doc, counter, depth + 1, pair.key)
    }
  } else if (isSeq(node)) {
    node.items.forEach((item, i) => index(item, pointer + '/' + i, doc, counter, depth + 1))
  } else if (typeof node?.value === 'bigint') {
    // Keep ordinary integers interchangeable with decimals such as 1.0.
    const n = Number(node.value)
    if (Number.isSafeInteger(n)) node.value = n
  } else if (typeof node?.value === 'number') {
    if (!Number.isFinite(node.value)) throw new Error('Use finite numbers')
    if (Math.abs(node.value) > Number.MAX_SAFE_INTEGER)
      throw new Error(
        'Line ' +
          doc.lines.get(pointer) +
          ' — Write large numbers as an integer literal without a decimal point or exponent',
      )
  }
}

export function parseSpec(source, name = 'Document') {
  const doc = { name, lines: new Map() }
  try {
    if (typeof source !== 'string' || !source.trim())
      throw new Error('Choose a YAML or JSON document')
    if (new TextEncoder().encode(source).length > maxBytes)
      throw new Error('Maximum file size is 2 MiB')
    const counter = new LineCounter()
    const yaml = parseDocument(source, {
      lineCounter: counter,
      intAsBigInt: true,
      prettyErrors: false,
      uniqueKeys: false,
    })
    const problem = yaml.errors[0] || yaml.warnings[0]
    if (problem)
      throw new Error('Line ' + counter.linePos(problem.pos[0]).line + ' — ' + problem.message)
    index(yaml.contents, '', doc, counter)
    const value = yaml.toJS()
    if (
      !object(value) ||
      typeof value.openapi !== 'string' ||
      !/^3\.[01]\.\d+$/.test(value.openapi)
    )
      throw new Error('Expected OpenAPI 3.0.x or 3.1.x')
    if (!object(value.paths)) throw new Error('Expected a paths object')
    doc.root = { doc, value, pointer: '' }
    return doc.root
  } catch (error) {
    throw new Error(name + ' — ' + error.message, { cause: error })
  }
}

// Resolve only same-document JSON Pointers. Never request a URL or read another file.
export function resolve(node, onSibling) {
  const seen = new Set()
  while (object(node.value) && Object.hasOwn(node.value, '$ref')) {
    const ref = node.value.$ref
    if (typeof ref !== 'string' || !ref.startsWith('#/'))
      invalid(node, 'Bundle external references into local #/ pointers first')
    if (seen.has(ref) || seen.size >= 100)
      invalid(node, 'Circular or excessively long reference chain')
    seen.add(ref)
    if (
      Object.keys(node.value).some(
        (k) => !['$ref', 'description', 'summary', 'title'].includes(k) && !k.startsWith('x-'),
      )
    )
      onSibling?.(node)
    let tokens
    try {
      tokens = decodeURIComponent(ref.slice(2))
        .split('/')
        .map((token) => {
          if (/~(?![01])/.test(token)) throw new Error()
          return token.replaceAll('~1', '/').replaceAll('~0', '~')
        })
    } catch {
      invalid(node, 'Invalid pointer ' + ref)
    }
    if (tokens.length > 120) invalid(node, 'Reference exceeds the maximum nesting depth')
    const target = child(node.doc.root, ...tokens)
    if (target.value === undefined) invalid(node, 'Cannot resolve ' + ref)
    node = target
  }
  return node
}
