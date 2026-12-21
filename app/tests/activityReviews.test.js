import assert from 'node:assert/strict'
import test from 'node:test'
import Excel from 'exceljs'
import { activityRows, readActivity } from '../src/utils/activityReviews.js'

function sample() {
  const book = new Excel.Workbook()
  const feed = book.addWorksheet('Review Response Feed')
  feed.getRow(9).values = ['Location','Storeid','Address','Billing Id','Review Site','Rating','Reviewer',
    'Review Date','Message','Public Response','Private Response','Response Status','Response Date']
  feed.addRow(['Location','1512- Example','Street','Account','Google',4,'A  Reviewer',
    'Dec 09, 2026','Nice','Thank you','Private','Sent','Dec 15, 2026'])
  return book
}

test('Activity Report maps by store and review date and sends only review fields', async () => {
  const rows = await readActivity(new Blob([await sample().xlsx.writeBuffer()]))
  assert.deepEqual(rows,[{code:'1512',date:'2026-12-09',source:'Google',rating:4,reviewer:'A Reviewer',
    message:'Nice',response:'Thank you'}])
})

test('invalid dates, locations, stars and unexpected headers stop the import', () => {
  for (const [cell,value] of [['H10','Feb 30, 2026'],['B10','1512-1'],['F10',0],['F10',4.5],['H9','Response Date']]) {
    const book = sample()
    book.worksheets[0].getCell(cell).value = value
    assert.throws(()=>activityRows(book))
  }
})
