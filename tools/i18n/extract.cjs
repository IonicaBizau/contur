// Interface texts for the translations in public_html/assets/i18n/<lang>.json. Not uploaded to the server.
// Needs acorn: npm install --no-save --prefix /tmp/acorn acorn acorn-walk, then NODE_PATH=/tmp/acorn/node_modules
//   node tools/i18n/extract.cjs texts.json public_html/assets/app.js public_html/assets/documents.js
//   php tools/i18n/extract.php texts.json 0 src/service.php src/web.php …   (1 instead of 0: only the messages of throw)
//   node tools/i18n/missing.cjs texts.json   → the texts each language does not have yet, to translate and add
// Collects the interface texts of the app: every piece of text a page can show, as exact strings or as
// templates whose {0}, {1}… stand for values filled in at run time. Usage: node extract.cjs out.json files...
const fs = require('fs');
const acorn = require('acorn');
const walk = require('acorn-walk');

const HOLE = '\u0001';
const entities = {amp:'&', lt:'<', gt:'>', quot:'"', '#39':"'", nbsp:' ', apos:"'", hellip:'…', middot:'·', mdash:'—', ndash:'–', rarr:'→', larr:'←'};
const decode = s => s.replace(/&(#x?[0-9a-f]+|[a-z0-9#]+);/gi, (m, name) => {
    if (/^#x/i.test(name)) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (/^#\d+$/.test(name) && name !== '#39') return String.fromCodePoint(Number(name.slice(1)));
    return entities[name.toLowerCase()] ?? m;
});
const norm = s => s.replace(/\s+/g, ' ').trim();
const ATTRS = /\b(placeholder|title|aria-label|alt|data-confirm|data-title|data-label)="([^"]*)"/g;

const found = new Map();   // key -> {where}
const humanText = text => {
    const plain = text.split(HOLE).join(' ');
    if (!/\p{L}{2,}/u.test(plain)) return false;
    return true;
};
function add(raw, where) {
    let text = norm(decode(raw));
    if (!humanText(text)) return;
    let i = 0;
    const key = text.replace(/\u0001/g, () => '{' + (i++) + '}');
    if (!found.has(key)) found.set(key, where);
}
// A plain literal with no tags: only texts that read like words for people, not class names, keys or code.
function looksHuman(text) {
    const plain = text.split(HOLE).join('');
    if (/^[#.\[]|^[a-z][a-z0-9_-]*$|^[a-z0-9_]+[:=]|=>|\bfunction\b|^\^|\\d|^[a-z-]+\/|^\/|https?:|^[A-Z0-9_]+$|^[\w-]+\.(js|css|json|php|pdf|xml|png|svg)$/.test(plain.trim())) return false;
    if (/[ăâîșțĂÂÎȘȚ„”…·→]/.test(plain)) return true;
    if (/ /.test(plain.trim())) return /[a-zA-Z]{2,}/.test(plain);
    return /^[A-ZĂÂÎȘȚ][a-zăâîșț]+/.test(plain.trim()) || /[a-zăâîșț]{2,}/i.test(plain) && plain !== plain.trim();
}
function pieces(joined, where, plainCheck) {
    const hasTag = /<[a-zA-Z\/!][^<>]*>/.test(joined);
    if (!hasTag) {
        if (plainCheck && !looksHuman(joined)) return;
        add(joined, where);
        return;
    }
    for (const match of joined.matchAll(ATTRS)) add(match[2], where);
    // Text split by tags, also at a tag cut by a value (… '<a href="' + url + '">Text').
    for (const piece of joined.split(/<[^<>]*>|<[^<>]*$|^[^<>]*>/)) {
        if (!piece.trim()) continue;
        add(piece, where);
    }
}

// Every pair while there are few; past that, each alternative once, so no piece of text is lost.
const combine = (left, right) => left.length * right.length <= 16 ? left.flatMap(l => right.map(r => [...l, ...r]))
    : [...left.map(l => [...l, ...right[0]]), ...right.slice(1).map(r => [...left[0], ...r])];
// A value made of + between literals and other expressions, with the literal branches of a?b:c expanded.
function variants(node, depth = 0) {
    if (depth > 30) return [[HOLE]];
    if (node.type === 'Literal' && typeof node.value === 'string') return [[node.value]];
    if (node.type === 'TemplateLiteral') {
        let out = [[]];
        node.quasis.forEach((quasi, i) => {
            out = out.map(v => [...v, quasi.value.cooked ?? quasi.value.raw]);
            if (i < node.expressions.length) {
                out = combine(out, variants(node.expressions[i], depth + 1));
            }
        });
        return out;
    }
    if (node.type === 'BinaryExpression' && node.operator === '+') {
        // A long a + b + c … is a deep tree on the left: walked as a list.
        const operands = [];
        let current = node;
        while (current.type === 'BinaryExpression' && current.operator === '+') { operands.unshift(current.right); current = current.left; }
        operands.unshift(current);
        return operands.reduce((out, operand) => combine(out, variants(operand, depth + 1)), [[]]);
    }
    if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression' && node.operator !== '&&') {
        const a = node.type === 'ConditionalExpression' ? node.consequent : node.left, b = node.type === 'ConditionalExpression' ? node.alternate : node.right;
        const simple = n => n.type === 'Literal' && typeof n.value === 'string' && !/[<>]/.test(n.value) && n.value.length < 40;
        if (simple(a) && simple(b)) return [[a.value], [b.value]];
        if (simple(a) || simple(b)) return [[HOLE]];
    }
    return [[HOLE]];
}
const isChainPart = (node, parent) => parent && (parent.type === 'BinaryExpression' && parent.operator === '+' || parent.type === 'TemplateLiteral');

for (const file of process.argv.slice(3)) {
    const source = fs.readFileSync(file, 'utf8');
    const ast = acorn.parse(source, {ecmaVersion: 'latest', sourceType: 'script', locations: true, allowHashBang: true});
    walk.fullAncestor(ast, (node, ancestors) => {
        const parent = ancestors[ancestors.length - 2];
        const where = file.split('/').pop() + ':' + node.loc.start.line;
        // Keys are not walked: a key that reads as text for people (the menu groups) is taken here.
        if (node.type === 'Property' && !node.computed && node.key.type === 'Literal' && typeof node.key.value === 'string' && /^[A-ZĂÂÎȘȚ][a-zăâîșț]+( [a-zăâîșț]+)*$/.test(node.key.value)) add(node.key.value, where);
        const isString = node.type === 'Literal' && typeof node.value === 'string';
        const isChain = node.type === 'BinaryExpression' && node.operator === '+' || node.type === 'TemplateLiteral';
        if (!isString && !isChain) return;
        if (isChainPart(node, parent)) {
            // A literal branch inside a chain is also looked at on its own (it may be shown alone).
            return;
        }
        if (parent && parent.type === 'Property' && parent.key === node) return;
        if (parent && (parent.type === 'ImportDeclaration' || parent.type === 'MemberExpression' && parent.property === node)) return;
        const list = variants(node);
        const joinedAll = list.map(parts => parts.join(''));
        if (!joinedAll.some(j => j.replace(/\u0001/g, '').trim())) return;
        for (const joined of joinedAll) pieces(joined, where, isString || !/[<>]/.test(joined));
    });
}
const out = process.argv[2];
const prev = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {};
for (const [key, where] of found) prev[key] ??= where;
fs.writeFileSync(out, JSON.stringify(prev, null, 1));
console.log(found.size, 'texts from JS');
