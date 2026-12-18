<?php
declare(strict_types=1);

function fieldValues(array $input, array $fields): array
{
    $values = [];
    foreach ($fields as $key => $label) {
        $value = $input[$key] ?? '';
        if (!is_string($value) || mb_strlen($value) > ($key === 'body' ? 30000 : 12000)) {
            throw new DomainException('Un câmp depășește dimensiunea permisă.');
        }
        $value = trim($value);
        if ($value !== '' && is_array($label) && !in_array($value, array_slice($label, 1), true)) {
            throw new DomainException('Selectează o valoare din listă.');
        }
        if ($value !== '' && in_array($key, ['date', 'expires'], true) && !dateValue($value)) {
            throw new DomainException('Data este invalidă.');
        }
        $values[$key] = $value;
    }
    if (($values['title'] ?? '') === '') {
        throw new DomainException('Completează denumirea.');
    }
    return $values;
}

function saveStandard(PDO $db, string $kind, array $input, ?array $existing): array
{
    $values = fieldValues($input, MODULES[$kind][2]);
    if ($kind === 'assets') {
        if (!dateValue($values['date']) || !preg_match('/^\d{1,12}(\.\d{1,2})?$/D', $values['amount']) || (float) $values['amount'] <= 0) {
            throw new DomainException('Completează data punerii în funcțiune și valoarea de intrare (de exemplu 6000.00).');
        }
        if (!preg_match('/^\d{1,3}$/D', $values['life']) || (int) $values['life'] < 12 || (int) $values['life'] > 600) {
            throw new DomainException('Durata de amortizare se dă în luni, între 12 și 600 (de exemplu 36 pentru un laptop).');
        }
        $values['amount'] = money($values['amount']);
    }
    if ($kind === 'series') {
        $values['title'] = strtoupper($values['title']);
        $values['start'] = $values['start'] ?: '1';
        if (!preg_match('/^[A-Z0-9-]{1,20}$/D', $values['title'])
            || !preg_match('/^[1-9][0-9]{0,8}$/D', $values['start'])) {
            throw new DomainException('Folosește până la 20 de litere, cifre sau cratime și un număr de început pozitiv.');
        }
        if ($existing && $values['title'] !== $existing['title']) {
            throw new DomainException('Codul unei serii existente este fix. Creează o serie nouă.');
        }
        foreach (records($db, 'series') as $series) {
            if ($series['title'] === $values['title'] && $series['id'] !== ($existing['id'] ?? null)) {
                throw new DomainException('Această serie există deja.');
            }
        }
        $used = query($db, 'SELECT MAX(number) FROM invoice_numbers WHERE series = ?', [$values['title']])->fetchColumn();
        if ($used !== null && (!$existing || $existing['start'] !== $values['start'])) {
            throw new DomainException('Seria are deja facturi emise. Următorul număr continuă de la ultima factură.');
        }
    }
    if ($kind === 'reminders') {
        if (!dateValue($values['date'])) {
            throw new DomainException('Alege data mementoului.');
        }
        $values['repeat'] = $values['repeat'] ?: 'O singură dată';
        $values['lead'] = $values['lead'] === '' ? '7' : $values['lead'];
        if (!preg_match('/^\d{1,3}$/D', $values['lead']) || (int) $values['lead'] > 365) {
            throw new DomainException('Anunțul se dă cu 0 până la 365 de zile înainte.');
        }
        $values['lead'] = (string) (int) $values['lead'];
        // Only some lines of the invoice to copy: their positions, e.g. "0,2". Empty: the whole invoice.
        if ($values['lines'] !== '' && !preg_match('/^\d{1,3}(,\d{1,3}){0,49}$/D', $values['lines'])) {
            throw new DomainException('Liniile alese de pe factură sunt invalide.');
        }
        $values['status'] = $existing['status'] ?? 'Activ';
        $values['done_at'] = $existing['done_at'] ?? '';
    }
    if ($kind === 'suppliers' && $values['deductible'] !== '') {
        if (!is_numeric($values['deductible']) || $values['deductible'] < 0 || $values['deductible'] > 100) {
            throw new DomainException('Procentul deductibil trebuie să fie între 0 și 100.');
        }
        $values['deductible'] = money($values['deductible']);
    }
    if ($kind === 'clients') {
        $values['county'] = strtoupper(preg_replace('/^RO-/i', '', $values['county']));
        if ($values['county'] !== '' && !in_array($values['county'], EF_COUNTIES, true)) {
            throw new DomainException('Alege județul din listă.');
        }
    }
    if (in_array($kind, ['transactions', 'purchases'], true)) {
        if ($values['date'] === '' || ($kind === 'transactions' && ($values['type'] === '' || $values['method'] === ''))) {
            throw new DomainException('Completează data, tipul și mijlocul tranzacției.');
        }
        $values['currency'] = strtoupper($values['currency'] ?: 'RON');
        $values['amount'] = money($values['amount']);
        $values['rate'] = $values['currency'] === 'RON' ? '1.0000' : money($values['rate'], 4);
        if (!preg_match('/^[A-Z]{3}$/D', $values['currency']) || $values['amount'] <= 0 || $values['rate'] <= 0) {
            throw new DomainException('Verifică suma, moneda și cursul.');
        }
        $values['ron'] = money(bcmul($values['amount'], $values['rate'], 6));
        if ($kind === 'purchases' && $values['deductible'] !== '') {
            $values['deductible'] = money($values['deductible']);
            if ($values['deductible'] < 0 || $values['deductible'] > 100) {
                throw new DomainException('Procentul deductibil trebuie să fie între 0 și 100.');
            }
        }
        if ($kind === 'transactions') {
            // A payment for a purchase: only payments can be linked, and they take its category and deductible share.
            // A link to a deleted purchase is dropped instead of blocking the payment.
            if ($values['purchase'] !== '' && $existing && ($existing['purchase'] ?? '') === $values['purchase']
                && !query($db, 'SELECT 1 FROM records WHERE id = ? AND kind = ?', [$values['purchase'], 'purchases'])->fetchColumn()) {
                $values['purchase'] = '';
            }
            if ($values['purchase'] !== '') {
                $purchase = linkedPurchase($db, $values['purchase']);
                if ($values['type'] !== 'Plată') {
                    throw new DomainException('Doar plățile pot fi legate de o achiziție.');
                }
                $values['category'] = $values['category'] ?: (string) ($purchase['category'] ?? '');
                $values['deductible'] = $values['deductible'] !== '' ? $values['deductible'] : (string) ($purchase['deductible'] ?? '');
            }
            $values['deductible'] = money($values['deductible'] ?: '0');
            if ($values['deductible'] < 0 || $values['deductible'] > 100) {
                throw new DomainException('Procentul deductibil trebuie să fie între 0 și 100.');
            }
        }
    }
    if ($kind === 'employees') {
        $values['checks'] = $existing['checks'] ?? [];
        if ($existing && $existing['date'] !== $values['date'] && isset($values['checks']['reges'])) {
            unset($values['checks']['reges']);
        }
    }
    if ($kind === 'payroll') {
        if (!preg_match('/^\d{4}-(0[1-9]|1[0-2])$/D', $values['period'])) {
            throw new DomainException('Alege luna statului de plată.');
        }
        foreach (['gross','cas','cass','tax','cam','extra'] as $key) {
            $values[$key] = money($values[$key] ?: '0');
            if ($values[$key] < 0) {
                throw new DomainException('Sumele salariale trebuie să fie pozitive sau zero.');
            }
        }
        $values['net'] = bcsub($values['gross'], bcadd(bcadd($values['cas'], $values['cass'], 2), $values['tax'], 2), 2);
        if ($values['net'] < 0) {
            throw new DomainException('Reținerile depășesc brutul.');
        }
        $values['budget'] = bcadd(bcsub($values['gross'], $values['net'], 2), bcadd($values['cam'], $values['extra'], 2), 2);
        $values['total'] = bcadd($values['net'], $values['budget'], 2);
    }
    if ($kind === 'documents') {
        // The answers given in the template's form, kept so the document can be generated again and reused for the next one.
        $details = $input['details'] ?? $existing['details'] ?? [];
        if (!is_array($details) || count($details) > 60) {
            throw new DomainException('Datele documentului sunt invalide.');
        }
        foreach ($details as $key => $value) {
            if (!preg_match('/^[a-z_]{1,30}$/D', (string) $key) || !is_string($value) || mb_strlen($value) > 3000) {
                throw new DomainException('Un câmp al documentului depășește dimensiunea permisă.');
            }
        }
        $values['details'] = $details ?: null;
        $values['custom'] = (string) ($input['custom'] ?? $existing['custom'] ?? '') === '1' ? '1' : '0';
        // The whole record has to fit in a MySQL TEXT column.
        if (strlen(json($values)) > 58000) {
            throw new DomainException('Documentul este prea lung. Scurtează textul.');
        }
    }
    $saved = writeRecord($db, $kind, $values + ['attachments' => $existing['attachments'] ?? []]
        + (isset($existing['efactura_message']) ? ['efactura_message' => $existing['efactura_message']] : []), $existing);
    // "Paid": record the payment right away, unless the purchase already has payments.
    if ($kind === 'purchases' && !empty($input['paid']) && !purchasePayments($db, $saved['id'])) {
        $method = (string) ($input['pay_method'] ?? '') ?: 'Bancă';
        $date = (string) ($input['pay_date'] ?? '') ?: $saved['date'];
        if (!in_array($method, ['Bancă', 'Numerar'], true) || !dateValue($date)) {
            throw new DomainException('Alege data și mijlocul plății.');
        }
        saveStandard($db, 'transactions', ['title' => $saved['title'], 'date' => $date, 'type' => 'Plată', 'amount' => $saved['amount'],
            'currency' => $saved['currency'], 'rate' => $saved['rate'], 'method' => $method, 'purchase' => $saved['id'],
            'category' => $saved['category'] ?? '', 'deductible' => (string) (($saved['deductible'] ?? '') !== '' ? $saved['deductible'] : '100'),
            'reference' => ($saved['reference'] ?? '') ?: $saved['title']], null);
    }
    // "Remember for this supplier": the explanation becomes the supplier's default for the next purchases.
    if ($kind === 'purchases' && !empty($input['save_note']) && $values['supplier'] !== '') {
        try {
            $supplier = record($db, $values['supplier']);
        } catch (Throwable) {
            $supplier = ['kind' => ''];
        }
        // Also the category and deductible share: the next purchases from this supplier get them automatically.
        $remember = array_filter(['note' => $values['title'], 'category' => $values['category'], 'deductible' => $values['deductible']], static fn($value): bool => $value !== '');
        if ($supplier['kind'] === 'suppliers' && array_diff_assoc($remember, array_intersect_key($supplier, $remember))) {
            writeRecord($db, 'suppliers', $remember + array_diff_key($supplier, array_flip(['id', 'kind', 'revision'])), $supplier);
        }
    }
    return $saved;
}

function linkedPurchase(PDO $db, string $id): array
{
    try {
        $purchase = record($db, $id);
    } catch (Throwable) {
        $purchase = ['kind' => ''];
    }
    if ($purchase['kind'] !== 'purchases') {
        throw new DomainException('Achiziția aleasă nu există.');
    }
    return $purchase;
}

// Payments recorded for a purchase.
function purchasePayments(PDO $db, string $purchaseId): array
{
    return array_values(array_filter(records($db, 'transactions'), static fn(array $row): bool => ($row['purchase'] ?? '') === $purchaseId && $row['type'] === 'Plată'));
}

// Optional, translatable invoice line fields: stored only when filled in.
const LINE_OPTIONAL = ['title_en', 'unit_en', 'description', 'description_en'];

// Why an issued invoice can no longer be edited in place, or null when it still can.
function invoiceLock(PDO $db, array $invoice): ?string
{
    if (($invoice['status'] ?? '') !== 'Emisă') {
        return 'Doar facturile emise se modifică astfel; ciornele se editează direct.';
    }
    $ef = $invoice['efactura'] ?? [];
    $state = (string) ($ef['status'] ?? '');
    if (in_array($state, ['Validată', 'În prelucrare'], true) || (($ef['index'] ?? '') !== '' && !in_array($state, ['Respinsă', 'Eroare'], true))) {
        return 'Factura a fost transmisă în e-Factura' . ($state !== '' ? ' (' . $state . ')' : '') . ' și nu mai poate fi modificată. Corecteaz-o prin storno și o factură nouă.';
    }
    foreach (records($db, 'invoices') as $other) {
        if (($other['correction'] ?? '') === $invoice['title']) {
            return 'Există deja o factură storno pentru ' . $invoice['title'] . '. Corecturile se fac prin storno.';
        }
    }
    return null;
}

function saveInvoice(PDO $db, array $input, ?array $existing, bool $issue, bool $amend = false): array
{
    if ($amend) {
        if ($existing === null || ($reason = invoiceLock($db, $existing)) !== null) {
            throw new DomainException($reason ?? 'Alege o factură emisă.');
        }
        $issue = true;
        $input['series'] = $existing['series'];
    } elseif (($existing['status'] ?? '') === 'Emisă') {
        throw new DomainException('Factura a fost deja emisă. Folosește „Modifică factura” sau storno.');
    }
    $values = fieldValues(['title' => 'Factură'] + $input, [
        'title' => '', 'client' => '', 'date' => '', 'due' => '', 'currency' => '',
        'rate' => '', 'rate_date' => '', 'rate_source' => '', 'iban' => '', 'series' => '',
        'language' => ['Limbă','Română','Engleză'], 'notes' => '', 'no_reverse' => ['Fără taxare inversă','Da'],
    ]);
    $values['currency'] = strtoupper($values['currency'] ?: 'RON');
    $values['series'] = strtoupper($values['series'] ?: 'PFA');
    if (!preg_match('/^[A-Z]{3}$/D', $values['currency']) || !preg_match('/^[A-Z0-9-]{1,20}$/D', $values['series'])) {
        throw new DomainException('Verifică moneda și seria.');
    }
    if ($issue) {
        $values['rate'] = $values['currency'] === 'RON' ? '1.0000' : ($values['rate'] === '' ? '' : money($values['rate'], 6));
    }
    $values['total'] = '0.00';
    $values['lines'] = [];
    $lines = $input['lines'] ?? [];
    if (!is_array($lines) || count($lines) > 100) {
        throw new DomainException('Factura poate avea cel mult 100 de poziții.');
    }
    foreach ($lines as $line) {
        if (!is_array($line)) {
            throw new DomainException('Poziția facturii este invalidă.');
        }
        if (!$issue) {
            $item = [];
            foreach (['title', 'title_en', 'description', 'description_en', 'unit', 'unit_en', 'quantity', 'price', 'vat'] as $key) {
                if (in_array($key, LINE_OPTIONAL, true) && ($line[$key] ?? '') === '') {
                    continue;
                }
                $value = $line[$key] ?? '';
                if (!is_string($value) || mb_strlen($value) > 12000) {
                    throw new DomainException('Un câmp depășește dimensiunea permisă.');
                }
                $item[$key] = $value;
            }
            $numeric = '/^-?\d{1,12}(?:\.\d{1,8})?$/D';
            if (trim($item['title']) !== '' && preg_match($numeric, $item['quantity'])
                && preg_match($numeric, $item['price']) && preg_match($numeric, $item['vat'] ?: '0')
                && (float) $item['quantity'] > 0 && (float) ($item['vat'] ?: '0') >= 0
                && (float) ($item['vat'] ?: '0') <= 100) {
                $quantity = money($item['quantity'], 4);
                $price = money($item['price'], 4);
                $vat = money($item['vat'] ?: '0');
                $base = money(bcmul($price, $quantity, 8));
                $tax = money(bcdiv(bcmul($base, $vat, 6), '100', 6));
                $values['total'] = bcadd($values['total'], bcadd($base, $tax, 2), 2);
            }
            $values['lines'][] = $item;
            continue;
        }
        $item = array_filter(fieldValues($line, ['title' => '', 'title_en' => '', 'description' => '', 'description_en' => '', 'unit' => '', 'unit_en' => '', 'quantity' => '', 'price' => '', 'vat' => '']),
            static fn($value, string $key): bool => $value !== '' || !in_array($key, LINE_OPTIONAL, true), ARRAY_FILTER_USE_BOTH);
        $item['quantity'] = money($item['quantity'], 4);
        $item['price'] = money($item['price'], 4);
        $item['vat'] = money($item['vat'] ?: '0');
        if ($item['quantity'] <= 0 || $item['vat'] < 0 || $item['vat'] > 100) {
            throw new DomainException('Verifică valoarea cantității și cota TVA.');
        }
        $item['base'] = money(bcmul($item['price'], $item['quantity'], 8));
        $item['tax'] = money(bcdiv(bcmul($item['base'], $item['vat'], 6), '100', 6));
        $item['total'] = bcadd($item['base'], $item['tax'], 2);
        $values['total'] = bcadd($values['total'], $item['total'], 2);
        $values['lines'][] = $item;
    }
    $values['status'] = 'Ciornă';
    $values['attachments'] = $existing['attachments'] ?? [];
    $values['correction'] = $existing['correction'] ?? '';
    if ($issue) {
        if (!dateValue($values['date']) || !dateValue($values['due']) || $values['due'] < $values['date']
            || $values['lines'] === [] || $values['rate'] <= 0) {
            throw new DomainException('Completează datele, pozițiile și cursul înainte de emitere.');
        }
        if ($values['currency'] !== 'RON' && (!dateValue($values['rate_date']) || $values['rate_source'] === '')) {
            throw new DomainException('Completează sursa și data cursului valutar.');
        }
        $client = record($db, $values['client']);
        if ($client['kind'] !== 'clients') {
            throw new DomainException('Alege un client.');
        }
        $values['client_name'] = $client['title'];
        $values['client_snapshot'] = $client;
        $values['issuer'] = json_decode(setting($db, 'profile') ?: '{}', true);
        if (empty($values['issuer']['taxid']) || empty($values['issuer']['address'])) {
            throw new DomainException('Completează CUI-ul și adresa emitentului în Setări.');
        }
        if ($amend) {
            // Same number; the date must keep the series in chronological order.
            $neighbour = static function (string $sql) use ($db, $existing): ?array {
                $id = query($db, $sql, [$existing['series'], $existing['number']])->fetchColumn();
                return $id === false ? null : record($db, (string) $id);
            };
            $previous = $neighbour('SELECT record_id FROM invoice_numbers WHERE series = ? AND number < ? ORDER BY number DESC LIMIT 1');
            $next = $neighbour('SELECT record_id FROM invoice_numbers WHERE series = ? AND number > ? ORDER BY number ASC LIMIT 1');
            if (($previous && $values['date'] < $previous['date']) || ($next && $values['date'] > $next['date'])) {
                throw new DomainException('Data emiterii trebuie să rămână între ' . ($previous ? $previous['date'] . ' (' . $previous['title'] . ')' : 'început')
                    . ' și ' . ($next ? $next['date'] . ' (' . $next['title'] . ')' : 'azi') . ', ca numerotarea să rămână cronologică.');
            }
            $values['number'] = $existing['number'];
            $values['title'] = $existing['title'];
            $values['status'] = 'Emisă';
            $values['ron'] = money(bcmul($values['total'], $values['rate'], 6));
            $values['amended_at'] = date(DATE_ATOM);
            $values['amendments'] = (int) ($existing['amendments'] ?? 0) + 1;
            if (!empty($existing['emails'])) {
                $values['emails'] = $existing['emails'];
            }
            // A rejected or failed e-Factura upload is sent again after the correction.
            if (!empty($existing['efactura']) && !in_array($existing['efactura']['status'] ?? '', ['Respinsă', 'Eroare'], true)) {
                $values['efactura'] = $existing['efactura'];
            }
            return writeRecord($db, 'invoices', $values, $existing);
        }
        $lastNumber = query($db, 'SELECT MAX(number) FROM invoice_numbers WHERE series = ?', [$values['series']])->fetchColumn();
        $number = $lastNumber === null ? 1 : (int) $lastNumber + 1;
        if ($lastNumber !== null) {
            // Numbers must follow the dates: a new invoice cannot be dated before the last one in its series.
            $last = record($db, (string) query($db, 'SELECT record_id FROM invoice_numbers WHERE series = ? AND number = ?', [$values['series'], $lastNumber])->fetchColumn());
            if ($values['date'] < ($last['date'] ?? '')) {
                throw new DomainException('Data emiterii nu poate fi înaintea ultimei facturi din seria ' . $values['series'] . ' (' . $last['title'] . ', ' . $last['date']
                    . '). Folosește data de azi sau o serie separată.');
            }
        }
        if ($lastNumber === null) {
            foreach (records($db, 'series') as $series) {
                if ($series['title'] === $values['series']) {
                    $number = (int) $series['start'];
                    break;
                }
            }
        }
        $values['number'] = $number;
        $values['title'] = $values['series'] . '-' . $number;
        $values['status'] = 'Emisă';
        $values['ron'] = money(bcmul($values['total'], $values['rate'], 6));
        $saved = writeRecord($db, 'invoices', $values, $existing);
        query($db, 'INSERT INTO invoice_numbers VALUES (?, ?, ?)', [$values['series'], $number, $saved['id']]);
        return $saved;
    }
    return writeRecord($db, 'invoices', $values, $existing);
}

function fx(string $date, string $currency): array
{
    if (!dateValue($date) || $date > date('Y-m-d') || !preg_match('/^[A-Z]{3}$/D', $currency)) {
        throw new DomainException('Alege o dată și o monedă valide.');
    }
    if ($currency === 'RON') {
        return ['rate' => '1', 'date' => $date, 'source' => 'RON'];
    }
    $years = [substr($date, 0, 4)];
    if (substr($date, 5, 2) === '01') {
        $years[] = (string) ((int) $years[0] - 1);
    }
    foreach ($years as $year) {
        $url = 'https://curs.bnr.ro/files/xml/years/nbrfxrates' . $year . '.xml';
        $handle = curl_init($url);
        curl_setopt_array($handle, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 8, CURLOPT_FAILONERROR => true]);
        $body = curl_exec($handle);
        if (!is_string($body) || strlen($body) > 5000000) {
            continue;
        }
        $xml = @simplexml_load_string($body, SimpleXMLElement::class, LIBXML_NONET);
        if ($xml === false) {
            continue;
        }
        $result = null;
        foreach ($xml->xpath('//*[local-name()="Cube"]') as $cube) {
            $day = (string) $cube['date'];
            if (!dateValue($day) || $day > $date || ($result && $result['date'] >= $day)) {
                continue;
            }
            foreach ($cube->xpath('./*[local-name()="Rate"]') as $rate) {
                if ((string) $rate['currency'] === $currency) {
                    $result = ['rate' => bcdiv((string) $rate, (string) ($rate['multiplier'] ?: '1'), 6), 'date' => $day, 'source' => 'BNR'];
                    break;
                }
            }
        }
        if ($result) {
            return $result;
        }
    }
    throw new DomainException('Cursul BNR nu este disponibil. Poți completa cursul, data și sursa manual.');
}

function summary(array $rows, string $year): array
{
    $income = $expense = $deductible = '0.00';
    $months = array_fill(0, 12, ['income' => 0, 'expense' => 0]);
    foreach ($rows as $row) {
        if ($row['kind'] !== 'transactions' || substr($row['date'], 0, 4) !== $year) {
            continue;
        }
        $month = (int) substr($row['date'], 5, 2) - 1;
        if ($row['type'] === 'Încasare') {
            $income = bcadd($income, $row['ron'], 2);
            $months[$month]['income'] += (float) $row['ron'];
        } else {
            $expense = bcadd($expense, $row['ron'], 2);
            $deductible = bcadd($deductible, money(bcdiv(bcmul($row['ron'], $row['deductible'], 4), '100', 4)), 2);
            $months[$month]['expense'] += (float) $row['ron'];
        }
    }
    $depreciation = depreciation($rows, $year);
    $deductible = bcadd($deductible, $depreciation, 2);
    return compact('income', 'expense', 'deductible', 'months', 'depreciation') + ['net' => bcsub($income, $deductible, 2)];
}

// Linear depreciation of fixed assets, from the month after they are put into use.
function depreciationSchedule(array $asset): array
{
    $months = (int) $asset['life'];
    $value = money((string) $asset['amount']);
    $monthly = money(bcdiv($value, (string) $months, 6));
    $start = (new DateTimeImmutable(substr($asset['date'], 0, 7) . '-01'))->modify('+1 month');
    $schedule = [];
    $left = $value;
    for ($index = 0; $index < $months; $index++) {
        $amount = $index === $months - 1 ? $left : $monthly;    // last month absorbs rounding
        $year = $start->modify('+' . $index . ' months')->format('Y');
        $schedule[$year] = bcadd($schedule[$year] ?? '0.00', $amount, 2);
        $left = bcsub($left, $amount, 2);
    }
    return $schedule;
}

function depreciation(array $rows, string $year): string
{
    $total = '0.00';
    foreach ($rows as $row) {
        if ($row['kind'] === 'assets' && dateValue($row['date'] ?? '') && (int) ($row['life'] ?? 0) > 0) {
            $total = bcadd($total, depreciationSchedule($row)[$year] ?? '0.00', 2);
        }
    }
    return $total;
}

function estimate2026(array $rows, array $input): array
{
    $net = (float) summary($rows, '2026')['net'];
    $plannedIncome = (float) money((string) ($input['income'] ?: '0'));
    $plannedCosts = (float) money((string) ($input['costs'] ?: '0'));
    $loss = (float) money((string) ($input['loss'] ?: '0'));
    $paid = (float) money((string) ($input['paid'] ?: '0'));
    $elected = (float) money((string) ($input['elected'] ?: '0'));
    if (min($plannedIncome, $plannedCosts, $loss, $paid, $elected) < 0) {
        throw new DomainException('Introdu sume pozitive sau zero.');
    }
    foreach (['cas_exempt', 'cass_exception', 'income_exempt'] as $key) {
        if (!in_array($input[$key] ?? '', ['Da', 'Nu', 'Nu știu'], true)) {
            throw new DomainException('Răspunde la fiecare întrebare fiscală.');
        }
    }
    $calculate = static function (float $net) use ($input, $loss, $paid, $elected): array {
        $minimum = 4050;
        $casMinimum = $net >= 24 * $minimum ? 24 * $minimum : ($net >= 12 * $minimum ? 12 * $minimum : 0);
        $casBase = $input['cas_exempt'] === 'Da' ? 0 : max($casMinimum, $elected > 0 ? max($elected, 12 * $minimum) : 0);
        $cas = round($casBase * .25);
        $cassBase = min(max($net, 0), 72 * $minimum);
        $cassFromNet = round($cassBase * .10);
        $cass = $net > 0 && $input['cass_exception'] !== 'Da' ? max($cassFromNet, 2430) : $cassFromNet;
        $allowedLoss = min(max($net, 0) * .70, $loss);
        $taxable = max(0, $net - $allowedLoss - $cas - $cassFromNet);
        $tax = $input['income_exempt'] === 'Da' ? 0 : round($taxable * .10);
        $total = $cas + $cass + $tax;
        $remaining = max(0, $total - $paid);
        return compact('net', 'casMinimum', 'casBase', 'cas', 'cassBase', 'cassFromNet', 'cass', 'allowedLoss', 'taxable', 'tax', 'total', 'remaining');
    };
    return [
        'actual' => $calculate($net),
        'forecast' => $calculate($net + $plannedIncome - $plannedCosts),
        'assumptions' => in_array('Nu știu', $input, true),
    ];
}

// The next date of a repeating reminder; the day of the month is kept (31 → the last day of shorter months).
function reminderNext(string $date, string $repeat): string
{
    $months = ['Lunar' => 1, 'La 3 luni' => 3, 'La 6 luni' => 6, 'Anual' => 12][$repeat] ?? 0;
    if ($months === 0) {
        return '';
    }
    $day = (int) substr($date, 8, 2);
    $first = (new DateTimeImmutable(substr($date, 0, 7) . '-01'))->modify('+' . $months . ' months');
    return $first->format('Y-m-') . sprintf('%02d', min($day, (int) $first->format('t')));
}

// "Done" for the current date: a repeating reminder moves to its next date, a one-time one is finished.
function reminderDone(PDO $db, string $id, ?DateTimeImmutable $now = null): array
{
    $reminder = record($db, $id);
    if ($reminder['kind'] !== 'reminders') {
        throw new DomainException('Mementoul nu există.');
    }
    $next = reminderNext((string) $reminder['date'], (string) ($reminder['repeat'] ?? ''));
    $values = array_diff_key($reminder, ['id' => 1, 'kind' => 1, 'revision' => 1]);
    $values['done_at'] = ($now ?? new DateTimeImmutable())->format('Y-m-d');
    if ($next !== '') {
        $values['date'] = $next;
    } else {
        $values['status'] = 'Finalizat';
    }
    return writeRecord($db, 'reminders', $values, $reminder);
}

// Reminders whose notice period has started: [reminder, first day of notice].
function remindersDue(array $rows, DateTimeImmutable $today): array
{
    $due = [];
    foreach ($rows as $row) {
        if ($row['kind'] !== 'reminders' || ($row['status'] ?? 'Activ') === 'Finalizat' || !dateValue((string) ($row['date'] ?? ''))) {
            continue;
        }
        $from = (new DateTimeImmutable($row['date']))->modify('-' . (int) ($row['lead'] ?? 7) . ' days');
        if ($from <= $today) {
            $due[] = [$row, $from->format('Y-m-d')];
        }
    }
    return $due;
}

// Odometer readings per vehicle and month: {vehicleId: {YYYY-MM: {start, end}}}. Compared on the trip log with the km recorded.
function odometers(PDO $db): array
{
    return json_decode(setting($db, 'odometer') ?: '{}', true) ?: [];
}

function saveOdometer(PDO $db, array $input): array
{
    $vehicle = (string) ($input['vehicle'] ?? '');
    $month = (string) ($input['month'] ?? '');
    if (!preg_match('/^\d{4}-(0[1-9]|1[0-2])$/D', $month) || ($vehicle === '' || (query($db, 'SELECT kind FROM records WHERE id = ?', [$vehicle])->fetchColumn() ?: '') !== 'vehicles')) {
        throw new DomainException('Alege vehiculul și luna.');
    }
    $reading = [];
    foreach (['start', 'end'] as $key) {
        $value = str_replace(['.', ' '], '', trim((string) ($input[$key] ?? '')));
        if ($value !== '' && (!preg_match('/^\d{1,7}$/D', $value) || (int) $value > 2_000_000)) {
            throw new DomainException('Kilometrajul se scrie în km întregi, de exemplu 154230.');
        }
        $reading[$key] = $value === '' ? '' : (string) (int) $value;
    }
    if ($reading['start'] !== '' && $reading['end'] !== '' && (int) $reading['end'] < (int) $reading['start']) {
        throw new DomainException('Kilometrajul de la sfârșitul lunii nu poate fi mai mic decât cel de la început.');
    }
    $all = odometers($db);
    if ($reading['start'] === '' && $reading['end'] === '') {
        unset($all[$vehicle][$month]);
    } else {
        $all[$vehicle][$month] = $reading;
    }
    query($db, 'DELETE FROM settings WHERE name = ?', ['odometer']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['odometer', json($all)]);
    return $all;
}

// Romanian public holidays of a year (Codul muncii, art. 139), with Orthodox Easter and Pentecost.
function publicHolidays(int $year): array
{
    // Orthodox Easter: Meeus' Julian algorithm, plus 13 days to the Gregorian calendar (valid 1900–2099).
    $d = (19 * ($year % 19) + 15) % 30;
    $e = (2 * ($year % 4) + 4 * ($year % 7) - $d + 34) % 7;
    $easter = (new DateTimeImmutable(sprintf('%04d-%02d-%02d', $year, intdiv($d + $e + 114, 31), ($d + $e + 114) % 31 + 1)))->modify('+13 days');
    $days = array_map(static fn(string $day): string => $year . '-' . $day, ['01-01', '01-02', '01-06', '01-07', '01-24', '05-01', '06-01', '08-15', '11-30', '12-01', '12-25', '12-26']);
    foreach ([-2, 0, 1, 49, 50] as $offset) {    // Good Friday, Easter Sunday and Monday, Pentecost Sunday and Monday
        $days[] = $easter->modify(($offset >= 0 ? '+' : '') . $offset . ' days')->format('Y-m-d');
    }
    return array_flip($days);
}

// Last day to send an invoice to RO e-Factura: 5 working days from issuing (OUG 120/2021 as amended by OUG 89/2025),
// without weekends and public holidays; 5 calendar days for invoices issued before 2026.
function efacturaDeadline(string $issued): string
{
    $day = new DateTimeImmutable($issued);
    if ($issued < '2026-01-01') {
        return $day->modify('+5 days')->format('Y-m-d');
    }
    for ($left = 5; $left > 0;) {
        $day = $day->modify('+1 day');
        $left -= (int) $day->format('N') < 6 && !isset(publicHolidays((int) $day->format('Y'))[$day->format('Y-m-d')]) ? 1 : 0;
    }
    return $day->format('Y-m-d');
}

const EU_COUNTRIES = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'EL', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'SK', 'SI', 'ES', 'SE'];
const MONTHS_RO = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'];

// Monthly declarations of the last six finished months, as the page's to-do list computes them (vatReport, todos):
// D390 for services billed to EU companies or bought from EU suppliers, D301 for services bought from abroad, D112 with employees.
// Due on the 25th of the next month; gone once a filing is recorded or the owner marked it as filed.
function monthlyDeclarations(array $rows, DateTimeImmutable $today, array $off = [], array $done = [], array $profile = []): array
{
    $payer = ($profile['vat_payer'] ?? '') === 'Da';    // a VAT payer (art. 316) reports these purchases in D300, not D301
    $byId = array_column($rows, null, 'id');
    $ron = static fn(array $row): float => (float) ($row['ron'] ?? 0) ?: (float) ($row['total'] ?? $row['amount'] ?? 0) * (float) (($row['rate'] ?? '') ?: 1);
    $country = static fn(array $party): string => strtoupper((string) ($party['country'] ?? ''));
    $filed = static fn(string $type, string $period): bool => (bool) array_filter($rows, static fn(array $row): bool => $row['kind'] === 'filings' && ($row['type'] ?? '') === $type
        && in_array($row['status'] ?? '', ['Depusă', 'Acceptată'], true) && str_contains((string) ($row['period'] ?? ''), $period));
    $items = [];
    for ($back = 6; $back >= 1; $back--) {
        $month = $today->modify('first day of this month')->modify('-' . $back . ' months');
        $period = $month->format('Y-m');
        $label = MONTHS_RO[(int) $month->format('n') - 1] . ' ' . $month->format('Y');
        $due = $month->modify('+1 month')->format('Y-m') . '-25';
        $add = static function (string $key, string $title, string $kind, string $id) use (&$items, $due, $done): void {
            if (empty($done[$key])) {
                $items[] = ['title' => $title, 'type' => 'Obligatoriu', 'date' => $due, 'status' => 'Deschis', 'target_kind' => $kind, 'id' => $id, 'source' => 'declaration', 'key' => $key];
            }
        };
        if (!in_array('vat', $off, true)) {
            $partners = [];
            $outside = 0.0;
            foreach ($rows as $row) {
                if (substr((string) ($row['date'] ?? ''), 0, 7) !== $period) {
                    continue;
                }
                if ($row['kind'] === 'invoices' && ($row['status'] ?? '') === 'Emisă') {
                    $client = ($row['client_snapshot'] ?? null) ?: ($byId[$row['client'] ?? ''] ?? []);
                    $code = $country($client) ?: 'RO';
                    if ($code !== 'RO' && in_array($code, EU_COUNTRIES, true) && ($client['type'] ?? '') !== 'Persoană fizică') {
                        $partners['P|' . ($client['taxid'] ?? $row['client'] ?? '')] = ($partners['P|' . ($client['taxid'] ?? $row['client'] ?? '')] ?? 0) + $ron($row);
                    }
                } elseif ($row['kind'] === 'purchases') {
                    $supplier = $byId[$row['supplier'] ?? ''] ?? [];
                    $code = $country($supplier);
                    if ($code !== '' && $code !== 'RO' && in_array($code, EU_COUNTRIES, true)) {
                        $partners['S|' . ($supplier['taxid'] ?? $row['supplier'])] = ($partners['S|' . ($supplier['taxid'] ?? $row['supplier'])] ?? 0) + $ron($row);
                    } elseif ($code !== '' && $code !== 'RO') {
                        $outside += $ron($row);
                    }
                }
            }
            $d301 = array_sum(array_map('round', array_filter($partners, static fn(string $key): bool => $key[0] === 'S', ARRAY_FILTER_USE_KEY))) + round($outside);
            if ($partners && !$filed('D390', $period)) {
                $add('d390:' . $period, 'Depune D390 pentru ' . $label, 'vat', $period);
            }
            if ($d301 > 0 && !$payer && !$filed('D301', $period)) {
                $add('d301:' . $period, 'Depune D301 pentru ' . $label . ' și plătește TVA-ul', 'vat', $period);
            }
        }
        $staff = array_filter($rows, static fn(array $row): bool => $row['kind'] === 'employees' && ($row['date'] ?? '') !== '' && $row['date'] <= $month->format('Y-m-t'));
        if (!in_array('staff', $off, true) && $staff && !$filed('D112', $period)) {
            $add('d112:' . $period, 'Depune D112 pentru ' . $label, 'guides', 'd112');
        }
    }
    return $items;
}

// Deadlines: the owner's calendar, REGES, recorded filings, e-Factura uploads, document expiry and the monthly declarations.
// $off: features turned off in Settings; $done: tasks the owner marked as done (todo_done).
function calendarItems(array $rows, ?DateTimeImmutable $today = null, array $off = [], array $done = [], array $profile = []): array
{
    $today ??= new DateTimeImmutable('today');
    $items = array_values(array_filter($rows, static fn(array $row): bool => $row['kind'] === 'calendar'));
    foreach ($rows as $row) {
        if ($row['kind'] === 'employees' && !empty($row['date'])) {
            $items[] = [
                'title' => 'Transmitere REGES-ONLINE · ' . $row['title'], 'type' => 'Obligatoriu',
                'date' => (new DateTimeImmutable($row['date']))->modify('-1 day')->format('Y-m-d'),
                'status' => ($row['checks']['reges']['status'] ?? '') === 'Finalizat' ? 'Finalizat' : 'Deschis',
                'target_kind' => 'employees', 'id' => $row['id'],
            ];
        }
        if ($row['kind'] === 'filings' && !empty($row['date'])) {
            $items[] = [
                'title' => $row['type'] . ' · ' . $row['title'], 'type' => 'Obligatoriu',
                'date' => $row['date'], 'status' => $row['status'],
                'target_kind' => 'filings', 'id' => $row['id'],
            ];
        }
        if ($row['kind'] === 'invoices' && !in_array('efactura', $off, true) && ($row['status'] ?? '') === 'Emisă' && dateValue($row['date'] ?? '')
            && strtoupper((string) (($row['client_snapshot']['country'] ?? '') ?: 'RO')) === 'RO'
            && $row['date'] >= $today->modify('-60 days')->format('Y-m-d')) {
            $items[] = [
                'title' => 'Transmite în e-Factura · ' . $row['title'], 'type' => 'Obligatoriu',
                'date' => efacturaDeadline($row['date']),
                'status' => in_array($row['efactura']['status'] ?? '', ['Validată', 'În prelucrare'], true) ? 'Finalizat' : 'Deschis',
                'target_kind' => 'invoices', 'id' => $row['id'],
            ];
        }
        if ($row['kind'] === 'reminders' && ($row['status'] ?? 'Activ') !== 'Finalizat' && dateValue((string) ($row['date'] ?? '')) && !in_array('reminders', $off, true)) {
            $items[] = ['title' => 'Memento · ' . $row['title'], 'type' => 'După caz', 'date' => $row['date'], 'status' => 'Deschis', 'target_kind' => 'reminders', 'id' => $row['id'], 'source' => 'reminder'];
        }
        if ($row['kind'] === 'documents' && !empty($row['expires'])) {
            $items[] = [
                'title' => 'Expirare · ' . $row['title'], 'type' => 'Opțional',
                'date' => $row['expires'], 'status' => 'Deschis',
                'target_kind' => 'documents', 'id' => $row['id'],
            ];
        }
    }
    $items = array_merge($items, monthlyDeclarations($rows, $today, $off, $done, $profile));
    usort($items, static fn(array $a, array $b): int => $a['date'] <=> $b['date']);
    return $items;
}

function totpSecret(): string
{
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $secret = '';
    foreach (str_split(random_bytes(32)) as $byte) {
        $secret .= $alphabet[ord($byte) & 31];
    }
    return $secret;
}

function totpInterval(string $secret, string $code, ?int $now = null): ?int
{
    if (!preg_match('/^\d{6}$/D', $code) || !preg_match('/^[A-Z2-7]{32}$/D', $secret)) {
        return null;
    }
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $bits = '';
    foreach (str_split($secret) as $letter) {
        $bits .= str_pad(decbin(strpos($alphabet, $letter)), 5, '0', STR_PAD_LEFT);
    }
    $key = implode('', array_map(static fn(string $byte): string => chr(bindec($byte)), str_split($bits, 8)));
    $counter = intdiv($now ?? time(), 30);
    foreach ([$counter, $counter - 1, $counter + 1] as $candidate) {
        $digest = hash_hmac('sha1', pack('J', $candidate), $key, true);
        $offset = ord($digest[19]) & 15;
        $part = unpack('N', substr($digest, $offset, 4))[1] & 0x7fffffff;
        if (hash_equals(str_pad((string) ($part % 1000000), 6, '0', STR_PAD_LEFT), $code)) {
            return $candidate;
        }
    }
    return null;
}

function estimatePayroll(array $input): array
{
    $period = (string) ($input['period'] ?? '');
    $gross = (float) money((string) ($input['gross'] ?? ''));
    $deduction = (float) money((string) (($input['deduction'] ?? '') ?: '0'));
    $exempt = (float) money((string) (($input['exempt'] ?? '') ?: '0'));
    $extra = (float) money((string) (($input['extra'] ?? '') ?: '0'));
    if (!preg_match('/^2026-(0[1-9]|1[0-2])$/D', $period) || min($deduction, $exempt, $extra) < 0 || $gross <= 0) {
        throw new DomainException('Completează sume valide pentru o lună din 2026.');
    }
    $secondHalf = $period >= '2026-07';
    if ($exempt > min($gross, $secondHalf ? 200 : 300)) {
        throw new DomainException('Suma neimpozabilă depășește limita lunii.');
    }
    $base = $gross - $exempt;
    $cas = round($base * .25);
    $cass = round($base * .10);
    $tax = round(max(0, $base - $cas - $cass - $deduction) * .10);
    $cam = round($base * .0225);
    $net = round($gross - $cas - $cass - $tax, 2);
    $budget = round($cas + $cass + $tax + $cam + $extra, 2);
    $total = round($net + $budget, 2);
    return compact('gross', 'cas', 'cass', 'tax', 'cam', 'extra', 'net', 'budget', 'total');
}

function lookupText(string $value): string
{
    return strtr(mb_strtolower(trim($value)), [
        'ă'=>'a', 'â'=>'a', 'î'=>'i', 'ș'=>'s', 'ş'=>'s', 'ț'=>'t', 'ţ'=>'t',
        'á'=>'a', 'à'=>'a', 'ã'=>'a', 'ç'=>'c', 'é'=>'e', 'è'=>'e', 'ê'=>'e',
        'í'=>'i', 'ó'=>'o', 'ô'=>'o', 'ö'=>'o', 'ü'=>'u', 'ú'=>'u', 'ñ'=>'n',
    ]);
}

// Invoice logo: the PFA initial (default), an uploaded image, or nothing.
// The browser resizes the image; it must fit in a MySQL TEXT column together with the JSON wrapper.
const LOGO_MAX = 60000;

function logoSettings(PDO $db): array
{
    $logo = json_decode(setting($db, 'logo') ?: '{}', true) ?: [];
    return ['mode' => in_array($logo['mode'] ?? '', ['initial', 'image', 'none'], true) ? $logo['mode'] : 'initial', 'image' => (string) ($logo['image'] ?? '')];
}

function saveLogo(PDO $db, array $input): array
{
    $logo = logoSettings($db);
    $mode = (string) ($input['mode'] ?? $logo['mode']);
    if (!in_array($mode, ['initial', 'image', 'none'], true)) {
        throw new DomainException('Alege ce se afișează ca logo.');
    }
    if (array_key_exists('image', $input)) {
        $image = $input['image'];
        if (!is_string($image)) {
            throw new DomainException('Imaginea este invalidă.');
        }
        if ($image !== '') {
            if (strlen($image) > LOGO_MAX) {
                throw new DomainException('Imaginea este prea mare. Folosește un logo mai mic (sub 60 KB după redimensionare).');
            }
            if (!preg_match('#^data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$#D', $image, $match)
                || ($bytes = base64_decode($match[2], true)) === false
                || !($size = @getimagesizefromstring($bytes))
                || $size['mime'] !== 'image/' . $match[1] || $size[0] < 1 || $size[1] < 1 || $size[0] > 2000 || $size[1] > 2000) {
                throw new DomainException('Imaginea nu este un PNG, JPEG sau WebP valid.');
            }
        }
        $logo['image'] = $image;
        if ($image === '' && $mode === 'image') {
            $mode = 'initial';
        }
    }
    if ($mode === 'image' && $logo['image'] === '') {
        throw new DomainException('Încarcă mai întâi o imagine.');
    }
    $logo['mode'] = $mode;
    query($db, 'DELETE FROM settings WHERE name = ?', ['logo']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['logo', json($logo)]);
    return $logo;
}

// ---------- Recurring invoices ----------
// settings 'recurring' = {invoiceId: {day, active, last}}: on that day of each month a draft copy is created.
const RO_MONTHS = ['ianuarie','februarie','martie','aprilie','mai','iunie','iulie','august','septembrie','octombrie','noiembrie','decembrie'];
const EN_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function recurringSettings(PDO $db): array
{
    return json_decode(setting($db, 'recurring') ?: '{}', true) ?: [];
}

function storeRecurring(PDO $db, array $recurring): void
{
    query($db, 'DELETE FROM settings WHERE name = ?', ['recurring']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['recurring', json_encode((object) $recurring, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
}

function saveRecurring(PDO $db, array $input): array
{
    $invoice = record($db, (string) ($input['id'] ?? ''));
    if (($invoice['kind'] ?? '') !== 'invoices' || ($invoice['status'] ?? '') !== 'Emisă' || (float) $invoice['total'] <= 0) {
        throw new DomainException('Alege o factură emisă (nu storno) ca model.');
    }
    $recurring = recurringSettings($db);
    if (empty($input['active'])) {
        unset($recurring[$invoice['id']]);
    } else {
        $day = (int) ($input['day'] ?? 1);
        if ($day < 1 || $day > 28) {
            throw new DomainException('Alege o zi între 1 și 28.');
        }
        // Clients get one recurring template: a newer one replaces the older.
        foreach ($recurring as $id => $entry) {
            if (($entry['client'] ?? '') === $invoice['client'] && $id !== $invoice['id']) {
                unset($recurring[$id]);
            }
        }
        $recurring[$invoice['id']] = ['day' => $day, 'client' => $invoice['client'], 'last' => $recurring[$invoice['id']]['last'] ?? substr($invoice['date'], 0, 7)];
    }
    storeRecurring($db, $recurring);
    return $recurring;
}

// Replaces {luna}/{month} and {an}/{year} in texts with the billed month.
function recurringText(string $text, DateTimeImmutable $date): string
{
    $month = (int) $date->format('n') - 1;
    return strtr($text, ['{luna}' => RO_MONTHS[$month] . ' ' . $date->format('Y'), '{month}' => EN_MONTHS[$month] . ' ' . $date->format('Y'),
        '{an}' => $date->format('Y'), '{year}' => $date->format('Y')]);
}

// Creates the drafts that are due. Returns the created invoices.
function runRecurring(PDO $db, ?DateTimeImmutable $today = null): array
{
    $today ??= new DateTimeImmutable('today');
    $month = $today->format('Y-m');
    // Cheap check without locking: most calls (every page load) have nothing to do.
    $due = array_filter(recurringSettings($db), static fn(array $entry): bool => ($entry['last'] ?? '') < $month && (int) $today->format('j') >= (int) $entry['day']);
    if (!$due) {
        return [];
    }
    $own = !$db->inTransaction();
    if ($own) {
        $db->beginTransaction();
    }
    try {
        // Write lock first, then re-read: two tabs or cron + browser cannot both create the same draft.
        query($db, 'UPDATE settings SET value = value WHERE name = ?', ['recurring']);
        $created = runRecurringLocked($db, $today, $month);
        if ($own) {
            $db->commit();
        }
        return $created;
    } catch (Throwable $error) {
        if ($own && $db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

function runRecurringLocked(PDO $db, DateTimeImmutable $today, string $month): array
{
    $recurring = recurringSettings($db);
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $created = [];
    $changed = false;
    foreach ($recurring as $id => $entry) {
        if (($entry['last'] ?? '') >= $month || (int) $today->format('j') < (int) $entry['day']) {
            continue;
        }
        try {
            $template = record($db, (string) $id);
        } catch (Throwable) {
            unset($recurring[$id]);
            $changed = true;
            continue;
        }
        $lines = array_map(static function (array $line) use ($today): array {
            $copy = array_intersect_key($line, array_flip(['title', 'title_en', 'description', 'description_en', 'unit', 'unit_en', 'quantity', 'price', 'vat']));
            return array_map(static fn($value) => is_string($value) ? recurringText($value, $today) : $value, $copy);
        }, $template['lines'] ?? []);
        $date = $today->format('Y-m-d');
        $due = $today->modify('+' . (int) ($profile['due_days'] ?? 0) . ' days')->format('Y-m-d');
        try {
            $created[] = saveInvoice($db, ['client' => $template['client'], 'series' => $template['series'], 'currency' => $template['currency'],
            'language' => $template['language'] ?? 'Engleză', 'iban' => $template['iban'] ?? '', 'notes' => recurringText((string) ($template['notes'] ?? ''), $today), 'no_reverse' => $template['no_reverse'] ?? '',
            'date' => $date, 'due' => $due, 'lines' => $lines, 'recurring_from' => $id], null, false);
        } catch (DomainException) {
            continue;   // e.g. the client was deleted; try again next time
        }
        $recurring[$id]['last'] = $month;
        $changed = true;
    }
    if ($changed) {
        storeRecurring($db, $recurring);
    }
    return $created;
}

// ---------- Invoice e-mail ----------
// Builds a MIME message with the invoice as a standalone HTML page and, when available, ANAF's PDF rendering.
function invoiceEmail(array $invoice, array $profile, array $input, string $css, ?string $pdf): array
{
    $from = trim((string) ($profile['mail_from'] ?? '')) ?: trim((string) ($profile['notification_email'] ?? ''));
    if (!filter_var($from, FILTER_VALIDATE_EMAIL)) {
        throw new DomainException('Completează în Setări adresa de e-mail a expeditorului (de preferat una de pe domeniul site-ului, de exemplu facturi@domeniul-tau.ro).');
    }
    $to = array_values(array_filter(array_map('trim', explode(',', (string) ($input['to'] ?? '')))));
    if (!$to || count($to) > 3 || array_filter($to, static fn(string $address): bool => !filter_var($address, FILTER_VALIDATE_EMAIL))) {
        throw new DomainException('Introdu între una și trei adrese de e-mail valide, separate prin virgulă.');
    }
    $subject = trim(preg_replace('/[\r\n]+/', ' ', (string) ($input['subject'] ?? '')));
    $message = trim((string) ($input['message'] ?? ''));
    $html = (string) ($input['html'] ?? '');
    if ($subject === '' || mb_strlen($subject) > 200 || $message === '' || mb_strlen($message) > 5000) {
        throw new DomainException('Completează subiectul (maximum 200 de caractere) și mesajul.');
    }
    if ($html === '' || strlen($html) > 800000 || !str_contains($html, 'invoice-paper')) {
        throw new DomainException('Factura nu a putut fi atașată. Reîncarcă pagina și încearcă din nou.');
    }
    // The attachment is a static page: no scripts or event handlers.
    $html = preg_replace(['#<script\b.*?</script>#is', '/\son[a-z]+\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)/i'], '', $html);
    $page = '<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'
        . htmlspecialchars($invoice['title']) . '</title><style>' . $css . 'body{background:#fff;padding:1rem}.invoice-paper{margin:0 auto;max-width:56rem}</style></head><body>' . $html . '</body></html>';
    $name = preg_replace('/[^A-Za-z0-9-]+/', '-', (string) $invoice['title']);
    $boundary = 'contur-' . bin2hex(random_bytes(12));
    $encode = static fn(string $value): string => '=?UTF-8?B?' . base64_encode($value) . '?=';
    $part = static fn(string $type, string $content, string $file = ''): string => '--' . $boundary . "\r\n"
        . 'Content-Type: ' . $type . ($file ? '; name="' . $file . '"' : '') . "\r\nContent-Transfer-Encoding: base64\r\n"
        . ($file ? 'Content-Disposition: attachment; filename="' . $file . "\"\r\n" : '') . "\r\n" . chunk_split(base64_encode($content)) . "\r\n";
    $body = $part('text/plain; charset=UTF-8', $message) . $part('text/html; charset=UTF-8', $page, $name . '.html')
        . ($pdf !== null ? $part('application/pdf', $pdf, $name . '.pdf') : '') . '--' . $boundary . "--\r\n";
    $sender = $encode((string) ($profile['name'] ?? 'Contur')) . ' <' . $from . '>';
    $headers = "MIME-Version: 1.0\r\nFrom: " . $sender . "\r\nReply-To: " . (filter_var($profile['notification_email'] ?? '', FILTER_VALIDATE_EMAIL) ? $profile['notification_email'] : $from)
        . "\r\nContent-Type: multipart/mixed; boundary=\"" . $boundary . "\"\r\nX-Mailer: Contur";
    return ['to' => implode(', ', $to), 'subject' => $encode($subject), 'body' => $body, 'headers' => $headers, 'from' => $from, 'pdf' => $pdf !== null];
}

// ---------- Company lookup: ANAF (Romania) and VIES (EU) ----------
function romanianLetters(string $text): string
{
    return strtr($text, ['ş' => 'ș', 'Ş' => 'Ș', 'ţ' => 'ț', 'Ţ' => 'Ț']);
}

// Reads one company from ANAF's PlatitorTvaRest v9 response.
function parseAnafCompany(array $response): ?array
{
    $found = $response['found'][0] ?? null;
    if (!is_array($found) || empty($found['date_generale']['denumire'])) {
        return null;
    }
    $general = $found['date_generale'];
    $seat = $found['adresa_sediu_social'] ?? [];
    $county = strtoupper((string) ($seat['scod_JudetAuto'] ?? ''));
    $city = romanianLetters(trim((string) ($seat['sdenumire_Localitate'] ?? '')));
    if ($county === 'B' && preg_match('/sector\s*(\d)/i', $city . ' ' . ($general['adresa'] ?? ''), $sector)) {
        $city = 'Sector ' . $sector[1];
    }
    $street = trim(implode(' ', array_filter([romanianLetters((string) ($seat['sdenumire_Strada'] ?? '')), ($seat['snumar_Strada'] ?? '') !== '' ? 'nr. ' . $seat['snumar_Strada'] : '',
        romanianLetters((string) ($seat['sdetalii_Adresa'] ?? ''))])));
    return [
        'title' => romanianLetters((string) $general['denumire']), 'taxid' => (string) $general['cui'], 'registration' => (string) ($general['nrRegCom'] ?? ''),
        'address' => $street !== '' ? $street : romanianLetters((string) ($general['adresa'] ?? '')), 'city' => $city, 'county' => $county, 'country' => 'RO', 'type' => 'Firmă',
        'vat' => (bool) ($found['inregistrare_scop_Tva']['scpTVA'] ?? false), 'inactive' => (bool) ($found['stare_inactiv']['statusInactivi'] ?? false),
        'efactura' => (bool) ($general['statusRO_e_Factura'] ?? false), 'source' => 'ANAF',
    ];
}

// Reads the VIES REST answer for an EU VAT number.
function parseVies(array $response, string $country): ?array
{
    $error = strtoupper((string) ($response['userError'] ?? ''));
    if (!array_key_exists('isValid', $response) || ($error !== '' && !in_array($error, ['VALID', 'INVALID'], true))) {
        return null;    // e.g. MS_UNAVAILABLE, MS_MAX_CONCURRENT_REQ, TIMEOUT
    }
    $clean = static fn($value): string => trim(preg_replace('/\s+/', ' ', in_array($value, ['---', null], true) ? '' : (string) $value));
    $address = $clean($response['address'] ?? '');
    return [
        'valid' => (bool) $response['isValid'], 'title' => $clean($response['name'] ?? ''), 'address' => $address, 'country' => $country,
        'taxid' => ($country === 'GR' ? 'EL' : $country) . preg_replace('/[^A-Za-z0-9]/', '', (string) ($response['vatNumber'] ?? '')), 'type' => 'Firmă', 'source' => 'VIES',
    ];
}

// ---------- Register of receipts and payments ----------
// Rows in the official layout: cash and bank columns, one line per transaction, sorted by date.
function registerLines(array $transactions): array
{
    usort($transactions, static fn(array $a, array $b): int => [$a['date'], $a['id']] <=> [$b['date'], $b['id']]);
    $lines = [];
    foreach ($transactions as $index => $item) {
        $deposit = $item['type'] === 'Încasare';
        $cash = ($item['method'] ?? '') === 'Numerar';
        $value = (string) ($item['ron'] ?? '');
        $lines[] = [$index + 1, $item['date'], (string) ($item['reference'] ?? ''), (string) ($item['title'] ?? ''),
            $deposit && $cash ? $value : '', $deposit && !$cash ? $value : '', !$deposit && $cash ? $value : '', !$deposit && !$cash ? $value : ''];
    }
    return $lines;
}

const REGISTER_HEADER = ['Nr.', 'Data', 'Document', 'Explicații', 'Încasări numerar', 'Încasări bancă', 'Plăți numerar', 'Plăți bancă'];

// ---------- Package for the accountant ----------
// A ZIP with CSV registers, e-Factura XML files and attached documents for a month (YYYY-MM) or a year (YYYY).
function accountantExport(PDO $db, string $period, string $zipPath): array
{
    if (!preg_match('/^\d{4}(-\d{2})?$/D', $period)) {
        throw new DomainException('Alege luna sau anul.');
    }
    if (!class_exists('ZipArchive')) {
        throw new DomainException('Extensia PHP Zip nu este activă (hPanel → Configurație PHP → Extensii).');
    }
    $rows = records($db);
    $in = static fn(array $row): bool => str_starts_with((string) ($row['date'] ?? ''), $period);
    $byId = array_column($rows, null, 'id');
    $safe = static fn($value): string => !preg_match('/^-?\d+(\.\d+)?$/D', (string) $value) && preg_match('/^\s*[=+\-@\t\r]/u', (string) $value) ? "'" . $value : (string) $value;
    $csv = static function (array $header, array $lines) use ($safe): string {
        $out = fopen('php://temp', 'w+');
        fwrite($out, "\xEF\xBB\xBF");
        fputcsv($out, $header, ';', '"', '');
        foreach ($lines as $line) {
            fputcsv($out, array_map($safe, $line), ';', '"', '');
        }
        rewind($out);
        return stream_get_contents($out);
    };
    $invoices = array_values(array_filter($rows, static fn(array $row): bool => $row['kind'] === 'invoices' && ($row['status'] ?? '') === 'Emisă' && $in($row)));
    usort($invoices, static fn(array $a, array $b): int => [$a['series'] ?? '', $a['number'] ?? 0] <=> [$b['series'] ?? '', $b['number'] ?? 0]);
    $transactions = array_values(array_filter($rows, static fn(array $row): bool => $row['kind'] === 'transactions' && $in($row)));
    usort($transactions, static fn(array $a, array $b): int => [$a['date'], $a['id']] <=> [$b['date'], $b['id']]);
    $purchases = array_values(array_filter($rows, static fn(array $row): bool => $row['kind'] === 'purchases' && $in($row)));
    $assets = array_values(array_filter($rows, static fn(array $row): bool => $row['kind'] === 'assets'));

    $zip = new ZipArchive();
    if ($zip->open($zipPath, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
        throw new DomainException('Arhiva nu a putut fi creată.');
    }
    $zip->addFromString('facturi-emise.csv', $csv(['Număr', 'Data', 'Scadență', 'Client', 'CUI / cod TVA', 'Țară', 'Monedă', 'Total', 'Curs', 'Total lei', 'Corectează', 'e-Factura'],
        array_map(static fn(array $row): array => [$row['title'], $row['date'], $row['due'] ?? '', $row['client_name'] ?? '', $row['client_snapshot']['taxid'] ?? '',
            $row['client_snapshot']['country'] ?? 'RO', $row['currency'], $row['total'], $row['rate'] ?? '', $row['ron'] ?? '', $row['correction'] ?? '',
            trim(($row['efactura']['status'] ?? '') . ' ' . ($row['efactura']['index'] ?? ''))], $invoices)));
    $zip->addFromString('incasari-plati.csv', $csv(['Data', 'Tip', 'Explicație', 'Document', 'Sumă', 'Monedă', 'Curs', 'Lei', 'Mijloc', 'Categorie', 'Deductibil %', 'Factură'],
        array_map(static fn(array $row): array => [$row['date'], $row['type'], $row['title'], $row['reference'] ?? '', $row['amount'], $row['currency'], $row['rate'] ?? '',
            $row['ron'] ?? '', $row['method'] ?? '', $row['category'] ?? '', $row['deductible'] ?? '', isset($byId[$row['invoice'] ?? '']) ? $byId[$row['invoice']]['title'] : ''], $transactions)));
    $zip->addFromString('registru-incasari-plati.csv', $csv(REGISTER_HEADER, registerLines($transactions)));
    $zip->addFromString('achizitii.csv', $csv(['Data', 'Furnizor', 'Țară', 'Cod TVA', 'Număr factură', 'Explicație', 'Sumă', 'Monedă', 'Curs', 'Lei'],
        array_map(static function (array $row) use ($byId): array {
            $supplier = $byId[$row['supplier'] ?? ''] ?? [];
            return [$row['date'], $supplier['title'] ?? '', $supplier['country'] ?? '', $supplier['taxid'] ?? '', $row['reference'] ?? '', $row['title'] ?? '', $row['amount'], $row['currency'], $row['rate'] ?? '', $row['ron'] ?? ''];
        }, $purchases)));
    $year = substr($period, 0, 4);
    $zip->addFromString('mijloace-fixe.csv', $csv(['Denumire', 'Data punerii în funcțiune', 'Valoare de intrare', 'Durata (luni)', 'Amortizare ' . $year, 'Document'],
        array_map(static fn(array $row): array => [$row['title'], $row['date'], $row['amount'], $row['life'], depreciationSchedule($row)[$year] ?? '0.00', $row['reference'] ?? ''], $assets)));
    $xml = 0;
    foreach ($invoices as $invoice) {
        try {
            $zip->addFromString('efactura/' . preg_replace('/[^A-Za-z0-9-]+/', '-', $invoice['title']) . '.xml', efUbl($db, $invoice));
            $xml++;
        } catch (Throwable) {
            // incomplete client address: the CSV still lists the invoice
        }
    }
    $documents = 0;
    $used = [];
    foreach (array_merge($invoices, $transactions, $purchases, $assets) as $row) {
        foreach ($row['attachments'] ?? [] as $file) {
            $source = DATA . '/attachments/' . $file['id'];
            if (is_file($source)) {
                $name = preg_replace(['/[^\pL\pN._-]+/u', '/-{2,}/'], '-', ($row['title'] ?? $row['kind']) . ' - ' . $file['name']);
                $path = 'documente/' . $row['kind'] . '/' . substr($row['date'] ?? '', 0, 10) . ' ' . $name;
                for ($copy = 2; isset($used[$path]); $copy++) {
                    $path = preg_replace('/(\.[A-Za-z0-9]{1,5})?$/', ' (' . $copy . ')$1', 'documente/' . $row['kind'] . '/' . substr($row['date'] ?? '', 0, 10) . ' ' . $name, 1);
                }
                $used[$path] = true;
                $zip->addFile($source, $path);
                $documents++;
            }
        }
    }
    $summary = ['period' => $period, 'invoices' => count($invoices), 'transactions' => count($transactions), 'purchases' => count($purchases), 'assets' => count($assets), 'xml' => $xml, 'documents' => $documents];
    $readme = "Pachet Contur pentru perioada $period\r\n\r\n"
        . "CONȚINUT\r\n"
        . "registru-incasari-plati.csv  {$summary['transactions']} înregistrări, în formatul registrului (numerar / bancă)\r\n"
        . "incasari-plati.csv           aceleași tranzacții, cu categorie, procent deductibil și factura asociată\r\n"
        . "facturi-emise.csv            {$summary['invoices']} facturi\r\n"
        . "achizitii.csv                {$summary['purchases']} facturi primite\r\n"
        . "mijloace-fixe.csv            {$summary['assets']} mijloace fixe, cu amortizarea anului $year\r\n"
        . "efactura/                    {$summary['xml']} fișiere XML (UBL CIUS-RO)\r\n"
        . "documente/                   {$summary['documents']} documente atașate\r\n\r\n"
        . "Sumele în lei folosesc cursul BNR înregistrat pe fiecare document.\r\n";
    if (strlen($period) === 4) {
        $readme .= "\r\nLA SFÂRȘITUL ANULUI\r\n"
            . "De tipărit și semnat (din Contur → Dosarul anului, gata formatate pe pagini):\r\n"
            . "  [ ] Registrul de încasări și plăți $year\r\n"
            . "  [ ] Registrul-inventar la 31.12.$year (mijloace fixe, stocuri, creanțe, datorii, disponibilități)\r\n"
            . "  [ ] Fișele mijloacelor fixe\r\n"
            . "  [ ] Situația veniturilor și cheltuielilor (baza pentru D212)\r\n"
            . "De păstrat (nu e nevoie să tipărești):\r\n"
            . "  [ ] Facturile emise: originalul este XML-ul din SPV (folderul efactura/)\r\n"
            . "  [ ] Facturile primite și bonurile: originalele pe hârtie, în ordinea datei\r\n"
            . "  [ ] Extrasele de cont pe $year, din internet banking\r\n"
            . "  [ ] Declarațiile depuse și recipisele ANAF\r\n"
            . "  [ ] Contractele și procesele-verbale semnate\r\n"
            . "Păstrează dosarul cel puțin 10 ani. Confirmă cu contabilul ce cere pentru situația ta.\r\n";
    }
    $zip->addFromString('CITESTE-MA.txt', $readme);
    $zip->close();
    return $summary;
}

// ---------- Monthly summary e-mail ----------
// Plain-text summary of the previous month for the PFA owner, or null when there is nothing to report.
function monthlyDigest(array $rows, array $profile, DateTimeImmutable $today): ?string
{
    $month = $today->modify('first day of last month')->format('Y-m');
    $label = RO_MONTHS[(int) substr($month, 5, 2) - 1] . ' ' . substr($month, 0, 4);
    $in = static fn(array $row): bool => str_starts_with((string) ($row['date'] ?? ''), $month);
    $ron = static fn(array $row): float => (float) ($row['ron'] ?? 0) ?: (float) ($row['amount'] ?? $row['total'] ?? 0) * (float) ($row['rate'] ?? 1);
    $transactions = array_filter($rows, static fn(array $row): bool => $row['kind'] === 'transactions' && $in($row));
    $income = array_sum(array_map($ron, array_filter($transactions, static fn(array $row): bool => $row['type'] === 'Încasare')));
    $payments = array_sum(array_map($ron, array_filter($transactions, static fn(array $row): bool => $row['type'] === 'Plată')));
    $issued = array_filter($rows, static fn(array $row): bool => $row['kind'] === 'invoices' && ($row['status'] ?? '') === 'Emisă');
    $monthInvoices = array_filter($issued, $in);
    $paid = [];
    foreach ($rows as $row) {
        if ($row['kind'] === 'transactions' && $row['type'] === 'Încasare' && !empty($row['invoice'])) {
            $paid[$row['invoice']] = ($paid[$row['invoice']] ?? 0) + (float) $row['amount'];
        }
    }
    $today = $today->format('Y-m-d');
    $overdue = array_filter($issued, static fn(array $row): bool => (float) $row['total'] > 0 && ($row['due'] ?? '') !== '' && $row['due'] < $today
        && (float) $row['total'] - ($paid[$row['id']] ?? 0) > 0.005);
    $eu = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','EL','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','SK','SI','ES','SE'];
    $euSales = array_filter($monthInvoices, static fn(array $row): bool => in_array(strtoupper($row['client_snapshot']['country'] ?? 'RO'), $eu, true)
        && ($row['client_snapshot']['type'] ?? 'Firmă') !== 'Persoană fizică');
    $byId = array_column($rows, null, 'id');
    $foreignPurchases = array_filter($rows, static function (array $row) use ($in, $byId): bool {
        $country = strtoupper((string) ($byId[$row['supplier'] ?? '']['country'] ?? ''));
        return $row['kind'] === 'purchases' && $in($row) && $country !== '' && $country !== 'RO';
    });
    if (!$transactions && !$monthInvoices && !$overdue) {
        return null;
    }
    $money = static fn(float $value): string => number_format($value, 2, ',', '.') . ' lei';
    $lines = ['Rezumat Contur pentru ' . $label . ' · ' . ($profile['name'] ?? ''), '',
        'Încasări: ' . $money($income), 'Plăți: ' . $money($payments), 'Facturi emise: ' . count($monthInvoices), ''];
    if ($overdue) {
        $lines[] = 'Facturi restante (' . count($overdue) . '):';
        foreach ($overdue as $row) {
            $lines[] = '  · ' . $row['title'] . ' · ' . ($row['client_name'] ?? '') . ' · scadentă ' . $row['due'] . ' · rest ' . number_format((float) $row['total'] - ($paid[$row['id']] ?? 0), 2, ',', '.') . ' ' . $row['currency'];
        }
        $lines[] = '';
    }
    $deadline = '25 ' . RO_MONTHS[(int) $today[5] * 10 + (int) $today[6] - 1];
    if ($euSales || ($foreignPurchases && array_filter($foreignPurchases, static fn(array $row): bool => in_array(strtoupper($byId[$row['supplier']]['country']), $eu, true)))) {
        $lines[] = 'De depus D390 până pe ' . $deadline . ': ' . (count($euSales) === 1 ? 'o factură' : count($euSales) . ' facturi') . ' către firme din UE'
            . ($foreignPurchases ? ' și servicii cumpărate din străinătate' : '') . '.';
    }
    if ($foreignPurchases && (($profile['vat'] ?? '') !== '' || ($profile['vat_payer'] ?? '') === 'Da')) {
        $base = array_sum(array_map($ron, $foreignPurchases));
        $lines[] = 'De depus D301 până pe ' . $deadline . ': servicii din străinătate ' . $money($base) . ', TVA ' . $money(round($base * 0.21)) . '.';
    }
    $lines[] = '';
    $lines[] = 'Detalii în Contur: Acasă, TVA UE și Raport anual.';
    return implode("\n", $lines) . "\n";
}
