import test from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { classifyMembershipProducts, classifyDrbIdentifier, membershipCoverage, membershipEventKey, membershipTotals, parseMembershipFile, parseMembershipSheet, topMembershipSeller } from '../src/utils/posMembership.js'

const drb=['SITENUMBER','LOGDATE','SALEID','ITEM_NAME','CUST_NAME','CUST_MAINPHONE','CUST_ALTPHONE','COMMISSION','Legal Name']
const row=(id,identifier)=>['1508','2026-11-01',id,'Unl. Better Sld','Customer example','5555555555',identifier,'$0.58','Employee example']
const parse=rows=>parseMembershipSheet(rows,'2026-11-01','2026-11-07')
test('validated DRB uses full identifiers, retains reactivations and omits customer details',()=>{
 assert.deepEqual(classifyDrbIdentifier(' (020) 000-0123 '),{raw:'(020) 000-0123',digits:'0200000123',activity:'new'})
 assert.equal(classifyDrbIdentifier('012345678').activity,'new')
 assert.equal(classifyDrbIdentifier('012345678-').activity,'unresolved')
 const result=parse([drb,row('1','0200000123'),row('2','0123'),row('3','bad 123456789')])
 assert.deepEqual(result.events.map(x=>x.activity),['new','regular','unresolved'])
 assert.deepEqual(result.events.map(x=>x.eligible),[true,false,false])
 assert.equal(result.events[0].identifier,'0200000123')
 assert.equal(result.events[1].legalName,null)
 assert.equal(result.events[0].commission,58)
 assert.doesNotMatch(JSON.stringify(result),/Customer example|5555555555/)
 assert.throws(()=>parse([drb,row('1','0200000123'),row('1','0123')]),/Duplicate location and ticket/)
 const sameTicket=row('1','0123');sameTicket[0]='1511'
 assert.equal(parse([drb,row('1','0200000123'),sameTicket]).events.length,2)
})
test('Micrologic attribution uses only Greeter, excludes employee plans and keeps activity categories separate',()=>{
 const header=['Date','Barcode','Store Number','Name','Plan Type','Ticket Number','Cashier','Greeter']
 const mic=(ticket,greeter,product='Best Wash Unlimited',day='Nov 01, 2026')=>[day,'PRIVATE','TCWFM','PRIVATE',product,ticket,'cashierOnly',greeter]
 const ticketless=['Date','Barcode','Store Number','Name','Plan Type','Reason','Cashier']
 const result=parse([['ORG'],['Unlimited Detailed Report'],['New Signups — 4 records'],header,
  mic('A1','  KiOsK1 '),mic('A2',''),mic('A3','employee','Employee Best UWC'),
  mic('A4','employee','zBetter Blue Vet Unlimited BOGO'),['Reactivations — 1 records'],header,mic('A5','employee'),
  ['Grace Reactivations — 1 records'],header,mic('A6','employee','Best Wash Unlimited','Oct 31, 2026'),
  ['Cancellations — 2 records'],ticketless,
  ['Nov 01, 2026','PRIVATE','TCWFM','PRIVATE','Best Wash Unlimited','private note',''],
  ['Nov 01, 2026','PRIVATE','TCWFM','PRIVATE','Best Wash Unlimited','private note','']])
 assert.deepEqual(result.events.map(x=>x.eligible),[false,false,false,true,false])
 assert.equal(result.events[3].tier,'best')
 assert.equal(result.outside,1)
 const totals=membershipTotals(result.events,result.snapshots)
 assert.deepEqual([totals.new,totals.regular,totals.candidates,totals.kiosk,totals.blank,totals.cancel],[4,1,1,1,1,2])
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE|private note/)
})
test('Top Seller shows ties and is unavailable without credited new sales',()=>{
 assert.deepEqual(topMembershipSeller([{name:'B',credited:2},{name:'A',credited:2},{name:'C',credited:1}]),{names:['A','B'],count:2})
 assert.equal(topMembershipSeller([{name:'Nobody',credited:0}]),null)
})

test('leaders remain provisional when verified new sales do not cover GSR or attribution is unresolved',()=>{
 const covered={imported:true,gsr:8,observed:8,unresolved:0}
 assert.equal(membershipCoverage([covered]).provisional,false)
 assert.equal(membershipCoverage([{...covered,observed:4}]).provisional,true)
 assert.equal(membershipCoverage([{...covered,unresolved:1}]).provisional,true)
 assert.equal(membershipCoverage([{...covered,imported:false}]).provisional,true)
})

const micHeader=['Date','Barcode','Store Number','Name','Plan Type','Ticket Number','Cashier','Greeter']
const micRow=(day,site,ticket,product,customer='Private fixture')=>[day,'Private barcode',site,customer,product,ticket,'Cashier','Greeter']
const micro=(...sections)=>[['ORG'],['Unlimited Detailed Report'],...sections.flatMap(([name,...rows])=>[[name+' — '+rows.length+' records'],micHeader,...rows])]
const november=rows=>parseMembershipSheet(rows,'2026-11-01','2026-11-25')

test('Unlimited Detailed recognizes singular and plural headings for every activity', () => {
 const eventSections = [['New Signups','new',true], ['Reactivations','regular',false], ['Grace Reactivations','grace',false]]
 const snapshotSections = [['Cancellations','cancel'], ['Declines','decline']]
 const day = '2026-12-03'
 for (const [count, noun] of [[1,'record'], [2,'records']]) {
  const sheet = [['ORG'], ['Unlimited Detailed Report']]
  for (const [name, activity] of eventSections) {
   sheet.push([`${name} — ${count} ${noun}`], micHeader)
   for (let i=0; i<count; i++) sheet.push(micRow(day,'TCWFM',`fixture-${activity}-${i}`,'Best Wash Unlimited'))
  }
  for (const [name] of snapshotSections) {
   sheet.push([`${name} — ${count} ${noun}`], ['Date','Store Number','Plan Type'])
   for (let i=0; i<count; i++) sheet.push([day,'TCWWR','Best Wash Unlimited'])
  }
  const result = parseMembershipSheet(sheet,day,day)
  assert.deepEqual(result.events.map(({ activity, eligible }) => [activity, eligible]),
   eventSections.flatMap(([,activity,eligible]) => Array.from({ length:count }, () => [activity,eligible])))
  assert.deepEqual(result.snapshots.map(({ site, activity, count }) => [site,activity,count]),
   snapshotSections.map(([,activity]) => ['1529',activity,count]))
 }
})

test('Beaches USA Charge Acct stays ineligible with an employee greeter and no approved tier', async () => {
 const charge = 'Beaches USA Charge Acct'
 const parsed = november(micro(['New Signups',micRow('2026-11-03','TCWWR','fixture-charge',charge)]))
 assert.deepEqual(parsed.events.map(({ activity, tier, eligible }) => [activity,tier,eligible]), [['new',null,false]])
 const review = await classifyMembershipProducts({ rpc: async () => ({ data:{} }) },parsed)
 assert.equal(review.parsed.events[0].eligible,false)
 assert.deepEqual(review.unknownProducts,[{product:charge,quantities:{new:1}}])
})

test('identical Micrologic new and grace lines count once as grace regardless of section order',()=>{
 const same=micRow('Nov 09, 2026','TCWWR','A47169','Basic Wash Unlimited')
 for(const sections of [[['New Signups',same],['Grace Reactivations',same]],[['Grace Reactivations',same],['New Signups',same]]]){
  const result=november(micro(...sections))
  assert.equal(result.events.length,1)
  assert.equal(result.events[0].activity,'grace')
  assert.equal(result.events[0].eligible,false)
  assert.equal(result.overlaps.length,1)
  assert.doesNotMatch(JSON.stringify(result),/Private/)
 }
})
test('only verified generic Micrologic tickets use date identity, and a same-date ambiguity reports both rows',()=>{
 const a=micRow('Nov 14, 2026','TCWBLO','WASignup','Employee Best UWC')
 const b=micRow('Nov 15, 2026','TCWBLO','wasignup','Employee Best UWC')
 const result=november(micro(['New Signups',a,b]))
 assert.equal(result.events.length,2)
 assert.notEqual(...result.events.map(x=>membershipEventKey('Micrologic',x)))
 assert.throws(()=>november(micro(['New Signups',a,micRow('Nov 14, 2026','TCWBLO','wasignup','Employee Best UWC','Independent customer')])),
  error=>/1531.*2026-11-14.*WASignup.*new.*Excel row 5.*Excel row 6/.test(error.message)&&!/customer|barcode/.test(error.message))
 const ordinary=micRow('Nov 14, 2026','TCWBLO','A10','Basic Wash Unlimited')
 assert.throws(()=>november(micro(['New Signups',ordinary,micRow('Nov 15, 2026','TCWBLO','A10','Basic Wash Unlimited')])),
  /1531.*2026-11-14.*A10.*new.*2026-11-15/)
})
test('generic reactivation labels keep separate rows, count exact repeats once and leave real tickets unique',()=>{
 const row=(date,site,plan,customer)=>micRow(date,site,'WAReActive',plan,customer)
 const first=row('Nov 14, 2026','TCWEJB','Best Wash Unlimited','Private one')
 const result=november(micro(['Reactivations',first,first,row('Nov 14, 2026','TCWEJB','Best Wash Unlimited','Private two'),
  row('Nov 14, 2026','TCWEJB','Basic Wash Unlimited','Private three'),row('Nov 15, 2026','TCWEJB','Best Wash Unlimited','Private one'),
  row('Nov 14, 2026','TCWBR','Best Wash Unlimited','Private one')]))
 assert.deepEqual(result.events.map(x=>[x.site,x.date,x.product,x.occurrence,x.eligible]),[
  ['1532','2026-11-14','Best Wash Unlimited',1,false],['1532','2026-11-14','Best Wash Unlimited',2,false],
  ['1532','2026-11-14','Basic Wash Unlimited',1,false],['1532','2026-11-15','Best Wash Unlimited',1,false],
  ['1528','2026-11-14','Best Wash Unlimited',1,false]])
 assert.equal(new Set(result.events.map(x=>membershipEventKey('Micrologic',x))).size,5)
 assert.equal(result.overlaps.length,1)
 assert.doesNotMatch(JSON.stringify(result),/Private/)
 const ordinary=november(micro(['Reactivations',micRow('Nov 14, 2026','TCWEJB','A10','Best Wash Unlimited')]))
 assert.equal('occurrence' in ordinary.events[0],false)
})
test('a blank Micrologic regular reactivation plan stays recorded with no tier and no credit',()=>{
 const result=november(micro(['Reactivations',micRow('Nov 20, 2026','TCWCB','A200','')]))
 assert.deepEqual(result.events.map(x=>[x.product,x.tier,x.eligible]),[['',null,false]])
})
const mtd=process.env.TM_MICROLOGIC_MTD_FIXTURE
test('November 1–25 original MTD workbook totals and reviewed ticket conflicts', {skip:!mtd},async()=>{
 const b=await readFile(mtd)
 const parsed=await parseMembershipFile({name:'fixture.xlsx',size:b.length,arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)},'2026-11-01','2026-11-25')
 const totals=membershipTotals(parsed.events,parsed.snapshots)
 assert.deepEqual([totals.new,totals.regular,totals.grace,totals.cancel,totals.decline,totals.candidates,totals.kiosk,totals.blank,parsed.outside],
  [740,58,97,566,539,624,102,14,3])
 assert.deepEqual(parsed.overlaps.map(x=>[x.ticket,x.activity]),[['A47169','grace'],['A49644','grace']])
 assert.deepEqual(parsed.events.filter(x=>x.site==='1531'&&x.ticket==='WASignup').map(x=>x.date),['2026-11-14','2026-11-15'])
})

test('commission detail import verifies the single-site scope and keeps only signup detail quantities', () => {
  const rows = [
    ['TRADEMARKCW'], ['Sales Commissions'], ['Nov 01, 2026 – Nov 26, 2026 · TCWFM'],
    ['Generated Nov 28, 2026 · Type: Summary w. Details · All Goods/Services · Active users only · Pays: All'],
    ['Name', 'Qty (#)', '$ Sales (Total)', '$ Comm (Total)'],
    ['User: Kelly8'], ['Category: UNLIMITED REACTIVATION'], ['Basic Wash Unlimited ReActivation', 15],
    ['Category Total — UNLIMITED REACTIVATION', 15],
    ['Category: UNLIMITED SIGNUP'], ['Best Wash Unlimited Sign Up -PROMO', 54],
    ['Basic Wash Unlimited Sign Up', 15], ['', 1], ['Category Total — UNLIMITED SIGNUP', 70],
    ['User Total — Kelly8', 85], ['GRAND TOTALS: fixture', 85, '$0.00', '$0.00'],
  ]
  const parse = entries => parseMembershipSheet(entries, '2026-11-01', '2026-11-26')
  const result = parse(rows)
  assert.deepEqual(result.events, [])
  assert.deepEqual(result.snapshots, [])
  assert.deepEqual(result.commissions, {site:'1512',activeOnly:true,details:[
    {username:'kelly8',product:'Best Wash Unlimited Sign Up -PROMO',quantity:54},
    {username:'kelly8',product:'Basic Wash Unlimited Sign Up',quantity:15},
    {username:'kelly8',product:'',quantity:1},
  ]})
  const withSettings = metadata => parse(rows.map((row, index) => index === 3 ? [metadata] : row))
  const reordered = withSettings('Pays: All · Type: Summary w. Details · All Goods/Services · Active users only · Customers: Active')
  assert.deepEqual(reordered.commissions, result.commissions)
  assert.deepEqual(reordered.commissionFilters, { activeUsers: true, activeCustomers: true })
  assert.equal(withSettings('Type: Summary w. Details · All Goods/Services · Pays: All · Customers: Active').commissions.activeOnly, true)
  assert.equal(withSettings('Type: Summary w. Details · All Goods/Services · Pays: All · Customers: All').commissions.activeOnly, false)
  assert.throws(() => withSettings('Type: Summary w. Details · All Goods/Services · Pays: Cash · Customers: Active'), /unfiltered goods/)
  assert.throws(() => withSettings('Type: Summary w. Details · Pays: All · Customers: Active'), /unfiltered goods/)
  assert.throws(() => parseMembershipSheet(rows,'2026-11-02','2026-11-26'), /exact date range/)
  assert.throws(() => parse(rows.map((r,i)=>i===13?[r[0],69]:r)),/subtotal/)
  const multiple = parse(rows.map((r,i)=>i===2?[r[0].replace('TCWFM','All Locations')]:r))
  assert.equal(multiple.commissions,undefined)
  assert.match(multiple.comparison.reason,/one supported Micrologic location/)
  const summary = parse(rows.map((r,i)=>i===3?[r[0].replace('Summary w. Details','Summary')]:r))
  assert.equal(summary.commissions,undefined)
  assert.match(summary.comparison.reason,/lacks the product detail/)
})

test('aggregate scope gaps remain provisional even when existing detail matches GSR', () => {
  assert.equal(membershipCoverage([{imported:true,gsr:5,observed:5,unresolved:0,commission_provisional:true}]).provisional,true)
  assert.equal(membershipCoverage([{imported:true,gsr:5,observed:2,commission_daily_observed:5,unresolved:0}]).verified,1)
})

test('DRB three-month mappings are retained and unknown products keep activity without sale credit', async () => {
 const best=row('17','0123456789'), better=row('18','6789')
 best[0]=better[0]='1511'
 best[3]='Unl Best 3MO Sld';better[3]='Unl Better 3MO Sld'
 const {events}=parse([drb,best,better])
 assert.deepEqual(events.map(event=>[event.tier,event.activity,event.eligible,event.commission]),
   [['best','new',true,58],['better','regular',false,58]])
 const unknown=[...better];unknown[3]='Unl Good 3MO Sld'
 const raw=parse([drb,best,unknown])
 const client={rpc:async (name, args) => {
  assert.equal(name,'pos_membership_product_tiers')
  assert.deepEqual(args,{p_system:'DRB',p_products:['unl best 3mo sld','unl good 3mo sld']})
  return {data:{'unl best 3mo sld':'best'}}
 }}
 const reviewed=await classifyMembershipProducts(client,raw)
 assert.deepEqual(reviewed.unknownProducts,[{product:'Unl Good 3MO Sld',quantities:{regular:1}}])
 assert.deepEqual(reviewed.parsed.events.map(event=>[event.tier,event.activity,event.eligible]),
  [['best','new',true],[null,'regular',false]])
})

test('commission signups preserve gross, refunds, and signed subtotals', () => {
  const rows = [
    ['TRADEMARKCW'], ['Sales Commissions'], ['Nov 01, 2026 – Nov 27, 2026 · TCWBR'],
    ['Generated Nov 28, 2026 · Type: Summary w. Details · All Goods/Services · Active users only · Pays: All'],
    ['Name', 'Qty (#)', '$ Sales (Total)', '$ Comm (Total)'],
    ['User: KIOSK1'], ['Category: UNLIMITED SIGNUP'], ['', 1], ['Basic Wash Unlimited Sign Up', 8],
    ['Category Total — UNLIMITED SIGNUP', 9],
    ['User: KIOSK2'], ['Category: UNLIMITED SIGNUP'], ['Better Wash Unlimited Sign Up', 10],
    ['-- refund: better wash unlimited sign up', '(1)'], ['Category Total — UNLIMITED SIGNUP', 9],
    ['User: fixture'], ['Category: UNLIMITED SIGNUP'], ['Best Wash Unlimited Sign Up', 52],
    ['Category Total — UNLIMITED SIGNUP', 52], ['GRAND TOTALS: fixture', 70, '$0.00', '$0.00'],
  ]
  const parse = input => parseMembershipSheet(input, '2026-11-01', '2026-11-27').commissions
  const { site, details } = parse(rows)
  assert.equal(site, '1528')
  assert.deepEqual(details.map(row => [row.username, row.product, row.quantity, row.refund_quantity ?? 0]), [
    ['kiosk1', '', 1, 0], ['kiosk1', 'Basic Wash Unlimited Sign Up', 8, 0],
    ['kiosk2', 'Better Wash Unlimited Sign Up', 10, 1], ['fixture', 'Best Wash Unlimited Sign Up', 52, 0],
  ])
  assert.throws(() => parse(rows.map((row, index) => index === 14 ? [row[0], 10] : row)), /subtotal/)
  const refundOnly = rows.filter((_, index) => index !== 12).map(row =>
    row[0] === 'Category Total — UNLIMITED SIGNUP' && row === rows[14] ? [row[0], '(1)'] : row)
  assert.deepEqual(parse(refundOnly).details[2], {
    username: 'kiosk2', product: 'better wash unlimited sign up', quantity: 0, refund_quantity: 1,
  })
})

test('DRB attribution coverage does not depend on GSR sales matching transaction rows', () => {
  const day = { imported: true, gsr: 13, observed: 11, unresolved: 0 }
  assert.equal(membershipCoverage([day], { attributionOnly: true }).verified, 1)
  assert.deepEqual(membershipCoverage([{ ...day, unresolved: 1 }], { attributionOnly: true }),
    { verified: 1, expected: 1, unresolved: 1, provisional: true })
})

test('Sold Report commission status normalizes phone formatting independently of sale activity', async () => {
  const { drbSoldCommissionStatus } = await import('../src/utils/posMembership.js')
  assert.equal(drbSoldCommissionStatus('(555) 123-4567'), 'eligible')
  assert.equal(drbSoldCommissionStatus('1234'), 'ineligible')
  assert.equal(drbSoldCommissionStatus('  '), 'ineligible')
  assert.equal(drbSoldCommissionStatus('123456789'), 'review')
  assert.equal(drbSoldCommissionStatus('555.123.4567 x1'), 'review')
  assert.equal(drbSoldCommissionStatus('unexpected'), 'review')
})
