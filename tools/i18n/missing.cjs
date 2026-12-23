// Lists the interface texts (from extract.cjs / extract.php) that a translation does not have yet.
//   node tools/i18n/missing.cjs texts.json   → writes missing-en.json, missing-es.json next to texts.json
// A text whose translation is the same as the Romanian (a name, a code) is not stored; such texts show up here
// until listed in public_html/assets/i18n/<lang>.json with the same value.
const fs = require('fs'), path = require('path');
const file = process.argv[2];
const texts = Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')));
for (const lang of ['en','es']) {
    const dictionary = JSON.parse(fs.readFileSync(path.join(__dirname, '../../public_html/assets/i18n/' + lang + '.json'), 'utf8'));
    const missing = texts.filter(text => !(text in dictionary) && /[ăâîșțĂÂÎȘȚ]|\b(și|pentru|sau|din|cu|la|nu|de|pe|în)\b/.test(text));
    fs.writeFileSync(path.join(path.dirname(file), 'missing-' + lang + '.json'), JSON.stringify(missing, null, 1));
    console.log(lang + ': ' + missing.length + ' texts to translate');
}
