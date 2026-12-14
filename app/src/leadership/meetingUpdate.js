// Carry only a pointer across this tab's update. Never cache the meeting body.
export function meetingResume(state, account, admin) {
  const value = state?.tmMeeting
  if (!admin || !account || value?.account !== account || !value.id ||
      !['monday', 'friday', 'one_on_one'].includes(value.kind) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.date) || !Number.isFinite(Date.parse(value.date))) return null
  return value
}

export async function reopenMeeting(pointer, entries, rpc) {
  if (!entries.some(row => row.id === pointer.id && row.kind === pointer.kind && row.can_open)) return null
  const saved = await rpc('leadership_open_entry', { p_id: pointer.id })
  return saved?.id === pointer.id && saved.kind === pointer.kind ? saved : null
}

export function meetingReady(saved, autosave, busy, uploading, reviewing) {
  return !!saved?.id && !autosave.pending && autosave.status !== 'failed' &&
    !busy && !uploading && !reviewing
}
