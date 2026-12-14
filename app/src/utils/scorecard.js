// `lines` gives each header exactly the 2 lines it should wrap to (full words
// only) — set explicitly rather than relying on CSS wrap, since some labels
// are 1 word and some are 3. All category columns share one fixed width sized
// to fit "Dependability", the longest single word among them.
export const CATEGORIES = [
  { key: 'problem_solving',     lines: ['Problem', 'Solving']       },
  { key: 'consistency',         lines: ['Consistency', 'Dependability'] },
  { key: 'stay_open_mentality', lines: ['Stay Open', 'Mentality']   },
  { key: 'team_leadership',     lines: ['Team', 'Leadership']       },
  { key: 'compliance',          lines: ['Compliance']               },
  { key: 'communication',       lines: ['Communication']            },
  { key: 'car_wash_knowledge',  lines: ['Car Wash', 'Knowledge']    },
  { key: 'kpi_targeting',       lines: ['KPI', 'Targeting']         },
  { key: 'team_player',         lines: ['Team', 'Player']           },
  { key: 'site_management',     lines: ['Site', 'Management']       },
]
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map(c => [c.key, c.lines.join(' ')]))
export const MAX_TOTAL = CATEGORIES.length * 10 // 100 — each category is out of 10

export const totalScore = (row) => CATEGORIES.reduce((s, c) => s + (Number(row?.[c.key]) || 0), 0)

export function scorecardMonths(date) {
  const current = date.slice(0, 7) + '-01'
  const prior = new Date(current + 'T00:00:00Z')
  prior.setUTCMonth(prior.getUTCMonth() - 1)
  return [current, prior.toISOString().slice(0, 10)]
}
