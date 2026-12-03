import { useMemo, useRef, useState } from 'react'
import { loadGuide } from './guideData'
import { contentBlocks, guideMatches, plainText } from './guideModel'

const panel = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-card'
const button = 'inline-flex min-h-11 items-center rounded-md border border-current px-3 text-sm font-semibold aria-pressed:bg-tm-teal aria-pressed:text-tm-navy'
const link = 'font-semibold text-tm-blue underline underline-offset-2 dark:text-tm-teal'

function Inline({ value }) {
  return value.split(/(\*\*[^*]+\*\*)/).map((part, index) =>
    part.startsWith('**') ? <strong key={index}>{plainText(part)}</strong> : plainText(part))
}

function SectionContent({ section }) {
  return contentBlocks(section.lines).map(({ type, items }, index) => {
    if (type === 'table') return <div key={index} className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-tm-navy text-white"><tr>{items[0].map((value, idx) =>
          <th key={idx} scope="col" className="p-2"><Inline value={value} /></th>)}</tr></thead>
        <tbody>{items.slice(1).map((row, idx) => <tr key={idx} className="border-b border-slate-200 align-top dark:border-tm-dark-border">
          {row.map((value, column) => <td key={column} className="p-2"><Inline value={value} /></td>)}
        </tr>)}</tbody>
      </table>
    </div>
    if (type === 'list') return <ul key={index} className="list-disc space-y-2 pl-5">{items.map((value, idx) =>
      <li key={idx}><Inline value={value} /></li>)}</ul>
    return <p key={index}><Inline value={items[0]} /></p>
  })
}

function TrainingTask({ task }) {
  return <article id={task.id} className={panel + ' scroll-mt-4 space-y-3'}>
    <h3 tabIndex={-1} className="text-lg font-bold">{task.title}</h3>
    <ol className="list-decimal space-y-1 pl-5">{task.steps.map(step => <li key={step}>{step}</li>)}</ol>
    <figure className="space-y-2">
      <div className="relative inline-block max-w-full overflow-hidden rounded-md border border-slate-300 align-top">
        <img src={task.imageUrl} alt={task.alt} className="block max-h-[32rem] max-w-full" loading="lazy" />
        {task.notes.map(({ x, y, label }, index) => <span key={label} aria-hidden="true"
          className="absolute grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white bg-tm-navy text-xs font-bold text-white shadow"
          style={{ left: x + '%', top: y + '%' }}>{index + 1}</span>)}
      </div>
      <figcaption><ol className="list-decimal space-y-1 pl-5 text-sm">{task.notes.map(note => <li key={note.label}>{note.label}</li>)}</ol></figcaption>
    </figure>
  </article>
}

export default function UserGuide({ roles }) {
  const [edition, setEdition] = useState(roles[0])
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const anchor = useRef(null)
  const role = roles.includes(edition) ? edition : roles[0]
  const guide = useMemo(() => loadGuide(role), [role])
  const { title, release, training, sections, controls } = guide
  const matchingTasks = training.filter(task => guideMatches(query, task.title, ...task.steps, ...task.notes.map(note => note.label)))
  const matchingSections = sections.filter(section => guideMatches(query, section.title, ...section.lines))
  const matchingControls = controls.filter(item => guideMatches(query, item.label, ...item.locations))
  const showChanges = guideMatches(query, "What's New", ...release.whatsNew)
  const matches = matchingTasks.length + matchingSections.length + matchingControls.length + Number(showChanges)
  const contents = [
    ...(showChanges ? [{ id: 'whats-new', title: 'What’s New' }] : []),
    ...matchingTasks, ...matchingSections,
    ...(matchingControls.length ? [{ id: 'control-index', title: 'Alphabetical control index' }] : []),
  ]

  // HashRouter owns the document hash. Scroll within the guide without changing it.
  function jump(event, id) {
    event.preventDefault()
    const section = document.getElementById(id)
    section?.scrollIntoView({ block: 'start' })
    section?.querySelector('h2,h3')?.focus({ preventScroll: true })
  }

  async function download() {
    setBusy(true); setError('')
    try {
      const { createGuidePdf } = await import('./guidePdf')
      const pdf = await createGuidePdf(guide)
      if (anchor.current) pdf.save(`TM Ops - ${title} - v${release.version}.pdf`)
    } catch (failure) {
      if (anchor.current) setError(failure.message || 'The PDF could not be prepared.')
    } finally {
      if (anchor.current) setBusy(false)
    }
  }

  return <div ref={anchor} className="space-y-4">
    {roles.length > 1 && <div role="group" aria-label="Guide edition" className="flex flex-wrap gap-2">
      {roles.map(view => <button key={view} type="button" aria-pressed={role === view} className={button}
        onClick={() => { setEdition(view); setQuery(''); setError('') }} disabled={busy}>
        {view === 'admin' ? 'Administrator' : 'Store Manager'}
      </button>)}
    </div>}
    <header className={panel + ' flex flex-wrap items-center justify-between gap-3'}>
      <div>
        <h2 className="text-xl font-bold">{title}</h2>
        <p className="text-sm">Guide v{release.version} · {release.applicationRelease}</p>
        <p className="break-all text-xs">Application commit {release.applicationCommit}</p>
      </div>
      <button className={button} onClick={download} disabled={busy}>{busy ? 'Preparing PDF…' : 'Download searchable PDF'}</button>
      {error && <p role="alert" className="w-full text-red-700 dark:text-red-300">{error}</p>}
    </header>
    <label className={panel + ' grid gap-2 text-sm font-semibold'}>Search guide
      <input type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder="Feature, task, button, field or metric" className="min-h-11 w-full rounded-md border border-slate-400 bg-transparent px-3" />
    </label>
    {query.trim() && <p role="status" className="text-sm">{matches ? `${matches} matches` : 'No matches. Try a different control or task.'}</p>}
    <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      {!!contents.length && <nav aria-label="Guide contents" className={panel + ' lg:sticky lg:top-4 lg:max-h-[86vh] lg:overflow-y-auto'}>
        <h2 className="mb-2 font-bold">Contents</h2>
        <ul className="space-y-1 text-sm">{contents.map(item => <li key={item.id}>
          <a className={link + ' inline-block py-1'} href={'#' + item.id} onClick={event => jump(event, item.id)}>{item.title}</a>
        </li>)}</ul>
      </nav>}
      <div className="min-w-0 space-y-4">
        {showChanges && <section id="whats-new" className={panel + ' scroll-mt-4 space-y-2'}>
          <h2 tabIndex={-1} className="text-lg font-bold">What’s New</h2>
          <ul className="list-disc space-y-1 pl-5">{release.whatsNew.map(item => <li key={item}>{item}</li>)}</ul>
        </section>}
        {matchingTasks.map(task => <TrainingTask key={task.id} task={task} />)}
        {matchingSections.map(section => <section key={section.id} id={section.id} className={panel + ' scroll-mt-4 space-y-3'}>
          <h2 tabIndex={-1} className="text-lg font-bold">{section.title}</h2>
          <SectionContent section={section} />
        </section>)}
        {!!matchingControls.length && <section id="control-index" className={panel + ' scroll-mt-4'}>
          <h2 tabIndex={-1} className="mb-3 text-lg font-bold">Alphabetical control index</h2>
          <dl className="grid gap-x-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            {matchingControls.map(item => <div key={item.label} className="contents">
              <dt className="border-t border-slate-200 pt-2 font-semibold dark:border-tm-dark-border">{item.label}</dt>
              <dd className="pb-2 text-sm sm:border-t sm:border-slate-200 sm:pt-2 dark:border-tm-dark-border">{item.locations.join(' · ')}</dd>
            </div>)}
          </dl>
        </section>}
      </div>
    </div>
  </div>
}
