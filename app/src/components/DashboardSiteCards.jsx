export function DashboardSiteGrid({ children }) {
  return <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{children}</div>
}

export function DashboardSiteCard({ name, flagged, children }) {
  return <div className={`min-w-0 rounded-xl border p-4 ${
    flagged
      ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-900/10'
      : 'border-gray-100 dark:border-tm-dark-border bg-white dark:bg-tm-dark-surface'
  }`}>
    <div className="mb-2 break-words font-brand text-sm font-bold text-tm-blue dark:text-tm-teal">{name}</div>
    {children}
  </div>
}
