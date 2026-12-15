// Database and RPC messages were written when a posted piece of work was called
// a "job"; GoWorkora now calls it a task (website shared/server-text.js
// taskWording). Whole words only, capitalisation kept, web addresses left as
// they are. Written without lookbehind so every JS engine runs it.

const URL_PATTERN = /(?:https?:\/\/|www\.)\S+|(?:^|\s)\/\S*/gi;
const WORDS: Record<string, string> = { job: "task", jobs: "tasks" };

function matchCase(source: string, replacement: string): string {
  if (source === source.toUpperCase()) return replacement.toUpperCase();
  if (source[0] === source[0]?.toUpperCase()) return replacement[0]!.toUpperCase() + replacement.slice(1);
  return replacement;
}

function rewordPlainText(text: string): string {
  // Not part of a longer word, a snake_case name (save_client_job) or a hyphenated one.
  return text.replace(/(^|[^\w-])(jobs?)(?![\w-])/gi, (_whole, before: string, word: string) => before + matchCase(word, WORDS[word.toLowerCase()] ?? word));
}

/** "This job is no longer open" → "This task is no longer open". Non-strings become "". */
export function taskWording(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (!/job/i.test(text)) return text;
  let result = "";
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index ?? 0;
    result += rewordPlainText(text.slice(last, index)) + match[0];
    last = index + match[0].length;
  }
  return result + rewordPlainText(text.slice(last));
}
