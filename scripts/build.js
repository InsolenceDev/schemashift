import { build } from 'esbuild'
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { icons } from 'lucide'

await mkdir('dist', { recursive: true })
const html = await readFile('src/index.html', 'utf8')
const output = html.replace(/<i data-icon="(\w+)"><\/i>/g, (_, name) => {
  if (!icons[name]) throw new Error('Unknown icon ' + name)
  const shapes = icons[name]
    .map(
      ([tag, attrs]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>',
    )
    .join('')
  return (
    '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" fill="none">' +
    shapes +
    '</svg>'
  )
})
await writeFile('dist/index.html', output)
await build({
  entryPoints: ['src/app.js', 'src/worker.js'],
  loader: { '.yaml': 'text' },
  bundle: true,
  format: 'esm',
  outdir: 'dist',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
})
for (const file of ['style.css', 'icon.svg']) await copyFile('src/' + file, 'dist/' + file)
for (const [name, file] of [
  ['manrope', '@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2'],
  ['plex', '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2'],
])
  await copyFile('node_modules/' + file, 'dist/' + name + '.woff2')
const dependencies = ['yaml', 'lucide', '@fontsource-variable/manrope', '@fontsource/ibm-plex-mono']
const licenses = ['LICENSE', ...dependencies.map((dep) => 'node_modules/' + dep + '/LICENSE')]
await writeFile(
  'dist/credits.txt',
  (
    await Promise.all(licenses.map(async (path) => path + '\n\n' + (await readFile(path, 'utf8'))))
  ).join('\n\n'),
)
