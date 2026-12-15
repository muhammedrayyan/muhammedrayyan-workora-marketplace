// Database, RPC and Edge Function messages were written when a posted piece of
// work was called a "job". GoWorkora now calls it a task, so any server text
// shown to a member passes through taskWording() first. Only whole words are
// changed and the capitalisation is kept; web addresses (which still say
// /jobs/) are left exactly as they are.

const URL_PATTERN = /(?:https?:\/\/|www\.)\S+|(?:^|(?<=\s))\/\S*/gi;
const WORDS = { job: 'task', jobs: 'tasks' };

function matchCase(source, replacement) {
  if (source === source.toUpperCase()) return replacement.toUpperCase();
  if (source[0] === source[0].toUpperCase()) return replacement[0].toUpperCase() + replacement.slice(1);
  return replacement;
}

function rewordPlainText(text) {
  // Not part of a longer word, a snake_case name (save_client_job) or a hyphenated one.
  return text.replace(/(?<![\w-])(jobs?)(?![\w-])/gi, (word) => matchCase(word, WORDS[word.toLowerCase()]));
}

/** "This job is no longer open" → "This task is no longer open". Non-strings become ''. */
export function taskWording(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (!/job/i.test(text)) return text;
  let result = '';
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    result += rewordPlainText(text.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return result + rewordPlainText(text.slice(last));
}

/** The server's own message from an error object (or string), reworded for members. */
export function serverMessage(error, fallback = '') {
  const message = typeof error === 'string' ? error : error?.message;
  const text = String(message ?? '').trim();
  return text ? taskWording(text) : fallback;
}
