import adminGuide from '../../../documentation/tm-ops-user-guides/admin/README.md?raw'
import storeGuide from '../../../documentation/tm-ops-user-guides/store-manager/README.md?raw'
import shared from '../../../documentation/tm-ops-user-guides/shared/workflows.md?raw'
import metrics from '../../../documentation/tm-ops-user-guides/shared/metrics-and-dates.md?raw'
import training from '../../../documentation/tm-ops-user-guides/training.json'
import release from '../../../documentation/tm-ops-user-guides/release.json'
import controls from 'virtual:tm-guide-index'
import { guideId, guideSections } from './guideModel.js'

const photos = import.meta.glob('../../../documentation/tm-ops-user-guides/**/*.jpg', { eager: true, query: '?url', import: 'default' })

export function loadGuide(role) {
  const admin = role === 'admin'
  return {
    title: admin ? 'Administrator guide' : 'Store Manager guide',
    release,
    sections: guideSections(admin ? adminGuide : storeGuide, shared, metrics),
    controls: controls[role],
    training: training.filter(task => task.roles.includes(role)).map(task => ({
      ...task,
      id: guideId(task.title),
      imageUrl: photos['../../../documentation/tm-ops-user-guides/' + task.image],
    })),
  }
}
