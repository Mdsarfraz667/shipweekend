import { notFound } from "next/navigation";
import { getPublicProfile } from "@/server/queries/profile";

/** Decides 404 before this segment's loading.tsx starts streaming; after that the status is fixed at 200 (D-027). */
export default async function FoundProfileLayout({ children, params }: LayoutProps<"/u/[username]">) {
  if (!(await getPublicProfile((await params).username))) notFound();
  return children;
}
