import { Badge } from "@/components/ui";

/** Stack tags as a list of badges. */
export function StackTags({ stack, label = "Stack" }: { stack: string[]; label?: string }) {
  if (stack.length === 0) return null;
  return (
    <ul aria-label={label} className="flex flex-wrap gap-1.5">
      {stack.map((tag) => (
        <li key={tag}>
          <Badge tone="accent" className="[overflow-wrap:anywhere]">{tag}</Badge>
        </li>
      ))}
    </ul>
  );
}
