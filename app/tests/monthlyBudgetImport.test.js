import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { parseBudgetSheets, parseMonthlyBudget, sumDecimals, decimal, monthDays } from '../src/utils/monthlyBudgetWorkbook.js'
import { membershipStatus, membershipPace, computeMembershipGoal } from '../src/utils/budgetMath.js'
import { scoreBudgetLocations } from '../src/utils/budgetScoring.js'

const col = n => { let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s }
function fixture(month='2028-02-01') {
 const days=monthDays(month), cells=new Map(), labor=new Map()
 const put=(m,k,v,numeric=true)=>m.set(k,{value:String(v),numeric})
 for(const [block,header] of [3,10,17].entries()) {
  const category=['total','retail','recurring'][block], amount={total:'1.000000000000000001',retail:'0.25',recurring:'0.750000000000000001'}[category]
  for(let d=1;d<=days;d++) {
   put(cells,col(d+2)+header,Math.round((Date.parse(month)+86400000*(d-1)-Date.UTC(1899,11,30))/86400000))
   for(let i=0;i<2;i++)put(cells,col(d+2)+(header+1+i),amount)
   put(cells,col(d+2)+(header+3),sumDecimals([amount,amount]))
  }
  for(const [i,site] of ['1508','1512'].entries()) {
   put(cells,'A'+(header+1+i),site);put(cells,'B'+(header+1+i),sumDecimals(Array(days).fill(amount)))
   put(cells,col(days+4)+(header+1+i),sumDecimals(Array(days).fill(amount)))
  }
 }
 put(labor,'A3','1508');put(labor,'D3','0.35');put(labor,'A4','1512');put(labor,'B4','100');put(labor,'C4','145')
 return [{name:'Feb Plan',cells},{name:'Labor and Membership Goals',cells:labor}]
}
async function workbook(sheets) {
 const zip=new JSZip(), names=sheets.map((s,i)=>`<sheet name="${s.name}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')
 zip.file('xl/workbook.xml',`<workbook xmlns:r="urn:relationships"><sheets>${names}</sheets></workbook>`)
 zip.file('xl/_rels/workbook.xml.rels',`<Relationships>${sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Target="worksheets/sheet${i+1}.xml"/>`).join('')}</Relationships>`)
 sheets.forEach((s,i)=>zip.file(`xl/worksheets/sheet${i+1}.xml`,`<worksheet><sheetData>${[...s.cells].map(([r,c])=>`<c r="${r}"${c.numeric?'':' t="inlineStr"'}>${c.numeric?`<v>${c.value}</v>`:`<is><t>${c.value}</t></is>`}</c>`).join('')}</sheetData></worksheet>`))
 return zip.generateAsync({type:'arraybuffer'})
}

test('raw XLSX preserves all fractional cents and reconciles leap-year daily goals',async()=>{
 const parsed=await parseMonthlyBudget(await workbook(fixture()))
 assert.equal(parsed.month,'2028-02-01');assert.equal(parsed.sites[0].daily.length,29)
 assert.equal(parsed.sites[0].daily[0].total,'1.000000000000000001')
 assert.equal(parsed.totals.total,'58.000000000000000058')
 assert.equal(parsed.sites[1].hours_with_manager,'145');assert.equal(parsed.sites[0].percentage,'0.35')
 assert.equal(decimal('7.500000000000000001E-2'),'0.07500000000000000001')
})
test('28–31 days, including February non-leap years and year boundaries',()=>{
 for(const [month,days]of [['2027-02-01',28],['2028-02-01',29],['2024-02-01',29],['2026-11-01',30],['2026-12-01',31],['2027-01-01',31]]) {
  const parsed=parseBudgetSheets(fixture(month));assert.equal(parsed.sites[0].daily.length,days)
  assert.equal(computeMembershipGoal(100,2,month),100+2*days)
 }
})
test('missing dates, duplicate sites, bad controls, labor and category discrepancies stop parsing',()=>{
 for(const breakIt of [s=>s[0].cells.delete('C3'),s=>s[0].cells.set('A5',{value:'1508',numeric:true}),s=>s[0].cells.set('B4',{value:'999',numeric:true}),s=>s[1].cells.set('C4',{value:'144',numeric:true}),s=>s[0].cells.set('C11',{value:'2',numeric:true})]) {
  const sheets=fixture();breakIt(sheets);assert.throws(()=>parseBudgetSheets(sheets))
 }
})
test('invalid XML / formula errors and absent cached values cannot become zero',async()=>{
 const buf=await workbook(fixture()),zip=await JSZip.loadAsync(buf)
 zip.file('xl/worksheets/sheet1.xml','<worksheet><c r="C3"><f>TODAY()</f></c></worksheet>')
 await assert.rejects(parseMonthlyBudget(await zip.generateAsync({type:'arraybuffer'})),/cached result/)
 assert.throws(()=>decimal('-1'));assert.throws(()=>decimal('NaN'))
})
test('pending membership is unavailable, not a zero goal or zero growth achievement',()=>{
 assert.equal(membershipStatus(150,null,'2028-02-10').tier,'Membership baseline pending')
 assert.equal(membershipStatus(150,null,'2028-02-10').progressRatio,null)
 const result=scoreBudgetLocations({locations:[{id:'a',name:'A',show_budget_tracking:true}],targets:[{location_id:'a',target_month:'2028-02-01',starting_members:null,membership_goal:null,membership_daily_growth:2}],entries:[{location_id:'a',entry_date:'2028-02-10',mtd_membership_actual:150}]},'2028-02-10').rows[0]
 assert.equal(result.growth,null);assert.equal(result.components.growth,null);assert.equal(result.membershipPending,true)
 assert.equal(result.componentIssues.growth,'Membership baseline pending; growth category unavailable')
 assert.ok(Number.isFinite(result.score));assert.equal(result.rank,1)
 assert.equal(computeMembershipGoal(0,2,'2028-02-01'),58)
})


test('distributed layout supports all 12 months and ignores unrelated worksheets', async () => {
 for (let month=1;month<=12;month++) {
  const start=`2028-${String(month).padStart(2,'0')}-01`
  const sheets=fixture(start), days=monthDays(start)
  sheets[0].name='Finance Plan'
  sheets[1].name='Labor Goals'
  for (const header of [3,10,17]) {
   sheets[0].cells.set(col(days+3)+header,{value:'Total',numeric:false})
   for (const row of [header+1,header+2]) {
    sheets[0].cells.set(col(days+3)+row,sheets[0].cells.get(col(days+4)+row))
    sheets[0].cells.delete(col(days+4)+row)
   }
  }
  const zip=await JSZip.loadAsync(await workbook([...sheets,{name:'Volume Tiers',cells:new Map()}]))
  zip.file('xl/worksheets/sheet3.xml','<worksheet><c r="G4" t="e"><v>#REF!</v></c></worksheet>')
  const parsed=await parseMonthlyBudget(await zip.generateAsync({type:'arraybuffer'}))
  assert.equal(parsed.month,start)
  assert.equal(parsed.sites[0].daily.length,days)
 }
})

test('uniform 98% Retail display values require independent network controls and preserve exact daily targets', () => {
 const sheets=fixture('2026-12-01'), cells=sheets[0].cells
 const put=(c,v)=>cells.set(c,{value:v,numeric:true})
 put('B13','15.5');put('AI13','15.5')
 put('AI11','7.595');put('AI12','7.595')
 const result=parseBudgetSheets(sheets)
 assert.equal(result.totals.retail,'15.5')
 assert.equal(result.sites[0].daily[0].retail,'0.25')
 assert.match(result.warnings[0],/98%/)
 put('AI12','7.594')
 assert.throws(()=>parseBudgetSheets(sheets),/control mismatch/)
 put('AI12','7.595');put('AI13','15.19')
 assert.throws(()=>parseBudgetSheets(sheets),/Network monthly revenue control mismatch/)
})

test('fixed opening, elapsed business dates and a pending opening across month boundaries', () => {
 assert.equal(computeMembershipGoal(1000,2,'2026-12-01'),1062)
 assert.equal(membershipPace(1090,1000,2,'2026-12-02').expected,1002)
 assert.equal(membershipPace(1090,1000,2,'2027-01-01').expected,1062)
 assert.equal(membershipPace(1090,null,2,'2026-12-02').expected,null)
 assert.equal(computeMembershipGoal(1000,3,'2026-12-01'),1093)
})
