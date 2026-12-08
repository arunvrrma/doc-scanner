// Generates the synthetic photos once per run. They are never committed.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

module.exports = async () => {
  const out = path.join(__dirname, '..', '.fixtures');
  if (fs.existsSync(path.join(out, 'card-back.jpg'))) return;
  execFileSync(process.env.PYTHON || 'python3', [path.join(__dirname, '..', 'fixtures', 'generate.py'), out], { stdio: 'inherit' });
};
