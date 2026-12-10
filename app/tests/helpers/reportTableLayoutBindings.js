import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { orderReportRows } from '../../src/utils/reportLayoutSort.js'

// The JSX harnesses strip imports. Render the real table with deterministic
// preferences, leaving data access and browser-only pointer handling out.
const src = readFileSync(new URL('../../src/components/ReportTableLayout.jsx', import.meta.url), 'utf8')
  .replace(/^import .*\n/gm, '')
const module = { exports: {} }
const bindings = {
  React, orderReportRows,
  useState: initial => [initial, () => {}],
  useDisplayAuth: () => ({}),
  useKpiTablePreferences: (_id, _account, _key, _columns, defaults) => ({
    config: defaults, update() {}, reset() {},
  }),
  ColumnResizeHandle: ({ column }) => React.createElement('button', { 'aria-label': `Resize ${column.label}` }),
}
new Function('module', 'exports', ...Object.keys(bindings),
  transformSync(src, { loader: 'jsx', format: 'cjs' }).code)(module, module.exports, ...Object.values(bindings))
export const { InteractiveReportTable, useReportTableLayout, ReportLayoutColumns, ReportLayoutHeader, ReportLayoutReset } = module.exports
