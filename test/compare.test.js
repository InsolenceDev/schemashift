import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compare } from '../src/compare.js'
import { formatReport, shouldFail } from '../src/report.js'

const input = readFileSync(new URL('../examples/base.yaml', import.meta.url), 'utf8')
const output = readFileSync(new URL('../examples/proposed.yaml', import.meta.url), 'utf8')
const media = (schema) => ({ content: { 'application/json': { schema } } })
function spec({
  request,
  response,
  operation,
  item,
  root,
  openapi = '3.1.0',
  path = '/orders',
} = {}) {
  return JSON.stringify({
    openapi,
    info: { title: 'Orders', version: '1.0' },
    paths: {
      [path]: {
        ...item,
        post: {
          ...(request !== undefined ? { requestBody: media(request) } : {}),
          responses: { 200: { description: 'Order', ...media(response) } },
          ...operation,
        },
      },
    },
    ...root,
  })
}
const changes = (a, b) => compare(spec(a), spec(b)).findings
const severities = (a, b) => changes(a, b).map((f) => [f.severity, f.rule])
const field = (value, required = false) => ({
  type: 'object',
  properties: { id: value },
  ...(required ? { required: ['id'] } : {}),
})

test('Orders fixture locates source through a shared schema and points to the nearest parent for removals', () => {
  const report = compare(input, output)
  assert.deepEqual(report.counts, { breaking: 4, review: 1, compatible: 3 })
  assert.equal(report.baseline.operations, 4)
  assert.equal(report.candidate.operations, 3)
  const [first, second] = report.findings
  assert.equal(first.before.line, 66)
  assert.equal(first.after.line, 64)
  assert.equal(first.after.pointer, '/components/schemas/Order/properties/status/enum')
  assert.equal(second.before.pointer, '/paths/~1orders~1{id}/delete')
  assert.equal(second.after.missing, true)
  assert.equal(second.after.line, 6)
  assert.equal(first.scope, 'Response 200 · application/json')
  assert.deepEqual(first.after.value, ['queued', 'paid', 'shipped', 'refunded'])
})

test('YAML comments, descriptions, map order and examples are not contract changes', () => {
  const report = compare(
    input,
    input
      .replace('Order details', 'Different label')
      .replace('type: integer, minimum: 1', 'minimum: 1, type: integer') + '\n# comment\n',
  )
  assert.deepEqual(report.findings, [])
  assert.deepEqual(changes({ request: { example: 1 } }, { request: { example: 2 } }), [])
  assert.match(formatReport(report), /No changes/)
})

test('Route matching uses method and literal path', () => {
  assert.deepEqual(severities({ path: '/old' }, { path: '/new' }), [
    ['breaking', 'operation'],
    ['compatible', 'operation'],
  ])
})

test('Adding documentation to an unrestricted schema does not block a release', () => {
  const notes = { description: 'Free-form payload', examples: ['x'] }
  assert.deepEqual(changes({}, { response: notes }), [])
  assert.deepEqual(changes({ request: true }, { request: notes }), [])
  const body = (schema) => ({
    operation: { requestBody: media(schema) },
  })
  assert.deepEqual(changes(body(undefined), body(notes)), [])
  const [change] = changes(body(undefined), body({ ...notes, type: 'string' }))
  assert.equal(change.severity, 'breaking')
  assert.equal(change.rule, 'type')
  assert.equal(change.before.missing, true)
  assert.match(change.after.pointer, /\/schema\/type$/)
  assert.deepEqual(severities(body(undefined), body({ oneOf: [{ type: 'string' }] })), [
    ['review', 'schema-composition'],
  ])
})

test('Enum growth is safe for requests but breaks readers', () => {
  const narrow = { enum: ['paid'] },
    wide = { enum: ['paid', 'refunded'] }
  assert.deepEqual(
    severities({ request: narrow, response: narrow }, { request: wide, response: wide }),
    [
      ['breaking', 'enum'],
      ['compatible', 'enum'],
    ],
  )
  assert.deepEqual(
    changes({ response: wide }, { response: narrow }).map((x) => x.severity),
    ['compatible'],
  )
  assert.deepEqual(
    changes({ request: wide }, { request: narrow }).map((x) => x.severity),
    ['breaking'],
  )
})

test('Const, nulls, numbers and object values preserve JSON identity without relying on property order', () => {
  assert.deepEqual(changes({ request: { const: 1 } }, { request: { enum: [1] } }), [])
  assert.deepEqual(
    changes(
      { response: { enum: [null, { a: 1, b: '2' }] } },
      { response: { enum: [{ b: '2', a: 1 }, null] } },
    ),
    [],
  )
  assert.deepEqual(severities({ request: { const: '1' } }, { request: { const: 1 } }), [
    ['breaking', 'enum'],
  ])
})

test('Adjacent large enum values remain distinct in JSON, YAML and exported reports', () => {
  const json = spec({ response: { type: 'integer', enum: [0] } }).replace(
    '[0]',
    '[9007199254740992]',
  )
  const yaml = `openapi: 3.1.0
paths:
  /orders:
    post:
      responses:
        200:
          description: Order
          content:
            application/json:
              schema: {type: integer, enum: [9007199254740992]}`
  assert.deepEqual(compare(json, yaml).findings, [])
  for (const source of [json, yaml]) {
    const report = compare(source, source.replace('9007199254740992', '9007199254740993'))
    assert.equal(report.counts.breaking, 1)
    assert.equal(report.findings[0].rule, 'enum')
    assert.equal(shouldFail(report, 'breaking'), true)
    for (const format of ['text', 'markdown', 'json']) {
      assert.match(formatReport(report, format), /9007199254740992[^]*9007199254740993/)
    }
    const exported = JSON.parse(formatReport(report, 'json'), (_, value, context) =>
      typeof value === 'number' && !Number.isSafeInteger(value) ? BigInt(context.source) : value,
    )
    assert.deepEqual(exported.findings[0].after.value, [9007199254740993n])
  }
  assert.equal(
    compare(json, json.replace('[9007199254740992]', '["9007199254740992"]')).counts.breaking,
    1,
  )
})

test('Int64 bounds compare by direction across integer and floating-point values', () => {
  const body = (min, max) =>
    spec({
      request: { minimum: JSON.rawJSON(min), maximum: JSON.rawJSON(max) },
      response: { minimum: JSON.rawJSON(min), maximum: JSON.rawJSON(max) },
    })
  const all = body('-9223372036854775808', '9223372036854775807')
  assert.deepEqual(compare(all, all).findings, [])
  for (const next of [body('-9223372036854775807', '9223372036854775806'), body('-1.5', '0')]) {
    const report = compare(all, next)
    assert.deepEqual(report.counts, { breaking: 2, compatible: 2, review: 0 })
    for (const finding of report.findings)
      assert.equal(
        finding.severity,
        finding.scope.startsWith('Request') ? 'breaking' : 'compatible',
      )
  }
  assert.throws(() => compare(all, body('0', '9.223372036854776e18')), /integer literal/)
})

test('A const constrains an enum on the same schema in both directions', () => {
  const options = { enum: ['draft', 'sent', null] }
  const constrained = { ...options, const: null }
  const findings = changes(
    { request: options, response: constrained },
    { request: constrained, response: options },
  )
  assert.deepEqual(
    findings.map((f) => f.severity),
    ['breaking', 'breaking'],
  )
  assert.deepEqual(findings[0].after.value, [null])
  assert.match(findings[0].after.pointer, /\/const$/)
  assert.match(findings[1].before.pointer, /\/const$/)
  const value = { a: 'x', b: 1 }
  assert.deepEqual(
    changes({ request: { const: value } }, { request: { const: value, enum: [{ b: 1, a: 'x' }] } }),
    [],
  )
  const impossible = { ...options, const: 'archived' }
  assert.deepEqual(severities({ request: constrained }, { request: impossible }), [
    ['breaking', 'enum'],
  ])
})

test('Integer is a subtype of number and a 3.0 nullable input maps to a 3.1 union', () => {
  const narrow = { type: 'integer' },
    wide = { type: 'number' }
  assert.deepEqual(
    severities({ request: narrow, response: wide }, { request: wide, response: narrow }),
    [
      ['compatible', 'type'],
      ['compatible', 'type'],
    ],
  )
  assert.deepEqual(
    changes(
      { openapi: '3.0.3', request: { type: 'string', nullable: true } },
      { request: { type: ['null', 'string'] } },
    ),
    [],
  )
  assert.deepEqual(
    severities({ response: { type: 'string' } }, { response: { type: ['null', 'string'] } }),
    [['breaking', 'type']],
  )
})

test('Requiredness is directional and preserves read-only and write-only semantics', () => {
  const id = { type: 'string' }
  assert.deepEqual(
    severities(
      { request: field(id), response: field(id, true) },
      { request: field(id, true), response: field(id) },
    ),
    [
      ['breaking', 'required'],
      ['breaking', 'required'],
    ],
  )
  const hidden = {
    request: field({ readOnly: true }, true),
    response: field({ writeOnly: true }, true),
  }
  assert.deepEqual(
    changes({ request: { type: 'object' }, response: { type: 'object' } }, hidden),
    [],
  )
})

test('Request property removal and response property addition break against closed objects', () => {
  const closed = { type: 'object', additionalProperties: false }
  const expanded = { ...closed, properties: { id: { type: 'string' } } }
  assert.deepEqual(
    severities({ request: expanded, response: closed }, { request: closed, response: expanded }),
    [
      ['breaking', 'property-removed'],
      ['breaking', 'property-added'],
    ],
  )
})

test('Array items, map values and limits are checked recursively', () => {
  const a = {
    type: 'array',
    items: { type: 'object', additionalProperties: { type: 'integer', minimum: 0 } },
  }
  const b = {
    type: 'array',
    items: { type: 'object', additionalProperties: { type: 'integer', minimum: 1 } },
    uniqueItems: true,
    maxItems: 10,
  }
  const report = changes({ request: a }, { request: b })
  assert.deepEqual(
    report.map((node) => node.rule),
    ['maxItems', 'uniqueItems', 'minimum'],
  )
  assert.ok(report.every((node) => node.severity === 'breaking'))
  assert.equal(report.at(-1).title, '$[].* minimum changed')
})

test('Explicit zero length or count minima do not narrow an unconstrained input', () => {
  for (const [type, key] of [
    ['string', 'minLength'],
    ['array', 'minItems'],
    ['object', 'minProperties'],
  ]) {
    const implicit = { type }
    const explicit = { type, [key]: 0 }
    assert.deepEqual(
      changes({ request: implicit, response: explicit }, { request: explicit, response: implicit }),
      [],
    )
    assert.deepEqual(severities({ request: implicit }, { request: { type, [key]: 1 } }), [
      ['breaking', key],
    ])
  }
  assert.deepEqual(
    severities({ request: { type: 'number' } }, { request: { type: 'number', minimum: 0 } }),
    [['breaking', 'minimum']],
  )
})

test('A recursive collection can be compared with an unconstrained collection in either direction', () => {
  const ref = { $ref: '#/components/schemas/Tree' }
  for (const [type, key] of [
    ['array', 'items'],
    ['object', 'additionalProperties'],
  ]) {
    const open = { type }
    const root = { components: { schemas: { Tree: { type, [key]: ref } } } }
    const findings = changes(
      { request: open, response: ref, root },
      { request: ref, response: open, root },
    )
    assert.deepEqual(
      findings.map((f) => f.severity),
      ['breaking', 'breaking'],
    )
    assert.equal(findings[0].before.missing, true)
    assert.ok(findings[0].before.pointer.endsWith('/' + key + '/type'))
    assert.equal(findings[0].after.pointer, '/components/schemas/Tree/type')
    assert.deepEqual(changes({ request: ref, root }, { request: ref, root }), [])
  }
})

test('Boolean schemas treat unconstrained maps as open and closed maps as restrictive', () => {
  const open = { type: 'object' },
    closed = { ...open, additionalProperties: false }
  assert.deepEqual(
    severities({ request: open, response: closed }, { request: closed, response: open }),
    [
      ['breaking', 'schema'],
      ['breaking', 'schema'],
    ],
  )
  assert.deepEqual(
    changes({ request: open }, { request: { ...open, additionalProperties: true } }),
    [],
  )
  assert.deepEqual(
    changes({ request: open }, { request: { ...open, additionalProperties: {} } }),
    [],
  )
})

test('A named property replacing a typed map entry needs review', () => {
  const map = { type: 'object', additionalProperties: { type: 'string' } }
  const fixed = { ...map, properties: { size: { type: 'integer' } } }
  assert.deepEqual(severities({ response: map }, { response: fixed }), [
    ['review', 'property-added'],
  ])
})

test('Making a field required cannot hide a conflict with a typed map', () => {
  const map = { type: 'object', additionalProperties: { type: 'string' } }
  const fixed = { ...map, properties: { id: { type: 'integer' } }, required: ['id'] }
  for (const [from, to, rule] of [
    [{ response: map }, { response: fixed }, 'property-added'],
    [{ request: fixed }, { request: map }, 'property-removed'],
  ]) {
    const findings = changes(from, to)
    assert.ok(findings.some((f) => f.rule === 'required' && f.severity === 'compatible'))
    const review = findings.find((f) => f.rule === rule && f.severity === 'review')
    assert.ok(review, 'Expected a typed map review for ' + rule)
    assert.match(review.message, /additionalProperties/)
  }
})

test('Typing an optional request extension can reject previously valid values', () => {
  const next = field({ type: 'integer' })
  for (const open of [{ type: 'object' }, { type: 'object', additionalProperties: true }]) {
    const [finding] = changes({ request: open }, { request: next })
    assert.equal(finding.severity, 'breaking')
    assert.equal(finding.rule, 'property-added')
    assert.match(finding.title, /\.id added/)
    assert.match(finding.after.pointer, /\/properties\/id$/)
    assert.deepEqual(severities({ response: open }, { response: next }), [
      ['compatible', 'property-added'],
    ])
    assert.deepEqual(severities({ request: open }, { request: field({ description: 'Any' }) }), [
      ['compatible', 'property-added'],
    ])
    assert.deepEqual(severities({ request: open }, { request: field({ oneOf: [{}] }) }), [
      ['review', 'property-added'],
    ])
  }
  const closed = { type: 'object', additionalProperties: false }
  assert.deepEqual(severities({ request: closed }, { request: { ...closed, ...next } }), [
    ['compatible', 'property-added'],
  ])
})

test('Dropping an optional response constraint can expose readers to different values', () => {
  const typed = field({ type: 'integer' })
  for (const open of [{ type: 'object' }, { type: 'object', additionalProperties: true }]) {
    const [finding] = changes({ response: typed }, { response: open })
    assert.equal(finding.severity, 'breaking')
    assert.equal(finding.rule, 'property-removed')
    assert.match(finding.before.pointer, /\/properties\/id$/)
    assert.match(finding.message, /response/)
  }
  const closed = { type: 'object', additionalProperties: false }
  assert.deepEqual(severities({ response: typed }, { response: closed }), [
    ['review', 'property-removed'],
    ['compatible', 'schema'],
  ])
})

test('Operation-level parameters override inherited ones and header names ignore case', () => {
  const param = { in: 'header', name: 'x-order', required: true, schema: { type: 'string' } }
  const item = { parameters: [param] }
  const operation = { parameters: [{ ...param, name: 'X-Order', required: false }] }
  assert.deepEqual(severities({ item, operation }, { item }), [['breaking', 'required']])
  assert.deepEqual(
    changes({ item }, { operation: { parameters: [{ ...param, name: 'X-Order' }] } }),
    [],
  )
})

test('Response headers starting with X- are compared as ordinary headers', () => {
  const headers = { 'X-Receipt': { required: true, schema: { type: 'string' } } }
  const withHeaders = { operation: { responses: { 200: { description: 'Order', headers } } } }
  const without = { operation: { responses: { 200: { description: 'Order' } } } }
  assert.deepEqual(severities(withHeaders, without), [['breaking', 'header']])
})

test('Body presence, removed response media and new statuses are checked independently', () => {
  const next = {
    operation: {
      requestBody: { required: true, ...media({}) },
      responses: { 200: { description: 'Empty' }, 404: { description: 'Missing' } },
    },
  }
  assert.deepEqual(severities({}, next), [
    ['breaking', 'body'],
    ['breaking', 'media'],
    ['review', 'status'],
  ])
})

test('Schema composition is sent to review even on identical input', () => {
  const example = { request: { oneOf: [{ type: 'integer' }, { type: 'string' }] } }
  assert.deepEqual(severities(example, example), [['review', 'schema-composition']])
})

test('Local pointer escaping, UTF-8 fragment decoding and recursive models preserve per-use findings', () => {
  const model = (type) => {
    const ref = { $ref: '#/components/schemas/A~1B~0%20C' }
    const root = {
      components: {
        schemas: { 'A/B~ C': { type: 'object', properties: { next: ref, value: { type } } } },
      },
    }
    return { root, response: { properties: { left: ref, right: ref } } }
  }
  const findings = changes(model('integer'), model('number'))
  assert.deepEqual(
    findings.map((f) => f.title),
    ['$.left.value type changed', '$.right.value type changed'],
  )
  assert.equal(findings[0].after.pointer, '/components/schemas/A~1B~0 C/properties/value/type')
})

test('Security changes are reviewed, including effective operation overrides', () => {
  const root = {
    security: [{ key: [] }],
    components: { securitySchemes: { key: { type: 'apiKey', name: 'X-Key', in: 'header' } } },
  }
  assert.deepEqual(severities({}, { root }), [
    ['review', 'security-schemes'],
    ['review', 'security'],
  ])
  const operation = { security: [] }
  assert.deepEqual(severities({ operation }, { root, operation }), [['review', 'security-schemes']])
})

test('Bad version, duplicate keys, aliases, malformed YAML and oversized input fail clearly', () => {
  for (const [doc, message] of [
    ['openapi: 2.0.0\npaths: {}', /3.0.x/],
    ['openapi: 3.1.0\npaths: {}\npaths: {}', /unique/],
    ['openapi: 3.1.0\ninfo: &a {}\npaths: *a', /aliases/],
    ['a: [', /Line 1/],
    ['a'.repeat(2 * 1024 * 1024 + 1), /2 MiB/],
  ])
    assert.throws(() => compare(input, doc), message)
})

test('References that leave the document, target missing schemas or form bare cycles are errors', () => {
  for (const [ref, message] of [
    ['other.yaml#/Item', /Bundle external/],
    ['#/missing', /Cannot resolve/],
    ['#/components/schemas/Item', /Circular/],
    ['#/components/~2', /Invalid pointer/],
  ]) {
    const schema = { $ref: ref }
    const item = { response: schema, root: { components: { schemas: { Item: schema } } } }
    assert.throws(() => changes(item, item), message)
  }
})

test('Invalid response, parameter, and field types do not quietly compare equal', () => {
  for (const [item, message] of [
    [{ operation: { responses: {} } }, /response/],
    [{ operation: { parameters: [{ name: 'id', in: 'path' }] } }, /required/],
    [{ request: { type: 'unexpected' } }, /schema type/],
    [{ response: { required: 'yes' } }, /array/],
    [{ response: { enum: 'yes' } }, /array/],
  ])
    assert.throws(() => changes(item, item), message)
})

test('Markdown escapes file names, mention syntax and format characters', () => {
  const report = compare(spec({ path: '/<img>@example|[a](b)' }), spec(), ['a\n## ignored', 'b'])
  const md = formatReport(report, 'markdown')
  assert.doesNotMatch(md, /<img>|@example|\n## ignored|\[a\]\(b\)/)
  assert.match(md, /&lt;img&gt;&#64;example/)
  assert.deepEqual(JSON.parse(formatReport(report, 'json')), report)
})

test('Strict review includes breaking findings and never does not block', () => {
  const breaking = compare(input, output)
  const review = compare(spec(), spec({ operation: { operationId: 'get' } }))
  assert.equal(shouldFail(breaking, 'review'), true)
  assert.equal(shouldFail(breaking, 'never'), false)
  assert.equal(shouldFail(review, 'review'), true)
  assert.equal(shouldFail(review, 'breaking'), false)
})
