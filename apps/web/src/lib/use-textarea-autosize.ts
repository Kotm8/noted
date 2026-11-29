import { useLayoutEffect, type RefObject } from "react";

export function useTextareaAutosize(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  visible = true,
) {
  useLayoutEffect(() => {
    const input = ref.current;
    if (!visible || !input || window.CSS?.supports?.("field-sizing", "content"))
      return;

    input.style.height = "auto";
    const border = input.offsetHeight - input.clientHeight;
    input.style.height = `${input.scrollHeight + border}px`;
  }, [ref, value, visible]);
}
