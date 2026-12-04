export default function ReportInformation({ children }) {
  return <details className="report-information">
    <summary>Report Information</summary>
    <div className="space-y-1">{children}</div>
  </details>
}
