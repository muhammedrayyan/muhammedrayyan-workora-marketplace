// Keeps what someone typed in a form while they move around the app, so
// leaving a page and coming back shows the same values. Memory lives in this
// module only: a browser refresh or closing the tab starts fresh, and nothing
// is written to storage. Call forgetForm(key) after a successful save or an
// explicit Cancel so the next visit loads the saved record instead.

const memory = new Map();

const fieldsOf = (form) => [...form.querySelectorAll('input, select, textarea')]
  .filter((input) => !input.closest('[data-memory-ignore]') && input.type !== 'file' && input.type !== 'password' && fieldKey(input));

function fieldKey(input) {
  if (input.dataset.field) return `field:${input.dataset.field}`;
  if (input.dataset.skill) return `skill:${input.dataset.skill}`;
  if (input.dataset.memoryKey) return `key:${input.dataset.memoryKey}`;
  if (input.name) return input.type === 'radio' ? `radio:${input.name}` : `name:${input.name}`;
  return input.id ? `id:${input.id}` : '';
}

function snapshot(form) {
  const values = {};
  for (const input of fieldsOf(form)) {
    const key = fieldKey(input);
    if (input.type === 'radio') { if (input.checked) values[key] = input.value; }
    else if (input.type === 'checkbox') values[key] = input.checked;
    else if (input.multiple) values[key] = [...input.selectedOptions].map((option) => option.value);
    else values[key] = input.value;
  }
  return values;
}

/** Returns what was remembered for this key, or null. */
export function rememberedForm(key) {
  return memory.get(String(key)) || null;
}

/** Forget a form, e.g. after it saved or the person pressed Cancel. */
export function forgetForm(key) {
  memory.delete(String(key));
}

/**
 * Restore remembered values into the form (firing input/change so dependent
 * UI updates), then keep remembering every edit. `extra` lets a page keep
 * state that is not an input, such as a list of screening questions. `key`
 * may be a function when it changes, e.g. a new job that gets its slug once saved.
 * Returns { restored, extra, save() }.
 */
export function rememberForm(form, key, { extra = null } = {}) {
  const keyOf = typeof key === 'function' ? () => String(key()) : () => String(key);
  const saved = memory.get(keyOf()) || null;
  if (saved) {
    for (const input of fieldsOf(form)) {
      const name = fieldKey(input);
      if (!(name in saved.values)) continue;
      const value = saved.values[name];
      let changed = false;
      if (input.type === 'radio') { const next = input.value === value; changed = input.checked !== next; input.checked = next; }
      else if (input.type === 'checkbox') { changed = input.checked !== Boolean(value); input.checked = Boolean(value); }
      else if (input.multiple && Array.isArray(value)) { [...input.options].forEach((option) => { option.selected = value.includes(option.value); }); changed = true; }
      else if (input.value !== value) { input.value = value ?? ''; changed = true; }
      if (changed) {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  }
  const current = saved?.extra ?? null;
  const save = () => {
    if (!form.isConnected) return;
    memory.set(keyOf(), { values: snapshot(form), extra: typeof extra === 'function' ? extra() : current });
  };
  form.addEventListener('input', save);
  form.addEventListener('change', save);
  return { restored: Boolean(saved), extra: current, save };
}

/** Forget every form, e.g. when someone signs out on a shared computer. */
export function forgetAllForms() {
  memory.clear();
}
