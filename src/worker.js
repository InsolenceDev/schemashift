import { compare } from './compare.js'

self.onmessage = ({ data: files }) => {
  try {
    const report = compare(
      files[0].source,
      files[1].source,
      files.map((file) => file.name),
    )
    self.postMessage({ report })
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}
