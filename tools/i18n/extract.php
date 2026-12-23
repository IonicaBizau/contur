<?php
// Server messages for the interface translations; see tools/i18n/extract.cjs. Not uploaded to the server.
// Messages the server sends to the page (errors, labels): exact strings or templates with {0}, {1}… for the values.
// Usage: php extract.php out.json throwOnly(0|1) files...
$out = $argv[1];
$throwOnly = $argv[2] === '1';
$found = json_decode(@file_get_contents($out) ?: '{}', true) ?: [];
$human = static function (string $text): bool {
    $plain = str_replace("\x01", '', $text);
    if (preg_match('/^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|WITH)\b/i', $plain)) return false;
    if (preg_match('/^[a-z0-9_.\/:-]*$/', trim($plain))) return false;
    if (preg_match('/[ăâîșțĂÂÎȘȚ„”…]/u', $plain)) return true;
    return (bool) preg_match('/^[A-ZĂÂÎȘȚ][a-zăâîșț]+[ ,.:]/u', trim($plain)) || (bool) preg_match('/\p{L}{2,} \p{L}{2,}/u', $plain);
};
foreach (array_slice($argv, 3) as $file) {
    $tokens = array_values(array_filter(token_get_all(file_get_contents($file)), static fn($t) => !is_array($t) || !in_array($t[0], [T_WHITESPACE, T_COMMENT, T_DOC_COMMENT], true)));
    $n = count($tokens);
    $text = static fn($t) => is_array($t) ? $t[1] : $t;
    $used = [];
    for ($i = 0; $i < $n; $i++) {
        $t = $tokens[$i];
        if (!is_array($t) || $t[0] !== T_CONSTANT_ENCAPSED_STRING || isset($used[$i])) continue;
        // Inside throw new …( … ) when only those count.
        if ($throwOnly) {
            $inThrow = false;
            for ($j = $i - 1; $j >= max(0, $i - 12); $j--) {
                if (is_array($tokens[$j]) && $tokens[$j][0] === T_THROW) { $inThrow = true; break; }
                if (in_array($text($tokens[$j]), [';', '{', '}'], true)) break;
            }
            if (!$inThrow) continue;
        }
        $parts = [];
        if ($i > 0 && $text($tokens[$i - 1]) === '.') $parts[] = "\x01";
        $j = $i;
        while ($j < $n) {
            $tok = $tokens[$j];
            if (is_array($tok) && $tok[0] === T_CONSTANT_ENCAPSED_STRING) {
                $raw = $tok[1];
                $parts[] = $raw[0] === "'" ? str_replace(["\\'", '\\\\'], ["'", '\\'], substr($raw, 1, -1)) : stripcslashes(substr($raw, 1, -1));
                $used[$j] = true;
                $j++;
            } else {
                // An operand: up to the next . at depth 0.
                $depth = 0;
                $start = $j;
                while ($j < $n) {
                    $s = $text($tokens[$j]);
                    if (in_array($s, ['(', '[', '{'], true)) $depth++;
                    elseif (in_array($s, [')', ']', '}'], true)) { if ($depth === 0) break; $depth--; }
                    elseif ($depth === 0 && in_array($s, ['.', ',', ';', '=>', '?', ':', '??', '===', '!==', '==', '&&', '||', '.='], true)) break;
                    $j++;
                }
                if ($j === $start) break;
                $parts[] = "\x01";
            }
            if ($j < $n && $text($tokens[$j]) === '.') { $j++; continue; }
            break;
        }
        $joined = implode('', $parts);
        if (str_contains($joined, '<')) continue;
        $joined = trim(preg_replace('/\s+/u', ' ', $joined));
        if (!$human($joined)) continue;
        $k = 0;
        $key = preg_replace_callback('/\x01/', static function () use (&$k) { return '{' . ($k++) . '}'; }, $joined);
        if (!preg_match('/\p{L}{2,}/u', preg_replace('/\{\d+\}/', '', $key))) continue;
        $found[$key] ??= basename($file) . ':' . $t[2];
    }
}
file_put_contents($out, json_encode($found, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
echo count($found), " texts\n";
