const fs = require('fs')
const lock = JSON.parse(fs.readFileSync(process.argv[2] + '\\package-lock.json', 'utf8'))
const v = (p) => lock.packages[p] && lock.packages[p].version
const vit = v('node_modules/@deepseek-ai/dsh-client-test-runtime/node_modules/vitest') || v('node_modules/vitest')
const moc = v('node_modules/@vitest/mocker')
console.log('live vitest', vit, 'mocker', moc)
const pkgFile = process.argv[3] + '\\package.json'
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'))
pkg.overrides = Object.assign({}, pkg.overrides, { vitest: vit, '@vitest/mocker': moc })
fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n')
console.log('overrides', JSON.stringify(pkg.overrides))
