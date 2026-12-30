import { child, invalid, mapping, object } from './parse.js'

export function canonical(value) {
  if (typeof value === 'bigint') return value.toString()
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (object(value))
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}

export function summary(node) {
  if (node.value === undefined) return 'Absent'
  if (typeof node.value === 'boolean') return node.value ? 'Any value' : 'No value'
  const value = node.value
  if (value.$ref) return value.$ref
  const type = value.type ?? (value.properties ? 'object' : value.items ? 'array' : 'any')
  return [Array.isArray(type) ? type.join(' | ') : type, value.format, value.nullable && 'nullable']
    .filter(Boolean)
    .join(' · ')
}

function typeSet(schema) {
  const raw = schema.value.type
  const set = new Set(raw === undefined ? ['any'] : [raw].flat())
  if (
    !set.size ||
    (raw !== undefined &&
      [...set].some(
        (t) => !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(t),
      ))
  )
    invalid(
      schema,
      'Expected a valid schema type or list of types. Quote "null" in YAML type lists.',
    )
  if (schema.doc.root.value.openapi.startsWith('3.0.') && schema.value.nullable === true)
    set.add('null')
  return [...set].sort()
}

function allowedValues(node) {
  const values = node.value.enum
  if (values !== undefined && !Array.isArray(values)) invalid(node, 'Expected an enum array')
  if (!Object.hasOwn(node.value, 'const')) return values
  // Both keywords apply. A constant outside the enum leaves no possible value.
  const fixed = node.value.const
  if (values) {
    const key = canonical(fixed)
    if (!values.some((value) => canonical(value) === key)) return []
  }
  return [fixed]
}

const subset = (narrow, wide) => {
  if (wide == null) return true
  const values = new Set(wide)
  return narrow != null && narrow.every((v) => values.has(v))
}
const accepts = (narrow, wide) =>
  wide.includes('any') ||
  narrow.every((v) => wide.includes(v) || (v === 'integer' && wide.includes('number')))
const numeric = (value) => typeof value === 'number' || typeof value === 'bigint'

const limits = {
  minLength: 1,
  minItems: 1,
  minProperties: 1,
  minimum: 1,
  exclusiveMinimum: 1,
  maxLength: -1,
  maxItems: -1,
  maxProperties: -1,
  maximum: -1,
  exclusiveMaximum: -1,
  uniqueItems: 1,
}
const complex = [
  'oneOf',
  'allOf',
  'anyOf',
  'not',
  'if',
  'then',
  'else',
  'dependentSchemas',
  'dependentRequired',
  'prefixItems',
  'unevaluatedProperties',
  'unevaluatedItems',
  'patternProperties',
  'propertyNames',
  'contains',
  'discriminator',
  '$dynamicRef',
  '$id',
  'contentSchema',
  '$defs',
  'minContains',
  'maxContains',
]

function required(schema) {
  const names = schema.value.required ?? []
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string'))
    invalid(schema, 'Expected an array of required property names')
  return new Set(names)
}

function visible(schema, request) {
  return schema.value !== undefined && !(request ? schema.value?.readOnly : schema.value?.writeOnly)
}

function requiredAt(node, name) {
  const field = child(node, 'required')
  const index = field.value?.indexOf(name) ?? -1
  return index < 0 ? child(node, 'properties', name) : child(field, index)
}

// An unspecified key on an open object can have any JSON value. Compare that
// freedom with the new request constraint or the old reader's constraint.
function extensionLevel(node) {
  if (node.value === true) return 'compatible'
  if (node.value === false) return 'breaking'
  const schema = mapping(node)
  const types = ['null', 'boolean', 'number', 'string', 'array', 'object']
  if (allowedValues(node) || !accepts(types, typeSet(node))) return 'breaking'
  const annotations = [
    'type',
    'title',
    'description',
    'examples',
    'example',
    'deprecated',
    'default',
  ]
  return Object.keys(schema).some((key) => !annotations.includes(key) && !key.startsWith('x-'))
    ? 'review'
    : 'compatible'
}

function compareFields(ctx, a, b, trail, visited) {
  const { request, report } = ctx
  const left = mapping(child(a, 'properties'), true)
  const right = mapping(child(b, 'properties'), true)
  const before = required(a),
    after = required(b)
  const names = new Set([...Object.keys(left), ...Object.keys(right), ...before, ...after])
  for (const name of names) {
    ctx.visit()
    const path = trail + (/^[\w-]+$/.test(name) ? '.' + name : '[' + JSON.stringify(name) + ']')
    const old = ctx.resolve(child(a, 'properties', name)),
      next = ctx.resolve(child(b, 'properties', name))
    const hasOld = visible(old, request),
      hasNext = visible(next, request)
    if (!hasOld && !hasNext && (old.value !== undefined || next.value !== undefined)) continue
    const was = before.has(name) && (hasOld || old.value === undefined)
    const now = after.has(name) && (hasNext || next.value === undefined)
    if (was !== now) {
      const breaks = now === request
      report(
        breaks ? 'breaking' : 'compatible',
        'required',
        path + (now ? ' became required' : ' became optional'),
        request
          ? now
            ? 'Older clients can omit this field. Keep it optional or supply a default on the server.'
            : 'Existing clients can continue sending this field.'
          : now
            ? 'Clients can now rely on this field being present.'
            : 'Clients that read this field unconditionally can fail. Preserve it or migrate those clients first.',
        requiredAt(a, name),
        requiredAt(b, name),
        was ? 'Required' : hasOld ? 'Optional' : 'Absent',
        now ? 'Required' : hasNext ? 'Optional' : 'Absent',
      )
    }
    if (hasOld && hasNext) compareSchema(ctx, old, next, path, visited)
    else if (hasOld || hasNext) {
      const other = (hasNext ? a : b).value.additionalProperties
      const breaks = other === false && hasNext !== request
      const typedMap = object(other)
      // Presence alone says nothing about values previously covered by a map.
      if (was !== now && !breaks && !typedMap) continue
      const extension =
        request === hasNext &&
        (hasNext ? old : next).value === undefined &&
        !typedMap &&
        other !== false
      const level = extension
        ? extensionLevel(hasNext ? next : old)
        : breaks
          ? 'breaking'
          : hasNext && !typedMap
            ? 'compatible'
            : 'review'
      report(
        level,
        hasNext ? 'property-added' : 'property-removed',
        path + (hasNext ? ' added' : ' removed'),
        breaks
          ? 'The receiving schema rejects unlisted properties. Update its allowlist before changing the payload.'
          : extension && level !== 'compatible'
            ? request
              ? 'The old request allowed any value for this key. Check clients that already send it before enforcing a constraint.'
              : 'The new response allows any value for this key. Keep its type constraint while existing clients still read it.'
            : typedMap
              ? 'Compare the named field with the additionalProperties schema that handles this key on the other side.'
              : hasNext
                ? 'This field is new. Check clients that reject unknown fields or sent this name as an extension.'
                : 'The field disappears from the documented contract. Check readers and generated models for references.',
        old,
        next,
        hasOld ? summary(old) : 'Absent',
        hasNext ? summary(next) : 'Absent',
      )
    }
  }
}

export function compareSchema(ctx, left, right, trail = '$', visited = new Set()) {
  ctx.visit()
  // Missing and true schemas impose no constraints. Treat them like {} so that
  // adding only documentation cannot fail a build, and new rules retain their
  // own source locations instead of collapsing into a generic schema change.
  const open = (node) =>
    node.value === undefined || node.value === true ? { ...node, value: {} } : node
  const a = open(ctx.resolve(left)),
    b = open(ctx.resolve(right))
  const { report, request } = ctx
  // Only stop cycles along this branch. Other uses of the same component merit their own locations.
  // A missing side stays unconstrained as we descend. Its synthetic pointer
  // keeps growing, so it cannot identify a cycle in a recursive array or map.
  const key = JSON.stringify([
    left.value === undefined ? null : a.pointer,
    right.value === undefined ? null : b.pointer,
  ])
  if (visited.has(key)) return
  if (visited.size > 90) invalid(a, 'Schema exceeds the maximum comparison depth')
  visited = new Set(visited).add(key)
  const classify = (oldFitsNew, newFitsOld) =>
    (request ? oldFitsNew : newFitsOld) ? 'compatible' : 'breaking'
  const guidance = (level) =>
    level === 'breaking'
      ? request
        ? 'Some older requests can now be rejected. Continue accepting the previous values during migration.'
        : 'The server can return a value that older clients reject. Update readers before expanding the response.'
      : request
        ? 'The updated schema accepts the earlier inputs for this rule.'
        : 'The new output stays within the previous constraint.'
  for (const node of [a, b])
    if (node.value !== undefined && typeof node.value !== 'boolean') mapping(node)
  if (a.value === false || b.value === false) {
    if (a.value === b.value) return
    const level = classify(a.value === false, b.value === false)
    report(
      level,
      'schema',
      trail + ' schema changed',
      guidance(level),
      left,
      right,
      summary(left),
      summary(right),
    )
    return
  }
  const A = a.value,
    B = b.value
  const unknown = complex.filter((k) => Object.hasOwn(A, k) || Object.hasOwn(B, k))
  if (
    [a, b].some(
      (n) => n.doc.root.value.openapi.startsWith('3.1.') && Object.hasOwn(n.value, 'nullable'),
    )
  )
    unknown.push('nullable')
  if (unknown.length)
    report(
      'review',
      'schema-composition',
      trail + ' needs manual review',
      'Compare ' +
        unknown.join(', ') +
        ' manually. The checker only evaluates direct constraints here.',
      a,
      b,
      unknown.filter((k) => Object.hasOwn(A, k)),
      unknown.filter((k) => Object.hasOwn(B, k)),
    )
  const oldTypes = typeSet(a),
    newTypes = typeSet(b)
  if (!accepts(oldTypes, newTypes) || !accepts(newTypes, oldTypes)) {
    const level = classify(accepts(oldTypes, newTypes), accepts(newTypes, oldTypes))
    const property = canonical(A.type) === canonical(B.type) ? 'nullable' : 'type'
    report(
      level,
      'type',
      trail + ' type changed',
      guidance(level),
      child(a, property),
      child(b, property),
      oldTypes.join(' | '),
      newTypes.join(' | '),
    )
  }
  const from = allowedValues(a),
    to = allowedValues(b)
  const oldSet = from?.map(canonical),
    newSet = to?.map(canonical)
  const forward = subset(oldSet, newSet),
    backward = subset(newSet, oldSet)
  if (!forward || !backward) {
    const level = classify(forward, backward)
    const changedConst = canonical(A.const) !== canonical(B.const)
    const source = (node) =>
      child(node, changedConst && Object.hasOwn(node.value, 'const') ? 'const' : 'enum')
    report(
      level,
      'enum',
      trail + ' values ' + (forward ? 'expanded' : backward ? 'narrowed' : 'changed'),
      guidance(level),
      source(a),
      source(b),
      from ?? 'Unrestricted',
      to ?? 'Unrestricted',
    )
  }
  for (const [k, sign] of Object.entries(limits)) {
    const fallback = ['minLength', 'minItems', 'minProperties'].includes(k) ? 0 : undefined
    const x = A[k] ?? fallback,
      y = B[k] ?? fallback
    if (x === y) continue
    const boolean =
      k === 'uniqueItems' ||
      (k.startsWith('exclusive') && [x, y].some((v) => typeof v === 'boolean'))
    const mixed = boolean && [x, y].some(numeric)
    if (boolean && !x && !y && !mixed) continue
    // Relational operators compare BigInt and Number without a lossy conversion.
    const tighter = boolean
      ? y === true
      : y !== undefined && (x === undefined || (sign > 0 ? y > x : y < x))
    const level = mixed ? 'review' : classify(!tighter, tighter)
    report(
      level,
      k,
      trail + ' ' + k + ' changed',
      mixed ? 'Check both OpenAPI dialects for the effective boundary.' : guidance(level),
      child(a, k),
      child(b, k),
    )
  }
  for (const k of ['pattern', 'format', 'multipleOf', 'default']) {
    if (canonical(A[k]) === canonical(B[k])) continue
    const level =
      k === 'format' || k === 'default' || (A[k] !== undefined && B[k] !== undefined)
        ? 'review'
        : classify(B[k] === undefined, A[k] === undefined)
    report(
      level,
      k,
      trail + ' ' + k + ' changed',
      level === 'review'
        ? 'Check validators, generated models and callers that rely on the previous ' + k + '.'
        : guidance(level),
      child(a, k),
      child(b, k),
    )
  }
  compareFields(ctx, a, b, trail, visited)
  if (A.items !== undefined || B.items !== undefined)
    compareSchema(ctx, child(a, 'items'), child(b, 'items'), trail + '[]', visited)
  if (A.additionalProperties !== undefined || B.additionalProperties !== undefined)
    compareSchema(
      ctx,
      child(a, 'additionalProperties'),
      child(b, 'additionalProperties'),
      trail + '.*',
      visited,
    )
}
