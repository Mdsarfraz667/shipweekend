import { gapText, type GateCheck } from "@/server/gate/evaluate";

const CAPTION_ID = "gate-table-caption";

function formatNumber(check: GateCheck, value: number): string {
  return check.key === "accountAge" ? `${value} ${value === 1 ? "day" : "days"}` : String(value);
}

/**
 * Numbers vs thresholds with the gap per check. The wrapper is a focusable,
 * labelled region so keyboard users can scroll it if a narrow screen overflows.
 */
export function GateTable({ checks }: { checks: GateCheck[] }) {
  return (
    <div className="mt-4 overflow-x-auto" role="region" aria-labelledby={CAPTION_ID} tabIndex={0}>
      <table className="w-full border-collapse text-left text-sm">
        <caption id={CAPTION_ID} className="mb-2 text-left text-sm font-semibold">
          Your GitHub numbers compared with the requirements
        </caption>
        <thead>
          <tr className="border-b border-line-strong">
            <th scope="col" className="py-2 pr-2 font-semibold">Check</th>
            <th scope="col" className="py-2 pr-2 font-semibold">Yours</th>
            <th scope="col" className="py-2 pr-2 font-semibold">Minimum</th>
            <th scope="col" className="py-2 font-semibold">Still needed</th>
          </tr>
        </thead>
        <tbody>
          {checks.map((check) => (
            <tr key={check.key} className="border-b border-line align-top">
              <th scope="row" className="py-2 pr-2 font-medium">{check.label}</th>
              <td className="py-2 pr-2 tabular-nums">{formatNumber(check, check.actual)}</td>
              <td className="py-2 pr-2 tabular-nums">{formatNumber(check, check.required)}</td>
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
