import { performanceBand } from '../../src/leadership/marketTargets.js'
import { useRef } from 'react'
import * as columns from '../../src/utils/performanceColumns.js'

// Existing rendering/score regression fixtures do not need a browser or AuthProvider.
// Interactive customization/persistence are exercised with the real hook separately.
export function kpiTableBindings(initialSort) {
  let config
  return { ...columns, performanceBand, useRef, DashboardOverview: () => null, useAuth: () => ({}), KpiTableControls: () => null,
    useKpiTablePreferences(tableId, userId, defaultSort, definitions = columns.KPI_COLUMNS) {
      config ||= columns.normalizePreferences({ sort: initialSort }, definitions, defaultSort)
      return { config, update(change) { config = columns.normalizePreferences(change(config), definitions, defaultSort) },
        reset() { config = columns.normalizePreferences(null, definitions, defaultSort) }, unsaved: false }
    },
  }
}
