import { child, invalid, location, mapping, parseSpec, resolve } from './parse.js'
import { canonical, compareSchema, summary } from './schema.js'
import { json } from './report.js'

const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']
export const severities = ['breaking', 'review', 'compatible']

function keys(node, optional = true) {
  return Object.keys(mapping(node, optional)).filter((key) => !key.startsWith('x-'))
}

function operations(doc) {
  const result = new Map()
  const paths = child(doc, 'paths')
  for (const path of keys(paths)) {
    const item = resolve(child(paths, path), (n) =>
      invalid(n, 'Expand path references with sibling fields'),
    )
    if (!path.startsWith('/')) invalid(item, 'An API path must start with /')
    mapping(item)
    for (const verb of methods) {
      const op = child(item, verb)
      if (op.value === undefined) continue
      mapping(op)
      const method = verb.toUpperCase()
      const responses = child(op, 'responses')
      if (!keys(responses, false).length) invalid(op, 'Expected at least one response')
      result.set(method + ' ' + path, { doc, item, op, path, method })
    }
  }
  return result
}

function parameters(ctx, side) {
  const params = new Map()
  for (const node of [side.item, side.op]) {
    const list = child(node, 'parameters')
    if (list.value === undefined) continue
    if (!Array.isArray(list.value)) invalid(list, 'Expected a parameter array')
    const seen = new Set()
    for (let i = 0; i < list.value.length; i++) {
      const param = ctx.resolve(child(list, i))
      const { name, in: kind, required } = mapping(param)
      if (typeof name !== 'string' || !['path', 'query', 'header', 'cookie'].includes(kind))
        invalid(param, 'Expected a parameter name and location')
      if (kind === 'path' && required !== true) invalid(param, 'Path parameters must be required')
      const id = kind + ' ' + (kind === 'header' ? name.toLowerCase() : name)
      if (seen.has(id)) invalid(param, 'Duplicate ' + id + ' parameter')
      seen.add(id)
      params.set(id, param)
    }
  }
  return params
}

function optionality(ctx, a, b, name) {
  const was = a.value.required === true,
    now = b.value.required === true
  if (was !== now)
    ctx.report(
      now === ctx.request ? 'breaking' : 'compatible',
      'required',
      name + (now ? ' became required' : ' became optional'),
      ctx.request
        ? now
          ? 'Old callers can omit this input. Support both forms until they migrate.'
          : 'Old callers can continue sending this input.'
        : now
          ? 'Readers can now count on this header.'
          : 'Old readers can depend on this header being present.',
      child(a, 'required'),
      child(b, 'required'),
      was ? 'Required' : 'Optional',
      now ? 'Required' : 'Optional',
    )
}

function compareParameters(ctx, base, candidate) {
  const a = parameters(ctx, base),
    b = parameters(ctx, candidate)
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const old = a.get(key),
      next = b.get(key)
    const here = ctx.scope('Request · ' + key, true)
    if (!old || !next) {
      const param = old ?? next
      const required = param.value.required === true
      const label = (required ? 'Required ' : 'Optional ') + summary(child(param, 'schema'))
      here.report(
        old ? 'review' : required ? 'breaking' : 'compatible',
        old ? 'parameter-removed' : 'parameter-added',
        key + (old ? ' removed' : ' added'),
        old
          ? 'Check callers that still pass this parameter and generated clients that expose it.'
          : required
            ? 'Existing clients do not send this parameter. Make it optional during migration.'
            : 'Existing callers can leave it out.',
        old ?? child(base.op, 'parameters'),
        next ?? child(candidate.op, 'parameters'),
        old ? label : 'Absent',
        next ? label : 'Absent',
      )
    } else {
      optionality(here, old, next, key)
      compareParameterValue(here, old, next)
    }
  }
}

function compareParameterValue(ctx, a, b) {
  for (const key of ['style', 'explode', 'allowReserved', 'allowEmptyValue']) {
    if (a.value[key] !== b.value[key])
      ctx.report(
        'review',
        'serialization',
        key + ' changed',
        'Check the encoded form that existing clients send and parse.',
        child(a, key),
        child(b, key),
      )
  }
  if (a.value.content || b.value.content) {
    if (!a.value.content || !b.value.content)
      ctx.report(
        'review',
        'encoding',
        'Encoding changed',
        'Check the transition between a schema and media-type encoding.',
        a,
        b,
        a.value.content ? 'Content' : 'Schema',
        b.value.content ? 'Content' : 'Schema',
      )
    else compareContent(ctx, a, b, ctx.label)
  } else compareSchema(ctx, child(a, 'schema'), child(b, 'schema'))
}

function compareContent(ctx, a, b, label) {
  const before = child(a, 'content'),
    after = child(b, 'content')
  for (const media of new Set([...keys(before), ...keys(after)])) {
    const x = child(before, media),
      y = child(after, media)
    const here = ctx.scope(label + ' · ' + media, ctx.request)
    if (x.value === undefined || y.value === undefined) {
      const removed = y.value === undefined
      here.report(
        removed ? 'breaking' : ctx.request ? 'compatible' : 'review',
        'media',
        media + (removed ? ' removed' : ' added'),
        removed
          ? 'Keep the earlier media type available for clients that depend on it.'
          : ctx.request
            ? 'Existing clients can keep sending their current content type.'
            : 'Check content negotiation before returning a new media type.',
        x,
        y,
        removed ? media : 'Absent',
        removed ? 'Absent' : media,
      )
    } else {
      mapping(x)
      mapping(y)
      compareSchema(here, child(x, 'schema'), child(y, 'schema'))
      if (canonical(x.value.encoding) !== canonical(y.value.encoding))
        here.report(
          'review',
          'encoding',
          'Media encoding changed',
          'Review multipart and form serialization.',
          child(x, 'encoding'),
          child(y, 'encoding'),
          'Previous encoding',
          'Updated encoding',
        )
    }
  }
}

function compareRequest(ctx, a, b) {
  const old = ctx.resolve(child(a, 'requestBody')),
    next = ctx.resolve(child(b, 'requestBody'))
  if (old.value === undefined && next.value === undefined) return
  const here = ctx.scope('Request body', true)
  if (old.value === undefined || next.value === undefined) {
    const removed = next.value === undefined,
      required = mapping(removed ? old : next).required === true
    const label = required ? 'Required' : 'Optional'
    here.report(
      removed || required ? 'breaking' : 'compatible',
      'body',
      removed ? 'Request body removed' : label + ' body added',
      removed
        ? 'Continue accepting the body that clients send.'
        : required
          ? 'Old clients send no body. Support requests without one during migration.'
          : 'Existing requests can omit the body.',
      old,
      next,
      removed ? label : 'Absent',
      removed ? 'Absent' : label,
    )
    return
  }
  mapping(old)
  mapping(next)
  optionality(here, old, next, 'Request body')
  compareContent(here, old, next, 'Request')
}

function compareHeaders(ctx, a, b) {
  // A header name starting with X- is a real HTTP header, not a vendor extension.
  function index(node) {
    const result = new Map()
    for (const name of Object.keys(mapping(node, true))) {
      const id = name.toLowerCase()
      if (result.has(id)) invalid(node, 'Duplicate response header ' + name)
      result.set(id, name)
    }
    return result
  }
  const old = child(a, 'headers'),
    next = child(b, 'headers')
  const left = index(old),
    right = index(next)
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    if (id === 'content-type') continue
    const name = left.get(id) ?? right.get(id)
    const x = ctx.resolve(child(old, left.get(id) ?? name)),
      y = ctx.resolve(child(next, right.get(id) ?? name))
    const here = ctx.scope(ctx.label + ' · ' + name, false)
    if (!left.has(id) || !right.has(id)) {
      const removed = left.has(id)
      here.report(
        removed ? (x.value?.required ? 'breaking' : 'review') : 'compatible',
        'header',
        name + (removed ? ' removed' : ' added'),
        removed
          ? 'Check code that reads this response header.'
          : 'Existing readers can ignore this header.',
        x,
        y,
        removed ? 'Present' : 'Absent',
        removed ? 'Absent' : 'Present',
      )
    } else {
      mapping(x)
      mapping(y)
      optionality(here, x, y, name)
      compareParameterValue(here, x, y)
    }
  }
}

function compareResponses(ctx, a, b) {
  const before = child(a, 'responses'),
    after = child(b, 'responses')
  for (const code of new Set([...keys(before), ...keys(after)])) {
    const here = ctx.scope('Response ' + code, false)
    const x = ctx.resolve(child(before, code)),
      y = ctx.resolve(child(after, code))
    if (x.value === undefined || y.value === undefined) {
      const removed = y.value === undefined
      here.report(
        removed && code.startsWith('2') ? 'breaking' : 'review',
        'status',
        code + ' response ' + (removed ? 'removed' : 'added'),
        'Check client status handling, including any wildcard or default response.',
        x,
        y,
        removed ? code : 'Absent',
        removed ? 'Absent' : code,
      )
    } else {
      mapping(x)
      mapping(y)
      compareContent(here, x, y, here.label)
      compareHeaders(here, x, y)
    }
  }
}

function effective(side, key) {
  if (key !== 'servers' && key !== 'security') return child(side.op, key)
  const nodes = key === 'servers' ? [side.op, side.item, side.doc] : [side.op, side.doc]
  return child(nodes.find((n) => Object.hasOwn(n.value, key)) ?? side.doc, key)
}

function compareOperation(ctx, a, b) {
  for (const key of ['operationId', 'deprecated', 'security', 'servers']) {
    const x = effective(a, key),
      y = effective(b, key)
    if (canonical(x.value) !== canonical(y.value))
      ctx.report(
        'review',
        key,
        key + ' changed',
        'Check generated clients and deployment settings for this operation.',
        x,
        y,
        ['servers', 'security'].includes(key) ? 'Earlier configuration' : x.value,
        ['servers', 'security'].includes(key) ? 'Updated configuration' : y.value,
      )
  }
  if (a.op.value.callbacks || b.op.value.callbacks)
    ctx.report(
      'review',
      'callbacks',
      'Callbacks need manual review',
      'Compare callback operations separately.',
      child(a.op, 'callbacks'),
      child(b.op, 'callbacks'),
      'Excluded',
      'Excluded',
    )
  compareParameters(ctx, a, b)
  compareRequest(ctx, a.op, b.op)
  compareResponses(ctx, a.op, b.op)
}

export function compare(before, after, names = ['Baseline', 'Candidate']) {
  const base = parseSpec(before, names[0]),
    next = parseSpec(after, names[1])
  const a = operations(base),
    b = operations(next)
  const findings = []
  let work = 0
  let reportSize = 0
  function visit() {
    if (++work > 100000 || findings.length >= 10000)
      throw new Error('Too many comparisons. Split the API into smaller documents.')
  }
  function context(method, path, label = 'Operation', request = false) {
    function report(severity, rule, title, message, x, y, from = x.value, to = y.value) {
      visit()
      const finding = {
        severity,
        rule,
        title,
        method,
        path,
        scope: label,
        message,
        before: { ...location(x), value: from ?? (from === null ? null : 'Unset') },
        after: { ...location(y), value: to ?? (to === null ? null : 'Unset') },
      }
      reportSize += json(finding).length
      if (reportSize > 8 * 1024 * 1024)
        throw new Error('Report is too large. Split the API into smaller documents.')
      findings.push(finding)
    }
    return {
      label,
      request,
      visit,
      report,
      scope: (title, input) => context(method, path, title, input),
      resolve: (node) =>
        resolve(node, (sibling) => {
          const isOld = sibling.doc === base.doc
          report(
            'review',
            'ref-siblings',
            'Reference has sibling fields',
            'Only the referenced target is compared. Expand the reference before checking adjacent constraints.',
            isOld ? sibling : base,
            isOld ? next : sibling,
            isOld ? 'Check siblings' : '—',
            isOld ? '—' : 'Check siblings',
          )
        }),
    }
  }
  const root = context('', 'Document', 'API')
  if (base.value.webhooks || next.value.webhooks)
    root.report(
      'review',
      'webhooks',
      'Webhooks need manual review',
      'Compare webhooks separately.',
      child(base, 'webhooks'),
      child(next, 'webhooks'),
      'Excluded',
      'Excluded',
    )
  const oldAuth = child(base, 'components', 'securitySchemes'),
    newAuth = child(next, 'components', 'securitySchemes')
  if (canonical(oldAuth.value) !== canonical(newAuth.value))
    root.report(
      'review',
      'security-schemes',
      'Security schemes changed',
      'Check how clients authenticate before deploying changes.',
      oldAuth,
      newAuth,
      keys(oldAuth),
      keys(newAuth),
    )
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const prev = a.get(key),
      curr = b.get(key)
    const { method, path } = prev ?? curr
    const ctx = context(method, path)
    if (prev && curr) compareOperation(ctx, prev, curr)
    else {
      const removed = !!prev
      ctx.report(
        removed ? 'breaking' : 'compatible',
        'operation',
        removed ? 'Endpoint removed' : 'Endpoint added',
        removed
          ? 'Preserve the route until callers have migrated.'
          : 'Existing clients can keep using their current routes.',
        prev?.op ?? child(base, 'paths', path, method.toLowerCase()),
        curr?.op ?? child(next, 'paths', path, method.toLowerCase()),
        removed ? 'Available' : 'Absent',
        removed ? 'Absent' : 'Available',
      )
    }
  }
  findings.sort((x, y) => severities.indexOf(x.severity) - severities.indexOf(y.severity))
  const counts = Object.fromEntries(
    severities.map((level) => [level, findings.filter((f) => f.severity === level).length]),
  )
  function describe(spec, name, operations) {
    const { title, version } = spec.value.info ?? {}
    return {
      name,
      operations,
      title: typeof title === 'string' ? title : '',
      version: typeof version === 'string' ? version : '',
    }
  }
  return {
    baseline: describe(base, names[0], a.size),
    candidate: describe(next, names[1], b.size),
    counts,
    findings,
  }
}
