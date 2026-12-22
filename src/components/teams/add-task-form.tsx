"use client";

import { useActionState } from "react";
import { Field, Input, Select, SubmitButton } from "@/components/ui";
import { TEAM_LIMITS } from "@/config/teams";
import { addTaskAction } from "@/server/actions/teams";
import { FormMessage, INITIAL_FORM_STATE } from "./form-message";

export type MemberOption = { id: string; label: string };

type AddTaskFormProps = { teamId: string; members: MemberOption[] };

/** Members only. React clears the form after a successful add; on error the input is echoed back. */
export function AddTaskForm({ teamId, members }: AddTaskFormProps) {
  const [state, formAction] = useActionState(addTaskAction, INITIAL_FORM_STATE);
  return (
    <form action={formAction} className="space-y-3" noValidate>
      <input type="hidden" name="teamId" value={teamId} />
      <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
        <Field id="new-task-title" label="New task" error={state.fieldErrors?.title}>
          {(p) => (
            <Input
              {...p}
              name="title"
              defaultValue={state.values?.title ?? ""}
              maxLength={TEAM_LIMITS.taskTitleMax}
              placeholder="Set up the database"
              required
            />
          )}
        </Field>
        <Field id="new-task-assignee" label="Assignee" error={state.fieldErrors?.assigneeId}>
          {(p) => (
            <Select {...p} name="assigneeId" defaultValue={state.values?.assigneeId ?? ""}>
              <option value="">Nobody yet</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton size="sm" pendingLabel="Adding…">
          Add task
        </SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
