import { useEffect, useRef } from "react";

/** Puts the cursor in a form's first empty field when it opens. Not on a phone, where the keyboard would cover half of it. */
export function useFocusFirst(on = true) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (on && matchMedia("(pointer: fine)").matches) form.current?.querySelector<HTMLElement>("input:not([readonly], [hidden]), select, textarea")?.focus();
  }, [on]);
  return form;
}
