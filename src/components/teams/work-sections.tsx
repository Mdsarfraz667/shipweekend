import { Avatar } from "@/components/layout/avatar";
import { EmptyState, cn } from "@/components/ui";
import type { TeamPage } from "@/server/queries/teams";
import { AddTaskForm, type MemberOption } from "./add-task-form";
import { formatTimestamp } from "@/lib/format-date";
import { displayName } from "./format";
import { PostUpdateForm } from "./post-update-form";
import { TaskItem } from "./task-item";

type TasksSectionProps = {
  teamId: string;
  tasks: TeamPage["tasks"];
  members: TeamPage["members"];
  isMember: boolean;
  /** After the weekend the list is read-only for everyone (the services refuse writes too). */
  weekendOver: boolean;
};

export function TasksSection({ teamId, tasks, members, isMember: isTeamMember, weekendOver }: TasksSectionProps) {
  // Members get the editable controls only while the weekend runs.
  const isMember = isTeamMember && !weekendOver;
  const options: MemberOption[] = members.map((m) => ({ id: m.id, label: displayName(m) }));
  const doneCount = tasks.filter((t) => t.done).length;

  return (
    <section aria-labelledby="tasks-heading" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="tasks-heading" className="text-xl">
          Tasks
        </h2>
        {tasks.length > 0 ? (
          <p className="font-mono text-sm text-ink-muted">
            {doneCount} of {tasks.length} done
          </p>
        ) : null}
      </div>

      {tasks.length === 0 ? (
        <EmptyState
          headingLevel={3}
          title="No tasks yet"
          description={isMember ? "Break the goal into a few small tasks below." : "The team has not added any tasks."}
        />
      ) : isMember ? (
        <ul className="space-y-2">
          {tasks.map((task) => (
            <TaskItem
              key={task.id}
              teamId={teamId}
              task={{ id: task.id, title: task.title, done: task.done, assigneeId: task.assignee?.id ?? null }}
              members={options}
            />
          ))}
        </ul>
      ) : (
        <ul className="space-y-2">
          {tasks.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface p-3">
              <span className={cn("min-w-0 break-words", task.done && "text-ink-muted line-through")}>
                {task.title}
                <span className="sr-only">{task.done ? " (done)" : " (not done)"}</span>
              </span>
              <span className="text-sm text-ink-muted">{task.assignee ? displayName(task.assignee) : "Unassigned"}</span>
            </li>
          ))}
        </ul>
      )}

      {isMember ? <AddTaskForm teamId={teamId} members={options} /> : null}
    </section>
  );
}

type UpdatesSectionProps = { teamId: string; updates: TeamPage["updates"]; isMember: boolean; weekendOver: boolean };

export function UpdatesSection({ teamId, updates, isMember: isTeamMember, weekendOver }: UpdatesSectionProps) {
  const isMember = isTeamMember && !weekendOver;
  return (
    <section aria-labelledby="updates-heading" className="space-y-4">
      <h2 id="updates-heading" className="text-xl">
        Progress updates
      </h2>
      {isMember ? <PostUpdateForm teamId={teamId} /> : null}
      {updates.length === 0 ? (
        <EmptyState
          headingLevel={3}
          title="No updates yet"
          description={isMember ? "Post a short note when something works." : "The team has not posted any updates."}
        />
      ) : (
        <ol className="space-y-3">
          {updates.map((update) => {
            const name = displayName(update.author);
            return (
              <li key={update.id} className="rounded-md border border-line bg-surface p-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <Avatar name={name} image={update.author.image} size={24} />
                  <span className="font-semibold">{name}</span>
                  <time dateTime={update.createdAt.toISOString()} className="font-mono text-ink-muted">
                    {formatTimestamp(update.createdAt)}
                  </time>
                </div>
                <p className="mt-2 whitespace-pre-line break-words">{update.body}</p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
