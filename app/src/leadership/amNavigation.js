import { meetingTypes } from './meetingModel.js'

export const sections = { accountability: 'Accountability', ...meetingTypes, schedule: 'Meeting Schedule', photos: 'Flagged Photos' }
export const workspacePath = '/am-entry/leadership'
export const reviewPath = workspacePath + '/compliance'

export function sectionFor(search) {
  const id = new URLSearchParams(search).get('section')
  return Object.hasOwn(sections, id) ? id : 'accountability'
}

export function sectionPath(id) {
  return workspacePath + '?section=' + id
}
