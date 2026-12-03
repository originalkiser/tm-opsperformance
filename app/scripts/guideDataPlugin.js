import { readFileSync } from 'node:fs'
import { buildGuideIndex } from './guideIndex.js'

const source = new URL('../../documentation/tm-ops-user-guides/', import.meta.url)

export function guideDataPlugin() {
  return {
    name: 'tm-guide-control-index',
    resolveId(id) {
      if (id === 'virtual:tm-guide-index') return '\0' + id
    },
    load(id) {
      if (id !== '\0virtual:tm-guide-index') return
      const read = name => {
        const file = new URL(name + '/control-index.csv', source)
        this.addWatchFile(decodeURIComponent(file.pathname))
        return readFileSync(file, 'utf8')
      }
      return 'export default ' + JSON.stringify({
        admin: buildGuideIndex(read('admin')),
        store: buildGuideIndex(read('store-manager')),
      })
    },
  }
}
