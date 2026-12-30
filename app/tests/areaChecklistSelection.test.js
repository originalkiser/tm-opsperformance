import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { areaChecklistSelection } from '../src/leadership/areaChecklistSelection.js'
import { canSubmit, isRequiredPeriod } from '../src/leadership/areaManagerComplianceScoring.js'

const base = { starts_on: '2026-12-02', timezone: 'America/Chicago', ends_before: null }
const mine = { ...base, market: 'MS / MO', name: 'Test AM', account_id: 'self', id: 'b' }
const other = { ...base, market: 'East', name: 'Other AM', account_id: 'other', id: 'c', timezone: 'America/New_York' }
const directory = {
  markets: ['East', 'MS / MO', 'North', 'West'],
  assignments: [
    { ...mine, id: 'a', market: 'North' }, { ...other, id: 'd', market: 'MS / MO' }, mine, other,
    { ...mine, id: 'ended', market: 'West', ends_before: '2026-12-08' },
  ],
}
const superAdmin = { id: mine.account_id, reviewer: true }
const am = { id: other.account_id, reviewer: false }
const openedAt = new Date('2026-12-18T05:15:00.000Z')
const select = (access, choice) => areaChecklistSelection(directory, access, choice, openedAt)

test('Super Admin defaults to their own MS/MO, sees all markets and can select another reviewer read-only', () => {
  const initial = select(superAdmin)
  assert.equal(initial.assignment, mine)
  assert.equal(initial.readOnly, false)
  assert.equal(initial.date, '2026-12-17')
  assert.deepEqual(initial.markets, directory.markets)
  const east = select(superAdmin, { market: 'East' })
  assert.equal(east.assignment, other)
  assert.equal(east.readOnly, true)
  assert.equal(east.date, '2026-12-18')
  assert.equal(select(superAdmin, { market: 'West' }).assignment, undefined)
  assert.equal(select(superAdmin, { assignment: 'ended' }).assignment, mine)
  assert.equal(select({ id: 'super-no-assignment', reviewer: true }).readOnly, true)
})

test('AM can open only their own active assignments and the Home link cannot inject another date or market', () => {
  const page = select(am, { assignment: 'b', date: '2026-12-10', market: 'North' })
  assert.deepEqual(page.markets, ['East', 'MS / MO'])
  assert.equal(page.assignment.account_id, am.id)
  assert.equal(page.date, page.localDay)
  assert.equal(select({ id: 'unassigned' }, { assignment: 'b' }).assignment, undefined)
  const linked = select(am, { assignment: other.id, date: '2026-12-09' })
  assert.equal(linked.assignment, other)
  assert.equal(linked.readOnly, false)
  assert.equal(linked.date, '2026-12-09')
  for (const date of ['2026-12-01', '2026-12-19', '2026-12-02oops', 123]) {
    assert.equal(select(am, { assignment: other.id, date }).date, '2026-12-18')
  }
})

test('the Home link selects the intended AM, pending work blocks navigation and unassigned markets show no form', () => {
  const AreaComplianceReview = () => null
  const props = { directory, access: superAdmin, pending: true }
  const page = locationHelpHarness('pages/AreaManagerCompliance', {
    // The page also re-exports its access hook through the test harness's CommonJS transform.
    require: path => {
      assert.equal(path, '../hooks/useComplianceAccess')
      return { useComplianceAccess: () => superAdmin }
    },
    useLocation: () => ({ state: { complianceAssignment: other.id, complianceDate: '2026-12-10' } }),
    areaChecklistSelection: (directory, access, choice) => areaChecklistSelection(directory, access, choice, openedAt),
    AreaComplianceReview, control: '', frequencies: { daily: 'Daily' },
  }, props, 'AreaChecklist')
  const review = () => page.find(node => node.type === AreaComplianceReview)
  assert.equal(review().props.date, '2026-12-10')
  assert.equal(review().props.readOnly, true)
  assert.equal(review().props.assignment.id, other.id)
  const controls = () => page.all(node => ['select', 'input'].includes(node.type))
  assert.equal(controls().length, 4)
  assert.ok(controls().every(node => node.props.disabled))
  page.props({ ...props, pending: false })
  controls()[0].props.onChange({ target: { value: 'West' } })
  assert.match(renderToStaticMarkup(page.render()), /No active Area Manager assignment for West/)
  assert.equal(review(), undefined)
  controls()[0].props.onChange({ target: { value: 'MS / MO' } })
  assert.equal(review().props.readOnly, false)
  controls()[1].props.onChange({ target: { value: 'd' } })
  assert.equal(review().props.readOnly, true)
  assert.equal(review().props.assignment.id, 'd')
})

test('an Accountability link opens the chosen frequency and ignores an unknown one', () => {
  const AreaComplianceReview = () => null
  for (const [complianceCadence, expected] of [['monthly', 'monthly'], [undefined, 'daily'], ['toString', 'daily']]) {
    const page = locationHelpHarness('pages/AreaManagerCompliance', {
      require: () => ({ useComplianceAccess: () => superAdmin }),
      useLocation: () => ({ state: { complianceAssignment: other.id, complianceDate: '2026-12-10', complianceCadence } }),
      areaChecklistSelection: (directory, access, choice) => areaChecklistSelection(directory, access, choice, openedAt),
      AreaComplianceReview, control: '', frequencies: { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' },
    }, { directory, access: superAdmin, pending: false }, 'AreaChecklist')
    assert.equal(page.find(node => node.type === AreaComplianceReview).props.cadence, expected)
  }
})

test('other assignments hide signing and resolution actions even if the workspace mistakenly returns editable', async () => {
  const actions = [{ id: 'issue', location: 'Example', details: 'Review needed' }]
  const workspace = { editable: true, questions: [{ id: 1, text: 'Verify entries' }], sites: [] }
  for (const readOnly of [true, false]) {
    const review = locationHelpHarness('leadership/AreaComplianceReview', {
      periodFor: (_, date) => date, control: '', statuses: { complete: 'Complete' }, actionStatusLabels: {},
      readCompliance: async ({ mode }) => mode === 'actions' ? actions : workspace,
      isRequiredPeriod, canSubmit, timeLabel: () => '', AreaComplianceEvidence: () => null,
      writeCompliance: () => assert.fail('Viewing must not write'),
    }, { assignment: readOnly ? other : mine, cadence: 'daily', date: '2026-12-17', readOnly, onPending: () => {} })
    await review.flush()
    const html = renderToStaticMarkup(review.render())
    assert.match(html, /Verify entries/)
    assert.match(html, /Review needed/)
    assert.equal(html.includes('Submit signed checklist'), !readOnly)
    assert.equal(html.includes('Record resolution'), !readOnly)
    assert.equal(/<fieldset[^>]+disabled/.test(html), readOnly)
    review.unmount()
  }
})
