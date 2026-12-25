/**
 * The name of the option a ClickUp dropdown field holds, or null. The value is the option's ID or its `orderindex`,
 * never its place in the list: a deleted option leaves a gap.
 */
export function optionName(field) {
  if (!field || field.value == null || field.value === '') return null;
  const options = field.type_config?.options;
  if (!Array.isArray(options)) return null;

  const val = field.value;
  if (typeof val === 'string') {
    const byId = options.find((opt) => opt && String(opt.id) === val);
    if (byId && typeof byId.name === 'string') return byId.name;
  }

  if (typeof val === 'number' || (typeof val === 'string' && /^\d+$/.test(val))) {
    const idx = Number(val);
    const byIndex = options.find((opt) => opt && Number(opt.orderindex) === idx);
    if (byIndex && typeof byIndex.name === 'string') return byIndex.name;
  }

  return null;
}
