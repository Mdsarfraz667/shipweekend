"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import type { Result } from "@/server/result";
import {
  addTask,
  assignTask,
  postUpdate,
  startTeam,
  toggleTask,
  updateTeamSettings,
} from "@/server/services/teams";

/**
 * Thin server actions for /teams/[id] (docs/PLAN.md §1): read the session, call one
 * service, map the Result to form state, revalidate. No rules live here.
 */

export type TeamFormState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string[]>;
  /** Submitted text, echoed back on error so the form can show it again (React resets forms after an action). */
  values?: Record<string, string>;
};

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/** Present only when the form actually sent the field (absent = leave unchanged). */
function optionalText(formData: FormData, key: string): string | undefined {
  return formData.has(key) ? text(formData, key) : undefined;
}

function finish<T>(
  teamId: string,
  result: Result<T>,
  successMessage: string,
  values?: Record<string, string | undefined>,
): TeamFormState {
  if (!result.ok) {
    const echoed = Object.fromEntries(
      Object.entries(values ?? {}).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
    return { status: "error", message: result.error.message, fieldErrors: result.error.fieldErrors, values: echoed };
  }
  revalidatePath(`/teams/${encodeURIComponent(teamId)}`);
  return { status: "success", message: successMessage };
}

export async function updateTeamSettingsAction(_prev: TeamFormState, formData: FormData): Promise<TeamFormState> {
  const user = await requireUser();
  const teamId = text(formData, "teamId");
  const values = {
    goal: optionalText(formData, "goal"),
    repoUrl: optionalText(formData, "repoUrl"),
    chatUrl: optionalText(formData, "chatUrl"),
  };
  const result = await updateTeamSettings(user.id, { teamId, ...values }, getDeps());
  return finish(teamId, result, "Saved.", values);
}

export async function startTeamAction(_prev: TeamFormState, formData: FormData): Promise<TeamFormState> {
  const user = await requireUser();
  const teamId = text(formData, "teamId");
  return finish(teamId, await startTeam(user.id, { teamId }, getDeps()), "The team has started. Good luck!");
}

export async function addTaskAction(_prev: TeamFormState, formData: FormData): Promise<TeamFormState> {
  const user = await requireUser();
  const teamId = text(formData, "teamId");
  const values = { title: text(formData, "title"), assigneeId: text(formData, "assigneeId") };
  const result = await addTask(user.id, { teamId, ...values }, getDeps());
  return finish(teamId, result, "Task added.", values);
}

export async function toggleTaskAction(_prev: TeamFormState, formData: FormData): Promise<TeamFormState> {
  const user = await requireUser();
  const teamId = text(formData, "teamId");
  const done = text(formData, "done") === "true";
  const result = await toggleTask(user.id, { teamId, taskId: text(formData, "taskId"), done }, getDeps());
  return finish(teamId, result, done ? "Marked done." : "Marked not done.");
}

export async function assignTaskAction(_prev: TeamFormState, formData: FormData): Promise<TeamFormState> {
  const user = await requireUser();
  const teamId = text(formData, "teamId");
  const result = await assignTask(
    user.id,
    { teamId, taskId: text(formData, "taskId"), assigneeId: text(formData, "assigneeId") },
    getDeps(),
  );
  return finish(teamId, result, "Assignee saved.");
}

export async function postUpdateAction(_prev: TeamFormState, formData: FormData): Promise<TeamFormState> {
  const user = await requireUser();
  const teamId = text(formData, "teamId");
  const values = { body: text(formData, "body") };
  const result = await postUpdate(user.id, { teamId, ...values }, getDeps());
  return finish(teamId, result, "Update posted.", values);
}
