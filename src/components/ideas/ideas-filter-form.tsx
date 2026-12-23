import Form from "next/form";
import Link from "next/link";
import { Button, Field, Input } from "@/components/ui";
import { SEARCH_MAX_LENGTH } from "@/config/ideas";
import { hasActiveFilters, type IdeaFilters } from "@/lib/ideas-filters";

/**
 * GET form: the search and the filters live in the URL so a filtered view can be shared.
 * Works without JavaScript. Submitting keeps every value, including `q`.
 */
export function IdeasFilterForm({ filters }: { filters: IdeaFilters }) {
  return (
    <Form action="/ideas" role="search" aria-label="Filter ideas" className="grid gap-4 rounded-lg border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto] lg:items-end">
      <Field
        id="filter-q"
        label="Search"
        hint="Words in the title, problem or stack; every word must match"
        className="sm:col-span-2 lg:col-span-5"
      >
        {(p) => (
          <Input
            type="search"
            name="q"
            defaultValue={filters.q ?? ""}
            maxLength={SEARCH_MAX_LENGTH}
            enterKeyHint="search"
            autoComplete="off"
            {...p}
          />
        )}
      </Field>
      <Field id="filter-skill" label="Skill" hint="Exact stack tag, e.g. react">
        {(p) => <Input name="skill" defaultValue={filters.skill ?? ""} autoComplete="off" {...p} />}
      </Field>
      <Field id="filter-role" label="Open role" hint="Part of a role name">
        {(p) => <Input name="role" defaultValue={filters.role ?? ""} autoComplete="off" {...p} />}
      </Field>
      <Field id="filter-from" label="From">
        {(p) => <Input type="date" name="from" defaultValue={filters.from ?? ""} {...p} />}
      </Field>
      <Field id="filter-to" label="To">
        {(p) => <Input type="date" name="to" defaultValue={filters.to ?? ""} {...p} />}
      </Field>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-1">
        <Button type="submit">Apply filters</Button>
        {hasActiveFilters(filters) ? (
          <Link href="/ideas" className="inline-flex min-h-11 items-center font-semibold">
            Clear filters
          </Link>
        ) : null}
      </div>
    </Form>
  );
}
