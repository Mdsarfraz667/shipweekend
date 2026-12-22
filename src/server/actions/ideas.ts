"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { formDataToIdeaInput } from "@/lib/ideas-form";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import type { Result } from "@/server/result";
import { closeIdea, createIdea, updateIdea } from "@/server/services/ideas";

/** What the idea forms render after a failed submit. */
export type IdeaFormState = {
  message?: string;
  code?: string;
  fieldErrors?: Record<string, string[]>;
};

function toFormState(result: Extract<Result<unknown>, { ok: false }>): IdeaFormState {
  return { message: result.error.message, code: result.error.code, fieldErrors: result.error.fieldErrors };
}

/** Thin: session → service → form state / redirect. The owner is always the session user. */
export async function createIdeaAction(_prev: IdeaFormState, formData: FormData): Promise<IdeaFormState> {
  const user = await requireUser("/ideas/new");
  const result = await createIdea(user.id, formDataToIdeaInput(formData), getDeps());
  if (!result.ok) return toFormState(result);
  revalidatePath("/ideas");
  redirect(`/ideas/${result.data.id}`);
}

export async function updateIdeaAction(
  ideaId: string,
  _prev: IdeaFormState,
  formData: FormData,
): Promise<IdeaFormState> {
  const user = await requireUser(`/ideas/${encodeURIComponent(ideaId)}/edit`);
  const result = await updateIdea(user.id, ideaId, formDataToIdeaInput(formData), getDeps());
  if (!result.ok) return toFormState(result);
  revalidatePath("/ideas");
  revalidatePath(`/ideas/${result.data.id}`);
  redirect(`/ideas/${result.data.id}`);
}

export async function closeIdeaAction(ideaId: string, _prev: IdeaFormState, formData: FormData): Promise<IdeaFormState> {
  void formData;
  const user = await requireUser(`/ideas/${encodeURIComponent(ideaId)}`);
  const result = await closeIdea(user.id, ideaId, getDeps());
  if (!result.ok) return toFormState(result);
  revalidatePath("/ideas");
  revalidatePath(`/ideas/${result.data.id}`);
  redirect(`/ideas/${result.data.id}`);
}
