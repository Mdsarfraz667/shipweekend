import { notFound } from "next/navigation";
import { isPublicDemo } from "@/server/queries/demos";

/** Decides 404 before this segment's loading.tsx starts streaming; after that the status is fixed at 200 (D-027). */
export default async function FoundDemoLayout({ children, params }: LayoutProps<"/demos/[id]">) {
  if (!(await isPublicDemo((await params).id))) notFound();
  return children;
}
