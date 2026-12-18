<?php
declare(strict_types=1);

// What the AI assistant costs: every request (runs, conversations, receipts) adds its tokens and web searches to the month,
// with an estimate in USD from the Claude price list. OpenAI prices are not known here: only tokens are shown for them.

// Per million tokens: [input, output, cached input read]. Writing to the cache costs 1.25 × input.
const AI_PRICES = [
    'claude-fable-5-2' => [8.0, 40.0, 0.20], 'claude-fable-5-1' => [10.0, 50.0, 1.0], 'claude-opus-5-5' => [4.0, 20.0, 0.20], 'claude-opus-5' => [5.0, 25.0, 0.50],
    'claude-sonnet-5-5' => [2.0, 10.0, 0.10], 'claude-sonnet-5' => [2.0, 10.0, 0.20], 'claude-haiku-5-5' => [0.10, 0.50, 0.01],
];
const AI_SEARCH_PRICE = 0.01;    // Claude web search: 10 USD for 1,000
const USAGE_MONTHS = 12;

// Estimated cost of one request, or null when the model's price is unknown.
function usageCost(array $usage): ?float
{
    $model = preg_replace('/-\d{8}$/', '', (string) ($usage['model'] ?? ''));
    $price = AI_PRICES[$model] ?? null;
    if ($price === null) {
        return null;
    }
    return ((int) ($usage['input'] ?? 0) * $price[0] + (int) ($usage['cache_write'] ?? 0) * $price[0] * 1.25 + (int) ($usage['cache_read'] ?? 0) * $price[2]
        + (int) ($usage['output'] ?? 0) * $price[1]) / 1_000_000 + (int) ($usage['searches'] ?? 0) * AI_SEARCH_PRICE;
}

function usageRecord(PDO $db, string $label, array $usage, ?DateTimeImmutable $now = null): void
{
    if (($usage['model'] ?? '') === '') {
        return;
    }
    $log = json_decode(setting($db, 'ai_usage') ?: '{}', true) ?: [];
    $month = ($now ?? new DateTimeImmutable())->format('Y-m');
    $entry = $log[$month] ?? ['requests' => 0, 'input' => 0, 'output' => 0, 'searches' => 0, 'cost' => 0.0, 'unknown' => 0, 'by' => []];
    $cost = usageCost($usage);
    $entry['requests']++;
    foreach (['input', 'output', 'searches'] as $key) {
        $entry[$key] += (int) ($usage[$key] ?? 0) + ($key === 'input' ? (int) ($usage['cache_read'] ?? 0) + (int) ($usage['cache_write'] ?? 0) : 0);
    }
    $entry['cost'] = round($entry['cost'] + (float) $cost, 4);
    $entry['unknown'] += $cost === null ? 1 : 0;
    $entry['by'][$label] = ['requests' => ($entry['by'][$label]['requests'] ?? 0) + 1, 'cost' => round(($entry['by'][$label]['cost'] ?? 0) + (float) $cost, 4)];
    $log[$month] = $entry;
    krsort($log);
    scoutStore($db, 'ai_usage', array_slice($log, 0, USAGE_MONTHS, true));
}

// This month and the previous one, for the assistant's page.
function usageSummary(PDO $db, ?DateTimeImmutable $now = null): array
{
    $log = json_decode(setting($db, 'ai_usage') ?: '{}', true) ?: [];
    $now ??= new DateTimeImmutable();
    $month = $now->format('Y-m');
    $previous = $now->modify('first day of last month')->format('Y-m');
    return ['month' => $month, 'current' => $log[$month] ?? null, 'previous' => $log[$previous] ?? null,
        'projected' => isset($log[$month]) ? round($log[$month]['cost'] / max(1, (int) $now->format('j')) * (int) $now->format('t'), 2) : 0];
}
