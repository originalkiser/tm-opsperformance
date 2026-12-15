import { csvRecords } from './onlineCancellationCsv.js'

const codes = new Map(Object.entries({
  REGULAR: 'Regular', OVERTIME: 'Overtime', REGSAL: 'Salary Regular Hours', PTO: 'Paid Time Off', SICK: 'Sick',
}))

export function payrollWeek(date) {
  const monday = new Date(date + 'T00:00:00Z')
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
  const day = offset => new Date(+monday + offset * 86400000).toISOString().slice(0, 10)
  return { start: day(-8), end: day(-2) }
}

export function fileWeek(name) {
  const match = name.match(/(\d\d)\.(\d\d)-(?:(\d\d)\.)?(\d\d)\.(\d{4})\s*\.csv$/i)
  if (!match) return ''
  const [,month,day,last,finish,year] = match
  const end = year + '-' + (last || month) + '-' + finish
  const date = new Date(end + 'T00:00:00Z')
  if (date.getUTCDay() !== 6 || date.toISOString().slice(0,10) !== end) return ''
  date.setUTCDate(date.getUTCDate() - 6)
  return date.toISOString().slice(5,10) === month + '-' + day ? end : ''
}

export function parsePayroll(text) {
  const [header, ...records] = csvRecords(text.replace(/^\uFEFF/, ''))
  const required = ['Last Name','First Name','Worked Department','Pay Code','Description','Hours','Pay Rate','Dollars']
  if (!records.length || !required.every(key => header.includes(key)) || new Set(header).size !== header.length)
    throw Error('Check the payroll CSV column names and records.')
  return records.map((fields, index) => {
    const [last,first,department,code,description,...numbers] = required.map(key => fields[header.indexOf(key)]?.trim())
    if (fields.length !== header.length || !last || !first || !/^\d{4}-[012]$/.test(department)
        || !codes.has(code) || codes.get(code) !== description || numbers.some(x => !/^\d+(\.\d+)?$/.test(x)))
      throw Error('Check payroll record ' + (index + 2) + '. No rows imported.')
    const [hours,rate,dollars] = numbers.map(Number)
    return { employee: last + ', ' + first, department, description, hours, rate, dollars }
  })
}

export function productivity(metric, hours) {
  return hours > 0 && metric?.status === 'complete' && metric.coveredDays === 7 && Number.isFinite(metric.value)
    ? Math.round(metric.value / hours * 100) / 100 : null
}

export function gmLaborRows({ hours, hourlyHours, hourlyBudget, combinedBudget }) {
  function row(label, worked, target) {
    const budget = Number.isFinite(target) && target > 0 ? target : null
    const actual = Number.isFinite(worked) ? worked : null
    return { label, actual, budget, used: actual != null && budget != null ? 100 * actual / budget : null }
  }
  return [row('Without salary', hourlyHours, hourlyBudget), row('With salary', hours, combinedBudget)]
}
