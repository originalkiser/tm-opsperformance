import { InteractiveReportTable } from './ReportTableLayout'
import { useEffect, useRef, useState } from 'react'
import { addDays, applyLeadership, breakLength, clock, days, leaders, minutes, shiftPaidMinutes } from '../utils/laborPlanner'

export function scheduleRows(shifts, roster, roles, assigned = {}, includeRoster = false) {
  const byKey = new Map()
  for (const [index, shift] of shifts.entries()) {
    const key = shift.employeeId ? 'employee:' + shift.employeeId : 'role:' + shift.role
    if (!byKey.has(key)) byKey.set(key, {
      key, employeeId: shift.employeeId || '', name: shift.employeeId
        ? roster.find(employee => employee.id === shift.employeeId)?.name || 'Inactive or unavailable' : 'Unassigned',
      positions: new Set(), entries: [], total: 0,
    })
    const row = byKey.get(key)
    row.positions.add(shift.role)
    row.interim ||= shift.interim
    row.trainee ||= shift.trainee
    row.entries.push({ index, shift })
    row.total += shiftPaidMinutes(shift)
  }
  if (includeRoster) {
    // Keep employees available as destinations even after moving their last shift.
    const used = new Set(shifts.map(s => s.role))
    let number = 1
    for (const employee of roster) {
      if (employee.home) continue
      const key = 'employee:' + employee.id
      if (byKey.has(key)) continue
      const leader = Object.keys(assigned).find(role => assigned[role] === employee.id)
      while (used.has('CWA ' + number)) number++
      const role = leader || 'CWA ' + number
      used.add(role)
      byKey.set(key, { key, employeeId: employee.id, name: employee.name, positions: new Set([role]), entries: [], total: 0 })
    }
  }
  for (const role of roles) {
    if (![...byKey.values()].some(row => row.positions.has(role))) {
      const employee = roster.find(e => e.id === assigned[role])
      if (employee && !employee.home && !byKey.has('employee:' + employee.id)) {
        const key = 'employee:' + employee.id
        byKey.set(key, { key, employeeId: employee.id, name: employee.name, positions: new Set([role]), entries: [], total: 0 })
        continue
      }
      const key = 'role:' + role
      byKey.set(key, { key, employeeId: '', name: 'Unassigned', positions: new Set([role]), entries: [], total: 0 })
    }
  }
  return [...byKey.values()].sort((a, b) => {
    const rank = row => Math.min(...[...row.positions].map(role => leaders.includes(role) ? leaders.indexOf(role) : leaders.length))
    return rank(a) - rank(b) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key, undefined, { numeric: true })
  })
}

function ampm(value) {
  if (value == null) return '—'
  const hour = Math.floor(value / 60)
  return (hour % 12 || 12) + ':' + String(value % 60).padStart(2, '0') + (hour % 24 < 12 ? ' AM' : ' PM')
}

const hours = value => (value / 60).toFixed(2) + ' h'

export function ScheduledHours({ minutes, target }) {
  const over = target != null && minutes > target * 60
  return <dd className="text-xl font-bold"><span className={over ? 'text-red-600 dark:text-red-400' : undefined}>
    {hours(minutes)}{over && <span className="sr-only"> over target</span>}
  </span></dd>
}

export default function LaborScheduleMatrix({ shifts, roster, roles, assigned, week, combined, site, leave = [], print = false, disabled, onEdit, onMove, weather, version = shifts }) {
  const drag = useRef(null)
  const [picked, setPicked] = useState(null)
  const movable = !print && !disabled && !!onMove
  const selected = movable && picked?.version === version ? picked : null
  function place(item, row, day) {
    drag.current = null
    setPicked(null)
    if (movable && item?.version === version) onMove(item.index, row, day)
  }
  function dropEvents(row, day) {
    if (!movable) return {}
    return {
      onDragOver(event) {
        if (drag.current?.version !== version) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        event.currentTarget.classList.add('labor-target')
      },
      onDragLeave(event) {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) event.currentTarget.classList.remove('labor-target')
      },
      onDrop(event) {
        event.preventDefault()
        event.currentTarget.classList.remove('labor-target')
        place(drag.current, row, day)
      },
    }
  }
  const visitingWithoutShift = id => roster.find(e => e.id === id)?.home && !shifts.some(s => s.employeeId === id)
  const entriesForWeek = print ? [...shifts, ...leave.filter(s => !visitingWithoutShift(s.employeeId))
    .map(s => ({ ...s, leave: true, role: '' }))] : shifts
  const rows = scheduleRows(entriesForWeek, roster, print ? [] : roles, assigned, !print)
  // Keep leave out of editable shift indexes, drag targets and paid shift totals.
  const leaveByCell = new Map()
  if (!print) for (const item of leave) {
    if (!item.employeeId) continue
    const key = item.employeeId + ':' + item.day
    if (!leaveByCell.has(key)) leaveByCell.set(key, [])
    leaveByCell.get(key).push(item)
    if (!rows.some(row => row.employeeId === item.employeeId)) {
      const person = roster.find(e => e.id === item.employeeId)
      if (person?.home) continue
      rows.push({ key: 'employee:' + item.employeeId, employeeId: item.employeeId,
        name: person?.name || 'Inactive or unavailable', positions: new Set(), entries: [], total: 0 })
    }
  }
  const totals = days.map((_, i) => entriesForWeek.filter(s => s.day === i).reduce((sum, s) =>
    sum + (print ? s.leave ? s.minutes : s.end - s.start : shiftPaidMinutes(s)), 0))
  const renderScheduleRow = row => <tr key={row.key}>
        <th scope="row"><strong>{row.name}</strong>{!print && <small>{row.interim ? 'Hourly interim GM' : row.trainee ? 'Team lead trainee' : [...row.positions].join(' / ')}</small>}
          {!print && <small className="labor-person-total">{hours(row.total)} weekly</small>}
        </th>
        {days.map((day, index) => {
          const entries = row.entries.filter(entry => entry.shift.day === index).sort((a, b) => a.shift.start - b.shift.start)
          const timeOff = leaveByCell.get(row.employeeId + ':' + index) || []
          const badge = timeOff.length > 0 && <span className="labor-leave">
            {timeOff.map((item, i) => <span key={i}>{item.sick ? 'Sick' : 'PTO'} · {Number((item.minutes / 60).toFixed(2))} h</span>)}
            {!!entries.length && <strong>Check shift</strong>}
          </span>
          const content = entries.map(({ index: shiftIndex, shift }) =>
            <span className={'labor-shift' + (leaders.includes(shift.role) ? ' labor-shift-leader' : '') + (!print && shift.start>=720?' labor-late':'')} key={shiftIndex}>
              {shift.start != null && shift.end != null && <>{ampm(shift.start)}–{ampm(shift.end)}</>}
              {shift.leave && <small>{shift.sick ? 'Sick' : 'Paid Time Off'}</small>}
            </span>)
          const name = row.name + ', ' + [...row.positions].join(' / ') + ', ' + day + timeOff.map(item => ', ' + (item.sick ? 'Sick' : 'PTO') + ' ' + hours(item.minutes)).join('')
          const edit = () => onEdit(row, index, entries)
          return <td key={day} {...dropEvents(row, index)}>
            {!!entries.length && badge}
            {print || disabled ? (entries.length ? content : badge) : selected ?
              <button type="button" className="labor-cell-button labor-destination" aria-label={'Move to ' + name}
                onClick={() => place(selected, row, index)}>{content.length ? content : badge || 'Move here'}</button>
              : !movable || !entries.length ?
                <button type="button" className="labor-cell-button" aria-label={name + (entries.length ? ', edit shifts' : ', add shift')}
                  onClick={edit}>{entries.length ? content : badge}</button>
                : entries.map(({ shift, index: shiftIndex }, i) => {
                  const label = name + ', ' + ampm(shift.start) + '–' + ampm(shift.end)
                  const item = { index: shiftIndex, version, label }
                  return <div key={shiftIndex} className="labor-movable" draggable
                    onDragStart={event => {
                      drag.current = item
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', 'Shift')
                    }}
                    onDragEnd={event => {
                      drag.current = null
                      event.currentTarget.closest('table')?.querySelectorAll('.labor-target').forEach(cell => cell.classList.remove('labor-target'))
                    }}>
                    <button type="button" className="labor-grip" title="Move shift" aria-label={'Move shift ' + label}
                      onClick={() => setPicked(item)}>⠿</button>
                    <button type="button" className="labor-cell-button" aria-label={'Edit shifts ' + label} onClick={edit}>{content[i]}</button>
                  </div>
                })}
          </td>
        })}
      </tr>
  const totalRow = <tr><th scope="row">Weekly total<small>{hours(print ? totals.reduce((a,b) => a+b, 0) : combined)}</small></th>
        {days.map((day, index) => <td key={day}>{hours(totals[index])}</td>)}
      </tr>
  if (!print) return <div onKeyDown={event => { if (event.key === 'Escape') setPicked(null) }}>
    {selected && <p role="status" className="mb-2 text-sm">Moving {selected.label}. Select a destination cell. <button type="button" className="underline" onClick={() => setPicked(null)}>Cancel move</button></p>}
    <InteractiveReportTable id="weekly-labor-schedule" label="Weekly schedule"
    className="labor-matrix" scrollClass="labor-matrix-scroll" rows={rows} renderRow={renderScheduleRow}
    defaultSort={{ col: 'original', dir: 'asc' }} footer={totalRow} footerGroup
    columns={[
      { key: 'employee', label: 'Employee / Position', type: 'text', width: 154, value: row => row.name },
      ...days.map((day, index) => ({
        key: day, label: day, width: 142, supplement: weather?.(index), heading: <>{day}<small>{addDays(week, index)}</small></>,
        type: 'number', value: row => {
          const entries = row.entries.filter(entry => entry.shift.day === index)
          return entries.length ? Math.min(...entries.map(entry => entry.shift.start)) : null
        },
      })),
    ]} />
  </div>
  return <div className="labor-matrix-print">
    <table className="labor-matrix" aria-label="Printable weekly schedule">
      <thead><tr>
        <th scope="col">Employee{site && <small>{site}</small>}</th>
        {days.map((day, index) => <th scope="col" key={day}>{day}<small>{addDays(week, index)}</small></th>)}
      </tr></thead>
      <tbody>{rows.map(renderScheduleRow)}</tbody>
      <tfoot>{totalRow}</tfoot>
    </table>
  </div>
}

export function LaborShiftEditor({ policy, row, day, entries, roster, roles, control, button, onClose, onApply, checkPartner }) {
  const dialog = useRef(null)
  const position = [...row.positions][0]
  const positions = [...new Set([...roles, ...row.positions])]
  const initialShift = () => ({ day, role: position, employeeId: row.employeeId, start: 480, end: 840,
    breakStart: position === 'GM' ? null : 720, adminStart: day === 1 && position === 'GM' ? 480 : null })
  const [draft, setDraft] = useState(() => entries.length ? entries.map(entry => entry.shift) : [initialShift()])
  useEffect(() => { dialog.current.showModal() }, [])
  const warning = checkPartner?.(draft)
  const patch = (index, change) => setDraft(previous => previous.map((shift, i) => i === index ? { ...shift, ...change } : shift))
  return <dialog ref={dialog} aria-labelledby="labor-editor-title" className="labor-editor" onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); if (!warning && onApply(draft) !== false) dialog.current.close() }} className="space-y-3 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="labor-editor-title" className="font-brand text-lg font-bold">{days[day]} · {row.name === 'Unassigned' ? position : row.name}</h2>
        <button type="button" className={button} onClick={() => dialog.current.close()}>Cancel</button>
      </header>
      {draft.map(s => applyLeadership(s, policy)).map((shift, index) => <fieldset key={index} className="grid grid-cols-2 gap-2 rounded-lg border border-gray-200 p-3 dark:border-tm-dark-border">
        <legend className="px-1 text-sm font-semibold">Shift {index + 1}</legend>
        <label className="col-span-2 grid gap-1 text-sm">Position
          <select className={control} disabled={shift.interim} value={shift.role} onChange={e => patch(index, { role: e.target.value })}>
            {positions.map(role => <option key={role} disabled={policy?.vacant.includes(role) || (role === 'GM' && !!policy?.interim) || (shift.trainee && leaders.includes(role))}>{role}</option>)}
          </select>
        </label>
        <label className="col-span-2 grid gap-1 text-sm">Employee
          <select className={control} value={shift.employeeId || ''} onChange={e => patch(index, { employeeId: e.target.value })}>
            <option value="">Unassigned</option>
            {shift.employeeId && !roster.some(e => e.id === shift.employeeId) && <option value={shift.employeeId}>Inactive or unavailable</option>}
            {roster.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        {['start', 'end', ...(shift.role === 'GM' && day === 1 ? ['adminStart'] : []), ...(shift.role !== 'GM' || shift.interim ? ['breakStart'] : [])].map(key =>
          <label key={key} className="grid min-w-0 gap-1 text-sm">{({ adminStart: 'Admin starts', breakStart: 'Break starts', start: 'Start', end: 'End' })[key]}
            <input type="time" className={control + ' min-w-0'} value={key === 'end' && shift.end === 1440 ? '00:00' : clock(shift[key])}
              onChange={e => patch(index, { [key]: key === 'end' && e.target.value === '00:00' ? 1440 : minutes(e.target.value) })} />
          </label>)}
        {(shift.role !== 'GM' || shift.interim) && <p className="self-center text-xs">{breakLength(shift)} min {breakLength(shift) === 30 ? 'unpaid' : 'paid'}</p>}
        <button type="button" className={button + ' col-span-2'} onClick={() => setDraft(previous => previous.filter((_, i) => i !== index))}>Remove shift</button>
      </fieldset>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => setDraft(previous => [...previous, initialShift()])}>Add shift</button>
        {warning && <p role="alert" className="text-sm font-bold text-red-600 dark:text-red-300">{warning}</p>}
        <button type="submit" disabled={!!warning} className={button}>Apply shifts</button>
      </div>
    </form>
  </dialog>
}
