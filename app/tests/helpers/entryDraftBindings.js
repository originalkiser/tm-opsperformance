import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../../src/hooks/useEntryDraft.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace('export default function', 'return function')

export function entryDraftBindings(useRef, useState, useEffect) {
  return {
    useEntryDraft: new Function('useRef', 'useState', 'useEffect', source)(useRef, useState, useEffect),
    EntryDraftNotice: () => null,
  }
}
