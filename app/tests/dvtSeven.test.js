import test from 'node:test'
import assert from 'node:assert/strict'
import { sevenDayReader, sevenColumns } from '../src/utils/dvtSeven.js'
import { parseDvtWorkbook } from '../src/utils/dvtWorkbook.js'
import JSZip from 'jszip'

const headers = Object.fromEntries(sevenColumns.map(({col,label}) => [col,{text:label}]))
const num = n => ({ type: 'n', text: String(n) })
function data(i) {
  return { ...Object.fromEntries(sevenColumns.filter(c => c.key).map(c => [c.col,num(0)])),
    A:{text:'9999-Test'},B:num(46367+i),AH:num(2),AI:num(1),AJ:num(3),AT:num(4),AU:num(5),
    AV:num(9),Q:num(2),BC:num(1),BA:num(1),BG:num(0.45),BI:num(15),CF:num(3),AC:{text:''} }
}
function read(change, date='2026-12-18') {
  const reader=sevenDayReader(date)
  reader.visit(1,headers)
  for(let i=0;i<7;i++) {
    const cells=data(i)
    if(!i) change?.(cells)
    reader.visit(i+2,cells)
  }
  return reader.finish()
}
test('saved links, exact layout, independent rates and cached blanks as zero without inventing tax', async () => {
  const z = new JSZip()
  z.file('xl/workbook.xml','<workbook xmlns:r="urn:r"><sheet name="Sheet1" r:id="r1"/></workbook>')
  z.file('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml" Type="urn:x/worksheet"/></Relationships>')
  const rows=[headers,...Array.from({length:7},(_,i)=>data(i))]
  z.file('xl/worksheets/sheet1.xml','<worksheet>'+rows.map((r,i)=>'<row r="'+(i+1)+'">'+Object.entries(r).map(([key,c])=>
    '<c r="'+key+(i+1)+'" t="'+(c.type||'str')+'"><f>[1]Last7Days!A1</f><v>'+c.text+'</v></c>').join('')+'</row>').join('')+'</worksheet>')
  const file = await z.generateAsync({type:'arraybuffer'})
  const {rows:[first],warnings} = await parseDvtWorkbook(file,'2026-12-18',null,undefined,'seven-day')
  assert.equal(first.code,'9999')
  assert.equal(first.date,'2026-12-11')
  assert.deepEqual(['BW','BX','BY','CI','CJ','CK','CR','CP','CV','CX','BF','BR','DU','CT'].map(k=>first.values[k]),
    ['2','1','3','4','5','9','1','1','0.45','15','2','0',undefined,'0'])
  assert.ok(warnings.some(w=>w.includes('conversion')))
  await assert.rejects(parseDvtWorkbook(file,'2026-12-18',null),/Unexpected workbook tabs/)
})
test('rejects bad headers, stale dates, duplicate keys, missing caches, Excel errors and bad totals',()=>{
  assert.throws(()=>sevenDayReader('2026-12-18').visit(1,{...headers,Q:{text:'changed'}}),/heading/)
  assert.throws(()=>read(null,'2026-12-19'),/seven consecutive/)
  assert.throws(()=>read(r=>{r.B=num(46368)}),/Duplicate/)
  assert.throws(()=>read(r=>{r.BI={type:'n',formula:true,text:''}}),/Missing saved value at BI2/)
  assert.throws(()=>read(r=>{delete r.A}),/Invalid location/)
  assert.throws(()=>read(r=>{delete r.B}),/Invalid location/)
  assert.throws(()=>read(r=>{r.BI={type:'str',text:'N/A'}}),/Invalid saved number/)
  assert.throws(()=>read(r=>{for(const {col,key} of sevenColumns) if(key) delete r[col]}),/No reported metrics/)
  assert.throws(()=>read(r=>{r.CP={type:'e',text:'#REF!'}}),/Invalid/)
  assert.throws(()=>read(r=>{r.AJ=num(4)}),/totals/)
})

test('7-day missing, whitespace and empty conversion cells match explicit zeros', () => {
  const blanks = read(row => {
    delete row.BI
    row.BG = { type: 'str', text: '   ' }
    row.AC = { type: 'inlineStr', text: '' }
  })
  const zeros = read(row => { row.BI = row.BG = row.AC = num(0) })
  assert.deepEqual(blanks, zeros)
  assert.equal(blanks.rows[0].values.CV, '0')
  assert.equal(blanks.rows[0].values.CX, '0')
  assert.throws(() => read(row => { delete row.AH }), /totals/)
})
