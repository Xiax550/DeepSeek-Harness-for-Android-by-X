/** Repair the installed client at boot; a hot update cannot replace rootfs modules. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const marker = 'DHA_SESSION_NAVIGATION_GUARD_V2';
const previousMarker = 'DHA_RELEASED_SESSION_RENDER_GUARD';

const ownerGuard = `// ${marker}: stale React renders during navigation resolve to an absent view.
                let owner;
                try { owner = reference.binding; }
                catch (error) {
                    // Error objects can cross realms inside the WebView.
                    const message = error && typeof error.message === "string"
                        ? error.message : String(error);
                    if (/^Session reference ".*" is released$/.test(message)) return this.absent;
                    throw error;
                }
                if (this.sessions.binding(reference.sessionId) !== owner) {
                    const rows = this.sessions.list.getSnapshot().byId;
                    if (rows && Object.prototype.hasOwnProperty.call(rows, reference.sessionId)) return this.absent;
                    throw new Error("ui-session: Session reference is not active in this Controller");
                }
                return this.sourceFor(owner);`;

export function repairSessionSource(source) {
  if (source.includes(marker)) return source;
  const before = 'const owner = reference.binding;';
  if (source.includes(previousMarker)) {
    const start = source.indexOf(`// ${previousMarker}:`);
    const end = source.indexOf('                return this.sourceFor(owner);', start);
    if (start < 0 || end < 0) throw new Error('Unsupported prior session-navigation repair; no file was changed');
    return source.slice(0, start) + ownerGuard + source.slice(end + '                return this.sourceFor(owner);'.length);
  }
  if (source.split(before).length !== 2
      || !source.includes('Session reference is not active in this Controller')) {
    throw new Error('Unsupported ui-session binding source; no file was changed');
  }
  return source.replace(before, ownerGuard);
}

export function repair(root) {
  const path = join(root, '@deepseek-ai/dsh-client-ui-session/lib/client.js');
  let source;
  try { source = readFileSync(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  const next = repairSessionSource(source);
  if (next === source) return false;
  writeFileSync(path, next, 'utf8');
  console.log('repair-session-navigation: guarded released reference during view replacement');
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  repair(process.argv[2] || '/opt/dsh/node_modules');
}
