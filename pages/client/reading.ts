/** Whether a page is shown in reading mode: set by the page's view, read by what it shows (a list of pages, say). */
import { signal } from "@sluurp/twist/signals";

export const readingMode = signal(false);
