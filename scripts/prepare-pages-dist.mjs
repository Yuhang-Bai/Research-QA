import { copyFile, cp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const distDir = resolve(process.cwd(), 'dist');
// Keep the root static site and the Pages artifact independent of a CDN.
for (const file of ['tex-chtml.js', 'input/tex/extensions', 'output/chtml/fonts/woff-v2', 'ui', 'a11y']) {
    await cp(resolve('node_modules/mathjax/es5', file), resolve(distDir, 'assets/mathjax', file), { recursive: true });
}
await copyFile(resolve('node_modules/mathjax/LICENSE'), resolve(distDir, 'assets/mathjax/LICENSE'));
const copies = [
    ['index.src.html', 'index.html'],
    ['app.src.html', 'app.html']
];

for (const [sourceName, targetName] of copies) {
    const sourcePath = resolve(distDir, sourceName);
    const targetPath = resolve(distDir, targetName);

    const html = (await readFile(sourcePath, 'utf8')).replace(/\r+\n/g, '\n');
    await writeFile(targetPath, html);
}
