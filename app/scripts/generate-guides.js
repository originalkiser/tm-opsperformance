import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createGuide } from '../src/guides/guideModel.js'
import { createGuidePdf } from '../src/guides/guidePdf.js'
import { buildGuideIndex } from './guideIndex.js'

const source = new URL('../../documentation/tm-ops-user-guides/', import.meta.url)
const read = file => readFile(new URL(file, source), 'utf8')
const [shared, metrics, workflowJson, releaseJson] = await Promise.all([
  read('shared/workflows.md'), read('shared/metrics-and-dates.md'), read('training.json'), read('release.json'),
])
const training = JSON.parse(workflowJson)
const release = JSON.parse(releaseJson)
const output = resolve(process.argv[2] || '../output/pdf')
await mkdir(output, { recursive: true })

for (const [role, folder] of [['admin', 'admin'], ['store', 'store-manager']]) {
  const guide = createGuide({
    role, shared, metrics, training, release,
    roleGuide: await read(folder + '/README.md'),
    controls: buildGuideIndex(await read(folder + '/control-index.csv')),
    imageUrl: path => new URL(path, source),
  })
  const pdf = await createGuidePdf(guide, readFile)
  const path = resolve(output, `TM Ops - ${guide.title} - v${release.version}.pdf`)
  await writeFile(path, Buffer.from(pdf.output('arraybuffer')))
  console.log(path)
}
