import "server-only";

/**
 * The join area of /ideas/[id] (feature 6), mounted here. Imported straight from the
 * server-only file, not from `@/components/join` (whose index also exports client
 * components), so this stays a server component that reads the session and the data.
 *
 * Requester → form with the open roles; owner → pending requests with accept/decline;
 * own request → its status; member → nothing; signed out / closed / full / gate failed
 * → a notice. Display only: every rule is enforced again by the join service.
 */
export { JoinSection, type JoinSectionProps } from "@/components/join/join-section";
