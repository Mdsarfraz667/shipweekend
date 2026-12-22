"use client";

import { useEffect, type RefObject } from "react";

const CONTROL = "input, select, textarea, button";

/**
 * After a submit comes back (a new action `state`), moves focus to the first element
 * marked `aria-invalid="true"` in the form, so keyboard and screen-reader users land on
 * the problem and hear its error (wired through `aria-describedby`). When that element
 * is a group (a radiogroup fieldset), its first control gets focus. Does nothing when no
 * field is invalid: form-level messages use `role="alert"` and are announced anyway.
 */
export function useFocusFirstInvalid(formRef: RefObject<HTMLFormElement | null>, state: unknown): void {
  useEffect(() => {
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const target = invalid?.matches(CONTROL) ? invalid : invalid?.querySelector<HTMLElement>(CONTROL);
    target?.focus();
  }, [formRef, state]);
}
