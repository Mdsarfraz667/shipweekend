import type { TeamFormState } from "@/server/actions/teams";
import { cn } from "@/components/ui";

type FormMessageProps = { state: TeamFormState; id?: string; className?: string };

/**
 * Result of the last submit. The live region is always in the DOM so screen
 * readers announce the message when it appears; errors are announced assertively.
 */
export function FormMessage({ state, id, className }: FormMessageProps) {
  const isError = state.status === "error";
  return (
    <p
      id={id}
      role={isError ? "alert" : "status"}
      className={cn(
        "text-sm font-medium empty:hidden",
        isError ? "text-danger" : "text-success",
        className,
      )}
    >
      {state.status === "idle" ? "" : state.message}
    </p>
  );
}

export const INITIAL_FORM_STATE: TeamFormState = { status: "idle" };
