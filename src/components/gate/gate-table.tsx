import { formatGateValue, gapText, type GateCheck } from "@/server/gate/evaluate";

/** Numbers vs thresholds with the gap per check. */
export function GateTable({ checks }: { checks: GateCheck[] }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="mb-2 text-left text-sm font-semibold">
          Your GitHub numbers compared with the requirements
        </caption>
        <thead>
          <tr className="border-b border-line-strong">
            <th scope="col" className="py-2 pr-3 font-semibold">Check</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Your number</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Required</th>
            <th scope="col" className="py-2 font-semibold">Still needed</th>
          </tr>
        </thead>
        <tbody>
          {checks.map((check) => (
            <tr key={check.key} className="border-b border-line align-top">
              <th scope="row" className="py-2 pr-3 font-medium">{check.label}</th>
              <td className="py-2 pr-3 tabular-nums">{formatGateValue(check.key, check.actual)}</td>
              <td className="py-2 pr-3 tabular-nums">at least {formatGateValue(check.key, check.required)}</td>
              <td className={check.passed ? "py-2 text-ink-muted" : "py-2 font-semibold"}>
                {check.passed ? "Met" : gapText(check)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
