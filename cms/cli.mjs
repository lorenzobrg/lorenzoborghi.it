// Command-line helpers, run inside the CMS container (or on the host from ~/stacks/website):
//   node cms/cli.mjs create-admin <Name> <Surname> <email>
//   node cms/cli.mjs publish
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/wiki.mjs';
import * as auth from './auth.mjs';
import { exclusive, buildAndSwitch } from './publish.mjs';

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'create-admin') {
  const [name, surname, email] = args;
  const password = auth.generatePassword();
  auth.createUser({ name, surname, email, role: 'admin', password });
  const file = path.join(ROOT, 'cms-data', 'INITIAL_PASSWORD.txt');
  fs.writeFileSync(file, `${auth.normEmail(email)}\n${password}\n`, { mode: 0o600 });
  console.log(`Administrator created. The temporary password is in ${file} (readable only by you).`);
  console.log('Log in at /login/, choose a new password, then delete that file.');
} else if (cmd === 'publish') {
  const id = await exclusive(buildAndSwitch);
  console.log(`Published release ${id}`);
} else {
  console.log('Usage: node cms/cli.mjs create-admin <Name> <Surname> <email> | publish');
  process.exit(1);
}
