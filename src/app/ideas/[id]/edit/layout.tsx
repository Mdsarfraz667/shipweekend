import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { isIdeaOwner } from "@/server/queries/ideas";

/**
 * Decides sign-in and 404 before loading.tsx starts streaming (D-027). An unknown idea and
 * someone else's idea get the same answer, so the status does not say which one it was.
 */
export default async function EditIdeaLayout({ children, params }: LayoutProps<"/ideas/[id]/edit">) {
  const { id } = await params;
  const user = await requireUser(`/ideas/${encodeURIComponent(id)}/edit`);
  if (!(await isIdeaOwner(id, user.id))) notFound();
  return children;
}
