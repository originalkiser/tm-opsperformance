export function buildGuideIndex(csv) {
  return csv.trimEnd().split(/\r?\n/).slice(1).map(line => {
    const [label, locations] = [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)]
      .map(([, value]) => value.replaceAll('""', '"'))
    return { label, locations: locations.split(' · ') }
  })
}
