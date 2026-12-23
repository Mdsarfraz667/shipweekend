import { notFound } from "next/navigation";
import { ideaExists } from "@/server/queries/ideas";

/** Decides 404 before this segment's loading.tsx starts streaming; after that the status is fixed at 200 (D-027). */
export default async function FoundIdeaLayout({ children, params }: LayoutProps<"/ideas/[id]">) {
  if (!(await ideaExists((await params).id))) notFound();
  return children;
}
