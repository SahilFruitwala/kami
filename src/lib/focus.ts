/** For keyboards and screen readers: where focus goes when what had it is gone. */

/** A `ref` that focuses a heading (or list) as it appears. Give it `tabIndex={-1}`. */
export const focusOnMount = (el: HTMLElement | null) => el?.focus();

let headingWanted = false;

/** The next shelf page to open takes focus on its heading: call just before going there. */
export function focusNextHeading(): void {
  headingWanted = true;
}

/** Whether to focus the heading, asked once per page. */
export function takeHeadingFocus(): boolean {
  const wanted = headingWanted;
  headingWanted = false;
  return wanted;
}
