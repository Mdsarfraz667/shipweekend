"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Field, Input } from "@/components/ui";
import { IDEA_LIMITS } from "@/config/ideas";
import { IDEA_FORM_FIELDS } from "@/lib/ideas-form";

export type RoleRow = {
  /** Existing RoleSlot id, "" for a new row. */
  id: string;
  name: string;
  /** Slot has a member or join requests: the server refuses to delete it. */
  locked?: boolean;
};

type KeyedRow = RoleRow & { key: string };

const noopSubscribe = () => () => {};

/** false during SSR and before hydration, true once React runs in the browser. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

type RoleSlotsFieldsetProps = {
  initialRows: RoleRow[];
  /** Field errors from the server, keyed like "roles" and "roles.1.name". */
  fieldErrors?: Record<string, string[]>;
};

/**
 * Up to three role inputs. Without JavaScript all three rows are shown and empty
 * rows are ignored by the server. With JavaScript, rows can be added and removed.
 */
export function RoleSlotsFieldset({ initialRows, fieldErrors = {} }: RoleSlotsFieldsetProps) {
  const hydrated = useHydrated();
  const [rows, setRows] = useState<KeyedRow[]>(() =>
    (initialRows.length > 0 ? initialRows : [{ id: "", name: "" }]).map((row, i) => ({ ...row, key: `row-${i}` })),
  );
  const [nextKey, setNextKey] = useState(rows.length);
  /** Element id to focus after the next render: the new row after "Add", a sensible neighbour after "Remove". */
  const focusAfterRender = useRef<string | null>(null);

  useEffect(() => {
    if (!focusAfterRender.current) return;
    document.getElementById(focusAfterRender.current)?.focus();
    focusAfterRender.current = null;
  });

  const visible: KeyedRow[] = hydrated
    ? rows
    : [
        ...rows,
        ...Array.from({ length: Math.max(0, IDEA_LIMITS.rolesMax - rows.length) }, (_, i) => ({
          id: "",
          name: "",
          key: `pad-${i}`,
        })),
      ];

  const rename = (key: string, name: string) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, name } : row)));
  const remove = (key: string) => {
    const index = rows.findIndex((row) => row.key === key);
    // The removed row's button disappears with it: continue from the row that takes its place.
    focusAfterRender.current = `role-${Math.max(0, Math.min(index, rows.length - 2))}`;
    setRows((current) => current.filter((row) => row.key !== key));
  };
  const add = () => {
    focusAfterRender.current = `role-${rows.length}`;
    setRows((current) => [...current, { id: "", name: "", key: `new-${nextKey}` }]);
    setNextKey((n) => n + 1);
  };

  const groupError = fieldErrors.roles;

  return (
    <fieldset className="space-y-4" aria-describedby={groupError ? "roles-error" : "roles-hint"}>
      <legend className="text-sm font-semibold">
        Open roles<span className="text-danger" aria-hidden="true"> *</span>
      </legend>
      <p id="roles-hint" className="text-sm text-ink-muted">
        1 to {IDEA_LIMITS.rolesMax} roles. You take the fourth place on the team yourself.
        {hydrated ? null : " Leave a row empty if you need fewer roles."}
      </p>
      {visible.map((row, index) => {
        const id = `role-${index}`;
        const canRemove = hydrated && rows.length > 1 && !row.locked;
        return (
          <div key={row.key} className="flex items-end gap-2">
            <input type="hidden" name={IDEA_FORM_FIELDS.roleId} value={row.id} />
            <Field
              id={id}
              label={`Role ${index + 1}`}
              hint={row.locked ? "Filled or requested: it can be renamed but not removed." : undefined}
              error={fieldErrors[`roles.${index}.name`]}
              className="flex-1"
            >
              {(p) => (
                <Input
                  name={IDEA_FORM_FIELDS.roleName}
                  defaultValue={row.name}
                  onChange={(e) => rename(row.key, e.target.value)}
                  maxLength={IDEA_LIMITS.roleNameMax}
                  placeholder={index === 0 ? "e.g. Frontend" : undefined}
                  autoComplete="off"
                  {...p}
                  {...(index === 0 && groupError
                    ? {
                        "aria-invalid": true as const,
                        "aria-describedby": [p["aria-describedby"], "roles-error"].filter(Boolean).join(" "),
                      }
                    : {})}
                />
              )}
            </Field>
            {canRemove ? (
              <Button variant="secondary" onClick={() => remove(row.key)} aria-label={`Remove role ${index + 1}`}>
                Remove
              </Button>
            ) : null}
          </div>
        );
      })}
      {hydrated && rows.length < IDEA_LIMITS.rolesMax ? (
        <Button variant="secondary" size="sm" onClick={add}>
          Add a role
        </Button>
      ) : null}
      {groupError ? (
        <ul id="roles-error" className="text-sm font-medium text-danger">
          {groupError.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}
    </fieldset>
  );
}
