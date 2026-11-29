export function isComposingKey(event: KeyboardEvent) {
  return event.isComposing || (event.key === "Enter" && event.keyCode === 229);
}
