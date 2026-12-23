import { notFound } from "next/navigation";
import { teamExists } from "@/server/queries/teams";

/** Decides 404 before this segment's loading.tsx starts streaming; after that the status is fixed at 200 (D-027). */
export default async function FoundTeamLayout({ children, params }: LayoutProps<"/teams/[id]">) {
  if (!(await teamExists((await params).id))) notFound();
  return children;
}
