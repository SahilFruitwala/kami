/**
 * Why a page's text couldn't be read, in words for the reader. The extractor's
 * own messages may carry what the network layer said (addresses, ports), and
 * its advice is for a single save, so only what is recognised here gets through.
 */

export const OUT_OF_TIME = "The page took too long to answer.";
export const NOT_REACHED = "The page couldn't be reached.";
export const TOO_LONG = "This link is too long to save.";

const RULES: [RegExp, string][] = [
  [/bot check/i, "The site asked for proof of a human visitor."],
  [/Not enough readable text/i, "There was no article text on the page."],
  [/That post could not be read/i, "The post may be private, deleted or behind a login."],
  [/redirected too many times/i, "The page kept redirecting."],
  [/redirected to an/i, "The page led to an address KAMI can't open."],
  [/timeout|timed out|aborted/i, OUT_OF_TIME],
];

export function unreadReason(error: string): string {
  const status = /The page returned (\d{3})\./.exec(error)?.[1];
  if (status) {
    if (status === "401" || status === "403") return `The site turned KAMI away (${status}).`;
    if (status === "404" || status === "410") return `The page wasn't found (${status}).`;
    if (status === "429") return "The site is getting too many requests (429).";
    return `The site answered with an error (${status}).`;
  }
  return RULES.find(([pattern]) => pattern.test(error))?.[1] ?? NOT_REACHED;
}
