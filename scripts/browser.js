import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { run } from './check.js'

await run(async ({ page, get, click, download, fit, scan }) => {
  const field = (id) => get(id).textContent()
  const filter = (severity) => page.locator('[data-filter="' + severity + '"]').click()
  const rows = page.locator('.row')
  const waitForResult = async () => {
    await get('editor').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => !document.querySelector('#export').disabled)
  }
  await get('finding-0').waitFor()
  assert.equal(await rows.count(), 8)
  assert.equal(await field('route'), 'GET /orders/{id}')
  assert.equal(await get('source-after').locator('span').textContent(), 'proposed.yaml:64')
  assert.match(await field('after'), /\+ "refunded"/)
  await page.locator('#pointers summary').click()
  assert.equal(await field('pointer-after'), '#/components/schemas/Order/properties/status/enum')
  await click('source-after')
  const selection = await get('proposed').evaluate((n) =>
    n.value.slice(n.selectionStart, n.selectionEnd),
  )
  assert.equal(selection.trim(), 'enum:')
  await scan()
  await page.keyboard.press('Escape')
  await click('next')
  assert.equal(await field('route'), 'DELETE /orders/{id}')
  await click('prev')
  await filter('review')
  assert.equal(await rows.count(), 1)
  await click('export')
  await scan()
  const json = await download('json')
  assert.equal(json.name, 'schemashift.json')
  assert.equal(JSON.parse(json.bytes).findings.length, 8)
  await click('export')
  assert.match(
    (await download('markdown')).bytes.toString(),
    /## Schemashift — 4 breaking, 1 to review, 3 compatible/,
  )
  await click('cli')
  await scan()
  await page.keyboard.press('Escape')

  await fit(390)
  await filter('breaking')
  assert.equal(await rows.count(), 4)
  await click('finding-2')
  assert.equal(await field('position'), '3 of 4')
  assert.equal(await get('inspector').evaluate((n) => n.previousElementSibling.id), 'finding-2')
  await click('next')
  assert.match(await field('finding'), /quantity/)
  await get('search').fill('refunded')
  assert.equal(await rows.count(), 1)
  await get('search').fill('nowhere')
  assert.equal(await rows.count(), 0)
  await get('empty').waitFor()
  await get('search').fill('')
  assert.equal(await rows.count(), 4)
  await scan()
  await click('reverse')
  await waitForResult()
  assert.equal(await get('left').locator('span').textContent(), 'proposed.yaml')
  await click('edit')
  await fit(320)
  await get('proposed').fill('bad: [')
  await click('compare')
  await get('error').waitFor()
  assert.match(await field('error'), /Line 1/)
  await click('cancel')
  assert.equal(await get('left').locator('span').textContent(), 'proposed.yaml')
  await click('edit')
  for (const id of ['base', 'proposed']) {
    await get('file-' + id).setInputFiles('examples/base.yaml')
    await page.waitForFunction(
      (id) => document.getElementById('name-' + id).textContent === 'base.yaml',
      id,
    )
  }
  await click('compare')
  await waitForResult()
  await get('empty').waitFor()
  assert.match(await field('empty'), /No changes/)
  await scan()
  await click('edit')
  await get('file-proposed').setInputFiles({
    name: 'big.json',
    mimeType: 'application/json',
    buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
  })
  await get('error').waitFor()
  assert.match(await field('error'), /2 MiB/)
  const api = { openapi: '3.1.0', info: { title: 'A'.repeat(90), version: '1.0' }, paths: {} }
  await get('base').fill(JSON.stringify(api))
  for (let i = 0; i < 121; i++)
    api.paths['/books/' + i + '/' + 'x'.repeat(100)] = {
      get: { responses: { 200: { description: 'ok' } } },
    }
  await get('proposed').fill(JSON.stringify(api))
  await click('compare')
  await waitForResult()
  await fit(320)
  assert.equal(await rows.count(), 60)
  await click('more')
  assert.equal(await rows.count(), 120)
  await click('finding-119')
  await click('next')
  assert.equal(await field('position'), '121 of 121')
  assert.equal(await get('more').isVisible(), false)
  await fit(1360)
  await click('edit')
  const sample = await readFile('examples/base.yaml', 'utf8')
  const withId = (id) =>
    sample.replace('id: { type: string }', 'id: { type: integer, enum: [' + id + '] }')
  await get('base').fill(withId('9007199254740992'))
  await get('proposed').fill(withId('9007199254740993'))
  await click('compare')
  await waitForResult()
  assert.equal(await rows.count(), 1)
  assert.equal(await field('severity'), 'Breaking')
  assert.equal(await get('before').locator('.delta').textContent(), '− 9007199254740992')
  assert.equal(await get('after').locator('.delta').textContent(), '+ 9007199254740993')
  await get('search').fill('9007199254740993')
  assert.equal(await rows.count(), 1)
  await click('export')
  const exact = (await download('json')).bytes.toString()
  assert.match(exact, /\[\s*9007199254740992\s*\][^]*\[\s*9007199254740993\s*\]/)
  await click('export')
  assert.match(
    (await download('markdown')).bytes.toString(),
    /9007199254740992[^]*9007199254740993/,
  )
  await click('edit')
  await click('reset')
  assert.equal(await get('base').inputValue(), sample.replaceAll('\r\n', '\n'))
  await click('compare')
  await waitForResult()
  assert.equal(await rows.count(), 8)
  assert.equal(await field('title'), 'Orders API')
})
