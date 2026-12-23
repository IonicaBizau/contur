<?php
declare(strict_types=1);

// Shown in the footer. Increase it with every release.
const APP_VERSION = '1.3.0';

// Colour themes; the colours themselves are the [data-theme=…] blocks in app.css. The first one is the default.
// Interface languages; the pages are written in Romanian and translated in the browser (assets/i18n.js).
const LANGUAGES = ['ro' => 'Română', 'en' => 'English', 'es' => 'Español'];
// The interface language chosen in Settings; before installing, the browser's language when it is one of them.
function uiLanguage(?PDO $db): string
{
    if ($db !== null) {
        $language = (string) setting($db, 'ui_language');
        return isset(LANGUAGES[$language]) ? $language : 'ro';
    }
    $browser = strtolower(substr((string) ($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? ''), 0, 2));
    return isset(LANGUAGES[$browser]) ? $browser : 'ro';
}

// Added to the assistant's instructions when the interface is not in Romanian, so what it writes for the owner is in that language.
function aiLanguageNote(PDO $db): string
{
    $name = ['en' => 'English', 'es' => 'Spanish (español de España, tú)'][uiLanguage($db)] ?? '';
    return $name === '' ? '' : "\n\nLANGUAGE: the owner uses the app in " . $name . '. Write every text meant for them (titles, summaries, explanations, advice, answers) in ' . $name
        . ', even where the instructions above say Romanian. Keep Romanian official names as they are (ANAF, SPV, e-Factura, D212, CAS, CASS, form and institution names). '
        . 'JSON keys and values that must be chosen from fixed lists stay exactly as specified.';
}

const THEMES = ['salvie' => 'Salvie', 'menta' => 'Mentă', 'cer' => 'Cer', 'lavanda' => 'Lavandă', 'roz' => 'Roz', 'piersica' => 'Piersică', 'vanilie' => 'Vanilie'];

const MODULES = [
    'clients' => ['Clienți', 'Client', ['title' => 'Nume / denumire', 'taxid' => 'CUI / cod TVA', 'vat_code' => 'Cod TVA UE', 'country' => 'Țară', 'address' => 'Adresă', 'city' => 'Localitate', 'county' => 'Județ', 'email' => 'E-mail', 'type' => ['Tip','Firmă','Persoană fizică']]],
    'suppliers' => ['Furnizori', 'Furnizor', ['title' => 'Denumire', 'taxid' => 'CUI / cod TVA', 'country' => 'Țară (cod ISO)', 'address' => 'Adresă', 'note' => 'Explicație implicită pentru achiziții', 'category' => 'Categorie implicită', 'deductible' => 'Procent deductibil implicit (0–100)']],
    'products' => ['Catalog', 'Produs sau serviciu', ['title' => 'Denumire (română)', 'title_en' => 'Denumire (engleză)', 'type' => ['Tip','Produs','Serviciu'], 'unit' => 'Unitate (română)', 'unit_en' => 'Unitate (engleză)', 'price' => 'Preț unitar', 'currency' => 'Monedă', 'description' => 'Descriere detaliată (română)', 'description_en' => 'Descriere detaliată (engleză)']],
    'reminders' => ['Mementouri', 'Memento', ['title' => 'Ce ai de făcut', 'date' => 'Data', 'repeat' => ['Repetare', 'O singură dată', 'Lunar', 'La 3 luni', 'La 6 luni', 'Anual'], 'lead' => 'Anunță-mă cu câte zile înainte', 'client' => 'Client', 'invoice' => 'Factura de copiat', 'lines' => 'Liniile de copiat', 'body' => 'Detalii']],
    'series' => ['Serii facturi', 'Serie nouă', ['title' => 'Cod serie (ex. WEB)', 'start' => 'Primul număr']],
    'invoices' => ['Facturi', 'Factură', []],
    'transactions' => ['Încasări și plăți', 'Tranzacție', ['title' => 'Explicație', 'date' => 'Data', 'type' => ['Tip','Încasare','Plată'], 'amount' => 'Valoare în moneda originală', 'currency' => 'Monedă', 'rate' => 'Curs în lei', 'method' => ['Mijloc','Bancă','Numerar'], 'invoice' => 'Factură asociată', 'purchase' => 'Achiziție plătită', 'deductible' => 'Procent deductibil (0–100)', 'reference' => 'Document justificativ / referință', 'category' => 'Categorie']],
    'purchases' => ['Achiziții', 'Achiziție', ['title' => 'Explicație', 'supplier' => 'Furnizor', 'date' => 'Data facturii', 'reference' => 'Număr factură / bon', 'amount' => 'Valoare', 'currency' => 'Monedă', 'rate' => 'Curs în lei', 'category' => 'Categorie', 'deductible' => 'Procent deductibil (0–100)']],
    'inventory' => ['Stoc și inventar', 'Mișcare de stoc', ['title' => 'Articol', 'date' => 'Data', 'type' => ['Mișcare','Intrare','Ieșire','Inventar'], 'quantity' => 'Cantitate', 'reference' => 'Document', 'amount' => 'Valoare (lei)']],
    'assets' => ['Mijloace fixe', 'Mijloc fix', ['title' => 'Denumire', 'date' => 'Data punerii în funcțiune', 'amount' => 'Valoare de intrare (lei, fără TVA dedusă)', 'life' => 'Durata de amortizare (luni)', 'reference' => 'Factura de achiziție', 'body' => 'Observații']],
    'vehicles' => ['Vehicule', 'Vehicul', ['title' => 'Vehicul', 'registration' => 'Număr de înmatriculare', 'vin' => 'Serie șasiu', 'type' => ['Drept de folosință','Proprietate','Comodat'], 'owner' => 'Proprietar', 'reference' => 'Document de folosință', 'consumption' => 'Consum normat (l/100 km)']],
    'trips' => ['Foaie de parcurs', 'Deplasare', ['title' => 'Scop', 'vehicle' => 'Vehicul', 'date' => 'Data', 'route' => 'Traseu', 'quantity' => 'Kilometri', 'client' => 'Client', 'reference' => 'Norma de consum']],
    'employees' => ['Angajați', 'Angajat', ['title' => 'Nume și prenume', 'date' => 'Prima zi de lucru', 'role' => 'Funcție / cod COR', 'location' => 'Locul muncii','schedule' => ['Normă','Întreagă','Parțială'], 'amount' => 'Salariu brut lunar', 'address' => 'Adresă']],
    'payroll' => ['Salarizare', 'Stat de plată', ['title' => 'Denumire', 'employee' => 'Angajat', 'period' => 'Luna', 'gross' => 'Salariu brut (din contract)', 'cas' => 'CAS reținut din brut (25%)', 'cass' => 'CASS reținut din brut (10%)', 'tax' => 'Impozit reținut (10%)', 'cam' => 'CAM plătită de tine (2,25%)', 'extra' => 'Alte contribuții plătite de tine']],
    'documents' => ['Documente', 'Document', ['title' => 'Titlu', 'type' => ['Model','Contract de servicii','Anexă livrabile','Proces-verbal de recepție','Ofertă','Confirmare comandă','Comodat auto','Predare-primire auto','Declarație folosire auto','Contract individual de muncă','Fișa postului'], 'client' => 'Client', 'vehicle' => 'Vehicul', 'employee' => 'Angajat', 'date' => 'Data', 'expires' => 'Expiră la', 'language' => ['Limbă','Română','Engleză'], 'body' => 'Conținut editabil']],
    'filings' => ['Depuneri și recipise', 'Depunere', ['title' => 'Denumire', 'type' => ['Formular','F150','D112','D212','D301','D390','D700'], 'period' => 'Perioada', 'date' => 'Termen', 'amount' => 'Sumă de plată', 'paid' => 'Sumă plătită', 'status' => ['Stare','De pregătit','De verificat','Depusă','Acceptată','Respinsă'], 'reference' => 'Index de încărcare', 'body' => 'Observații']],
    'calendar' => ['Calendar', 'Sarcină', ['title' => 'Sarcină', 'date' => 'Termen', 'type' => ['Aplicabilitate','Obligatoriu','După caz','Opțional'], 'body' => 'Instrucțiuni / condiții', 'status' => ['Stare','Deschis','Finalizat']]],
];

// Features the owner can turn off in Settings: [label, what goes away, pages]. Invoices, clients, payments, purchases and settings always stay.
// Turning one off hides it everywhere and stops its scheduled work; the data stays and comes back when it is turned on again.
const FEATURES = [
    'time' => ['Timp lucrat', 'Proiecte, cronometru și raportul live pentru client.', ['time']],
    'growth' => ['Creștere', 'Analiza clienților și ideile de pe prima pagină.', ['growth']],
    'scout' => ['Asistent AI', 'Sugestii, noutăți, oportunități și conversații. Se oprește și rularea programată.', ['scout']],
    'efactura' => ['e-Factura', 'Conectarea la SPV, transmiterea și facturile primite. Se oprește și sincronizarea programată.', ['efactura']],
    'vat' => ['TVA UE · D390 și D301', 'Pentru cine are cod special de TVA. Declarațiile lunare dispar și din „De făcut”.', ['vat']],
    'staff' => ['Angajați și salarizare', 'Angajare, state de plată și D112.', ['employees', 'payroll']],
    'vehicles' => ['Vehicule și foaie de parcurs', 'Mașina folosită pentru activitate și drumurile cu ea.', ['vehicles', 'trips']],
    'inventory' => ['Stoc și inventar', 'Mișcări de stoc și inventarierea anuală.', ['inventory']],
    'assets' => ['Mijloace fixe', 'Echipamente amortizate.', ['assets']],
    'documents' => ['Documente', 'Contracte, oferte, procese-verbale și modele.', ['documents']],
    'yearend' => ['Dosarul anului', 'Registrele de tipărit la sfârșit de an.', ['yearend']],
    'calendar' => ['Calendar', 'Sarcinile tale cu termen.', ['calendar']],
    'reminders' => ['Mementouri', 'Facturi de emis la timp (reînnoiri de domenii, abonamente) și alte lucruri de ținut minte.', ['reminders']],
    'tutorials' => ['Tutoriale', 'Ghidurile scurte cu exemple.', ['tutorials']],
];

const HIRING = [
    'ajofm' => ['Anunță postul vacant', 'După caz', 'Dacă ai creat un post vacant sau s-a eliberat un post, comunică-l AJOFM în 5 zile lucrătoare. După ocuparea postului declarat, comunică ocuparea în termen de o zi.', 'https://www.anofm.ro/bistrita-nasaud/ajofm-bistrita-nasaud-reaminteste-angajatorilor-obligatiile-privind-comunicarea-locurilor-de-munca-vacante/'],
    'apt' => ['Obține fișa de aptitudine', 'Obligatoriu', 'Verifică identitatea. Trimite persoana la medicina muncii pentru postul concret. Păstrează fișa de aptitudine primită de la medic.', 'https://reges.inspectiamuncii.ro/informatii-utile/codul-muncii/?faqid=1459'],
    'qual' => ['Verifică diplomele și calificările', 'După caz', 'Verifică documentele de studii, calificare sau autorizare cerute pentru funcția respectivă.', 'https://reges.inspectiamuncii.ro/informatii-utile/informatii-angajator/'],
    'contract' => ['Semnează contractul și fișa postului', 'Obligatoriu', 'Completează funcția COR, atribuțiile, norma, salariul și locul muncii. Semnați înainte de începerea activității și înmânează salariatului un exemplar.', 'https://reges.inspectiamuncii.ro/modele-de-contracte-de-munca/contract-individual-de-munca/'],
    'model' => ['Folosește generatorul de documente', 'Opțional', 'Poți porni de la o ciornă precompletată în secțiunea Documente.', null],
    'reges' => ['Transmite contractul în REGES-ONLINE', 'Obligatoriu', 'Obține acces ca angajator. În portal alegi Salariați → Adăugare, apoi Contracte → Înregistrare. Alege salariatul, completează datele contractului semnat, verifică sumarul și transmite. Notează data transmiterii.', 'https://reges.inspectiamuncii.ro/ajutor/ghid-utilizare-aplicatie-angajator/contracte-inregistrare/'],
    'copy' => ['Atașează o copie a confirmării REGES', 'Opțional', 'Păstrează o copie de lucru în aplicație, dacă te ajută.', null],
    'ssm' => ['Comunică regulamentul și documentează instruirea SSM', 'Obligatoriu', 'Comunică regulamentul, verifică riscurile postului și documentează instruirea. Pentru atelier, pornește de la utilajele și condițiile de lucru efective.', 'https://reges.inspectiamuncii.ro/informatii-utile/informatii-angajator/instruirea-angajatilor/'],
    'd700' => ['Verifică vectorul fiscal de angajator', 'După caz', 'Dacă obligațiile salariale trebuie luate în evidență sau actualizate, verifică secțiunea D700 pentru angajatori și confirmă perioada fiscală.', 'https://static.anaf.ro/static/10/Anaf/legislatie/OPANAF_15_2026.pdf'],
    'd112' => ['Pregătește salariul și D112', 'Obligatoriu', 'Verifică pontajul, statul de plată, plata netului și a obligațiilor. Depune declarația și verifică recipisa ANAF.', 'https://static.anaf.ro/static/10/Anaf/Declaratii_R/112.html'],
];

const GUIDES = [
    'f150' => ['Acces SPV pentru PFA · Formularul 150', 'https://www.anaf.ro/anaf/internet/ANAF/servicii_online/inregistrare_utilizatori', [
        'Pas inițial, o singură dată: înrolează PFA în Spațiul Privat Virtual. Fără el nu poți folosi e-Factura și nu primești mesajele ANAF pentru CUI-ul PFA.',
        'Pregătește o arhivă ZIP cu documentul de confirmare, cartea de identitate și rezoluția ONRC, fiecare semnat electronic cu certificatul calificat.',
        'Completează formularul 150, atașează arhiva, semnează formularul cu același certificat și depune-l. Păstrează recipisa cu indexul de încărcare.',
    ]],
    'd700' => ['Cod special TVA · D700', 'https://static.anaf.ro/static/10/Anaf/Declaratii_R/700.html', [
        'Verifică dacă ți se aplică înregistrarea specială. Dacă nu ești deja înregistrat și nu ai obligația să te înregistrezi normal în scopuri de TVA, pentru situația obișnuită a serviciilor B2B eligibile către o firmă din UE înregistrarea specială se face înainte de prestare.',
        'Deschide pagina oficială D700 și descarcă formularul disponibil la soft A. Completează datele PFA. În Subsecțiunea VI a secțiunii de TVA, caută rubrica pentru prestări de servicii care au locul în alt stat membru (art. 317 alin. (1) lit. b.).',
        'Validează și semnează formularul, depune-l electronic prin canalul ANAF indicat și urmărește recipisa și comunicarea ANAF.',
        'După ce primești confirmarea ANAF, introdu codul și data de la care se aplică în Setări. Verifică-l în VIES și păstrează comunicarea ANAF.',
    ]],
    'd390' => ['D390 · Operațiuni intracomunitare', 'https://static.anaf.ro/static/10/Anaf/Declaratii_R/390.html', [
        'Se depune și dacă NU ești plătitor de TVA: pentru fiecare lună în care ai facturat servicii unor firme din UE (rânduri P) sau ai cumpărat servicii de la firme din UE (rânduri S). Ca neplătitor o depui cu codul special de TVA (art. 317). O lună fără astfel de operațiuni nu cere D390; nu există D390 „cu zero”.',
        'Alege luna și verifică operațiunile declarabile și codurile TVA ale partenerilor în VIES.',
        'Verifică data fiscală și conversia în lei pentru fiecare operațiune.',
        'Pregătește formularul oficial, validează, semnează și depune. Verifică recipisa și corectează eventualele erori.',
    ]],
    'd301' => ['D301 · TVA de plată', 'https://static.anaf.ro/static/10/Anaf/Declaratii_R/301.html', [
        'O depui tocmai pentru că NU ești plătitor de TVA (art. 316): pentru fiecare lună în care ai cumpărat servicii din străinătate (Google, Adobe, găzduire, reclame), din UE sau din afara ei, și plătești tu TVA-ul de 21%, fără drept de deducere. Pentru furnizorii din afara UE o depui pe CUI. Plătitorii de TVA nu depun D301: trec aceste achiziții prin taxare inversă în D300.',
        'Alege luna în care ai o operațiune care generează TVA de plată prin decontul special.',
        'Verifică facturile, data fiscală, baza în lei și TVA datorată. O achiziție poate apărea și în D390.',
        'Pregătește formularul oficial, validează, semnează și depune. Verifică recipisa și urmărește separat plata TVA.',
    ]],
    'd112' => ['D112 · Salarii și contribuții', 'https://static.anaf.ro/static/10/Anaf/Declaratii_R/112.html', [
        'Verifică perioada fiscală și statul de plată. Pentru depunere trimestrială se pregătește câte o declarație pentru fiecare lună.',
        'Consultă schema, validările și formularul ANAF pentru luna raportată.',
        'Validează și semnează declarația, depune-o, verifică recipisa și reconciliază separat plățile.',
    ]],
    'd212' => ['D212 · Declarația unică', 'https://www.anaf.ro/declaratii/duf', [
        'Alege anul în care ai realizat venitul. Verifică încasările, cheltuielile deductibile și ajustările fiscale.',
        'Verifică bazele și pragurile de impozit, CAS și CASS aplicabile anului.',
        'Compară totalurile cu formularul ANAF, depune și păstrează recipisa. Înregistrează separat plățile efectuate.',
    ]],
];
