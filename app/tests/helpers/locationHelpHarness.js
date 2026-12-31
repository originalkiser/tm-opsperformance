import { currentAudit } from '../../src/utils/managementAudits.js'
import { currentGroup, workspaceGroups, workspaceDestinations, searchWorkspace } from '../../src/utils/workspaceNavigation.js'
import { sectionsFor } from '../../src/utils/reportNavigation.js'
import { savedEntryLocation } from '../../src/utils/locationAccess.js'
import { downtimeBySlot, entireSite, activeSite } from '../../src/utils/siteDowntime.js'
import { dateAction } from '../../src/utils/hourlyDate.js'
import { checkpointChanges, salesWithoutOpportunities } from '../../src/utils/sharedSales.js'
import { entryDraftBindings } from './entryDraftBindings.js'
import { InteractiveReportTable } from './reportTableLayoutBindings.js'
import { withUpdateWork } from '../../src/utils/applicationUpdate.js'
import { runningDailyCounts } from '../../src/utils/dailyLogCounts.js'
import { allowsOperationalFollowups, checklistRemovalIds, moveChecklistQuestion, questionRemovalReason } from '../../src/utils/checklistTemplateEditor.js'
import { cumulativeLogWarnings, confirmCumulativeLeave } from '../../src/utils/dailyLogValidation.js'
import { assertViewWritable, loadManagerView, managerViewState, pendingViewWrites, setManagerViewReadOnly, viewStorageKey } from '../../src/utils/managerViewPolicy.js'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { validateWeeklyPeriods } from '../../src/utils/checklistWeekly.js'
import { addChecklistDays } from '../../src/utils/checklistCompliance.js'
import { latestSubmission } from '../../src/utils/siteHealth.js'
import { checklistTimestamp, checklistExplanationRequired, requiredChecklistPhotos } from '../../src/utils/checklistRules.js'

export function locationHelpHarness(path, globals = {}, props = {}, exportName = 'default') {
  const hooks = []; let cursor, queue, dirty, tree
  const useState = initial => {
    const i = cursor++
    if (!(i in hooks)) hooks[i] = typeof initial === 'function' ? initial() : initial
    return [hooks[i], value => { const next = typeof value === 'function' ? value(hooks[i]) : value; if (!Object.is(next, hooks[i])) { hooks[i] = next; dirty = true } }]
  }
  const useRef = initial => { const i = cursor++; return hooks[i] ||= { current: initial } }
  const useEffect = (effect, deps) => {
    const i = cursor++, old = hooks[i]
    if (!old || deps.some((value, j) => !Object.is(value, old.deps[j]))) queue.push(() => { old?.cleanup?.(); hooks[i] = { deps, cleanup: effect() } })
  }
  const source = readFileSync(new URL(`../../src/${path}.jsx`, import.meta.url), 'utf8').replace(/^import .*\n/gm, '')
    + (['ProtectedRoute', 'AdminEditor', 'Center'].includes(exportName) ? `\nexport { ${exportName} }` : '')
  const mod = { exports: {} }
  const bindings = {
    StoreQrCode: () => null, currentAudit, checklistTimestamp, latestSubmission,
    PreviousPage: () => null, currentGroup, workspaceGroups, workspaceDestinations, searchWorkspace, sectionsFor, savedEntryLocation,
    sections: {}, sectionFor: () => 'accountability', sectionPath: id => '/am-entry/leadership?section=' + id,
    useComplianceAccess: () => ({}), usePayrollAccess: () => null, useOfficialDvtAccess: () => false,
    EntryControls: React.createContext(null), ReportMenu: () => null,
    useInitialLocation: () => null, useRememberLocation: () => {},
    downtimeBySlot, entireSite, activeSite, useSiteDowntime: () => ({ events: [] }),
    useLayoutEffect: (fn, deps) => deps ? useEffect(fn, deps) : fn(),
    dateAction, siteDay: () => props.selectedDate, watchHourlyDate: () => () => {},
    AuditApprovalQueue: () => null, AuditApproval: () => null, useCommentCounts: () => ({}), useReviewComments: () => null, CommentBadge: () => null,
    useAuditAnswerRevisions: () => ({ canRevise: false, revisions: [], reload: () => {} }), AuditAnswerRevisionBadge: () => null, AuditAnswerRevisionControl: () => null,
    BriefingBell: () => null, checkpointChanges, salesWithoutOpportunities, SharedHour: () => null, ...entryDraftBindings(useRef, useState, useEffect), InteractiveReportTable, withUpdateWork, useNavigate: () => () => {}, useLocation: () => ({}), allowsOperationalFollowups, checklistRemovalIds, moveChecklistQuestion, checklistExplanationRequired, runningDailyCounts, questionRemovalReason, ChecklistSubmissionReview: () => null, ZeroWashAlerts: () => null, DailyLogRevenueGoal: () => null, cumulativeLogWarnings, confirmCumulativeLeave, canLeaveDailyLog: () => true, validateWeeklyPeriods, addChecklistDays, ChecklistDailyDue: () => null, ChecklistWeeklyDue: () => null, ChecklistPrintButton: () => null, requiredChecklistPhotos, assertViewWritable, loadManagerView, managerViewState, pendingViewWrites, setManagerViewReadOnly, viewStorageKey, PreviewReadOnly: ({children}) => children, ManagerViewSwitch: () => null, React, createContext: React.createContext, useState, useEffect, useRef, ChecklistCamera: () => null, ...globals }
  new Function('module', 'exports', ...Object.keys(bindings), transformSync(source, { loader: 'jsx', format: 'cjs' }).code)(mod, mod.exports, ...Object.values(bindings))
  const render = () => { do { dirty = false; cursor = 0; queue = []; tree = mod.exports[exportName](props); queue.forEach(fn => fn()) } while (dirty); return tree }
  const nodes = node => !node || typeof node !== 'object' ? [] : [node, ...(node.type === InteractiveReportTable ? nodes(InteractiveReportTable(node.props)) : []), ...React.Children.toArray(node.props?.children).flatMap(nodes)]
  return {
    render, find: predicate => nodes(render()).find(predicate), all: predicate => nodes(render()).filter(predicate),
    async flush() { for (let i = 0; i < 12; i++) { await Promise.resolve(); render() } },
    props(value) { props = value; return render() },
    unmount() { hooks.forEach(hook => hook?.cleanup?.()) },
  }
}
