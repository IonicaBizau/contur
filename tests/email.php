<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$invoice = ['title' => 'WEB-12', 'status' => 'Emisă'];
$profile = ['name' => 'Popescu Ion PFA', 'mail_from' => 'facturi@exemplu.ro', 'notification_email' => 'ion@exemplu.ro'];
$input = ['to' => 'client@firma.de, contabil@firma.de', 'subject' => "Invoice WEB-12\r\nBcc: spam@x.com", 'message' => 'Hello', 'html' => '<article class="card invoice-paper inv" onclick="alert(1)"><script>alert(2)</script>Factura</article>'];
$rejects = static function (array $profileOverride, array $inputOverride, string $message) use ($invoice, $profile, $input, $fail): void {
    try { invoiceEmail($invoice, $profileOverride + $profile, $inputOverride + $input, '', null); } catch (DomainException) { return; }
    $fail($message);
};
$rejects(['mail_from' => '', 'notification_email' => ''], [], 'Fără expeditor.');
$rejects([], ['to' => 'nu-e-email'], 'Adresă invalidă.');
$rejects([], ['to' => 'a@b.ro,c@d.ro,e@f.ro,g@h.ro'], 'Maximum trei adrese.');
$rejects([], ['message' => ''], 'Mesaj gol.');
$rejects([], ['html' => '<p>altceva</p>'], 'Fără factură.');

$mail = invoiceEmail($invoice, $profile, $input, '.inv{color:red}', '%PDF-1.4 test');
if ($mail['to'] !== 'client@firma.de, contabil@firma.de' || $mail['from'] !== 'facturi@exemplu.ro' || !$mail['pdf']) $fail('Destinatari/expeditor greșiți.');
if (str_contains(base64_decode(substr($mail['subject'], 10, -2)), "\n")) $fail('Subiectul nu trebuie să conțină linii noi (header injection).');
if (!str_contains($mail['headers'], 'Reply-To: ion@exemplu.ro') || !str_contains($mail['headers'], 'From: =?UTF-8?B?')) $fail('Antete: ' . $mail['headers']);
preg_match_all('/filename="([^"]+)"/', $mail['body'], $files);
if ($files[1] !== ['WEB-12.html', 'WEB-12.pdf']) $fail('Atașamente: ' . json_encode($files[1]));
preg_match('/filename="WEB-12.html"\r\n\r\n(.*?)\r\n--/s', $mail['body'], $part);
$page = base64_decode(str_replace("\r\n", '', $part[1]));
if (str_contains($page, '<script') || str_contains($page, 'onclick') || !str_contains($page, '.inv{color:red}') || !str_contains($page, '<title>WEB-12</title>')) $fail('Pagina HTML atașată nu e curățată sau completă.');
$noPdf = invoiceEmail($invoice, ['mail_from' => ''] + $profile, $input, '', null);
if ($noPdf['pdf'] || str_contains($noPdf['body'], '.pdf') || $noPdf['from'] !== 'ion@exemplu.ro') $fail('Fără PDF / expeditor de rezervă.');
echo "Invoice e-mail tests passed.\n";
