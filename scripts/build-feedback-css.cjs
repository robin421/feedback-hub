const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feedback-css-'));
try {
  const out = path.join(dir, 'feedback.css');
  execFileSync(process.execPath, [require.resolve('tailwindcss/lib/cli.js'), '-i', 'styles/feedback.css', '-o', out, '--minify'], {stdio:'inherit'});
  fs.writeFileSync('src/feedback-styles.js', '// Generated static Tailwind CSS. Regenerate via npm run build:css.\nexport default '+JSON.stringify(fs.readFileSync(out,'utf8'))+';\n');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
