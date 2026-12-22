"use client";

import { useActionState } from "react";
import { Select, SubmitButton, cn } from "@/components/ui";
import { assignTaskAction, toggleTaskAction } from "@/server/actions/teams";
import type { MemberOption } from "./add-task-form";
import { FormMessage, INITIAL_FORM_STATE } from "./form-message";

type TaskItemProps = {
  teamId: string;
  task: { id: string; title: string; done: boolean; assigneeId: string | null };
  members: MemberOption[];
};

/**
 * One task for a team member: a "done" checkbox that submits on change (keyboard:
 * Space), and an assignee select with an explicit Save button (no surprise submits).
 */
export function TaskItem({ teamId, task, members }: TaskItemProps) {
  const [toggleState, toggleAction, togglePending] = useActionState(toggleTaskAction, INITIAL_FORM_STATE);
  const [assignState, assignAction] = useActionState(assignTaskAction, INITIAL_FORM_STATE);
  const checkboxId = `task-${task.id}-done`;
  const selectId = `task-${task.id}-assignee`;

  return (
    <li className="space-y-3 rounded-md border border-line bg-surface p-3 sm:flex sm:items-start sm:justify-between sm:gap-4 sm:space-y-0">
      <form action={toggleAction} className="min-w-0 flex-1">
        <input type="hidden" name="teamId" value={teamId} />
        <input type="hidden" name="taskId" value={task.id} />
        <div className="flex min-h-11 items-center gap-3">
          <input
            id={checkboxId}
            type="checkbox"
            name="done"
            value="true"
            defaultChecked={task.done}
            aria-busy={togglePending || undefined}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
            className="h-5 w-5 shrink-0 accent-accent"
          />
          <label htmlFor={checkboxId} className={cn("break-words", task.done && "text-ink-muted line-through")}>
            {task.title}
          </label>
        </div>
        <FormMessage state={toggleState} className="mt-1" />
      </form>

      <form action={assignAction} className="flex flex-wrap items-end gap-2 sm:w-72 sm:flex-nowrap">
        <input type="hidden" name="teamId" value={teamId} />
        <input type="hidden" name="taskId" value={task.id} />
        <div className="min-w-0 flex-1">
          <label htmlFor={selectId} className="sr-only">
            Assignee for {task.title}
          </label>
          <Select
            key={task.assigneeId ?? "none"}
            id={selectId}
            name="assigneeId"
            defaultValue={task.assigneeId ?? ""}
            className="min-h-9 text-sm"
          >
            <option value="">Nobody</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </Select>
        </div>
        <SubmitButton variant="secondary" size="sm" pendingLabel="Saving…" aria-label={`Save assignee for ${task.title}`}>
          Save
        </SubmitButton>
        <FormMessage state={assignState} className="basis-full" />
      </form>
    </li>
  );
}
