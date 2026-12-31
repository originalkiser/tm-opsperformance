import { isBeachesHouseAccount } from './posMetrics.js'
import { readWorkbookSheets } from './drbWorkbook.js'
import { fileDigest } from './posImportStorage.js'

const micSites = { TCWWR:'1529', TCWBR:'1528', PECWF:'1517', TCWBLO:'1531', TCWEJB:'1532', TCWCB:'1515', TCWFM:'1512' }
const sections = { 'New Signups':'new', Reactivations:'regular', 'Grace Reactivations':'grace', Cancellations:'cancel', Declines:'decline' }
const clean = value => String(value ?? '').trim()
export const posUsername = value => clean(value).toLowerCase()
export const kioskUsername = value => /^kiosk[123]?$/.test(posUsername(value))
const memberTier = (system, product) => {
  const item = posUsername(product)
  if (system === 'DRB') {
    if (item === 'unl police special') return 'non-tier'
    if (item === 'unl best 3mo sld') return 'best'
    if (item === 'unl better 3mo sld') return 'better'
    if (item === 'unl. military sld' || item === 'best fam 10 sld') return 'best'
    return /^unl\. (basic|good|better|best)(?: w\$| int)? sld$/.exec(item)?.[1] ?? null
  }
  if (['zbetter blue vet unlimited bogo','employee best uwc'].includes(item)) return 'best'
  return /^(basic|good|better|best)(?: wash unlimited(?: sign up(?: -promo)?)?| - rinsed - 50% off 3 months updated)$/.exec(item)?.[1] ?? null
}
function date(value) {
  const text = clean(value)
  const m = /^([A-Za-z]{3}) (\d{1,2}), (\d{4})$/.exec(text)
  const month = m && 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(m[1])+1
  const iso = m && month ? `${m[3]}-${String(month).padStart(2,'0')}-${m[2].padStart(2,'0')}` : text
  return /^\d{4}-\d\d-\d\d$/.test(iso) && Number.isFinite(Date.parse(iso)) &&
    new Date(iso).toISOString().slice(0,10) === iso ? iso : null
}
const cents = value => {
  const raw = clean(value).replace(/[$,]/g,'').replace(/^\((.*)\)$/,'-$1')
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(raw)) return null
  const result = Math.round(Number(raw)*100)
  return Number.isSafeInteger(result) ? result : null
}
export function classifyDrbIdentifier(value) {
  const raw = clean(value)
  const safe = /^(?:[0-9]+|\([0-9]{2,4}\)[ .-]*[0-9]+)(?:[ .-]+[0-9]+)*$/.test(raw)
  const digits = raw.length<=32 && safe ? raw.replace(/[^0-9]/g,'') : ''
  return { raw, digits, activity: /^[0-9]{9,10}$/.test(digits) ? 'new' : /^[0-9]{4}$/.test(digits) ? 'regular' : 'unresolved' }
}
// Commission observations are independent of the historical attribution classifier.
export function drbSoldCommissionStatus(value) {
  const raw = clean(value)
  if (!raw) return 'ineligible'
  const { digits } = classifyDrbIdentifier(raw)
  if (digits.length === 10) return 'eligible'
  if (digits.length === 4) return 'ineligible'
  return 'review'
}

const genericMicrologicTicket = (system, ticket) => system === 'Micrologic' && ticket.toLowerCase() === 'wasignup'
// Micrologic prints WAReActive on some reactivations, so one site can have
// several on a day. Tell them apart by date, plan and position within that plan.
const reactivationLabel = (system, ticket) => system === 'Micrologic' && ticket.toLowerCase() === 'wareactive'
export function membershipEventKey(system, { site, date, ticket, product, occurrence = 1 }) {
  if (reactivationLabel(system, ticket)) return JSON.stringify([site, ticket.toLowerCase(), date, posUsername(product), occurrence])
  return JSON.stringify(genericMicrologicTicket(system,ticket) ? [site,ticket.toLowerCase(),date] : [site,ticket])
}
const describeEvent = (event,row) => `${event.site} · ${event.date} · ticket ${event.ticket} · ${event.activity}` +
  (row ? ` · Excel row ${row}` : '')
function commissionScope(rows) {
  const [period, sourceSite] = clean(rows[2]?.[0]).split('·').map(clean)
  const [from, through = from] = period.split(/\s+[–—-]\s+/).map(date)
  return { start: from, end: through, site: micSites[sourceSite] }
}
function parseCommissionDetails(rows, start, end) {
  const { start: from, end: through, site } = commissionScope(rows)
  if (!site) return null
  if (from !== start || through !== end) throw new Error('Choose the exact date range printed on the commission report.')
  const settings = clean(rows[3]?.[0]).split('·').map(value => value.trim().replace(/\s+/g, ' ').toLowerCase())
  const payments = settings.filter(value => /^pays\s*:/.test(value))
  if (!settings.includes('all goods/services') || payments.length !== 1 || !/^pays\s*:\s*all$/.test(payments[0]))
    throw new Error('Use an unfiltered goods/services and payment export.')
  const headerIndex = rows.findIndex(row => row[0] === 'Name' && row.includes('Qty (#)'))
  if (headerIndex < 0) throw new Error('The commission details quantity column is missing.')
  const qtyColumn = rows[headerIndex].indexOf('Qty (#)')
  let username, category, signupTotal = 0, grand = false
  const details = new Map()
  const signedQuantity = value => {
    const raw = clean(value)
    const accounting = /^\(([1-9]\d{0,5})\)$/.exec(raw)
    if (accounting) return -Number(accounting[1])
    return /^(?:0|-?[1-9]\d{0,5})$/.test(raw) ? Number(raw) : null
  }
  for (const row of rows.slice(headerIndex + 1)) {
    const label = clean(row[0])
    if (label.startsWith('User:')) {
      if (category === 'UNLIMITED SIGNUP') throw new Error('A signup subtotal is missing.')
      username = posUsername(label.slice(5)); category = null
    } else if (label.startsWith('Category:')) {
      if (category === 'UNLIMITED SIGNUP') throw new Error('A signup subtotal is missing.')
      category = clean(label.slice(9)).toUpperCase(); signupTotal = 0
    } else if (label.startsWith('Category Total')) {
      if (category === 'UNLIMITED SIGNUP' &&
          (!label.toUpperCase().endsWith('UNLIMITED SIGNUP') || signedQuantity(row[qtyColumn]) !== signupTotal)) {
        throw new Error('Commission signup details do not match their category subtotal.')
      }
      category = null
    } else if (label.startsWith('User Total') || /^GRAND TOTALS:/i.test(label)) {
      if (category === 'UNLIMITED SIGNUP') throw new Error('A signup subtotal is missing.')
      if (/^GRAND TOTALS:/i.test(label)) grand = true
      username = null
    } else if (category === 'UNLIMITED SIGNUP' && (label || clean(row[qtyColumn]))) {
      const quantity = signedQuantity(row[qtyColumn])
      const refundLabel = /^--\s*refund:\s*/i
      if (!username || !quantity || (quantity > 0 && refundLabel.test(label)))
        throw new Error('Commission signup detail has an invalid user or quantity.')
      const product = label.replace(refundLabel, '')
      const key = JSON.stringify([username, posUsername(product)])
      const item = details.get(key) ?? { username, product, quantity: 0 }
      if (quantity > 0) {
        if (!item.quantity) item.product = product
        item.quantity += quantity
      } else {
        item.refund_quantity = (item.refund_quantity || 0) - quantity
      }
      details.set(key, item)
      signupTotal += quantity
    }
  }
  if (category === 'UNLIMITED SIGNUP' || !grand) throw new Error('The commission report is incomplete.')
  const activeUsers = settings.includes('active users only')
  const activeCustomers = settings.some(value => /^customers\s*:\s*active$/.test(value))
  return { site, activeUsers, activeCustomers, details: [...details.values()] }
}

export function parseMembershipSheet(rows, start, end, { reviewDrbChanges = false } = {}) {
  if (date(start) !== start || date(end) !== end || start > end) throw new Error('Choose a valid business-date range.')
  const events=[], snapshot=new Map(), found=new Map(), overlaps=[]
  let comparison=null,outside=0
  const record = (system,item,source) => {
    if (!item.date || !item.site || !item.ticket || (!item.product && !(system==='Micrologic' && item.activity==='regular'))) throw new Error('A transaction is missing a valid site, business date, ticket or product.')
    if (item.date<start || item.date>end) { outside++; return }
    if (reactivationLabel(system, item.ticket)) {
      // An identical source row is still a repeat. Any other row is a separate reactivation.
      let occurrence = 1, saved
      while ((saved = found.get(membershipEventKey(system, { ...item, occurrence }))) && saved.source.fields !== source.fields) occurrence++
      item = { ...item, occurrence }
    }
    const key=membershipEventKey(system,item), prior=found.get(key)
    if (prior) {
      // Raw fields, including customer columns, are compared only here in memory.
      // Do not place them in the preview, error, or persistence payload.
      const sameRow = source && prior.source && source.fields === prior.source.fields
      const signupAndGrace = [prior.activity,item.activity].includes('new') && [prior.activity,item.activity].includes('grace')
      if (system !== 'Micrologic' || !sameRow || (!signupAndGrace && prior.activity !== item.activity)) {
        throw new Error(`Duplicate location and ticket conflict: ${describeEvent(prior,prior.source?.row)} and ${describeEvent(item,source?.row)}. Review the source before saving.`)
      }
      const selected = prior.activity === 'grace' ? events[prior.index] : item
      events[prior.index]=selected
      found.set(key,{...selected,source,index:prior.index})
      overlaps.push({site:item.site,date:item.date,ticket:item.ticket,activity:selected.activity})
      return
    }
    found.set(key,{...item,source,index:events.length})
    events.push(item)
  }
  if (rows[0]?.[0]==='SITENUMBER') {
    const header=rows[0]
    const required=['SITENUMBER','LOGDATE','SALEID','ITEM_NAME','CUST_ALTPHONE','COMMISSION','Legal Name']
    if(required.some(k=>header.filter(h=>h===k).length!==1))throw new Error('DRB source columns are missing or ambiguous.')
    const soldEligibility = []
    for(const row of rows.slice(1)){
      if(!row.some(clean)||row.slice(1).every(v=>!clean(v))&&!/^\d{4}$/.test(clean(row[0])))continue
      const get=k=>clean(row[header.indexOf(k)])
      const site=get('SITENUMBER'),ticket=get('SALEID'),product=get('ITEM_NAME')
      if(!/^\d{4}$/.test(site)||!/^\d{1,30}$/.test(ticket))throw new Error('Unexpected DRB location or sale ID.')
      const id=classifyDrbIdentifier(get('CUST_ALTPHONE'))
      const day=date(get('LOGDATE')),tier=memberTier('DRB',product)
      if (day >= start && day <= end) soldEligibility.push({ site, date: day, ticket, status: drbSoldCommissionStatus(get('CUST_ALTPHONE')) })
      record('DRB',{site,date:day,ticket,product,tier,activity:id.activity,
        // Regular sales discard names. Retain only the blank-field signal for review.
        ...(reviewDrbChanges && id.activity === 'regular' && !get('Legal Name') ? { blankDrbName: true } : {}),
        identifier:id.digits?id.raw:null,legalName:id.activity==='new'?get('Legal Name')||null:null,
        commission:cents(get('COMMISSION')),greeter:null,cashier:null,eligible:id.activity==='new' && tier !== null})
    }
    return {system:'DRB',events,snapshots:[],outside,soldEligibility}
  }
  if(rows[1]?.[0]==='Sales Commissions'){
    const header=rows.find(r=>r[0]==='Name'&&r[1]==='Qty (#)')
    const total=rows.find(r=>r[0]?.startsWith('GRAND TOTALS:'))
    if(!header||!total)throw new Error('Micrologic commission totals are missing.')
    const hasDetails = /Type: Summary w\. Details(?:\s*·|$)/i.test(clean(rows[3]?.[0]))
    if (hasDetails) {
      const commissions = parseCommissionDetails(rows, start, end)
      if (commissions) {
        const { activeUsers, activeCustomers, ...details } = commissions
        // The existing server coverage flag marks a filtered source provisional.
        return { system:'Micrologic', events:[], snapshots:[],
          commissions: { ...details, activeOnly: activeUsers || activeCustomers },
          commissionFilters: { activeUsers, activeCustomers }, outside }
      }
    }
    comparison={quantity:Number(total[header.indexOf('Qty (#)')]),sales:cents(total[header.indexOf('$ Sales (Total)')]),
      commission:cents(total[header.indexOf('$ Comm (Total)')]),
      reason:hasDetails ? 'This report does not identify one supported Micrologic location for its totals.' :
        'This export lacks the product detail needed to verify signup eligibility and membership tiers.'}
    return {system:'Micrologic',events,snapshots:[],comparison,outside}
  }
  if(rows[1]?.[0]!=='Unlimited Detailed Report')throw new Error('Unsupported membership workbook.')
  let activity,header
  for(const [index,row] of rows.entries()){
    const section=/^(.*?) — \d+ records?$/.exec(clean(row[0]))
    if(section){activity=sections[section[1]];header=null;continue}
    if(!activity)continue
    if(row[0]==='Date'){
      const required=['Date','Store Number','Plan Type',...(activity==='cancel'||activity==='decline'?[]:['Ticket Number','Cashier','Greeter','Barcode','Name'])]
      if(required.some(key=>row.filter(value=>value===key).length!==1))throw new Error('Micrologic activity columns are missing or ambiguous.')
      header=row;continue
    }
    if(!row.some(clean))continue
    if(!header)throw new Error('Micrologic activity columns are missing.')
    const get=k=>clean(row[header.indexOf(k)])
    const day=date(get('Date')),site=micSites[get('Store Number').toUpperCase()],product=get('Plan Type')
    if(!day||!site||(!product&&activity!=='regular'))throw new Error('Unknown Micrologic location, date or product.')
    if(day<start||day>end){outside++;continue}
    if(activity==='cancel'||activity==='decline'){
      const key=JSON.stringify([site,day,activity,product])
      const entry=snapshot.get(key)??{site,date:day,activity,product,count:0}
      entry.count++
      snapshot.set(key,entry)
    }else{
      const greeter=get('Greeter')||null
      const tier=memberTier('Micrologic',product)
      record('Micrologic',{site,date:day,activity,product,tier,ticket:get('Ticket Number'),
        greeter,cashier:get('Cashier')||null,identifier:null,legalName:null,commission:null,
        eligible:membershipSaleCandidate('Micrologic',{site,activity,product,tier,greeter})},{
          row:index+1, fields:JSON.stringify(['Date','Barcode','Store Number','Name','Plan Type','Ticket Number','Cashier','Greeter'].map(get)),
        })
    }
  }
  return {system:'Micrologic',events,snapshots:[...snapshot.values()],outside,overlaps}
}
export function commissionFilterNotes({ activeUsers, activeCustomers } = {}) {
  return [
    ...(activeUsers ? ['Source limited to active users.'] : []),
    ...(activeCustomers ? ['Source limited to active customers.'] : []),
    ...(activeUsers || activeCustomers ? ['Employee attribution coverage is provisional for this filtered export.'] : []),
  ]
}
// Transaction rows establish observed dates. Only the commissions header
// verifies interval coverage, including dates with no signup rows.
export function membershipWorkbookScope(rows) {
  if (rows[1]?.[0] === 'Sales Commissions') {
    return { ...commissionScope(rows), kind: 'mla-commissions' }
  }
  const kind = rows[0]?.[0] === 'SITENUMBER' ? 'drb-membership'
    : rows[1]?.[0] === 'Unlimited Detailed Report' ? 'mla-activity' : null
  if (!kind) return null
  if (kind === 'mla-activity') {
    const { start, end } = commissionScope(rows)
    return { kind, start, end }
  }
  const header = rows[0]
  const column = header?.indexOf('LOGDATE') ?? -1
  const days = column < 0 ? [] : rows.slice(1).map(row => date(row[column])).filter(Boolean).sort()
  return { kind, start: days[0], end: days.at(-1) }
}

export async function parseMembershipFile(file,start,end){
  if(!file||!/\.xlsx$/i.test(file.name)||file.size>10_000_000)throw new Error('Choose an original XLSX workbook up to 10 MB.')
  const bytes=await file.arrayBuffer()
  const [sheet]=await readWorkbookSheets(bytes)
  return {...parseMembershipSheet(sheet.rows,start,end),sha:await fileDigest(bytes),start,end}
}
export const membershipProductTiers = ['basic', 'good', 'better', 'best', 'non-tier']

function membershipSaleCandidate(system, row) {
  const legacyFortMohave = system === 'Micrologic' && row.site === '1512' && posUsername(row.product) === '$18 unlimited'
  return row.activity === 'new' && !(system === 'Micrologic' && isBeachesHouseAccount(row.product)) && (row.tier !== null || legacyFortMohave) &&
    (system === 'DRB' || (!!row.greeter && !kioskUsername(row.greeter) && !/^employee\b/.test(posUsername(row.product))))
}

// Shared by both import reviews and available to future membership collectors.
// The server validates the returned tier again when the reviewed records are saved.
export async function classifyMembershipProducts(client, parsed) {
  const activity = [...parsed.events, ...parsed.snapshots]
  const products = [...new Set(activity.map(row => posUsername(row.product)).filter(Boolean))]
  const tiers = new Map()
  for (let start = 0; start < products.length; start += 500) {
    const result = await membershipRpc(client, 'product_tiers', {
      p_system: parsed.system, p_products: products.slice(start, start + 500),
    })
    if (!result || Array.isArray(result) || typeof result !== 'object') throw new Error('Product classification could not be loaded.')
    for (const [product, tier] of Object.entries(result)) {
      if (!membershipProductTiers.includes(tier)) throw new Error('Product classification could not be verified.')
      tiers.set(product, tier)
    }
  }
  const unknown = new Map()
  for (const row of activity) {
    const key = posUsername(row.product)
    if (!key || tiers.has(key) || parsed.system === 'Micrologic' && isBeachesHouseAccount(row.product)) continue
    const entry = unknown.get(key) ?? { product: row.product, quantities: {} }
    entry.quantities[row.activity] = (entry.quantities[row.activity] ?? 0) + (row.count ?? 1)
    unknown.set(key, entry)
  }
  const events = parsed.events.map(row => {
    const classified = { ...row, tier: tiers.get(posUsername(row.product)) ?? null }
    return { ...classified, eligible: membershipSaleCandidate(parsed.system, classified) }
  })
  return { parsed: { ...parsed, events }, unknownProducts: [...unknown.values()] }
}

export function saveMembershipProductTier(client, system, product, tier) {
  return membershipRpc(client, 'set_product_tier', { p_system: system, p_product: product, p_tier: tier })
}

export function membershipTotals(events,snapshots=[]){
  const totals={new:0,regular:0,grace:0,cancel:0,decline:0,unresolved:0,candidates:0,kiosk:0,blank:0,tiers:{}}
  for(const row of events){
    totals[row.activity]++
    if(row.eligible)totals.candidates++
    if(row.activity==='new'&&row.greeter&&kioskUsername(row.greeter))totals.kiosk++
    if(row.activity==='new'&&row.identifier==null&&!row.greeter)totals.blank++
    if(row.activity==='new'){const k=row.tier??'unknown';totals.tiers[k]=(totals.tiers[k]??0)+1}
  }
  for(const row of snapshots)totals[row.activity]+=row.count
  return totals
}
export function membershipCoverage(days, { attributionOnly = false } = {}) {
 const verified=days.filter(d=>d.imported&&(attributionOnly || d.gsr!=null&&d.gsr===(d.commission_daily_observed??d.observed))).length
 const unresolved=days.reduce((n,d)=>n+d.unresolved,0)
 return {verified,expected:days.length,unresolved,provisional:verified!==days.length||unresolved>0||days.some(d=>d.commission_provisional)}
}
export function topMembershipSeller(rows){
  const eligible=rows.filter(x=>x.credited>0)
  if(!eligible.length)return null
  const max=Math.max(...eligible.map(x=>x.credited))
  return {names:eligible.filter(x=>x.credited===max).map(x=>x.name).sort(),count:max}
}
export async function membershipRpc(client,name,payload){
  const {data,error}=await client.rpc('pos_membership_'+name,payload)
  if(error)throw new Error(error.message)
  return data
}
