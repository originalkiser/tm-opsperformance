export function CommentBadge({ count }) {
  if (!count?.total) return null
  return <span className={'inline-block rounded-full px-2 py-1 text-xs font-bold ' +
    (count.unread ? 'bg-amber-200 text-amber-950' : 'bg-teal-100 text-teal-950')}>
    {count.total} {count.total === 1 ? 'message' : 'messages'}{count.unread ? ' · ' + count.unread + ' pending' : ''}
  </span>
}
