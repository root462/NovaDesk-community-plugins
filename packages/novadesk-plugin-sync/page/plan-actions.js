export const directions = ['auto', 'push', 'pull', 'skip'];

function sharedDirection(rules) {
  const choices = rules.selected.filter(id => id === 'ai-studio' || id === 'gemini-web')
    .map(id => rules.directions?.[id] || 'auto');
  if (choices.length && choices.every(value => value === choices[0])) return choices[0];
  return 'auto';
}

export function resolveAction(row, rules, restore = false) {
  const direction = row.resource === '@gemini' ? sharedDirection(rules) : rules.directions?.[row.resource] || 'auto';
  const override = rules.files?.[row.key] || 'auto';
  if (![direction, override].every((value) => directions.includes(value))) throw Error('未知的同步方式');
  if (restore) return row.remote && override !== 'skip' ? 'pull' : 'skip';
  let choice = override !== 'auto' ? override : row.action;
  if (choice === 'conflict' && direction !== 'auto') choice = direction;
  if (direction !== 'auto' && choice !== direction) return 'skip';
  // Push and pull copy an existing source. A missing file never instructs
  // the other device to delete its copy, including during server recovery.
  if ((choice === 'push' && !row.local) || (choice === 'pull' && !row.remote)) return 'skip';
  return choice;
}
