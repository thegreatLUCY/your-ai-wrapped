// Project naming shared by every adapter and by aggregate.mjs.
// Two rules: a project that is really the home directory is called "home", and machine-generated
// checkouts (agent-<hex> worktrees, long hex runs) are folded into their parent repo when the path
// shows it, otherwise labelled "worktree". Pure functions, no I/O.
import os from 'node:os';

const HOME_BASE = (() => {
  try {
    return (os.homedir().split(/[\\/]+/).filter(Boolean).pop() || '').toLowerCase();
  } catch {
    return '';
  }
})();

// Directory names that sit directly above a worktree checkout, e.g. <repo>/.claude/worktrees/<id>.
const WORKTREE_DIRS = new Set(['worktrees', 'worktree', '.worktrees', 'workspaces']);

// True for names that look machine-generated: agent-<hex> checkouts or any 12+ char hex run.
export function isMachineName(name) {
  const s = String(name ?? '');
  return /^agent-[0-9a-f]{6,}/i.test(s) || /[0-9a-f]{12,}/i.test(s);
}

// Applies the rules to an already-extracted project basename.
export function foldProjectName(name) {
  if (!name || name === '(unknown)') return name || '(unknown)';
  if (HOME_BASE && name.toLowerCase() === HOME_BASE) return 'home';
  if (isMachineName(name)) return 'worktree';
  return name;
}

// Project name for a working directory (cwd). Returns null when there is no usable path.
export function projectName(cwd) {
  const segs = String(cwd ?? '').split(/[\\/]+/).filter(Boolean);
  if (!segs.length) return null;
  const base = segs[segs.length - 1];
  if (!isMachineName(base)) return foldProjectName(base);
  // Machine-generated checkout: fold into the repo that owns the worktree directory, if the path shows it.
  for (let i = segs.length - 2; i >= 0; i--) {
    if (!WORKTREE_DIRS.has(segs[i].toLowerCase())) continue;
    let j = i - 1;
    while (j >= 0 && segs[j].startsWith('.')) j--; // skip .claude, .worktrees and similar tool folders
    if (j >= 0 && !isMachineName(segs[j])) return foldProjectName(segs[j]);
    break;
  }
  return 'worktree';
}
